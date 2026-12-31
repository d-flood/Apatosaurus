import type { PluginContext } from '@triiiceratops/plugin-sdk';
import { page } from '@vitest/browser/context';
import { flushSync } from 'svelte';
import type { ImageFetch } from 'triiiceratops';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';

import CsntmImagePrompt from './components/CsntmImagePrompt.svelte';
import { completeCsntmSignIn, signOutOfCsntm } from './csntm-session.svelte';
import { csntmFullImageUrl, csntmPlugin } from './csntmPlugin.svelte';

const CSNTM = 'https://collections.csntm.org';
const SERVICE = `${CSNTM}/image-service/iiif/GA1/default/1r/1.jpg`;
const TILE = 'full/512,/0/default.jpg';

let accountOpensImage: boolean;
let signature: number;
let storedAs: string;
let requests: Request[];
let imageFetch: ImageFetch | null;
let unmountPlugin: () => void;

const signed = (version: number) => `${CSNTM}/image-service/t/v2.${version}/${storedAs}`;
const sent = (ending: string) => requests.filter(request => request.url.endsWith(ending));

beforeEach(() => {
	accountOpensImage = true;
	signature = 1;
	storedAs = 'ptif/abc';
	requests = [];
	vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
		const request = new Request(input, init);
		requests.push(request);
		if (request.url.endsWith('/oauth/token/'))
			return Response.json({ access_token: 'granted', expires_in: 60 });
		if (request.url.endsWith('/info.json')) {
			const signedIn = request.headers.get('authorization') === 'Bearer granted';
			return signedIn && accountOpensImage
				? Response.json({ id: signed(signature) })
				: Response.json({}, { status: 401 });
		}
		const opens = !request.url.startsWith(CSNTM) || request.url.startsWith(signed(signature));
		return new Response('', { status: opens ? 200 : 401 });
	});
	unmountPlugin = csntmPlugin.view.mount(document.createElement('div'), {
		surface: { setAvailable() {} },
		viewerState: { setImageFetch: (fetcher: ImageFetch | null) => (imageFetch = fetcher) },
	} as unknown as PluginContext);
});
afterEach(async () => {
	unmountPlugin();
	await signOutOfCsntm();
	localStorage.clear();
	vi.restoreAllMocks();
});

async function signIn() {
	localStorage.setItem('csntmSignIn', JSON.stringify({ verifier: 'v', state: 's' }));
	await completeCsntmSignIn(new URLSearchParams('state=s&code=c'));
	flushSync();
}
const openInfo = () => imageFetch!(`${SERVICE}/info.json`);
const openTile = (version: number) => imageFetch!(`${signed(version)}/${TILE}`);

it('offers to sign in when CSNTM refuses the image, and gives the viewer a new try after', async () => {
	render(CsntmImagePrompt, { service: SERVICE });
	const beforeSignIn = imageFetch;
	expect((await openInfo()).status).toBe(401);
	await expect.element(page.getByRole('button', { name: 'Sign in to CSNTM' })).toBeVisible();

	await signIn();
	expect(imageFetch).not.toBe(beforeSignIn);
	expect((await openInfo()).status).toBe(200);
	await expect
		.element(page.getByRole('region', { name: 'Restricted image' }))
		.not.toBeInTheDocument();
});

it('says when the account does not open the image', async () => {
	accountOpensImage = false;
	await signIn();
	render(CsntmImagePrompt, { service: SERVICE });
	await openInfo();
	await expect
		.element(page.getByRole('region', { name: 'Restricted image' }))
		.toHaveTextContent('Your CSNTM account does not open this image.');
});

it('sends the access to CSNTM only', async () => {
	await signIn();
	await imageFetch!('https://collections.csntm.org.evil.test/info.json');
	await imageFetch!('https://images.test/info.json');
	expect(requests.slice(-2).map(({ headers }) => headers.has('authorization'))).toEqual([
		false,
		false,
	]);
});

it('never relies on a CSNTM cookie', async () => {
	await signIn();
	await openInfo();
	signature = 2;
	await openTile(1);
	await signOutOfCsntm();
	expect(sent('/info.json')).toHaveLength(2);
	expect(requests.filter(({ credentials }) => credentials !== 'omit')).toEqual([]);
});

it('renews expired links once for all the tiles that need them', async () => {
	await signIn();
	await openInfo();
	signature = 2;
	const tiles = await Promise.all([openTile(1), openTile(1), openTile(1)]);
	expect(tiles.map(({ status }) => status)).toEqual([200, 200, 200]);
	expect(sent('/info.json')).toHaveLength(2);

	requests = [];
	expect((await openTile(1)).status).toBe(200);
	expect(requests).toHaveLength(1);
});

it('stops asking when CSNTM no longer renews the links', async () => {
	storedAs = 'ptif/withdrawn';
	await signIn();
	await openInfo();
	signature = 2;
	accountOpensImage = false;
	expect((await openTile(1)).status).toBe(401);
	expect((await openTile(1)).status).toBe(401);
	expect(sent('/info.json')).toHaveLength(2);

	render(CsntmImagePrompt, { service: SERVICE });
	await expect.element(page.getByRole('button', { name: 'Sign in again' })).toBeVisible();
});

it('finds the whole image at its signed address', async () => {
	await expect(csntmFullImageUrl(SERVICE)).rejects.toThrow('CSNTM did not open this image.');
	await signIn();
	expect(await csntmFullImageUrl(SERVICE)).toBe(`${signed(1)}/full/max/0/default.jpg`);
});

it('lets go of the viewer with the plugin', () => {
	unmountPlugin();
	expect(imageFetch).toBeNull();
});
