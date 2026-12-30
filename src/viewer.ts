/* Shows a recording. The same code runs in the extension and inside an exported HTML file */
import rrwebPlayer from 'rrweb-player';
import { getSaved } from './lib/db.ts';
import { findProblem, generateTest } from './lib/playwright.ts';
import { bugReport } from './lib/report.ts';
import { describeStep, mergeSteps } from './lib/steps.ts';
import type { Recording } from './lib/types.ts';

type Child = Node | string;
function h<K extends keyof HTMLElementTagNameMap>(
	tag: K,
	props: Partial<Omit<HTMLElementTagNameMap[K], 'style'>> = {},
	...children: Child[]
): HTMLElementTagNameMap[K] {
	const el = Object.assign(document.createElement(tag), props);
	el.append(...children);
	return el;
}

const embedded = document.getElementById('rewind-data');

async function load(): Promise<Recording> {
	if (embedded) {
		// The frame of the replay would keep a page that is still loading in that state
		if (document.readyState !== 'complete') await new Promise(done => addEventListener('load', done, { once: true }));
		return JSON.parse(embedded.textContent!);
	}
	const saved = await getSaved(new URLSearchParams(location.search).get('id') ?? '');
	if (!saved) throw new Error('This recording was deleted.');
	return saved.recording;
}

function download(name: string, type: string, text: string) {
	const a = h('a', { href: URL.createObjectURL(new Blob([text], { type })), download: name });
	a.click();
	setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

function copyButton(label: string, text: () => string) {
	const button = h('button', { textContent: label });
	button.onclick = async () => {
		try {
			await navigator.clipboard.writeText(text());
			button.textContent = 'Copied';
		} catch {
			button.textContent = 'Could not copy';
		}
		setTimeout(() => (button.textContent = label), 1500);
	};
	return button;
}

const clock = (ms: number) => {
	const s = Math.max(0, Math.floor(ms / 1000));
	return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/** One file with the recording and this viewer in it, which opens in any browser */
async function exportHtml(rec: Recording) {
	const [js, css] = await Promise.all(['viewer.js', 'viewer.css'].map(async f => (await fetch(f)).text()));
	const data = JSON.stringify(rec).replace(/</g, '\\u003c');
	const html = [
		'<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Rewind</title>',
		`<style>${css.replace(/<\/style/gi, '<\\/style')}</style></head><body><div id="app"></div>`,
		`<script type="application/json" id="rewind-data">${data}</script>`,
		`<script>${js.replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '\\x3c!--')}</script></body></html>`,
	].join('\n');
	download(`rewind-${stamp(rec)}.html`, 'text/html', html);
}

const stamp = (rec: Recording) => new Date(rec.savedAt).toISOString().slice(0, 19).replace(/[T:]/g, '-');

function show(rec: Recording) {
	const app = document.getElementById('app')!;
	const problem = findProblem(rec);
	document.title = `${problem.title} · Rewind`;

	const exportButton = h('button', { textContent: 'Export replay', className: 'primary' });
	exportButton.onclick = () => void exportHtml(rec);
	const header = h(
		'header',
		{},
		h(
			'div',
			{},
			h('h1', { textContent: problem.title, title: problem.title, className: problem.kind === 'none' ? '' : 'bad' }),
			h('p', { textContent: `${rec.url} · ${new Date(rec.savedAt).toLocaleString()}` })
		),
		copyButton('Copy bug report', () => bugReport(rec)),
		...(embedded ? [] : [exportButton])
	);

	const stage = h('div', { id: 'stage' });
	const aside = h('aside');
	app.replaceChildren(header, stage, aside);

	const size = () => ({ width: Math.max(280, stage.clientWidth - 34), height: Math.max(200, stage.clientHeight - 34 - 80) });
	const player = new rrwebPlayer({
		target: stage,
		// A hidden field is recorded as an empty box, see blockSelector in content.ts
		props: { events: rec.dom, ...size(), autoPlay: false, insertStyleRules: ['input[style*="width: 0px"] { display: none !important }'] },
	});
	addEventListener('resize', () => {
		// A Svelte component has $set, which the types of the player leave out
		(player as unknown as { $set(props: object): void }).$set(size());
		player.triggerResize();
	});
	const last = rec.dom.at(-1)!.timestamp - rec.start;
	const goto = (t: number) => player.goto(Math.min(Math.max(0, t - rec.start), last), false);
	// The page as it was when it broke, or at the end
	const broke = rec.logs.find(l => l.level === 'exception')?.t ?? rec.net.find(n => n.status >= 500)?.t;
	goto(broke ?? rec.end);

	const row = (t: number, text: string, className = '') => {
		const button = h('button', { className: `row ${className}` }, h('time', { textContent: clock(t - rec.start) }), h('span', { textContent: text }));
		button.onclick = () => goto(t);
		return button;
	};
	const listOr = (rows: Child[], empty: string) => (rows.length ? rows : [h('p', { className: 'empty', textContent: empty })]);

	const code = h('pre', { id: 'code' });
	const mock = h('input', { type: 'checkbox', checked: true, id: 'mock' });
	const write = () => (code.textContent = generateTest(rec, { mockApi: mock.checked }));
	mock.onchange = write;
	write();
	const saveTest = h('button', { textContent: 'Download' });
	saveTest.onclick = () => download(`rewind-${stamp(rec)}.spec.ts`, 'text/plain', code.textContent!);

	const steps = mergeSteps(rec.steps);
	const failed = rec.net.filter(n => n.status === 0 || n.status >= 400).length;
	const errors = rec.logs.filter(l => l.level === 'exception' || l.level === 'error').length;
	const panels: [string, Child[]][] = [
		['Test', [h('div', { className: 'tools' }, copyButton('Copy test', () => code.textContent!), saveTest, h('label', {}, mock, ' Include the API responses')), code]],
		[`Steps ${steps.length}`, listOr(steps.map(s => row(s.t, describeStep(s))), 'No clicks or typing in these two minutes.')],
		[
			errors ? `Console ${errors}!` : 'Console',
			listOr(
				rec.logs.map(l => row(l.t, l.stack || l.text, `log ${l.level === 'exception' || l.level === 'error' ? 'bad' : l.level === 'warn' ? 'warn' : ''}`)),
				'The page wrote nothing to the console.'
			),
		],
		[
			failed ? `Network ${failed}!` : 'Network',
			listOr(
				rec.net.map(n => row(n.t, `${n.status || 'failed'} ${n.method} ${n.url} (${n.ms} ms)`, `log ${n.status === 0 || n.status >= 400 ? 'bad' : ''}`)),
				'No fetch or XHR requests.'
			),
		],
	];
	const tabs = panels.map(([name], i) => {
		const tab = h('button', { textContent: name, id: `tab${i}`, role: 'tab' });
		tab.setAttribute('aria-controls', `panel${i}`);
		tab.onclick = () => select(i);
		tab.onkeydown = e => {
			const move = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
			if (move) select((i + move + tabs.length) % tabs.length);
		};
		return tab;
	});
	const views = panels.map(([, children], i) => {
		const view = h('div', { id: `panel${i}`, role: 'tabpanel' }, ...children);
		view.setAttribute('aria-labelledby', `tab${i}`);
		return view;
	});
	function select(at: number) {
		tabs.forEach((tab, i) => {
			tab.ariaSelected = String(i === at);
			tab.tabIndex = i === at ? 0 : -1;
		});
		views.forEach((view, i) => (view.hidden = i !== at));
		if (tabs.includes(document.activeElement as HTMLButtonElement)) tabs[at].focus();
	}
	aside.append(h('div', { role: 'tablist' }, ...tabs), ...views);
	select(0);
}

load().then(show, error => {
	document.getElementById('app')!.replaceChildren(h('p', { className: 'empty', textContent: error.message }));
});
