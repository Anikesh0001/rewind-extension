/*
	Runs in the page itself, as only there console, fetch and XMLHttpRequest are the ones the page
	uses. It must never change what the page sees: every hook calls the original first or last with
	the same arguments, and swallows its own errors.
*/
import { format } from './lib/format.ts';

const MAX_BODY = 200_000;
const MAX_TEXT = 4000;
const key = Symbol.for('rewind.page');

if (!(key in window)) {
	Object.defineProperty(window, key, { value: true });

	const send = (type: 'log' | 'net', data: object) => {
		try {
			// A string, as an object would not cross to the content script
			window.dispatchEvent(new CustomEvent('rewind:entry', { detail: JSON.stringify({ type, data }) }));
		} catch {}
	};

	for (const [method, level] of [['error', 'error'], ['warn', 'warn'], ['info', 'info'], ['log', 'info']] as const) {
		const original = console[method];
		console[method] = function (this: unknown, ...args: unknown[]) {
			try {
				const text = args.slice(0, 10).map(a => format(a)).join(' ').slice(0, MAX_TEXT);
				send('log', { t: Date.now(), level, text });
			} catch {}
			return original.apply(this, args);
		};
	}

	const exception = (error: unknown, message?: string) => {
		const text = error instanceof Error ? error.message : message || format(error);
		const stack = error instanceof Error ? error.stack : undefined;
		send('log', { t: Date.now(), level: 'exception', text: text.slice(0, MAX_TEXT), stack: stack?.slice(0, MAX_TEXT) });
	};
	window.addEventListener('error', e => {
		if (e instanceof ErrorEvent) exception(e.error, e.message);
	});
	window.addEventListener('unhandledrejection', e => exception(e.reason));

	const absolute = (url: string) => {
		try {
			return new URL(url, document.baseURI).href;
		} catch {
			return url;
		}
	};
	const isJson = (type: string | null) => /[/+]json\b/i.test(type ?? '');
	const bodyOf = (text: string) => (text.length > MAX_BODY ? { truncated: true } : { body: text });

	const originalFetch = window.fetch;
	window.fetch = function (this: unknown, ...args: Parameters<typeof fetch>) {
		const t = Date.now();
		let method = 'GET';
		let url = '';
		try {
			const [input, init] = args;
			const request = input instanceof Request ? input : undefined;
			method = (init?.method ?? request?.method ?? 'GET').toUpperCase();
			url = absolute(request ? request.url : String(input));
		} catch {}
		const answer = originalFetch.apply(this as typeof globalThis, args);
		answer.then(
			async response => {
				const contentType = response.headers.get('content-type') ?? undefined;
				const entry = { t, ms: Date.now() - t, method, url, status: response.status, contentType };
				try {
					const long = Number(response.headers.get('content-length')) > MAX_BODY;
					if (!isJson(contentType ?? null) || long) return send('net', { ...entry, truncated: long });
					send('net', { ...entry, ...bodyOf(await response.clone().text()) });
				} catch {
					send('net', entry);
				}
			},
			() => send('net', { t, ms: Date.now() - t, method, url, status: 0 })
		);
		return answer;
	};

	const requests = new WeakMap<XMLHttpRequest, { method: string; url: string }>();
	const { open, send: sendXhr } = XMLHttpRequest.prototype;
	XMLHttpRequest.prototype.open = function (this: XMLHttpRequest, ...args: unknown[]) {
		try {
			requests.set(this, { method: String(args[0]).toUpperCase(), url: absolute(String(args[1])) });
		} catch {}
		return open.apply(this, args as Parameters<typeof open>);
	} as typeof open;
	XMLHttpRequest.prototype.send = function (this: XMLHttpRequest, ...args) {
		const request = requests.get(this);
		if (request) {
			const t = Date.now();
			this.addEventListener(
				'loadend',
				() => {
					try {
						const contentType = this.getResponseHeader('content-type');
						const entry = { t, ms: Date.now() - t, ...request, status: this.status, contentType: contentType ?? undefined };
						let text: string | undefined;
						if (isJson(contentType)) {
							if (this.responseType === '' || this.responseType === 'text') text = this.responseText;
							else if (this.responseType === 'json') text = JSON.stringify(this.response);
						}
						send('net', text === undefined ? entry : { ...entry, ...bodyOf(text) });
					} catch {}
				},
				{ once: true }
			);
		}
		return sendXhr.apply(this, args);
	};
}
