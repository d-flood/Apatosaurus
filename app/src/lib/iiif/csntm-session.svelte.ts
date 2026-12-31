import { resolve } from '$app/paths';

const CSNTM = 'https://collections.csntm.org';
const CLIENT_ID = 'apatosaurus';
const SESSION_KEY = 'csntmSession';
const SIGN_IN_KEY = 'csntmSignIn';

interface Session {
	token: string;
	expiresAt: number;
}

let session = $state.raw(readSession());

/** The scholar's CSNTM sign-in, granted on CSNTM's own site and kept in this browser. */
export const csntmSession = {
	get token() {
		return session && session.expiresAt > Date.now() ? session.token : null;
	},
};

if (typeof window !== 'undefined')
	window.addEventListener('storage', event => {
		if (event.key === SESSION_KEY || event.key === null) session = readSession();
	});

export function isCsntmUrl(url: string): boolean {
	return url.startsWith(`${CSNTM}/`);
}

export function openCsntmSignIn() {
	window.open(resolve('/csntm'), '_blank', 'popup,width=520,height=720');
}

export async function beginCsntmSignIn(): Promise<void> {
	const verifier = randomText();
	const state = randomText();
	window.localStorage.setItem(SIGN_IN_KEY, JSON.stringify({ verifier, state }));
	const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
	const request = new URLSearchParams({
		response_type: 'code',
		client_id: CLIENT_ID,
		redirect_uri: redirectUri(),
		scope: 'images',
		state,
		code_challenge: base64Url(new Uint8Array(digest)),
		code_challenge_method: 'S256',
	});
	window.location.replace(`${CSNTM}/oauth/authorize/?${request}`);
}

/** Trades CSNTM's answer for a session. Returns false when the scholar chose Cancel. */
export async function completeCsntmSignIn(answer: URLSearchParams): Promise<boolean> {
	const started = JSON.parse(window.localStorage.getItem(SIGN_IN_KEY) ?? 'null');
	window.localStorage.removeItem(SIGN_IN_KEY);
	if (!started || answer.get('state') !== started.state)
		throw new Error('This sign-in is no longer valid. Start again from the image.');
	if (answer.get('error') === 'access_denied') return false;

	const response = await post('token', {
		grant_type: 'authorization_code',
		client_id: CLIENT_ID,
		redirect_uri: redirectUri(),
		code: answer.get('code') ?? '',
		code_verifier: started.verifier,
	}).catch(() => null);
	if (!response?.ok) throw new Error('CSNTM did not complete the sign-in. Try again.');
	const { access_token, expires_in } = await response.json();
	saveSession({ token: access_token, expiresAt: Date.now() + expires_in * 1000 });
	return true;
}

export async function signOutOfCsntm(): Promise<void> {
	const token = session?.token;
	saveSession(null);
	if (token) await post('revoke_token', { token, client_id: CLIENT_ID }).catch(() => {});
}

function post(path: string, form: Record<string, string>): Promise<Response> {
	return fetch(`${CSNTM}/oauth/${path}/`, {
		method: 'POST',
		body: new URLSearchParams(form),
		credentials: 'omit',
		signal: AbortSignal.timeout(30_000),
	});
}

function redirectUri(): string {
	return new URL(resolve('/csntm'), window.location.origin).href;
}

function randomText(): string {
	return base64Url(crypto.getRandomValues(new Uint8Array(32)));
}

function base64Url(bytes: Uint8Array): string {
	return btoa(String.fromCharCode(...bytes))
		.replaceAll('+', '-')
		.replaceAll('/', '_')
		.replaceAll('=', '');
}

function readSession(): Session | null {
	if (typeof window === 'undefined') return null;
	return JSON.parse(window.localStorage.getItem(SESSION_KEY) ?? 'null');
}

function saveSession(value: Session | null) {
	session = value;
	if (value) window.localStorage.setItem(SESSION_KEY, JSON.stringify(value));
	else window.localStorage.removeItem(SESSION_KEY);
}
