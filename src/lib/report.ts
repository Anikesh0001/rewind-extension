import { findProblem } from './playwright.ts';
import { describeStep, mergeSteps } from './steps.ts';
import type { Recording } from './types.ts';

/** A fence longer than any run of backticks in the text, so that the text cannot end it */
function fence(text: string): string {
	const longest = Math.max(2, ...(text.match(/`+/g) ?? []).map(run => run.length));
	const marks = '`'.repeat(longest + 1);
	return `${marks}\n${text}\n${marks}`;
}

/** The recording as text for an issue */
export function bugReport(rec: Recording): string {
	const problem = findProblem(rec);
	const errors = rec.logs.filter(l => l.level === 'exception' || l.level === 'error');
	const failed = rec.net.filter(n => n.status === 0 || n.status >= 400);
	const lines = [`# ${problem.title}`, '', '## Steps to reproduce', ''];
	mergeSteps(rec.steps).forEach((step, i) => lines.push(`${i + 1}. ${describeStep(step)}`));
	if (errors.length) {
		lines.push('', '## Errors', '', fence(errors.slice(0, 10).map(e => e.stack || e.text).join('\n\n')));
	}
	if (failed.length) {
		lines.push('', '## Failed requests', '');
		failed.slice(0, 20).forEach(n => lines.push(`- ${n.status || 'no response'} ${n.method} ${n.url}`));
	}
	lines.push('', '## Environment', '', `- ${rec.url}`, `- ${rec.userAgent}`);
	lines.push(`- ${rec.viewport.width} x ${rec.viewport.height}`, `- ${new Date(rec.end).toISOString()}`, '');
	return lines.join('\n');
}
