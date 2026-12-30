/* Records one page: its DOM with rrweb, what the user does, and what page.ts sees */
import { record } from '@rrweb/record';
import { locate } from './lib/locator.ts';
import { redactEvent } from './lib/redact-dom.ts';
import { isSecretName, redactBody, redactText, redactUrl } from './lib/redact.ts';
import { createOverlay } from './overlay.ts';
import { SNAPSHOT_EVERY_MS } from './lib/trim.ts';
import type { Entry, LogEntry, NetEntry, Step } from './lib/types.ts';

const SEND_EVERY_MS = 1000;

type Recorder = { start(): void; stop(): void };
const scope = globalThis as typeof globalThis & { __rewind?: Recorder };

function createRecorder(): Recorder {
	let queue: Entry[] = [];
	let stopping: (() => void)[] | undefined;
	// A field that once was a password field stays secret when "show password" changes its type
	const passwords = new WeakSet<Element>();

	function secretOf(el: Element): string | undefined {
		if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return;
		if (el instanceof HTMLInputElement && el.type === 'password') passwords.add(el);
		const hints = [el.name, el.id, el.autocomplete, el.getAttribute('aria-label') ?? '', el.getAttribute('placeholder') ?? ''];
		if (!passwords.has(el) && !hints.some(isSecretName) && !/^cc-/.test(el.autocomplete)) return;
		const name = (el.name || el.id || 'secret').replace(/[^a-z0-9]+/gi, '_').toUpperCase();
		return `REWIND_${name}`;
	}

	async function flush() {
		if (!queue.length) return;
		const entries = queue;
		queue = [];
		try {
			await chrome.runtime.sendMessage({ type: 'entries', entries });
		} catch {
			// The extension was updated or removed: this script has nobody to talk to any more
			if (!chrome.runtime?.id) recorder.stop();
		}
	}

	const add = (entry: Entry) => void queue.push(entry);
	function step(data: Step) {
		add({ type: 'step', t: data.t, data });
		// The page can be gone in a moment
		void flush();
	}

	const overlay = createOverlay(flush);
	let enterAt = 0;

	/** Where in the element the click was, as the middle of a large one can be another thing */
	function placeIn(el: Element, e: MouseEvent) {
		// A click by the keyboard has no place
		if (e.detail === 0) return;
		const box = el.getBoundingClientRect();
		const x = Math.round(e.clientX - box.left - el.clientLeft);
		const y = Math.round(e.clientY - box.top - el.clientTop);
		return x >= 0 && y >= 0 && x <= box.width && y <= box.height ? { x, y } : undefined;
	}

	function onClick(e: MouseEvent) {
		if (!e.isTrusted) return;
		// Enter in a form also clicks its submit button, and a label clicks its field
		if (e.detail === 0 && e.timeStamp - enterAt < 100) return;
		const hit = e.composedPath()[0];
		if (!(hit instanceof Element)) return;
		const label = hit.closest('label');
		if (label?.control && !hit.closest('a, button')) return;
		const target =
			hit.closest('a, button, summary, input, select, textarea, [role=button], [role=link], [role=tab], [role=menuitem], [role=option]') ??
			hit.closest('[data-testid], [onclick]') ??
			hit;
		if (target instanceof HTMLSelectElement || target instanceof HTMLTextAreaElement) return;
		if (target instanceof HTMLInputElement && !['submit', 'button', 'reset', 'image'].includes(target.type)) return;
		const found = locate(target);
		step({ kind: 'click', t: Date.now(), target: found, ...(found.by === 'css' && { at: placeIn(target, e) }) });
	}

	function onInput(e: Event) {
		const el = e.composedPath()[0];
		if (!e.isTrusted) return;
		const isText = el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && !/^(checkbox|radio|file|submit|button|reset|image)$/.test(el.type));
		if (!isText) return;
		const secret = secretOf(el);
		step({ kind: 'fill', t: Date.now(), target: locate(el), value: secret ? '' : el.value, secret });
	}

	function onChange(e: Event) {
		const el = e.composedPath()[0];
		if (!e.isTrusted) return;
		const t = Date.now();
		if (el instanceof HTMLSelectElement) {
			step({ kind: 'select', t, target: locate(el), values: [...el.selectedOptions].map(o => o.value) });
		} else if (el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')) {
			step({ kind: el.checked ? 'check' : 'uncheck', t, target: locate(el) });
		}
	}

	function onKeydown(e: KeyboardEvent) {
		const el = e.composedPath()[0];
		if (!e.isTrusted || e.key !== 'Enter' || e.isComposing) return;
		if (!(el instanceof HTMLInputElement) || /^(submit|button|reset|image|file)$/.test(el.type)) return;
		enterAt = e.timeStamp;
		step({ kind: 'enter', t: Date.now(), target: locate(el) });
	}

	function onPageEntry(e: Event) {
		// Any script of the page can send this event, so nothing in it is taken as given
		let entry: { type?: unknown; data?: Record<string, unknown> };
		try {
			entry = JSON.parse(String((e as CustomEvent).detail));
		} catch {
			return;
		}
		const data = entry?.data;
		if (!data || typeof data !== 'object') return;
		const t = Date.now();
		const text = (value: unknown) => (typeof value === 'string' ? value : undefined);
		if (entry.type === 'log') {
			const level = (['error', 'warn', 'info', 'exception'] as const).find(l => l === data.level);
			if (!level) return;
			const log: LogEntry = { t, level, text: redactText(text(data.text) ?? '') };
			if (text(data.stack)) log.stack = redactText(text(data.stack)!);
			add({ type: 'log', t, data: log });
		} else if (entry.type === 'net') {
			const ms = Number(data.ms) || 0;
			const net: NetEntry = {
				t: Math.min(t, Number(data.t) || t),
				ms,
				method: (text(data.method) ?? 'GET').slice(0, 20),
				url: redactUrl(text(data.url) ?? ''),
				status: Number(data.status) || 0,
				contentType: text(data.contentType)?.slice(0, 200),
			};
			if (data.truncated === true) net.truncated = true;
			const body = text(data.body);
			if (body !== undefined) {
				net.body = redactBody(body);
				if (net.body !== body) net.redacted = true;
			}
			add({ type: 'net', t: net.t, data: net });
		}
	}

	const recorder: Recorder = {
		start() {
			if (stopping) return;
			const late = document.readyState === 'complete';
			const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
			const how = late ? 'already-open' : nav?.type === 'reload' || nav?.type === 'back_forward' ? nav.type : 'navigate';
			step({ kind: 'load', t: Date.now(), url: redactUrl(location.href), how });

			overlay.listen();
			const stopDom = record({
				emit(event) {
					redactEvent(event, id => record.mirror.getNode(id));
					if (event.type === 4) event.data.href = redactUrl(event.data.href);
					add({ type: 'dom', t: event.timestamp, data: event });
				},
				checkoutEveryNms: SNAPSHOT_EVERY_MS,
				recordAfter: 'DOMContentLoaded',
				// "Mask all" only means that maskInputFn is asked about every field
				maskAllInputs: true,
				maskInputFn: (text, el) => (el && secretOf(el) ? '•'.repeat(Math.min(text.length, 8)) : text),
				// Hidden fields hold form tokens, and there is nothing of them to see
				blockSelector: 'input[type=hidden]',
				sampling: { mousemove: 50, scroll: 150 },
			});

			const listeners: [EventTarget, string, (e: never) => void][] = [
				[document, 'click', onClick],
				[document, 'input', onInput],
				[document, 'change', onChange],
				[document, 'keydown', onKeydown],
				[window, 'rewind:entry', onPageEntry],
				[window, 'pagehide', flush],
			];
			for (const [on, name, fn] of listeners) on.addEventListener(name, fn as EventListener, true);
			const timer = setInterval(flush, SEND_EVERY_MS);
			stopping = [
				() => overlay.stop(),
				() => stopDom?.(),
				() => clearInterval(timer),
				...listeners.map(([on, name, fn]) => () => on.removeEventListener(name, fn as EventListener, true)),
			];
		},
		stop() {
			stopping?.forEach(fn => fn());
			stopping = undefined;
			queue = [];
		},
	};

	chrome.runtime.onMessage.addListener((message, _sender, reply) => {
		if (message?.type === 'flush') {
			void flush().then(() => reply({ title: document.title, url: redactUrl(location.href), userAgent: navigator.userAgent }));
			return true;
		}
		if (message?.type === 'scrub' && stopping) {
			overlay.start(true);
			reply(true);
		}
		if (message?.type === 'stop') recorder.stop();
	});
	return recorder;
}

// The script can be put in a page twice, when a site is turned off and on again
scope.__rewind ??= createRecorder();
scope.__rewind.start();
