/*
	Time Scrub in the page: a frame of the extension over the page, which shows its past.
	Hold Alt+T and move the mouse, or start it from the popup, where it stays until a click.
*/
export type ToFrame =
	| { type: 'start'; x: number; stay: boolean }
	| { type: 'move'; x: number }
	| { type: 'wheel'; by: number }
	| { type: 'jump'; to: -1 | 1 }
	| { type: 'release' | 'cancel' };
export type FromFrame = { type: 'ready' } | { type: 'closed' };

const KEY = 'KeyT';

export function createOverlay(flush: () => Promise<void>) {
	let mouse = { x: innerWidth * 0.75, y: innerHeight / 2 };
	let open: { stay: boolean; send(message: ToFrame): void; end(message?: ToFrame): void } | undefined;

	function start(stay: boolean) {
		if (open || document.contentType !== 'text/html') return;
		const host = document.createElement('div');
		// Not a thing of the page: rrweb leaves an element with this class out
		host.className = 'rr-block';
		for (const [name, value] of Object.entries({
			all: 'initial', position: 'fixed', inset: '0', width: '0', height: '0', overflow: 'visible', 'z-index': '2147483647',
			margin: '0', padding: '0', border: '0', background: 'none', display: 'block',
		})) host.style.setProperty(name, value, 'important');
		const frame = document.createElement('iframe');
		frame.title = 'Rewind: the past of this page';
		// Not seen until it has something to show, and never focused: the keys stay with the page
		frame.style.cssText =
			'position:fixed;inset:0;width:100vw;height:100vh;border:0;margin:0;opacity:0;pointer-events:none;color-scheme:dark;';
		const shield = document.createElement('div');
		shield.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;cursor:ew-resize;';
		host.attachShadow({ mode: 'closed' }).append(frame, shield);

		const { port1: port, port2 } = new MessageChannel();
		let ready = false;
		let ended = false;
		let closing = 0;
		const remove = () => {
			clearTimeout(closing);
			port.close();
			host.remove();
			if (open === me) open = undefined;
		};
		port.onmessage = ({ data }: MessageEvent<FromFrame>) => {
			if (data.type === 'closed') return remove();
			ready = true;
			if (ended) return remove();
			// It starts as a copy of the page, in the same place
			frame.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 90, fill: 'forwards' });
		};
		const me = {
			stay,
			send: (message: ToFrame) => void (ended || port.postMessage(message)),
			end(message: ToFrame = { type: 'cancel' }) {
				if (ended) return;
				port.postMessage(message);
				ended = true;
				// A frame that did not show anything has nothing to close
				if (!ready) remove();
				// The page must come back, whatever happens in the frame
				else closing = window.setTimeout(remove, 8000);
			},
		};
		open = me;
		void flush().then(() => {
			if (ended) return;
			frame.src = chrome.runtime.getURL('scrub.html');
			frame.onload = () => {
				frame.contentWindow!.postMessage('rewind', '*', [port2]);
				port.postMessage({ type: 'start', x: mouse.x, stay } satisfies ToFrame);
			};
			document.documentElement.append(host);
			// Over the dialogs of the page
			try {
				host.popover = 'manual';
				host.showPopover();
			} catch {}
		});
	}

	const swallow = (e: Event) => {
		e.preventDefault();
		e.stopImmediatePropagation();
	};

	const listeners: [string, (e: never) => void][] = [
		['keydown', (e: KeyboardEvent) => {
			if (!e.isTrusted) return;
			const starts = e.code === KEY && e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey;
			if (!open) {
				if (!starts || e.repeat) return;
				swallow(e);
				return start(false);
			}
			swallow(e);
			if (e.key === 'Escape') open.end();
			else if (e.key === 'ArrowLeft') open.send({ type: 'jump', to: -1 });
			else if (e.key === 'ArrowRight') open.send({ type: 'jump', to: 1 });
			else if (e.key === 'Enter' && open.stay) open.end({ type: 'release' });
		}],
		['keyup', (e: KeyboardEvent) => {
			if (!open || !e.isTrusted) return;
			swallow(e);
			if (!open.stay && (e.code === KEY || e.key === 'Alt')) open.end({ type: 'release' });
		}],
		['mousemove', (e: MouseEvent) => {
			if (!e.isTrusted) return;
			mouse = { x: e.clientX, y: e.clientY };
			if (!open) return;
			swallow(e);
			open.send({ type: 'move', x: e.clientX });
		}],
		['wheel', (e: WheelEvent) => {
			if (!open || !e.isTrusted) return;
			swallow(e);
			open.send({ type: 'wheel', by: Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY });
		}],
		['click', (e: MouseEvent) => {
			if (!open || !e.isTrusted) return;
			swallow(e);
			if (open.stay) open.end({ type: 'release' });
		}],
		// The page must not see what is done over it
		...['pointerdown', 'pointerup', 'pointermove', 'mousedown', 'mouseup', 'mouseover', 'mouseout', 'pointerover', 'pointerout', 'contextmenu', 'dblclick', 'keypress', 'touchstart', 'touchmove', 'touchend'].map(
			(name): [string, (e: never) => void] => [name, (e: Event) => void (open && swallow(e))]
		),
		// The key can be let go in another window, where nothing says so
		['blur', (e: Event) => void (e.target === window && open?.end())],
		['pagehide', () => open?.end()],
	];

	return {
		start,
		listen() {
			// On the window, and before the recorder: it must not record these
			for (const [name, fn] of listeners) window.addEventListener(name, fn as EventListener, { capture: true, passive: false });
		},
		stop() {
			open?.end();
			for (const [name, fn] of listeners) window.removeEventListener(name, fn as EventListener, { capture: true });
		},
	};
}
