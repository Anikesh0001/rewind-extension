import assert from 'node:assert/strict';
import { stripTypeScriptTypes } from 'node:module';
import { test } from 'node:test';
import { format } from '../../src/lib/format.ts';
import { generateTest, locatorCode } from '../../src/lib/playwright.ts';
import { REDACTED, isSecretName, redactAttribute, redactBody, redactText, redactUrl } from '../../src/lib/redact.ts';
import { bugReport } from '../../src/lib/report.ts';
import { createWarp, findSparks, mouseToUnit } from '../../src/lib/scrub.ts';
import { mergeSteps } from '../../src/lib/steps.ts';
import { KEEP_MS, buildRecording, cutAt } from '../../src/lib/trim.ts';
import type { Entry, Locator, NetEntry, Recording, Step } from '../../src/lib/types.ts';

const button: Locator = { by: 'role', role: 'button', value: 'Pay' };
const field: Locator = { by: 'label', value: 'Name' };
const recording = (over: Partial<Recording> = {}): Recording => ({
	version: 1, savedAt: 0, title: 'Shop', url: 'https://shop.test/', userAgent: 'UA',
	viewport: { width: 800, height: 600 }, start: 0, end: 10, dom: [], logs: [], net: [],
	steps: [{ kind: 'load', t: 0, url: 'https://shop.test/', how: 'navigate' }],
	...over,
});
const net = (over: Partial<NetEntry> = {}): NetEntry => ({
	t: 1, ms: 1, method: 'GET', url: 'https://shop.test/api', status: 200, contentType: 'application/json', body: '{"a":1}', ...over,
});
/** The generated code has to be valid TypeScript. Throws when it is not */
const parses = (code: string) => assert.ok(stripTypeScriptTypes(code));

test('secret names', () => {
	for (const name of ['password', 'user_password', 'accessToken', 'api_key', 'X-Api-Key', 'cvv', 'cardNumber', 'otp', 'sessionId', 'client_secret', 'csrf', 'one-time-code'])
		assert.ok(isSecretName(name), name);
	for (const name of ['name', 'email', 'coupon', 'title', 'position', 'compass', 'author', 'pinned', 'shipping']) assert.ok(!isSecretName(name), name);
});

test('redacts URLs, text and JSON', () => {
	assert.equal(redactUrl('https://u:p@a.test/x?token=abc&q=1'), 'https://a.test/x?token=redacted&q=1');
	assert.equal(redactUrl('https://a.test/#access_token=abc&x=1'), 'https://a.test/');
	assert.equal(redactUrl('https://a.test/#/route'), 'https://a.test/#/route');
	assert.equal(redactText('Authorization: Bearer abcdefgh12345'), `Authorization: Bearer ${REDACTED}`);
	assert.ok(!redactText('jwt eyJhbGciOi.eyJzdWIiOi.abc-DEF').includes('eyJ'));
	assert.equal(redactBody('{"user":{"token":"abc","name":"Ana"},"list":[{"pin":1234}]}'),
		`{"user":{"token":"${REDACTED}","name":"Ana"},"list":[{"pin":"${REDACTED}"}]}`);
	const same = '{ "name": "Ana" }';
	assert.equal(redactBody(same), same);
});

test('formats console arguments without calling getters', () => {
	let called = false;
	const value = { a: [1, 'x'], password: 'p', get b() { called = true; return 1; } };
	assert.equal(format(value), `{a: [1, "x"], password: ${REDACTED}, b: …}`);
	assert.equal(called, false);
	const loop: Record<string, unknown> = {};
	loop.loop = loop;
	assert.equal(format(loop), '{loop: {loop: {loop: {…}}}}');
});

test('typing in one field is one step', () => {
	const fill = (t: number, value: string, target = field): Step => ({ kind: 'fill', t, target, value });
	const other: Locator = { by: 'label', value: 'City' };
	assert.deepEqual(mergeSteps([fill(3, 'ab'), fill(1, 'a'), fill(4, 'x', other), fill(5, 'abc')]),
		[fill(1, 'ab'), fill(4, 'x', other), fill(5, 'abc')]);
});

test('a load right after the recording was turned on is the start', () => {
	const load = (t: number, how: 'already-open' | 'reload'): Step => ({ kind: 'load', t, url: 'https://a.test/', how });
	assert.deepEqual(mergeSteps([load(1, 'already-open'), load(2, 'reload')]), [{ ...load(2, 'reload'), how: 'navigate' }]);
});

test('text of the page cannot break out of the generated code', () => {
	const evil = `'); process.exit(1); //\\ \n \u2028 \${1} "x"`;
	const code = generateTest(recording({
		title: evil,
		logs: [{ t: 5, level: 'exception', text: evil }],
		steps: [{ kind: 'load', t: 0, url: 'https://a.test/', how: 'navigate' }, { kind: 'click', t: 1, target: { by: 'text', value: evil } }],
		net: [net({ body: JSON.stringify({ evil }), contentType: evil })],
	}), { mockApi: true });
	parses(code);
	const literal = /getByText\((.*), \{ exact: true \}\)/.exec(locatorCode({ by: 'text', value: evil }))![1];
	assert.equal(new Function(`return ${literal}`)(), evil);
});

test('a page error is what the test checks', () => {
	const code = generateTest(recording({ logs: [{ t: 5, level: 'exception', text: 'boom' }], net: [net({ status: 500 })] }), { mockApi: true });
	parses(code);
	assert.match(code, /test\('boom'/);
	assert.match(code, /expect\(errors\)\.toEqual\(\[\]\)/);
	assert.match(code, /status: 500/);
});

test('a failing server is asked again, and other answers are recorded ones', () => {
	const code = generateTest(recording({ net: [net(), net({ url: 'https://shop.test/pay', method: 'POST', status: 503 })] }), { mockApi: true });
	parses(code);
	assert.match(code, /test\('POST \/pay gives 503'/);
	assert.doesNotMatch(code, /status: 503/);
	assert.match(code, /status: 200/);
	assert.match(code, /expect\(failed\)\.toEqual\(\[\]\)/);
});

test('without a problem the test says what to add, and mocks can be left out', () => {
	const code = generateTest(recording({ net: [net()] }), { mockApi: false });
	parses(code);
	assert.match(code, /No error was recorded/);
	assert.doesNotMatch(code, /recorded = /);
});

test('page loads: a result of a click, a reload, and a new address', () => {
	const load = (t: number, how: 'navigate' | 'reload', path: string): Step => ({ kind: 'load', t, how, url: `https://a.test/${path}` });
	const code = generateTest(recording({
		steps: [load(0, 'navigate', ''), { kind: 'click', t: 10, target: button }, load(500, 'navigate', 'b'), load(600, 'reload', 'b'), load(90_000, 'navigate', 'c')],
	}), { mockApi: true });
	const lines = code.split('\n').filter(l => /goto|waitForURL|reload|click/.test(l)).map(l => l.trim());
	assert.deepEqual(lines, [
		`await page.goto('https://a.test/');`,
		`await page.getByRole('button', { name: 'Pay', exact: true }).click();`,
		`await page.waitForURL('https://a.test/b');`,
		'await page.reload();',
		`await page.goto('https://a.test/c');`,
	]);
});

test('a secret is read from the environment', () => {
	const code = generateTest(recording({ steps: [{ kind: 'fill', t: 1, target: field, value: '', secret: 'REWIND_PASSWORD' }] }), { mockApi: true });
	parses(code);
	assert.match(code, /fill\(process\.env\.REWIND_PASSWORD \?\? 'secret'\)/);
});

test('the bug report', () => {
	const text = bugReport(recording({ logs: [{ t: 5, level: 'exception', text: 'boom', stack: 'Error: boom\n```\nat x' }], net: [net({ status: 0 })] }));
	assert.match(text, /^# boom/);
	assert.match(text, /1\. Open https:\/\/shop\.test\//);
	assert.match(text, /\n````\nError: boom\n```\nat x\n````\n/);
	assert.match(text, /- no response GET/);
});

test('keeps two minutes, from a snapshot on', () => {
	const now = 1_000_000;
	const info = { now, title: '', url: '', userAgent: '' };
	const dom = (ago: number, type: number): Entry => ({ type: 'dom', t: now - ago, data: { type, timestamp: now - ago, data: { width: 5, height: 6, href: '' } } as never });
	const log = (ago: number, text: string): Entry => ({ type: 'log', t: now - ago, data: { t: now - ago, level: 'info', text } });
	const old = KEEP_MS + 50_000;
	const rec = buildRecording([
		dom(old, 4), dom(old, 2), log(old - 1, 'too old'),
		dom(KEEP_MS + 9000, 4), dom(KEEP_MS + 9000, 2), log(KEEP_MS + 1, 'kept'),
		dom(50_000, 4), dom(50_000, 2), dom(1000, 3), log(10, 'new'),
	], info)!;
	assert.equal(rec.start, now - KEEP_MS - 9000);
	assert.equal(rec.dom[0].type, 4);
	assert.deepEqual(rec.logs.map(l => l.text), ['kept', 'new']);
	assert.deepEqual(rec.viewport, { width: 5, height: 6 });
	assert.equal(buildRecording([log(1, 'x')], info), undefined);
});

test('the timeline squeezes pauses', () => {
	const warp = createWarp([100, 200, 60_200, 60_300], 0, 60_400);
	assert.equal(warp.toTime(0), 0);
	assert.equal(warp.toTime(1), 60_400);
	// A minute of nothing takes most of a second, and not most of the timeline
	assert.ok(warp.toUnit(200) > 0.1 && warp.toUnit(60_200) < 0.9);
	for (const t of [50, 150, 30_000, 60_250]) assert.ok(Math.abs(warp.toTime(warp.toUnit(t)) - t) < 0.01, String(t));
	const still = createWarp([], 5, 5);
	assert.equal(still.toTime(0.5), 5);
	assert.equal(still.toUnit(5), 0);
});

test('the mouse goes back in time towards the side with more room', () => {
	assert.equal(mouseToUnit(800, 800, 1000), 1);
	assert.equal(mouseToUnit(24, 800, 1000), 0);
	assert.equal(mouseToUnit(900, 800, 1000), 1);
	assert.equal(mouseToUnit(100, 100, 1000), 1);
	assert.equal(mouseToUnit(976, 100, 1000), 0);
});

test('a spark for each problem, and a test for the one that is chosen', () => {
	const rec = recording({
		end: 9000,
		dom: [0, 1, 2000, 8000].map(timestamp => ({ type: 3, timestamp, data: {} })) as never,
		steps: [{ kind: 'load', t: 0, url: 'https://shop.test/', how: 'navigate' }, { kind: 'click', t: 1000, target: button }, { kind: 'fill', t: 7000, target: field, value: 'late' }],
		logs: [{ t: 1000, level: 'exception', text: 'first' }, { t: 1100, level: 'exception', text: 'echo' }, { t: 6000, level: 'exception', text: 'second' }, { t: 6500, level: 'error', text: 'only logged' }],
		net: [net({ t: 2900, ms: 100, status: 503 }), net({ t: 8000 })],
	});
	assert.deepEqual(findSparks(rec).map(s => [s.t, s.text]), [[1000, 'first'], [3000, '503 GET https://shop.test/api'], [6000, 'second']]);
	const second = cutAt(rec, 6000);
	assert.match(generateTest(second, { mockApi: true }), /test\('second'/);
	assert.ok(!generateTest(second, { mockApi: true }).includes('late'));
	assert.match(generateTest(cutAt(rec, 3000), { mockApi: true }), /test\('GET \/api gives 503'/);
	assert.match(generateTest(rec, { mockApi: true }), /test\('first'/);
	assert.equal(cutAt(rec, 1000).dom.length, 2);
});

test('takes secrets out of attributes, and leaves the rest as it was', () => {
	assert.equal(redactAttribute('meta', 'content', 'abc', { name: 'csrf-token' }), REDACTED);
	assert.equal(redactAttribute('meta', 'content', 'v2:abc', { name: 'fetch-nonce' }), REDACTED);
	assert.equal(redactAttribute('meta', 'content', 'A shop', { name: 'description' }), 'A shop');
	assert.equal(redactAttribute('link', 'data-session-id', 'abc'), REDACTED);
	assert.equal(redactAttribute('link', 'href', 'wss://a.test/ws?session=abc--def&x=1'), 'wss://a.test/ws?session=redacted&x=1');
	assert.equal(redactAttribute('a', 'href', '/reset?user=1&token=abc#top'), '/reset?user=1&token=redacted#top');
	assert.equal(redactAttribute('img', 'srcset', '/a.png?sig=abc 1x, /b.png?sig=def 2x'), '/a.png?sig=redacted 1x, /b.png?sig=redacted 2x');
	assert.equal(redactAttribute('div', 'data-props', '{"apiKey":"abc","n":1}'), `{"apiKey":"${REDACTED}","n":1}`);
	for (const same of ['/a?b=c&d', 'https://A.test/x y?q=1', '{ not json', '']) assert.equal(redactAttribute('a', 'href', same), same);
});

test('a click with a place', () => {
	const steps: Step[] = [{ kind: 'click', t: 1, target: { by: 'css', value: '#page' }, at: { x: 12, y: 340 } }];
	assert.match(generateTest(recording({ steps }), { mockApi: true }), /locator\('#page'\)\.click\(\{ position: \{ x: 12, y: 340 \} \}\);/);
});
