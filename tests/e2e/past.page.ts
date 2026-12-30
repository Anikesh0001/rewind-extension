/* Runs in a page: records random changes, and compares the past of Rewind with the one rrweb builds from nothing */
import { record } from '@rrweb/record';
import { Replayer } from '@rrweb/replay';
import type { eventWithTime } from '@rrweb/types';
import { createPast } from '../../src/lib/past.ts';
import type { Recording } from '../../src/lib/types.ts';

/** The same numbers each time, so that a failure can be repeated */
function numbers(seed: number) {
	return (below: number) => {
		seed = (seed * 1664525 + 1013904223) >>> 0;
		return Math.floor((seed / 2 ** 32) * below);
	};
}
const pause = (ms: number) => new Promise(done => setTimeout(done, ms));

function describe(doc: Document): string {
	const walk = (node: Node): string => {
		if (node.nodeType === 3) return node.nodeValue!;
		if (!(node.nodeType === 1)) return [...node.childNodes].map(walk).join('');
		const el = node as HTMLInputElement;
		const attributes = [...el.attributes].map(a => `${a.name}=${a.value}`).sort().join(' ');
		const state = 'value' in el ? ` [${el.value} ${el.checked}]` : '';
		const scroll = el.scrollTop ? ` scroll:${el.scrollTop}` : '';
		const shadow = el.shadowRoot ? `#shadow(${[...el.shadowRoot.childNodes].map(walk).join('')})` : '';
		return `<${el.tagName} ${attributes}${state}${scroll}>${shadow}${[...el.childNodes].map(walk).join('')}</>`;
	};
	return walk(doc.body);
}

async function compare(seed: number, changes: number) {
	const random = numbers(seed);
	const area = document.createElement('main');
	area.innerHTML = '<input id="name"><input id="tick" type="checkbox"><div id="scroll" style="height:50px;overflow:auto"><p style="height:900px">long</p></div><section id="list"></section><div id="shadow"></div>';
	document.body.replaceChildren(area);
	const $ = <T extends HTMLElement>(id: string) => area.querySelector<T>('#' + id)!;
	const shadow = $('shadow').attachShadow({ mode: 'open' });
	shadow.innerHTML = '<b>in</b>';
	const list = $('list');
	const any = () => list.children[random(list.children.length)] as HTMLElement | undefined;

	const dom: eventWithTime[] = [];
	const stop = record({ emit: e => void dom.push(e), checkoutEveryNms: 700 });
	for (let i = 0; i < changes; i++) {
		const item = any();
		switch (random(11)) {
			case 0: case 1: case 2: {
				const el = document.createElement('article');
				el.innerHTML = `<i>${i}</i> text ${i}`;
				list.insertBefore(el, item ?? null);
				break;
			}
			case 3: item?.remove(); break;
			// The same node goes to another place
			case 4: if (item) list.insertBefore(item, any() ?? null); break;
			case 5: item?.setAttribute('data-n', String(i)); break;
			case 6: item?.removeAttribute('data-n'); break;
			case 7: if (item?.lastChild) item.lastChild.nodeValue = `changed ${i}`; break;
			case 8: {
				const name = $<HTMLInputElement>('name');
				name.value = `typed ${i}`;
				name.dispatchEvent(new Event('input', { bubbles: true }));
				break;
			}
			case 9: $<HTMLInputElement>('tick').click(); break;
			case 10:
				if (random(2)) $('scroll').scrollTop = random(800);
				else shadow.firstElementChild!.textContent = `shadow ${i}`;
		}
		if (random(3) === 0) await pause(random(12));
	}
	await pause(200);
	stop!();

	const box = document.createElement('div');
	document.body.replaceChildren(box);
	const start = dom[0].timestamp;
	const end = dom.at(-1)!.timestamp;
	const past = createPast({ dom } as Recording, box, () => false);
	const wrong: string[] = [];
	const snapshots = dom.filter(e => e.type === 2);
	for (let i = 0; i < 40; i++) {
		// At a moment of an event, as the events of one millisecond belong together
		let at = Math.max(snapshots[0].timestamp, i === 0 ? end : dom[random(dom.length)].timestamp);
		// Between the size of a new snapshot and the snapshot, rrweb shows nothing. Rewind still shows the page before it
		const last = dom.findLastIndex(e => e.timestamp <= at);
		if (dom[last].type === 4) at = dom[last + 1].timestamp;
		if (i % 3 === 0) past.prepare(3);
		past.show(at);
		const mine = describe(box.querySelector<HTMLIFrameElement>('.seen iframe')!.contentDocument!);

		const other = document.createElement('div');
		document.body.append(other);
		const truth = new Replayer(dom, { root: other, mouseTail: false, showWarning: false, triggerFocus: false, useVirtualDom: false });
		truth.pause(at - start + 0.5);
		const theirs = describe(truth.iframe.contentDocument!);
		truth.destroy();
		other.remove();
		if (mine !== theirs) {
			const from = [...mine].findIndex((c, k) => c !== theirs[k]);
			wrong.push(`${at - start} ms: ${mine.slice(Math.max(0, from - 60), from + 60)}\n   not ${theirs.slice(Math.max(0, from - 60), from + 60)}`);
		}
	}
	return { wrong, events: dom.length, snapshots: snapshots.length };
}
Object.assign(window, { compare });
