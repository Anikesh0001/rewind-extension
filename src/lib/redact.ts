export const REDACTED = '[redacted]';

/** Secret wherever they are in a name: userPassword, access_token, X-Api-Key */
const ANYWHERE =
	/password|passwd|passcode|passphrase|secret|token|apikey|credential|sessionid|privatekey|cardnum|cardno|socialsecurity|onetimecode|signature/;
/** Secret only as a whole word, as "compass" and "author" are not */
const WORDS = new Set(['pass', 'pwd', 'sid', 'jwt', 'auth', 'authorization', 'cvv', 'cvc', 'csc', 'pan', 'ssn', 'otp', 'pin', 'sig', 'csrf', 'xsrf', 'nonce', 'session', 'sess']);

/** A field, key or parameter whose value must not be kept */
export function isSecretName(name: string): boolean {
	const words = name.replace(/([a-z\d])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z\d]+/);
	return ANYWHERE.test(words.join('')) || words.some(word => WORDS.has(word));
}

/** Tokens inside free text: bearer tokens, JWTs, and keys with a well-known prefix */
export function redactText(text: string): string {
	return text
		.replace(/\b(Bearer|Basic)\s+[\w.~+/=-]{8,}/gi, `$1 ${REDACTED}`)
		.replace(/\beyJ[\w-]{5,}\.[\w-]{5,}\.[\w-]*/g, REDACTED)
		.replace(/\b(sk|pk|rk|ghp|gho|ghs|github_pat|xox[abprs]|AKIA)[-_A-Za-z0-9]{16,}/g, REDACTED);
}

export function redactUrl(url: string): string {
	let parsed: URL;
	try {
		parsed = new URL(url);
	} catch {
		return redactText(url);
	}
	parsed.username = '';
	parsed.password = '';
	for (const name of new Set(parsed.searchParams.keys())) {
		if (isSecretName(name)) parsed.searchParams.set(name, 'redacted');
	}
	// Sign-in flows return tokens in the hash: #access_token=...
	if (/[=&]/.test(parsed.hash)) {
		const hash = new URLSearchParams(parsed.hash.slice(1));
		if ([...hash.keys()].some(isSecretName)) parsed.hash = '';
	}
	return redactText(parsed.href);
}

/** Response text without secrets. JSON is read, so that a key says whether its value is one */
export function redactBody(body: string): string {
	let data: unknown;
	try {
		data = JSON.parse(body);
	} catch {
		return redactText(body);
	}
	let changed = false;
	const walk = (value: unknown): unknown => {
		if (typeof value === 'string') {
			const clean = redactText(value);
			if (clean !== value) changed = true;
			return clean;
		}
		if (Array.isArray(value)) return value.map(walk);
		if (value === null || typeof value !== 'object') return value;
		return Object.fromEntries(
			Object.entries(value).map(([key, v]) => {
				if (isSecretName(key) && (typeof v === 'string' || typeof v === 'number') && v !== '') {
					changed = true;
					return [key, REDACTED];
				}
				return [key, walk(v)];
			})
		);
	};
	const clean = walk(data);
	return changed ? JSON.stringify(clean) : body;
}

/** A parameter in an address, wherever the address is: also a relative one, or one of several in a srcset */
const PARAMETER = /([?&#;])([\w.~%[\]-]+)=([^&#\s"'<>,]+)/g;

/** The value of an attribute of an element, without secrets. It stays as it was when there are none */
export function redactAttribute(tag: string, name: string, value: string, attributes: Record<string, unknown> = {}): string {
	if (!value) return value;
	if (isSecretName(name)) return REDACTED;
	// <meta name="csrf-token" content="...">
	const about = name === 'content' && tag === 'meta' ? attributes.name ?? attributes.property : name === 'value' ? attributes.name : undefined;
	if (typeof about === 'string' && isSecretName(about)) return REDACTED;
	if (/^\s*[[{]/.test(value)) return redactBody(value);
	return redactText(value.replace(PARAMETER, (all, before, key, secret) => (isSecretName(key) && secret ? `${before}${key}=redacted` : all)));
}
