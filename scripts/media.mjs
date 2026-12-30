// npm run media: the demo GIFs and the store images, made from the real extension and real test runs.
// Uses the Mug Shop on port 4180, so `npm run demo` can stay open.
import { execFile } from 'node:child_process';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from '@playwright/test';
import sharp from 'sharp';
import { startDemo } from '../demo/server.mjs';

const root = path.resolve(import.meta.dirname, '..');
const dist = path.join(root, 'dist-test');
const store = path.join(root, 'store');
const PORT = 4180;
const GIF = { width: 1000, height: 720, bar: 56 };
const WIDE = { width: 1280, height: 680 };

const uri = buffer => `data:image/png;base64,${buffer.toString('base64')}`;
const escape = text => text.replace(/&/g, '&amp;').replace(/</g, '&lt;');

await mkdir(path.join(store, 'screenshots'), { recursive: true });
let demo = await startDemo({ port: PORT });
const context = await chromium.launchPersistentContext('', {
	channel: 'chromium',
	viewport: { width: GIF.width, height: GIF.height },
	args: [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`],
});
const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
const id = new URL(worker.url()).host;
const studio = await (await chromium.launch()).newPage();

/** Draws HTML at a size, as a PNG */
async function draw({ width, height }, html, transparent = false) {
	await studio.setViewportSize({ width, height });
	await studio.setContent(`<style>
		* { box-sizing: border-box; margin: 0; }
		body { width: ${width}px; height: ${height}px; overflow: hidden; position: relative; color: #e8eaf0; font: 16px/1.5 system-ui, sans-serif; ${transparent ? '' : 'background: #0f1115;'} }
		img { display: block; }
		.popup { position: absolute; border-radius: 12px; border: 1px solid #3a4150; box-shadow: 0 18px 50px #0009; }
		pre { font: 17px/1.65 ui-monospace, Menlo, Consolas, 'DejaVu Sans Mono', monospace; white-space: pre-wrap; }
		.dim { color: #98a1b2; } .bad { color: #ff6369; } .good { color: #4cc38a; } b { color: #ffb224; }
	</style>${html}`);
	await studio.evaluate(() => Promise.all([...document.images].map(i => i.decode())));
	return studio.screenshot({ omitBackground: transparent });
}

// ---- The recording, step by step ----
const frames = [];
let mouse = { x: 700, y: 640 };
async function frame(ms, caption, picture, { popup, inside = '', pressed = false, cursor = true } = {}) {
	const { x, y } = mouse;
	const png = await draw(
		{ width: GIF.width, height: GIF.height + GIF.bar },
		`<div style="height:${GIF.bar}px;display:flex;align-items:center;padding:0 22px;font-size:21px;font-weight:600"><span>${caption}</span></div>
		<div style="position:relative;height:${GIF.height}px;overflow:hidden">
			${picture ? `<img src="${uri(picture)}">` : ''}${inside}
			${popup ? `<img class="popup" style="top:10px;right:14px" src="${uri(popup)}">` : ''}
			${cursor ? `${pressed ? `<div style="position:absolute;left:${x - 18}px;top:${y - 18}px;width:36px;height:36px;border-radius:50%;background:#ffb22488"></div>` : ''}
			<svg style="position:absolute;left:${x}px;top:${y}px" width="22" height="28" viewBox="0 0 22 28"><path d="M1 1v21l5.500-5 4 9 4-1.800-4-8.700H18z" fill="#111" stroke="#fff" stroke-width="1.600"/></svg>` : ''}
		</div>`
	);
	frames.push({ png, ms });
}
async function moveTo(to, caption, picture, options) {
	const from = mouse;
	for (let i = 1; i <= 6; i++) {
		const t = i / 6;
		const ease = t * t * (3 - 2 * t);
		mouse = { x: Math.round(from.x + (to.x - from.x) * ease), y: Math.round(from.y + (to.y - from.y) * ease) };
		await frame(60, caption, picture, options);
	}
}
const middle = async locator => {
	const box = await locator.boundingBox();
	return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};

async function popupShot(popup) {
	await popup.setViewportSize({ width: 320, height: 200 });
	await popup.addStyleTag({ content: ':focus-visible { outline: none !important }' });
	const height = await popup.evaluate(() => Math.ceil(document.body.getBoundingClientRect().height));
	await popup.setViewportSize({ width: 320, height });
	return popup.screenshot();
}

const shop = await context.newPage();
await shop.goto(demo.url);
const popup = await context.newPage();
await popup.goto(`chrome-extension://${id}/popup.html`);
const tab = await popup.evaluate(async url => (await chrome.tabs.query({})).find(t => t.url === url).id, shop.url());
await popup.goto(`chrome-extension://${id}/popup.html?tab=${tab}`);
const turnOn = popup.getByRole('button', { name: 'Turn on for this site' });
await turnOn.waitFor();
const popupOff = await popupShot(popup);
await turnOn.click();
await popup.getByRole('button', { name: 'Turn off on this site' }).waitFor();
const popupOn = await popupShot(popup);

await shop.bringToFront();
await shop.reload();
const add = shop.getByRole('button', { name: 'Add Tea bowl' });
await add.waitFor();
const buying = 'You use your app, with Rewind on.';
let now = await shop.screenshot();
await frame(900, buying, now);
await moveTo(await middle(add), buying, now);
await add.click();
now = await shop.screenshot();
await frame(200, buying, now, { pressed: true });
await frame(500, buying, now);
const coupon = shop.getByLabel('Coupon');
await moveTo(await middle(coupon), buying, now);
await coupon.click();
for (const letter of 'SUMMER') {
	await coupon.press(letter);
	await frame(110, buying, await shop.screenshot({ caret: 'initial' }));
}
const apply = shop.getByRole('button', { name: 'Apply coupon' });
now = await shop.screenshot();
await moveTo(await middle(apply), buying, now);
const crash = shop.waitForEvent('pageerror');
await apply.click();
await crash;
now = await shop.screenshot();
await frame(250, buying, now, { pressed: true });
const broken = '<span><span class="bad">Nothing happens.</span> The coupon button is broken.</span>';
await frame(1900, broken, now);

const saving = 'Open Rewind and save the last 2 minutes.';
await frame(700, saving, now, { popup: popupOn });
const save = popup.getByRole('button', { name: 'Save the last 2 minutes' });
const at = await middle(save);
await moveTo({ x: GIF.width - 14 - 321 + at.x, y: 11 + at.y }, saving, now, { popup: popupOn });
await frame(250, saving, now, { popup: popupOn, pressed: true });
const [viewer] = await Promise.all([context.waitForEvent('page'), save.click()]);
await viewer.waitForSelector('#code');
await viewer.setViewportSize({ width: GIF.width, height: GIF.height });
await viewer.waitForTimeout(500);
const written = 'You get a replay, and a <b>Playwright test</b> for the bug.';
await frame(2200, written, await viewer.screenshot(), { cursor: false });
/** How far the panel has to scroll to show the steps of the test */
const showSteps = () =>
	viewer.evaluate(() => {
		const text = document.querySelector('#code').firstChild;
		const range = document.createRange();
		range.setStart(text, text.data.indexOf('await page.goto'));
		range.setEnd(text, text.data.length);
		const panel = document.querySelector('#panel0');
		return panel.scrollTop + range.getBoundingClientRect().top - panel.getBoundingClientRect().top - 70;
	});
const scroll = await showSteps();
for (let i = 1; i <= 8; i++) {
	const t = i / 8;
	await viewer.evaluate(y => (document.querySelector('#panel0').scrollTop = y), scroll * t * t * (3 - 2 * t));
	await frame(i === 8 ? 3200 : 70, written, await viewer.screenshot(), { cursor: false });
}

// ---- The test, run for real on the broken shop and on the fixed one ----
const code = await viewer.locator('#code').textContent();
async function run() {
	const dir = path.join(root, 'test-results/media');
	await rm(dir, { recursive: true, force: true });
	await mkdir(dir, { recursive: true });
	await writeFile(path.join(dir, 'bug.spec.ts'), code);
	await writeFile(path.join(dir, 'playwright.config.ts'), `export default { reporter: 'list', outputDir: './out' };`);
	const output = await new Promise(resolve =>
		execFile(process.execPath, [path.join(root, 'node_modules/@playwright/test/cli.js'), 'test', '-c', dir], { cwd: dir }, (_, out, err) => resolve(out + err))
	);
	return output.replace(/\x1b\[[\d;]*[A-Za-z]/g, '').split('\n');
}
const failed = await run();
await demo.close();
demo = await startDemo({ port: PORT, fixed: true });
const passed = await run();
await demo.close();
// The lines that say what happened, as Playwright printed them
const pick = (lines, ...patterns) =>
	patterns.map(pattern => {
		const line = lines.find(l => pattern.test(l));
		if (!line) throw new Error(`${pattern} is not in:\n${lines.join('\n')}`);
		return escape(line.trimEnd());
	});
const [fail, error, plus, oneFailed] = pick(failed, /^\s+✘/, /Error: expect/, /^\s+\+\s+"/, /^\s+1 failed/);
const [pass, onePassed] = pick(passed, /^\s+✓/, /^\s+1 passed/);
const command = '<span class="dim">$</span> npx playwright test bug.spec.ts\n';
const red = `<span class="dim"># the shop with the bug</span>\n${command}<span class="bad">${fail}</span>\n\n${error}\n<span class="bad">${plus}</span>\n\n<span class="bad">${oneFailed}</span>`;
const green = `\n\n\n<span class="dim"># the shop with the bug fixed</span>\n${command}<span class="good">${pass}</span>\n\n<span class="good">${onePassed}</span>`;
const terminal = (text, padding, size = 17) => `<pre style="padding:${padding};font-size:${size}px">${text}</pre>`;
const runs = 'It <span class="bad">&nbsp;fails on the bug&nbsp;</span> and <span class="good">&nbsp;passes on the fix.</span>';
await frame(2600, runs, null, { inside: terminal(red, '40px 36px'), cursor: false });
await frame(4200, runs, null, { inside: terminal(red + green, '40px 36px'), cursor: false });

await sharp(frames.map(f => f.png), { join: { animated: true } })
	.gif({ delay: frames.map(f => f.ms), loop: 0, effort: 10, colours: 128, dither: 0 })
	.toFile(path.join(root, 'docs/demo.gif'));

// ---- Time Scrub, as it runs ----
demo = await startDemo({ port: PORT });
const wait = ms => new Promise(done => setTimeout(done, ms));
/** A page of its own, used as a person would, so that the mouse leaves a trail */
async function breakAgain(size) {
	const page = await context.newPage();
	await page.setViewportSize(size);
	await page.goto(demo.url);
	await page.getByRole('button', { name: 'Add Tea bowl' }).waitFor();
	let hand = { x: 120, y: 60 };
	const glide = async (x, y, ms) => {
		const from = hand;
		const began = performance.now();
		for (let k = 0; k < 1; ) {
			k = Math.min(1, (performance.now() - began) / ms);
			const ease = k * k * (3 - 2 * k);
			// A hand does not move in a straight line
			const bend = Math.sin(k * Math.PI) * Math.min(60, Math.abs(x - from.x) / 5);
			hand = { x: from.x + (x - from.x) * ease, y: from.y + (y - from.y) * ease - bend };
			await page.mouse.move(hand.x, hand.y);
			await wait(12);
		}
	};
	const press = async locator => {
		const { x, y } = await middle(locator);
		await glide(x, y, 480);
		await page.mouse.down();
		await page.mouse.up();
		await wait(160);
	};
	await press(page.getByRole('button', { name: 'Add Tea bowl' }));
	await press(page.getByRole('button', { name: 'Add Travel cup' }));
	await press(page.getByRole('button', { name: 'Add Morning mug' }));
	await press(page.getByLabel('Coupon'));
	for (const letter of 'SUMMER') {
		await page.keyboard.press(letter);
		await wait(130);
	}
	await press(page.getByRole('button', { name: 'Apply coupon' }));
	await wait(700);
	return { page, glide };
}
const holdKeys = async page => {
	await page.keyboard.down('Alt');
	await page.keyboard.down('KeyT');
};
const letKeysGo = async page => {
	await page.keyboard.up('KeyT');
	await page.keyboard.up('Alt');
};

const { page: actor, glide } = await breakAgain({ width: GIF.width, height: GIF.height });
const film = [];
let filming = '';
const cdp = await context.newCDPSession(actor);
cdp.on('Page.screencastFrame', ({ data, sessionId }) => {
	film.push({ at: performance.now(), caption: filming, png: Buffer.from(data, 'base64') });
	void cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
});
filming = 'The coupon button is broken. What happened?';
await cdp.send('Page.startScreencast', { format: 'png' });
await glide(940, 330, 500);
await wait(700);
filming = 'Hold <b>Alt+T</b> and move the mouse. The page runs backwards.';
await holdKeys(actor);
await wait(700);
await glide(90, 330, 5200);
await wait(250);
filming = 'Stop on the <span class="bad">red spark</span>: that is the bug.';
await actor.keyboard.press('ArrowRight');
await wait(1700);
filming = 'Let go, and its <b>failing test</b> flies out.';
const opened = context.waitForEvent('page');
await letKeysGo(actor);
const caught = await opened;
await cdp.detach();
await caught.waitForSelector('#code');
await caught.setViewportSize({ width: GIF.width, height: GIF.height });
await wait(400);
film.push({ at: film.at(-1).at + 700, caption: filming, png: await caught.screenshot() });
// Fourteen pictures a second are enough
for (let i = 1; i < film.length - 1; ) film[i].at - film[i - 1].at < 70 ? film.splice(i, 1) : i++;

const { page: poser, glide: pose } = await breakAgain(WIDE);
await pose(1200, 330, 300);
await holdKeys(poser);
await wait(600);
await poser.keyboard.press('ArrowLeft');
await wait(260);
const scrubbed = await poser.screenshot();
await poser.keyboard.press('Escape');
await letKeysGo(poser);
await demo.close();

const strips = new Map();
for (const { caption } of film) {
	if (!strips.has(caption)) strips.set(caption, await draw({ width: GIF.width, height: GIF.bar }, `<div style="height:100%;display:flex;align-items:center;padding:0 22px;font-size:21px;font-weight:600"><span>${caption}</span></div>`));
}
const reel = await Promise.all(
	film.map(async ({ caption, png }) => {
		const whole = await sharp(await sharp(png).resize(GIF.width, GIF.height).png().toBuffer()).extend({ top: GIF.bar }).composite([{ input: strips.get(caption), top: 0, left: 0 }]).png().toBuffer();
		return sharp(whole).resize(780).png().toBuffer();
	})
);
await sharp(reel, { join: { animated: true } })
	.gif({ delay: film.map((f, i) => (film[i + 1] ? Math.max(20, Math.round(film[i + 1].at - f.at)) : 2600)), loop: 0, effort: 7, colours: 96, dither: 0.3, interFrameMaxError: 8 })
	.toFile(path.join(root, 'docs/time-scrub.gif'));

// ---- Store images ----
async function screenshot(name, title, below, picture, extra = '') {
	const png = await draw(
		{ width: 1280, height: 800 },
		`<div style="height:120px;padding:0 40px;display:flex;flex-direction:column;justify-content:center;border-bottom:1px solid #272c36">
			<div style="font-size:38px;font-weight:700;line-height:1.200">${title}</div><div class="dim" style="font-size:20px">${below}</div></div>
		<div style="position:relative;height:680px;overflow:hidden">${picture ? `<img src="${uri(picture)}">` : ''}${extra}</div>`
	);
	// Without an alpha channel
	await sharp(png).flatten({ background: '#0f1115' }).png().toFile(path.join(store, 'screenshots', `${name}.png`));
}
await viewer.setViewportSize(WIDE);
await viewer.waitForTimeout(400);
await viewer.evaluate(y => (document.querySelector('#panel0').scrollTop = y), await showSteps());
await screenshot('1-time-scrub', 'Hold Alt+T. The page runs backwards.', 'Move the mouse to go back in time. Let go on a red spark to get the failing test of that bug.', scrubbed);
await screenshot('2-test', 'The bug already happened. Get the failing test.', 'A replay of the last two minutes, and a Playwright test that fails because of the bug.', await viewer.screenshot());
await screenshot('3-red-green', 'Fails on the bug. Passes on the fix.', 'The recorded API responses are in the test, so it can run without your backend.', null, terminal(red + green, '32px 40px', 21));
await shop.setViewportSize(WIDE);
await shop.evaluate(() => (document.body.style.margin = '6px auto'));
now = await shop.screenshot();
const over = png => `<img class="popup" style="top:14px;right:24px;zoom:1.250" src="${uri(png)}">`;
await screenshot('4-save', 'Something broke? Save it in one click.', 'Or press Alt+Shift+R. No need to reproduce the bug.', now, over(popupOn));
await screenshot('5-private', 'Off until you turn it on, site by site.', 'No account and no server. Recordings stay on your computer.', now, over(popupOff));

const glyph = '<path d="M64 38v52L30 64zM98 38v52L64 64z" fill="#1b1300"/>';
const icon = size => `<svg width="${size}" height="${size}" viewBox="16 16 96 96"><rect x="16" y="16" width="96" height="96" rx="20" fill="#ffb224"/>${glyph}</svg>`;
// 96 px of picture with 16 px of room around it, as the store asks
await writeFile(path.join(root, 'src/icons/128.png'), await draw({ width: 128, height: 128 }, `<div style="padding:16px">${icon(96)}</div>`, true));
/** A timeline that runs back from the bug */
const promo = async (name, width, height, size) => {
	const ticks = Array.from({ length: 41 }, (_, i) => {
		const x = (width * (i + 0.5)) / 41;
		const near = Math.max(0, 1 - Math.abs(i - 33) / 14);
		const tall = height * (0.05 + 0.13 * near);
		const color = i === 33 ? '#ff6369' : i < 33 ? '#ffb224' : '#3a4150';
		return `<rect x="${x - width / 260}" y="${height * 0.8 - tall / 2}" width="${width / 130}" height="${tall}" rx="${width / 260}" fill="${color}" opacity="${i <= 33 ? 0.25 + 0.75 * near : 1}"/>`;
	}).join('');
	const png = await draw(
		{ width, height },
		`<svg style="position:absolute;inset:0" width="${width}" height="${height}">${ticks}</svg>
		<div style="position:absolute;inset:0 0 34%;display:flex;align-items:center;justify-content:center;gap:${size * 0.3}px">${icon(size)}<span style="font-size:${size * 0.72}px;font-weight:750;letter-spacing:-.02em">Rewind</span></div>`
	);
	await sharp(png).flatten({ background: '#0f1115' }).png().toFile(path.join(store, `${name}.png`));
};
await promo('promo-small-440x280', 440, 280, 88);
await promo('promo-marquee-1400x560', 1400, 560, 190);

await context.close();
await studio.context().browser().close();
for (const name of ['demo', 'time-scrub']) {
	const { size, pages, delay } = await sharp(await readFile(path.join(root, `docs/${name}.gif`)), { animated: true }).metadata();
	console.log(`docs/${name}.gif: ${pages} frames, ${(delay.reduce((a, b) => a + b, 0) / 1000).toFixed(1)} s, ${(size / 1024).toFixed(0)} KB`);
}
