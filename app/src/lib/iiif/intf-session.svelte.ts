const API = 'https://ntvmr.uni-muenster.de/community/vmr/api/';
const STORAGE_KEY = 'intfSessionHash';

let hash = $state(readSavedHash());

/** The scholar's own INTF sign-in, kept in this browser until INTF ends it. */
export const intfSession = {
	get hash() {
		return hash;
	},
};

if (typeof window !== 'undefined')
	window.addEventListener('storage', event => {
		if (event.key === STORAGE_KEY || event.key === null) hash = readSavedHash();
	});

export async function fetchFromIntf(path: string, params: Record<string, string>): Promise<string> {
	const query = new URLSearchParams({ ...params, ...(hash ? { sessionHash: hash } : {}) });
	const response = await request(`${path}?${query}`);
	if (!response.ok) throw new Error(`INTF did not answer (${response.status}). Try again later.`);
	return response.text();
}

export async function signInToIntf(userName: string, password: string): Promise<void> {
	const response = await request('auth/session/open/', {
		userName,
		passwd: password,
		detail: 'sessionHashOnly',
		format: 'json',
	});
	const found = findSessionHash(await response.text());
	if (found) return saveHash(found);
	if (response.status === 429 || response.status >= 500)
		throw new Error(`INTF did not answer (${response.status}). Try again later.`);
	throw new Error('INTF did not accept this username and password.');
}

export async function signOutOfIntf(): Promise<void> {
	const ended = hash;
	saveHash(null);
	if (ended) await request('auth/session/close/', { sessionHash: ended }).catch(() => {});
}

/** Asks INTF whether the saved session is still open, and forgets it when it is not. */
export async function confirmIntfSession(): Promise<boolean> {
	if (!hash) return false;
	const response = await request('auth/session/check/', { sessionHash: hash });
	if (!/no open session/i.test(await response.text())) return true;
	saveHash(null);
	return false;
}

function request(path: string, form?: Record<string, string>): Promise<Response> {
	return fetch(API + path, {
		// INTF answers every origin with a wildcard, which browsers reject for requests with cookies.
		credentials: 'omit',
		signal: AbortSignal.timeout(30_000),
		...(form ? { method: 'POST', body: new URLSearchParams(form) } : {}),
	}).catch(() => {
		throw new Error('INTF could not be reached. Check your connection and try again.');
	});
}

export function findSessionHash(text: string): string | null {
	const named = /sessionHash"?\s*[:=>]\s*"?([^"<>\s,{}]+)/i.exec(text)?.[1];
	if (named) return named;
	const bare = /^\s*"?([\w-]{16,})"?\s*$/.exec(text)?.[1];
	if (bare) return bare;
	const tokens = text.match(/\b[0-9a-f-]{20,}\b/gi) ?? [];
	return tokens.length === 1 ? tokens[0] : null;
}

function readSavedHash(): string | null {
	return typeof window === 'undefined' ? null : window.localStorage.getItem(STORAGE_KEY);
}

function saveHash(value: string | null) {
	hash = value;
	if (value) window.localStorage.setItem(STORAGE_KEY, value);
	else window.localStorage.removeItem(STORAGE_KEY);
}
