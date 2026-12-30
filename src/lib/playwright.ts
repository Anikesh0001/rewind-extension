import { mergeSteps } from './steps.ts';
import type { Locator, NetEntry, Recording } from './types.ts';

/** A page load this soon after a click or Enter is taken as its result */
const CAUSED_WITHIN_MS = 5000;

const q = (text: string) => {
	const s = JSON.stringify(text).slice(1, -1).replace(/\\"/g, '"').replace(/'/g, "\\'");
	return `'${s.replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')}'`;
};
const oneLine = (text: string) => text.replace(/[\r\n\u2028\u2029]+/g, ' ').trim();

export function locatorCode(l: Locator): string {
	const base = {
		testid: () => `page.getByTestId(${q(l.value)})`,
		role: () => `page.getByRole(${q(l.role ?? 'button')}, { name: ${q(l.value)}, exact: true })`,
		label: () => `page.getByLabel(${q(l.value)}, { exact: true })`,
		placeholder: () => `page.getByPlaceholder(${q(l.value)}, { exact: true })`,
		text: () => `page.getByText(${q(l.value)}, { exact: true })`,
		css: () => `page.locator(${q(l.value)})`,
	}[l.by]();
	return l.nth === undefined ? base : `${base}.nth(${l.nth})`;
}

/** What went wrong, which is what the test checks */
export function findProblem(rec: Recording): { kind: 'exception' | 'server' | 'none'; title: string } {
	const { at } = rec;
	const exceptions = rec.logs.filter(l => l.level === 'exception');
	const failures = rec.net.filter(n => n.status >= 500);
	const chosen = at !== undefined && failures.find(n => n.t + n.ms === at);
	const exception = exceptions.find(l => l.t === at) ?? (chosen ? undefined : exceptions[0]);
	if (exception) return { kind: 'exception', title: oneLine(exception.text) };
	const failed = chosen || failures[0];
	if (failed) return { kind: 'server', title: `${failed.method} ${path(failed.url)} gives ${failed.status}` };
	return { kind: 'none', title: rec.title || rec.url };
}

function path(url: string): string {
	try {
		return new URL(url).pathname;
	} catch {
		return url;
	}
}

const canMock = (n: NetEntry) => n.status >= 200 && n.body !== undefined && !n.truncated;

export function generateTest(rec: Recording, options: { mockApi: boolean }): string {
	const problem = findProblem(rec);
	const steps = mergeSteps(rec.steps);
	const out: string[] = [];
	const mocks = options.mockApi
		? // A test about a failing server has to ask the server
			rec.net.filter(n => canMock(n) && !(problem.kind === 'server' && n.status >= 500))
		: [];

	out.push(`import { test, expect } from '@playwright/test';`, '');
	out.push(`// Recorded with Rewind on ${new Date(rec.savedAt).toISOString()}`);
	if (mocks.some(n => n.redacted)) {
		out.push('// Secrets in the recorded responses were redacted. Put test values there if the page needs them.');
	}
	out.push(`test.use({ viewport: { width: ${rec.viewport.width}, height: ${rec.viewport.height} } });`, '');

	if (mocks.length) {
		out.push('// The API responses of the recording, in order. The last one of each request repeats.');
		out.push('const recorded = [');
		for (const n of mocks) {
			out.push(
				`\t{ method: ${q(n.method)}, url: ${q(n.url)}, status: ${n.status}, contentType: ${q(n.contentType || 'text/plain')}, body: ${q(n.body!)} },`
			);
		}
		out.push('];', '');
	}

	out.push(`test(${q(problem.title.slice(0, 120))}, async ({ page }) => {`);
	if (problem.kind === 'exception') {
		out.push('\tconst errors: string[] = [];', `\tpage.on('pageerror', error => errors.push(error.message));`, '');
	} else if (problem.kind === 'server') {
		out.push(
			'\tconst failed: string[] = [];',
			`\tpage.on('response', r => {`,
			'\t\tif (r.status() >= 500) failed.push(`${r.status()} ${r.request().method()} ${r.url()}`);',
			'\t});',
			''
		);
	}
	if (mocks.length) {
		out.push(
			'\tfor (const { method, url } of recorded) {',
			'\t\tconst answers = recorded.filter(r => r.method === method && r.url === url);',
			'\t\tlet next = 0;',
			'\t\tawait page.route(',
			'\t\t\tu => u.href === url,',
			'\t\t\tasync route => {',
			'\t\t\t\tif (route.request().method() !== method) return route.fallback();',
			'\t\t\t\tconst { status, contentType, body } = answers[Math.min(next++, answers.length - 1)];',
			`\t\t\t\tconst origin = (await route.request().headerValue('origin')) ?? '*';`,
			'\t\t\t\tconst headers = {',
			`\t\t\t\t\t'content-type': contentType,`,
			`\t\t\t\t\t'access-control-allow-origin': origin,`,
			`\t\t\t\t\t'access-control-allow-credentials': 'true',`,
			'\t\t\t\t};',
			'\t\t\t\tawait route.fulfill({ status, headers, body });',
			'\t\t\t}',
			'\t\t);',
			'\t}',
			''
		);
	}

	if (steps[0]?.kind !== 'load') {
		out.push('\t// The recording starts in the middle of a visit. Bring the page to this state first if it matters.');
		out.push(`\tawait page.goto(${q(rec.url)});`);
	}
	let lastAction = -Infinity;
	steps.forEach((step, i) => {
		if (step.kind === 'load') {
			if (i > 0 && step.how === 'navigate' && step.t - lastAction < CAUSED_WITHIN_MS) {
				out.push(`\tawait page.waitForURL(${q(step.url)});`);
			} else if (i > 0 && step.how === 'reload') {
				out.push('\tawait page.reload();');
			} else {
				if (step.how === 'already-open') {
					out.push('\t// The page was already open when the recording began. Bring it to this state first if it matters.');
				}
				out.push(`\tawait page.goto(${q(step.url)});`);
			}
			return;
		}
		lastAction = step.t;
		const target = locatorCode(step.target);
		switch (step.kind) {
			case 'click':
				out.push(`\tawait ${target}.click(${step.at ? `{ position: { x: ${step.at.x}, y: ${step.at.y} } }` : ''});`);
				break;
			case 'check':
			case 'uncheck':
				out.push(`\tawait ${target}.${step.kind}();`);
				break;
			case 'enter':
				out.push(`\tawait ${target}.press('Enter');`);
				break;
			case 'fill':
				out.push(
					`\tawait ${target}.fill(${step.secret ? `process.env.${step.secret} ?? 'secret'` : q(step.value)});`
				);
				break;
			case 'select':
				out.push(`\tawait ${target}.selectOption([${step.values.map(q).join(', ')}]);`);
				break;
		}
	});

	out.push('');
	if (problem.kind === 'none') {
		out.push('\t// No error was recorded. Say here what should be on the page instead, for example:');
		out.push(`\t// await expect(page.getByText('Order placed')).toBeVisible();`);
	} else {
		out.push(
			'\t// Fails while the bug is there, passes when it is fixed. An error can come a moment after the last step.',
			'\tawait page.waitForTimeout(1000);',
			`\texpect(${problem.kind === 'exception' ? 'errors' : 'failed'}).toEqual([]);`
		);
	}
	out.push('});', '');
	return out.join('\n');
}
