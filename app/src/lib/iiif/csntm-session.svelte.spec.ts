import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { completeCsntmSignIn, csntmSession, signOutOfCsntm } from './csntm-session.svelte';

const requests: Request[] = [];

beforeEach(() => {
	requests.length = 0;
	localStorage.setItem('csntmSignIn', JSON.stringify({ verifier: 'v', state: 's' }));
	vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
		const request = new Request(input, init);
		requests.push(request);
		if (request.url.endsWith('/oauth/token/'))
			return Response.json({ access_token: 'granted', expires_in: 60 });
		return new Response();
	});
});
afterEach(async () => {
	await signOutOfCsntm();
	localStorage.clear();
	vi.restoreAllMocks();
	vi.useRealTimers();
});

const signIn = (answer = 'state=s&code=c') => completeCsntmSignIn(new URLSearchParams(answer));

it('ends when the access expires', async () => {
	await signIn();
	vi.useFakeTimers({ now: Date.now() + 61_000 });
	expect(csntmSession.token).toBeNull();
});

it('asks CSNTM to withdraw the access on sign-out', async () => {
	await signIn();
	await signOutOfCsntm();
	expect(csntmSession.token).toBeNull();
	const sent = new URLSearchParams(await requests.at(-1)!.text());
	expect(requests.at(-1)!.url).toMatch(/revoke_token\/$/);
	expect(sent.get('token')).toBe('granted');
});

it('ignores an answer to a sign-in it did not start', async () => {
	await expect(signIn('state=other&code=c')).rejects.toThrow('no longer valid');
	expect(requests).toEqual([]);
});

it('accepts a cancelled sign-in', async () => {
	expect(await signIn('state=s&error=access_denied')).toBe(false);
	expect(csntmSession.token).toBeNull();
});
