import type { Entry, Recording } from './types.ts';

export const KEEP_MS = 2 * 60_000;
/** A new full snapshot is taken this often, so that old entries can be dropped */
export const SNAPSHOT_EVERY_MS = 30_000;

const FULL_SNAPSHOT = 2;
const META = 4;

/**
 * The last two minutes. A replay can only start at a full snapshot, so it starts at the last one
 * before the two minutes began, or at the first one there is.
 */
export function buildRecording(
	entries: Entry[],
	info: { now: number; title: string; url: string; userAgent: string }
): Recording | undefined {
	const sorted = entries.map((e, i) => ({ e, i })).sort((a, b) => a.e.t - b.e.t || a.i - b.i).map(x => x.e);
	const cutoff = info.now - KEEP_MS;
	let first = -1;
	for (let i = 0; i < sorted.length; i++) {
		const e = sorted[i];
		if (e.type !== 'dom' || e.data.type !== FULL_SNAPSHOT) continue;
		if (first !== -1 && e.t > cutoff) break;
		first = i;
	}
	if (first === -1) return;
	// The size of the page is in the event right before the snapshot
	for (let i = first - 1; i >= 0; i--) {
		const e = sorted[i];
		if (e.type !== 'dom') continue;
		if (e.data.type === META) first = i;
		break;
	}
	const dom = sorted.slice(first).flatMap(e => (e.type === 'dom' ? [e.data] : []));
	if (dom.length < 2) return;
	const start = dom[0].timestamp;

	// The page load comes a moment before the first snapshot of the page
	const load = sorted.findLast(e => e.t <= start && e.type === 'step' && e.data.kind === 'load');
	const previous = sorted.slice(0, first).findLast(e => e.type === 'dom');
	const from = load && (!previous || previous.t < load.t) ? load.t : start;
	const kept = sorted.filter(e => e.t >= from);

	const meta = dom.find(e => e.type === META);
	const size = meta && 'width' in meta.data ? meta.data : { width: 1280, height: 720 };
	return {
		version: 1,
		savedAt: info.now,
		title: info.title,
		url: info.url,
		userAgent: info.userAgent,
		viewport: { width: size.width, height: size.height },
		start,
		end: Math.max(dom.at(-1)!.timestamp, kept.at(-1)!.t),
		dom,
		steps: kept.flatMap(e => (e.type === 'step' ? [e.data] : [])),
		logs: kept.flatMap(e => (e.type === 'log' ? [e.data] : [])),
		net: kept.flatMap(e => (e.type === 'net' ? [e.data] : [])),
	};
}

/** What the failing page does right after the problem belongs to it */
const AFTER_MS = 250;

/** The recording up to a problem, which is then what the test is about */
export function cutAt(rec: Recording, at: number): Recording {
	const until = at + AFTER_MS;
	const dom = rec.dom.filter((e, i) => i < 2 || e.timestamp <= until);
	return {
		...rec,
		at,
		end: Math.min(rec.end, until),
		dom,
		steps: rec.steps.filter(s => s.t <= at),
		logs: rec.logs.filter(l => l.t <= until),
		net: rec.net.filter(n => n.t + n.ms <= until),
	};
}
