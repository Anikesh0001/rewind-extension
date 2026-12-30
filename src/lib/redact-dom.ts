import type { eventWithTime } from '@rrweb/types';
import { redactAttribute, redactText } from './redact.ts';

type Attributes = Record<string, unknown>;
type Serialized = { type: number; tagName?: string; attributes?: Attributes; textContent?: string; childNodes?: Serialized[] };

/** What the page looks like, and not data of it: long, and without secrets */
const LOOKS = new Set(['class', 'style', 'd', '_cssText', 'rr_dataURL', 'viewBox', 'points']);

function cleanAttributes(tag: string, changed: Attributes, all: Attributes = changed) {
	for (const [name, value] of Object.entries(changed)) {
		if (typeof value !== 'string' || LOOKS.has(name) || name.startsWith('rr_')) continue;
		changed[name] = redactAttribute(tag, name, value, all);
	}
}

function cleanNode(node: Serialized, parent = '') {
	const tag = node.tagName?.toLowerCase() ?? '';
	if (node.attributes) cleanAttributes(tag, node.attributes);
	if (node.textContent && parent !== 'style') node.textContent = redactText(node.textContent);
	for (const child of node.childNodes ?? []) cleanNode(child, tag);
}

/** Takes the secrets out of an event, before it is kept. `find` gives the element an event is about */
export function redactEvent(event: eventWithTime, find: (id: number) => Node | null): void {
	if (event.type === 2) return cleanNode(event.data.node as Serialized);
	if (event.type !== 3 || event.data.source !== 0) return;
	const { adds, attributes, texts } = event.data;
	for (const { node } of adds) cleanNode(node as Serialized, find((node as { parentId?: number }).parentId ?? -1)?.nodeName.toLowerCase());
	for (const change of attributes) {
		const el = find(change.id);
		const all = el instanceof Element ? Object.fromEntries([...el.attributes].map(a => [a.name, a.value])) : {};
		cleanAttributes(el?.nodeName.toLowerCase() ?? '', change.attributes as Attributes, all);
	}
	for (const text of texts) {
		if (text.value && find(text.id)?.parentNode?.nodeName !== 'STYLE') text.value = redactText(text.value);
	}
}
