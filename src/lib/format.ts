import { REDACTED, isSecretName } from './redact.ts';

/** A console argument as text. Looks at a few keys and levels only: pages log their whole state */
export function format(value: unknown, depth = 0): string {
	if (typeof value === 'string') return depth ? JSON.stringify(value) : value;
	if (value instanceof Error) return value.stack || String(value);
	if (typeof value === 'function') return '[function]';
	if (value === null || typeof value !== 'object') return String(value);
	try {
		if (typeof Node !== 'undefined' && value instanceof Node) return `[${value.nodeName.toLowerCase()}]`;
		if (depth === 3) return Array.isArray(value) ? '[…]' : '{…}';
		if (Array.isArray(value)) {
			const items = value.slice(0, 20).map(v => format(v, depth + 1));
			return `[${items.join(', ')}${value.length > 20 ? ', …' : ''}]`;
		}
		const keys = Object.keys(value);
		const parts = keys.slice(0, 20).map(key => {
			// Read without calling a getter of the page
			const own = Object.getOwnPropertyDescriptor(value, key);
			const text = isSecretName(key) ? REDACTED : own && 'value' in own ? format(own.value, depth + 1) : '…';
			return `${key}: ${text}`;
		});
		return `{${parts.join(', ')}${keys.length > 20 ? ', …' : ''}}`;
	} catch {
		return '[object]';
	}
}
