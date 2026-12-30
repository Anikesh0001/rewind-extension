import { execFile } from 'node:child_process';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { build } from 'esbuild';
import { type BrowserContext, type Page, chromium, expect, test as base } from '@playwright/test';
import { startDemo } from '../../demo/server.mjs';

const root = path.resolve(import.meta.dirname, '../..');
const dist = path.join(root, 'dist-test');
const PORT = 4199;

type Demo = Awaited<ReturnType<typeof startDemo>>;
const test = base.extend<{ demo: Demo; context: BrowserContext; id: string }>({
	demo: async ({}, use) => {
		const demo = await startDemo({ port: PORT });
		await use(demo);
		await demo.close();
	},
	context: async ({}, use) => {
		const context = await chromium.launchPersistentContext('', {
			channel: 'chromium',
			viewport: { width: 1280, height: 800 },
			args: [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`],
		});
		await use(context);
		await context.close();
	},
	id: async ({ context }, use) => {
		const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
		await use(new URL(worker.url()).host);
	},
});

/** The popup as a page, which says which tab it is about */
async function popupFor(context: BrowserContext, id: string, page: Page) {
	const popup = await context.newPage();
	await popup.goto(`chrome-extension://${id}/popup.html`);
	const tab = await popup.evaluate(async url => (await chrome.tabs.query({})).find(t => t.url === url)!.id, page.url());
	await popup.goto(`chrome-extension://${id}/popup.html?tab=${tab}`);
	return popup;
}

async function turnOn(context: BrowserContext, id: string, page: Page) {
	const popup = await popupFor(context, id, page);
	await popup.getByRole('button', { name: 'Turn on for this site' }).click();
	await expect(popup.getByRole('button', { name: 'Turn off on this site' })).toBeVisible();
	return popup;
}

async function save(context: BrowserContext, popup: Page) {
	const [viewer] = await Promise.all([context.waitForEvent('page'), popup.getByRole('button', { name: 'Save the last 2 minutes' }).click()]);
	await viewer.waitForSelector('#code');
	return viewer;
}

const stored = (viewer: Page) =>
	viewer.evaluate(
		() =>
			new Promise<any>((resolve, reject) => {
				const open = indexedDB.open('rewind');
				open.onerror = () => reject(open.error);
				open.onsuccess = () => {
					const all = open.result.transaction('saved').objectStore('saved').getAll();
					all.onsuccess = () => resolve(all.result.at(-1).recording);
				};
			})
	);

/** Runs a generated test in its own Playwright, as a user would */
async function runGenerated(name: string, code: string): Promise<{ ok: boolean; output: string }> {
	const dir = path.join(root, 'test-results', `generated-${name}`);
	await rm(dir, { recursive: true, force: true });
	await mkdir(dir, { recursive: true });
	await writeFile(path.join(dir, 'bug.spec.ts'), code);
	await writeFile(path.join(dir, 'playwright.config.ts'), `export default { timeout: 15000, reporter: 'line', outputDir: './out' };`);
	const env = { ...process.env };
	for (const key of Object.keys(env)) if (/^(TEST_|PLAYWRIGHT_TEST|PW_)/.test(key)) delete env[key];
	return new Promise(resolve =>
		execFile(process.execPath, [path.join(root, 'node_modules/@playwright/test/cli.js'), 'test', '-c', dir], { cwd: dir, env }, (error, stdout, stderr) =>
			resolve({ ok: !error, output: stdout + stderr })
		)
	);
}

async function breakTheShop(page: Page) {
	await page.getByRole('button', { name: 'Add Tea bowl' }).click();
	await page.getByLabel('Coupon').pressSequentially('SUMMER');
	await page.getByLabel('Member password').pressSequentially('hunter2-secret');
	await page.getByLabel('Gift wrap').check();
	// selectOption() would send events that are not from a user, which Rewind leaves out
	await page.getByLabel('Shipping').focus();
	await page.keyboard.press('ArrowDown');
	const crash = page.waitForEvent('pageerror');
	await page.getByRole('button', { name: 'Apply coupon' }).click();
	await crash;
}

test('a bug becomes a test that fails, and passes when the bug is fixed', async ({ context, id, demo }) => {
	const page = await context.newPage();
	await page.goto(demo.url);
	const popup = await turnOn(context, id, page);
	await page.bringToFront();
	await page.reload();
	await breakTheShop(page);
	const viewer = await save(context, popup);

	await expect(viewer.getByRole('heading', { name: /Cannot read properties of null/ })).toBeVisible();
	const code = (await viewer.locator('#code').textContent())!;
	for (const line of [
		`getByRole('button', { name: 'Add Tea bowl', exact: true }).click()`,
		`.fill('SUMMER')`,
		`.fill(process.env.REWIND_PASSWORD ?? 'secret')`,
		`.check()`,
		`.selectOption(['fast'])`,
		`getByRole('button', { name: 'Apply coupon', exact: true }).click()`,
	]) expect(code).toContain(line);
	expect(code).not.toContain('reload');

	const calls = demo.state.apiCalls;
	const buggy = await runGenerated('buggy', code);
	expect(buggy.ok, buggy.output).toBe(false);
	expect(buggy.output).toContain('1 failed');
	expect(buggy.output).toContain('Cannot read properties of null');
	expect(demo.state.apiCalls, 'the API answers come from the recording').toBe(calls);

	await demo.close();
	const fixed = await startDemo({ port: PORT, fixed: true });
	try {
		const result = await runGenerated('fixed', code);
		expect(result.ok, result.output).toBe(true);
	} finally {
		await fixed.close();
	}
});

test('no secret is stored', async ({ context, id, demo }) => {
	const page = await context.newPage();
	await page.goto(demo.url);
	const popup = await turnOn(context, id, page);
	await page.bringToFront();
	await page.reload();
	await breakTheShop(page);
	// "Show password" does not make it less secret
	await page.getByLabel('Member password').evaluate((el: HTMLInputElement) => (el.type = 'text'));
	await page.getByLabel('Member password').pressSequentially('-more');
	await page.evaluate(() => console.log('login', { password: 'in-console-1' }, 'Bearer abcdef123456'));
	await page.goto(demo.url + '?token=in-url-123');
	const viewer = await save(context, popup);
	const text = JSON.stringify(await stored(viewer));
	expect(text).toContain('SUMMER');
	for (const secret of ['hunter2', '-more', 'csrf-value-12345', 'server-secret-98765', 'in-console-1', 'abcdef123456', 'in-url-123'])
		expect(text.includes(secret), secret).toBe(false);
});

test('off means off', async ({ context, id, demo }) => {
	const page = await context.newPage();
	await page.goto(demo.url);
	expect(await page.evaluate(() => /native code/.test(String(fetch)))).toBe(true);
	const popup = await turnOn(context, id, page);
	await popup.getByRole('button', { name: 'Turn off on this site' }).click();
	await expect(popup.getByRole('button', { name: 'Turn on for this site' })).toBeVisible();
	await page.bringToFront();
	await page.getByRole('button', { name: 'Add Tea bowl' }).click();
	await page.waitForTimeout(1500);
	const batches = await popup.evaluate(
		() =>
			new Promise(resolve => {
				const open = indexedDB.open('rewind');
				open.onsuccess = () => (open.result.transaction('batches').objectStore('batches').count().onsuccess = e => resolve((e.target as IDBRequest).result));
			})
	);
	expect(batches).toBe(0);
	await page.reload();
	expect(await page.evaluate(() => /native code/.test(String(fetch)))).toBe(true);
});

test('the exported file replays on its own', async ({ context, id, demo }, info) => {
	const page = await context.newPage();
	await page.goto(demo.url);
	const popup = await turnOn(context, id, page);
	await page.bringToFront();
	await breakTheShop(page);
	const viewer = await save(context, popup);
	const [download] = await Promise.all([viewer.waitForEvent('download'), viewer.getByRole('button', { name: 'Export replay' }).click()]);
	const file = info.outputPath('replay.html');
	await download.saveAs(file);
	expect((await readFile(file, 'utf8')).length).toBeGreaterThan(100_000);

	const alone = await context.newPage();
	const errors: string[] = [];
	alone.on('pageerror', e => errors.push(e.message));
	await alone.goto('file://' + file);
	const replay = alone.frameLocator('.replayer-wrapper iframe');
	await expect(replay.getByRole('heading', { name: 'Tea bowl' })).toBeVisible();
	await expect(replay.getByTestId('total')).toHaveText('$18.00');
	await alone.getByRole('tab', { name: /Steps/ }).click();
	await expect(alone.getByRole('button', { name: /Type "SUMMER"/ })).toBeVisible();
	await expect(alone.getByRole('button', { name: 'Export replay' })).toHaveCount(0);
	expect(errors).toEqual([]);
});

/** Holds the keys of Time Scrub, and gives the frame with the past */
async function goBack(page: Page) {
	await page.mouse.move(1100, 300);
	await page.keyboard.down('Alt');
	await page.keyboard.down('KeyT');
	await expect.poll(() => page.frames().some(f => f.url().endsWith('/scrub.html'))).toBe(true);
	const frame = page.frames().find(f => f.url().endsWith('/scrub.html'))!;
	await expect(frame.locator('#when')).toHaveText('now');
	return { frame, then: frame.frameLocator('.seen iframe') };
}
async function letGo(page: Page) {
	await page.keyboard.up('KeyT');
	await page.keyboard.up('Alt');
}
const overlay = (page: Page) => page.locator('html > .rr-block');

test('time scrub: the page runs backwards, and a spark becomes a test', async ({ context, id, demo }) => {
	const page = await context.newPage();
	await page.goto(demo.url);
	await turnOn(context, id, page);
	await page.bringToFront();
	await page.reload();
	await breakTheShop(page);
	await page.getByLabel('Coupon').focus();

	const { frame, then } = await goBack(page);
	await expect(then.getByLabel('Coupon')).toHaveValue('SUMMER');
	await expect(then.getByLabel('Member password')).toHaveValue('•'.repeat(8));
	await page.mouse.move(24, 300, { steps: 10 });
	await expect(then.getByLabel('Coupon')).toHaveValue('');
	await expect(then.getByTestId('total')).toHaveText('$0.00');
	// The page itself did not change, and did not get the keys
	await expect(page.getByTestId('total')).toHaveText('$18.00');
	await expect(page.getByLabel('Coupon')).toHaveValue('SUMMER');

	// Letting go where nothing broke goes back to now
	await letGo(page);
	await expect(overlay(page)).toHaveCount(0);
	expect(context.pages().some(p => p.url().includes('viewer.html'))).toBe(false);
	await page.getByRole('button', { name: 'Add Tea bowl' }).click();
	await expect(page.getByTestId('total')).toHaveText('$36.00');

	const again = await goBack(page);
	await page.keyboard.press('ArrowLeft');
	await expect(again.frame.locator('#step')).toHaveText(/Cannot read properties of null/);
	const opens = context.waitForEvent('page');
	await letGo(page);
	const viewer = await opens;
	await expect(viewer.getByRole('heading', { name: /Cannot read properties of null/ })).toBeVisible();
	const code = (await viewer.locator('#code').textContent())!;
	expect(code.match(/Add Tea bowl/g), 'the click after the problem is not in the test').toHaveLength(1);
	expect(JSON.stringify(await stored(viewer))).not.toContain('scrub.html');
	await page.bringToFront();
	await expect(overlay(page)).toHaveCount(0);
});

test('time scrub on a page with strict rules and an open dialog', async ({ context, id, demo }) => {
	const url = demo.url + 'strict';
	await context.route(url, route =>
		route.fulfill({
			contentType: 'text/html',
			headers: { 'content-security-policy': `default-src 'none'; style-src 'sha256-none'`, 'cross-origin-opener-policy': 'same-origin' },
			body: '<!doctype html><title>Strict</title><h1>Strict</h1><dialog><input aria-label="Name"></dialog>',
		})
	);
	const page = await context.newPage();
	await page.goto(url);
	const popup = await turnOn(context, id, page);
	await page.bringToFront();
	await page.reload();
	await page.waitForTimeout(300);
	await page.evaluate(() => document.querySelector('dialog')!.showModal());
	await page.getByLabel('Name').pressSequentially('Ana', { delay: 60 });
	const { then } = await goBack(page);
	await expect(then.getByLabel('Name')).toHaveValue('Ana');
	await page.mouse.move(24, 300, { steps: 10 });
	await expect(then.getByLabel('Name')).toBeHidden();
	await page.keyboard.press('Escape');
	await expect(overlay(page)).toHaveCount(0);
	await letGo(page);
	// Escape was for Rewind, and not for the dialog
	await expect(page.getByLabel('Name')).toHaveValue('Ana');
	await expect(page.getByLabel('Name')).toBeVisible();

	// From the popup it stays open without a key, until a click
	await popup.getByRole('button', { name: 'Go back in time' }).click();
	await page.bringToFront();
	await expect(overlay(page)).toHaveCount(1);
	await page.waitForTimeout(500);
	await page.mouse.click(700, 300);
	await expect(overlay(page)).toHaveCount(0);
});

test('a site cannot tell that Rewind is installed', async ({ context, id, demo }) => {
	const page = await context.newPage();
	await page.goto(demo.url);
	const found = await page.evaluate(url => fetch(url).then(() => true, () => false), `chrome-extension://${id}/scrub.html`);
	expect(found).toBe(false);
});

test('the past is the same as a page that is built from nothing', async ({ page }) => {
	const { outputFiles } = await build({ entryPoints: [path.join(root, 'tests/e2e/past.page.ts')], bundle: true, write: false, format: 'iife', target: 'chrome130' });
	await page.goto('about:blank');
	await page.addScriptTag({ content: outputFiles[0].text });
	for (const seed of [1, 2, 3, 4]) {
		const result = await page.evaluate(n => (window as any).compare(n, 350), seed);
		expect(result.snapshots, 'more than one part').toBeGreaterThan(1);
		expect(result.wrong, `seed ${seed}, ${result.events} events`).toEqual([]);
	}
});
