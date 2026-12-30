import { page } from '@vitest/browser/context';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';

import { findSessionHash, intfSession, signOutOfIntf } from '../intf-session.svelte';
import RestrictedImagePrompt from './RestrictedImagePrompt.svelte';

const HASH = 'deadbeef-0123-4567-89ab-cdef01234567';
const LINK = 'https://ntmss.info/images/webfriendly/1.jpg';

let sessionOpen = false;
let hasAccess = true;
const requests: Array<{ url: URL; form: URLSearchParams | undefined }> = [];

function answer(input: RequestInfo | URL, init?: RequestInit): Response {
	const url = new URL(String(input));
	const form = init?.body as URLSearchParams | undefined;
	requests.push({ url, form });
	if (url.pathname.endsWith('/open/')) {
		sessionOpen = form?.get('passwd') === 'right';
		return sessionOpen
			? Response.json({ data: { sessionHash: HASH } })
			: new Response('<error message="invalid login" code="-1"/>', { status: 400 });
	}
	if (url.pathname.endsWith('/check/'))
		return new Response(
			sessionOpen ? '<user/>' : '<error message="no open session" code="0"/>'
		);
	if (url.pathname.endsWith('/close/')) return new Response('');
	const opens = sessionOpen && hasAccess && url.searchParams.get('sessionHash') === HASH;
	return Response.json({
		data: {
			manuscript: {
				docID: 31739,
				pages: {
					page: {
						pageID: 10,
						images: {
							image: {
								accessLevel: 1,
								webFriendlyURL: opens ? LINK : 'https://ntvmr.test/protected1.png',
							},
						},
					},
				},
			},
		},
	});
}

beforeEach(() => {
	sessionOpen = false;
	hasAccess = true;
	requests.length = 0;
	vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => answer(input, init));
});
afterEach(async () => {
	await signOutOfIntf();
	vi.restoreAllMocks();
});

const renderPrompt = (refused = false) => {
	const onUnlocked = vi.fn(async () => undefined);
	render(RestrictedImagePrompt, { docId: '31739', refused, onUnlocked });
	return onUnlocked;
};

async function signIn(password: string) {
	await page.getByRole('textbox', { name: /INTF username/ }).fill('scholar');
	await page.getByLabelText('Password').fill(password);
	await page.getByRole('button', { name: 'Sign in' }).click();
}

it('signs in, opens the images and keeps the session but not the password', async () => {
	const onUnlocked = renderPrompt();
	await signIn('right');
	await vi.waitFor(() => expect(onUnlocked).toHaveBeenCalledOnce());
	expect(Object.values(onUnlocked.mock.lastCall as unknown as [object])[0]).toEqual({
		[`https://ntvmr.uni-muenster.de/community/images/protected1.png#31739/10`]: LINK,
	});
	expect(intfSession.hash).toBe(HASH);
	expect(requests.some(({ url }) => url.href.includes('right'))).toBe(false);
	expect(JSON.stringify(localStorage)).not.toContain('right');
});

it('reuses a saved session without asking', async () => {
	renderPrompt();
	await signIn('right');
	await vi.waitFor(() => expect(intfSession.hash).toBe(HASH));
	const onUnlocked = renderPrompt();
	await vi.waitFor(() => expect(onUnlocked).toHaveBeenCalledOnce());
});

it('asks again once INTF has ended the session', async () => {
	renderPrompt();
	await signIn('right');
	await vi.waitFor(() => expect(intfSession.hash).toBe(HASH));
	sessionOpen = false;
	const onUnlocked = renderPrompt();
	await expect.element(page.getByText('Your INTF session has ended')).toBeVisible();
	expect(onUnlocked).not.toHaveBeenCalled();
	expect(intfSession.hash).toBeNull();
});

it('does not ask INTF again for an image the account cannot open', async () => {
	hasAccess = false;
	const first = renderPrompt();
	await signIn('right');
	await vi.waitFor(() => expect(first).toHaveBeenCalledWith({}));
	requests.length = 0;
	renderPrompt(true);
	await expect.element(page.getByText('does not open this image').last()).toBeVisible();
	expect(requests).toHaveLength(0);
});

it('says when INTF rejects the password', async () => {
	renderPrompt();
	await signIn('wrong');
	await expect
		.element(page.getByRole('alert'))
		.toHaveTextContent('did not accept this username and password');
	expect(intfSession.hash).toBeNull();
});

it.each([
	`{"data":{"sessionHash":"${HASH}"}}`,
	`<session sessionHash="${HASH}"/>`,
	`<sessionHash>${HASH}</sessionHash>`,
	`{"sessionHash":{"content":"${HASH}"}}`,
	HASH,
])('finds the session in %s', text => expect(findSessionHash(text)).toBe(HASH));
