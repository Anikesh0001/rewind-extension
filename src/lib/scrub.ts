import type { Recording } from './types.ts';

/** A pause longer than this takes no more room on the timeline than this */
const MAX_PAUSE_MS = 900;
/** Problems this close to each other are one spark */
const SAME_SPARK_MS = 400;

export type Warp = { toTime(u: number): number; toUnit(t: number): number };

/** Maps 0..1 to the time of the recording, with the pauses squeezed, so that nothing takes long to scrub over */
export function createWarp(times: number[], start: number, end: number): Warp {
	const real = [...new Set([start, ...times.filter(t => t > start && t < end), end])].sort((a, b) => a - b);
	const warped = [0];
	for (let i = 1; i < real.length; i++) warped.push(warped[i - 1] + Math.min(real[i] - real[i - 1], MAX_PAUSE_MS));
	const total = warped.at(-1) || 1;
	const convert = (value: number, from: number[], to: number[]) => {
		if (value <= from[0]) return to[0];
		if (value >= from.at(-1)!) return to.at(-1)!;
		let low = 0;
		let high = from.length - 1;
		while (high - low > 1) {
			const middle = (low + high) >> 1;
			if (from[middle] <= value) low = middle;
			else high = middle;
		}
		return to[low] + ((value - from[low]) / (from[high] - from[low])) * (to[high] - to[low]);
	};
	return {
		toTime: u => convert(u * total, warped, real),
		toUnit: t => convert(t, real, warped) / total,
	};
}

export type Spark = { t: number; text: string };

/** The moments something broke: what the test can be about */
export function findSparks(rec: Recording): Spark[] {
	const all = [
		...rec.logs.filter(l => l.level === 'exception').map(l => ({ t: l.t, text: l.text })),
		...rec.net.filter(n => n.status >= 500).map(n => ({ t: n.t + n.ms, text: `${n.status} ${n.method} ${n.url}` })),
	].sort((a, b) => a.t - b.t);
	return all.filter((spark, i) => i === 0 || spark.t - all[i - 1].t > SAME_SPARK_MS);
}

export type Point = { t: number; x: number; y: number };

/** Where the mouse was, and where it clicked, in pixels of the recorded window */
export function mousePath(rec: Recording): { path: Point[]; clicks: Point[] } {
	const path: Point[] = [];
	const clicks: Point[] = [];
	for (const e of rec.dom) {
		if (e.type !== 3) continue;
		if (e.data.source === 1) for (const p of e.data.positions) path.push({ t: e.timestamp + p.timeOffset, x: p.x, y: p.y });
		else if (e.data.source === 2 && e.data.type === 2 && e.data.x !== undefined && e.data.y !== undefined) {
			clicks.push({ t: e.timestamp, x: e.data.x, y: e.data.y });
		}
	}
	return { path: path.concat(clicks).sort((a, b) => a.t - b.t), clicks };
}

/** How much happened in each part of the timeline, from 0 to 1 */
export function activity(rec: Recording, warp: Warp, parts: number): number[] {
	const counts = new Array<number>(parts).fill(0);
	const add = (t: number, weight: number) => (counts[Math.min(parts - 1, Math.floor(warp.toUnit(t) * parts))] += weight);
	for (const e of rec.dom) if (e.type === 3) add(e.timestamp, 1);
	for (const s of rec.steps) add(s.t, 6);
	const most = Math.max(1, ...counts);
	return counts.map(c => Math.sqrt(c / most));
}

/**
 * Where a mouse at x is on the timeline. Now is where the mouse was at the start, and the start of
 * the recording is the side with more room: to the left, unless the mouse was near the left side.
 */
export function mouseToUnit(x: number, startX: number, width: number): number {
	const edge = 24;
	const left = startX > width * 0.35;
	const room = left ? startX - edge : width - edge - startX;
	const moved = left ? startX - x : x - startX;
	return 1 - Math.min(1, Math.max(0, moved / Math.max(1, room)));
}
