import type { Locator, Step } from './types.ts';

const same = (a: Locator, b: Locator) =>
	a.by === b.by && a.value === b.value && a.role === b.role && a.nth === b.nth;

/** One step per thing the user did: typing "abc" is recorded as three fills and is one step */
export function mergeSteps(steps: Step[]): Step[] {
	const out: Step[] = [];
	for (const step of [...steps].sort((a, b) => a.t - b.t)) {
		const last = out.at(-1);
		if (step.kind === 'fill' && last?.kind === 'fill' && same(step.target, last.target)) {
			out[out.length - 1] = { ...step, t: last.t };
		} else if (step.kind === 'load' && last?.kind === 'load' && last.how === 'already-open') {
			// Nothing was done on the page that was open before
			out[out.length - 1] = { ...step, how: 'navigate' };
		} else {
			out.push(step);
		}
	}
	return out;
}

export function describeTarget(l: Locator): string {
	const name = l.by === 'role' ? `${l.role} "${l.value}"` : l.by === 'css' ? `\`${l.value}\`` : `"${l.value}"`;
	return l.nth === undefined ? name : `${name} (number ${l.nth + 1})`;
}

export function describeStep(step: Step): string {
	switch (step.kind) {
		case 'load':
			if (step.how === 'already-open') return `Start on ${step.url}`;
			return step.how === 'reload' ? `Reload ${step.url}` : `Open ${step.url}`;
		case 'click':
			return `Click ${describeTarget(step.target)}${step.at ? ` at ${step.at.x}, ${step.at.y}` : ''}`;
		case 'check':
			return `Check ${describeTarget(step.target)}`;
		case 'uncheck':
			return `Uncheck ${describeTarget(step.target)}`;
		case 'enter':
			return `Press Enter in ${describeTarget(step.target)}`;
		case 'fill':
			return step.secret
				? `Type a secret value in ${describeTarget(step.target)}`
				: `Type "${step.value}" in ${describeTarget(step.target)}`;
		case 'select':
			return `Select "${step.values.join('", "')}" in ${describeTarget(step.target)}`;
	}
}
