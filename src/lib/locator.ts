import type { Locator } from './types.ts';

const TEXT_INPUTS = ['text', 'email', 'tel', 'url', 'password', ''];
const clean = (text: string | null | undefined) => (text ?? '').replace(/\s+/g, ' ').trim();

function roleOf(el: Element): string | undefined {
	const given = el.getAttribute('role');
	if (given) return /^(button|link|tab|menuitem|option|checkbox|radio|switch|textbox|combobox)$/.test(given) ? given : undefined;
	if (el instanceof HTMLInputElement) {
		if (el.type === 'checkbox' || el.type === 'radio') return el.type;
		if (['submit', 'button', 'reset', 'image'].includes(el.type)) return 'button';
		if (TEXT_INPUTS.includes(el.type)) return el.hasAttribute('list') ? 'combobox' : 'textbox';
		return;
	}
	if (el instanceof HTMLButtonElement) return 'button';
	if (el instanceof HTMLAnchorElement) return el.hasAttribute('href') ? 'link' : undefined;
	if (el instanceof HTMLTextAreaElement) return 'textbox';
	if (el instanceof HTMLSelectElement) return el.multiple || el.size > 1 ? 'listbox' : 'combobox';
}

/** Text that CSS adds is a part of the name, and icon fonts work that way */
const hasAddedText = (el: Element) =>
	['::before', '::after'].some(part => {
		const style = getComputedStyle(el, part);
		return /["'][^"']/.test(style.content) && style.display !== 'none' && style.visibility === 'visible';
	});

/**
 * The name that a browser and Playwright give to an element for what is in it. Icons have no part in it.
 * Nothing when it could be a different one.
 */
function contentName(el: Element): string | undefined {
	if (hasAddedText(el)) return;
	let name = '';
	for (const child of el.childNodes) {
		if (child instanceof Text) name += child.data;
		if (!(child instanceof Element)) continue;
		if (child.getAttribute('aria-hidden') === 'true' || !isVisible(child)) continue;
		if (child.matches('[aria-label], [aria-labelledby], [title], [role], input, select, textarea, style, script, iframe, object, slot') || child.shadowRoot) return;
		let part: string | undefined;
		if (child instanceof SVGElement) {
			if (child.querySelector('title, text')) return;
			part = '';
		} else if (child instanceof HTMLImageElement) part = child.alt;
		else part = contentName(child);
		if (part === undefined) return;
		name += getComputedStyle(child).display === 'inline' && child.localName !== 'br' ? part : ` ${part} `;
	}
	return name;
}

/** Nothing when it is not sure */
function plainText(el: Element): string | undefined {
	const name = contentName(el);
	if (name === undefined) return;
	// The title is the name of a button that has only an icon
	return clean(name) || clean(el.getAttribute('title'));
}

/** The text of the elements that aria-labelledby names, often a tooltip that is not seen yet */
function referredName(ids: string): string | undefined {
	const parts: string[] = [];
	for (const id of ids.split(/\s+/).filter(Boolean)) {
		const other = document.getElementById(id);
		if (!other) continue;
		const text = clean(other.getAttribute('aria-label')) || (isVisible(other) ? contentName(other) : other.childElementCount ? undefined : other.textContent!);
		if (text === undefined) return;
		parts.push(text);
	}
	return clean(parts.join(' ')) || undefined;
}

function labelText(el: Element): string {
	const labels = (el as HTMLInputElement).labels;
	if (!labels || labels.length !== 1) return '';
	const label = labels[0].cloneNode(true) as HTMLElement;
	if (label.querySelector('[aria-hidden], [aria-label], img, svg')) return '';
	label.querySelectorAll('input, select, textarea, button').forEach(control => control.remove());
	const text = clean(label.textContent);
	return text.length <= 80 ? text : '';
}

/** The accessible name. Undefined when Playwright could compute a different one */
function nameOf(el: Element): string | undefined {
	const ids = clean(el.getAttribute('aria-labelledby'));
	if (ids) return referredName(ids);
	const aria = clean(el.getAttribute('aria-label'));
	if (aria) return aria;
	if (el instanceof HTMLInputElement && ['submit', 'button', 'reset'].includes(el.type)) return clean(el.value);
	if (el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement) {
		return labelText(el);
	}
	return plainText(el);
}

const ROLE_SELECTOR: Record<string, string> = {
	button: 'button, input, [role]',
	link: 'a[href], [role]',
	textbox: 'input, textarea, [role]',
	combobox: 'select, input, [role]',
	listbox: 'select, [role]',
};

/** A quick look, as the name of every link of a large page takes long */
const couldBe = (el: Element, name: string) =>
	!(el instanceof HTMLButtonElement || el instanceof HTMLAnchorElement) || el.hasAttribute('aria-label') || el.hasAttribute('aria-labelledby') || !!el.querySelector('img') ||
	`${el.textContent} ${el.title}`.includes(name.split(' ')[0]);

function isVisible(el: Element): boolean {
	return el.checkVisibility({ visibilityProperty: true });
}

/** Adds the position when other elements match too */
function place(locator: Locator, el: Element, matches: Element[]): Locator | undefined {
	const at = matches.indexOf(el);
	if (at === -1) return;
	return matches.length === 1 ? locator : { ...locator, nth: at };
}

function cssPath(el: Element): string {
	const parts: string[] = [];
	for (let e: Element | null = el; e; e = e.parentElement) {
		// An id with digits in it is often made anew at each visit
		if (e.id && !/\d/.test(e.id) && document.querySelectorAll('#' + CSS.escape(e.id)).length === 1) {
			parts.unshift('#' + CSS.escape(e.id));
			break;
		}
		const tag = CSS.escape(e.localName);
		const twins = e.parentElement ? [...e.parentElement.children].filter(c => c.localName === e.localName) : [e];
		parts.unshift(twins.length > 1 ? `${tag}:nth-of-type(${twins.indexOf(e) + 1})` : tag);
	}
	return parts.join(' > ');
}

/** How a Playwright test finds this element, in the order that Playwright recommends */
export function locate(el: Element): Locator {
	const testid = el.getAttribute('data-testid');
	if (testid) {
		const found = place({ by: 'testid', value: testid }, el, [
			...document.querySelectorAll(`[data-testid="${CSS.escape(testid)}"]`),
		]);
		if (found) return found;
	}
	const role = roleOf(el);
	const name = nameOf(el);
	if (role && name && name.length <= 80 && !(el instanceof HTMLInputElement && el.type === 'password')) {
		let sure = true;
		const matches = [...document.querySelectorAll(ROLE_SELECTOR[role] ?? 'input, [role]')].filter(other => {
			if (roleOf(other) !== role || !couldBe(other, name) || !isVisible(other)) return false;
			const its = nameOf(other);
			// It could have the same name, and then the position would be wrong
			if (its === undefined && clean(other.textContent).includes(name)) sure = false;
			return its === name;
		});
		const found = sure && place({ by: 'role', role, value: name }, el, matches);
		if (found) return found;
	}
	const isField = el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement;
	if (isField) {
		if (name) {
			const matches = [...document.querySelectorAll('input, textarea, select')].filter(o => nameOf(o) === name);
			if (matches.length === 1) return { by: 'label', value: name };
		}
		const hint = clean(el.getAttribute('placeholder'));
		if (hint) {
			const matches = [...document.querySelectorAll('[placeholder]')].filter(o => clean(o.getAttribute('placeholder')) === hint);
			if (matches.length === 1) return { by: 'placeholder', value: hint };
		}
	} else if (!role && el.childElementCount === 0) {
		const text = plainText(el);
		if (text && text.length <= 50) {
			const matches = [...document.querySelectorAll('body *')].filter(
				o => o.childElementCount === 0 && clean(o.textContent) === text
			);
			if (matches.length === 1) return { by: 'text', value: text };
		}
	}
	return { by: 'css', value: cssPath(el) };
}
