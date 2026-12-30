/*
	The page at any moment, quickly. rrweb goes back by building the whole page again, which is too slow
	to follow a mouse. Here it plays each part once, and every change it makes is kept with its opposite.
	From then on, going back or forward does only what changed in between.
*/
import { Replayer } from '@rrweb/replay';
import type { eventWithTime } from '@rrweb/types';
import type { Recording } from './types.ts';

const FULL_SNAPSHOT = 2;
const META = 4;
const SCROLL = 3;
const INPUT = 5;
/** The parts that are kept as pages. More would take much memory */
const MAX_PARTS = 6;

/** Does a change or its opposite, whichever is next, and is then the other one */
type Swap = (forward: boolean) => void;
type Group = { t: number; swaps: Swap[] };

/** Splits the events at the full snapshots, as each of them is a new page */
export function splitEvents(events: eventWithTime[]): eventWithTime[][] {
	const parts: eventWithTime[][] = [];
	events.forEach((event, i) => {
		const starts = event.type === META ? events[i + 1]?.type === FULL_SNAPSHOT : event.type === FULL_SNAPSHOT && events[i - 1]?.type !== META;
		if (starts || !parts.length) parts.push([]);
		parts.at(-1)!.push(event);
	});
	return parts.filter(part => part.some(e => e.type === FULL_SNAPSHOT));
}

function swapOf(record: MutationRecord): Swap {
	const { target, type } = record;
	if (type === 'childList') {
		const added = [...record.addedNodes];
		const removed = [...record.removedNodes];
		const before = record.nextSibling;
		return forward => {
			for (const node of forward ? removed : added) if (node.parentNode === target) target.removeChild(node);
			const next = before?.parentNode === target ? before : null;
			for (const node of forward ? added : removed) target.insertBefore(node, next);
		};
	}
	let other = record.oldValue;
	if (type === 'characterData') {
		return () => {
			const now = target.nodeValue;
			target.nodeValue = other;
			other = now;
		};
	}
	const [el, name, space] = [target as Element, record.attributeName!, record.attributeNamespace];
	return () => {
		const now = el.getAttributeNS(space, name);
		if (other === null) el.removeAttributeNS(space, name);
		else el.setAttributeNS(space, name, other);
		other = now;
	};
}

/** What is typed and scrolled is not in the DOM, so no observer sees it */
function propertySwap(node: Node, source: number): Swap | undefined {
	if (source === SCROLL) {
		const el = node.nodeType === 9 ? (node as Document).scrollingElement : (node as Element);
		if (!el) return;
		let [left, top] = [el.scrollLeft, el.scrollTop];
		return () => {
			const now: [number, number] = [el.scrollLeft, el.scrollTop];
			el.scrollTo({ left, top, behavior: 'instant' });
			[left, top] = now;
		};
	}
	const el = node as HTMLInputElement;
	if (!('value' in el)) return;
	let [value, checked] = [el.value, el.checked];
	return () => {
		const now: [string, boolean] = [el.value, el.checked];
		if (el.value !== value) el.value = value;
		if (el.checked !== checked) el.checked = checked;
		[value, checked] = now;
	};
}

class Part {
	readonly root = document.createElement('div');
	readonly start: number;
	private replayer: Replayer;
	private observer: MutationObserver;
	private groups: Group[] = [];
	/** The events that are not played yet, in groups */
	private waiting: eventWithTime[][] = [];
	/** How many of the groups are in the page now */
	private at = 0;
	private events: eventWithTime[];

	constructor(events: eventWithTime[], parent: HTMLElement, sameMoment: (a: number, b: number) => boolean) {
		this.events = events;
		this.start = events[0].timestamp;
		this.root.className = 'part';
		parent.append(this.root);
		// rrweb asks for two events
		const given = events.length > 1 ? events : [...events, { type: 3, data: { source: 1, positions: [] }, timestamp: this.start + 1 } as unknown as eventWithTime];
		this.replayer = new Replayer(given, {
			root: this.root, mouseTail: false, showWarning: false, triggerFocus: false, pauseAnimation: true, useVirtualDom: false,
			insertStyleRules: ['input[style*="width: 0px"] { display: none !important }'],
		});
		const first = events.findIndex(e => e.type === FULL_SNAPSHOT);
		this.replayer.pause(events[first].timestamp - this.start + 0.5);
		for (const event of events.slice(first + 1)) {
			const group = this.waiting.at(-1);
			const typed = event.type === 3 && event.data.source === INPUT;
			if (group && !typed && sameMoment(group[0].timestamp, event.timestamp)) group.push(event);
			// Events of one millisecond cannot be played apart
			else if (group && group.at(-1)!.timestamp === event.timestamp) group.push(event);
			else this.waiting.push([event]);
		}
		this.observer = new MutationObserver(() => {});
		this.watch(this.replayer.iframe.contentDocument!);
	}

	private watch(root: Node) {
		this.observer.observe(root, { subtree: true, childList: true, attributes: true, attributeOldValue: true, characterData: true, characterDataOldValue: true });
		this.watchShadows(root);
	}
	private watchShadows(root: Node) {
		if (!('querySelectorAll' in root)) return;
		const own = (root as Element).shadowRoot;
		if (own) this.watch(own);
		for (const el of (root as Element).querySelectorAll('*')) if (el.shadowRoot) this.watch(el.shadowRoot);
	}

	/** Plays the part until `until`. True when all of it was played */
	develop(until: number): boolean {
		while (this.waiting.length && performance.now() < until) {
			const events = this.waiting.shift()!;
			const mirror = this.replayer.getMirror();
			const swaps: Swap[] = [];
			for (const e of events) {
				if (e.type !== 3 || (e.data.source !== SCROLL && e.data.source !== INPUT)) continue;
				const node = mirror.getNode(e.data.id);
				const swap = node && propertySwap(node, e.data.source);
				if (swap) swaps.push(swap);
			}
			const t = events.at(-1)!.timestamp;
			this.replayer.pause(t - this.start + 0.5);
			const records = this.observer.takeRecords();
			for (const record of records) {
				swaps.push(swapOf(record));
				for (const node of record.addedNodes) this.watchShadows(node);
			}
			this.groups.push({ t, swaps });
			this.at = this.groups.length;
		}
		if (!this.waiting.length) this.observer.disconnect();
		return !this.waiting.length;
	}

	show(t: number) {
		this.develop(Infinity);
		while (this.at > 0 && this.groups[this.at - 1].t > t) for (const swap of this.groups[--this.at].swaps.toReversed()) swap(false);
		while (this.at < this.groups.length && this.groups[this.at].t <= t) for (const swap of this.groups[this.at++].swaps) swap(true);
	}

	/** The width of the recorded window */
	get width(): number {
		const meta = this.events.find(e => e.type === META);
		return (meta && 'width' in meta.data && meta.data.width) || Number(this.replayer.iframe.getAttribute('width'));
	}

	destroy() {
		this.observer.disconnect();
		this.replayer.destroy();
		this.root.remove();
	}
}

export function createPast(rec: Recording, parent: HTMLElement, sameMoment: (a: number, b: number) => boolean) {
	const events = splitEvents(rec.dom);
	const parts = new Map<number, Part>();
	let current = -1;

	const indexAt = (t: number) => Math.max(0, events.findLastIndex(part => part.find(e => e.type === FULL_SNAPSHOT)!.timestamp <= t));
	function get(i: number): Part {
		let part = parts.get(i);
		if (!part) {
			part = new Part(events[i], parent, sameMoment);
			parts.set(i, part);
			for (const far of [...parts.keys()].sort((a, b) => Math.abs(b - i) - Math.abs(a - i))) {
				if (parts.size <= MAX_PARTS) break;
				if (far === current) continue;
				parts.get(far)!.destroy();
				parts.delete(far);
			}
		}
		return part;
	}

	return {
		/** Shows the page at a time, and gives the width it had */
		show(t: number): number {
			const i = indexAt(t);
			const part = get(i);
			part.show(t);
			if (i !== current) {
				parts.get(current)?.root.classList.remove('seen');
				part.root.classList.add('seen');
				current = i;
			}
			return part.width;
		},
		/** Gets the parts beside this one ready, for at most this long, so that no step has to wait for them */
		prepare(ms: number) {
			const until = performance.now() + ms;
			for (const i of [current - 1, current + 1, current - 2]) {
				if (!events[i]) continue;
				const isNew = !parts.has(i);
				if (!get(i).develop(until) || isNew) return;
			}
		},
	};
}
