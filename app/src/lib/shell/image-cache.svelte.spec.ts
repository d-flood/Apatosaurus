import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { clearImageCache, getImageCacheSize, handleImageRequest } from './image-cache';
import { IMAGE_CACHE_NAME } from './offline-cache-policy';

const storage = vi.hoisted(() => ({ isNearQuota: false }));
vi.mock('./capabilities', () => ({ getStorageEstimate: async () => storage }));

const IMAGE = 'https://images.test/page.jpg';
const INFO = 'https://images.test/iiif/p1/info.json';
const network = vi.fn<typeof fetch>();
const LARGE_ENOUGH_TO_TRIM = 'x'.repeat(25 * 1024 * 1024);

beforeEach(async () => {
	await clearImageCache();
	network.mockReset();
	vi.stubGlobal('fetch', network);
	storage.isNearQuota = false;
});

afterEach(() => vi.unstubAllGlobals());

async function load(url: string, init: RequestInit = { mode: 'no-cors' }): Promise<string> {
	const work: Promise<unknown>[] = [];
	const response = await handleImageRequest(new Request(url, init), saved => work.push(saved));
	const text = await response.text();
	await Promise.all(work);
	return text;
}

function image(body: string, headers: Record<string, string> = {}): Response {
	return new Response(body, { headers: { 'content-type': 'image/jpeg', ...headers } });
}

async function savedUrls(): Promise<string[]> {
	const requests = await (await caches.open(IMAGE_CACHE_NAME)).keys();
	return requests.map(request => request.url);
}

async function resizeRecord(url: string, bytes: number, usedAt: number): Promise<void> {
	const db = await new Promise<IDBDatabase>(resolve => {
		const request = indexedDB.open('apatosaurus-image-cache');
		request.onsuccess = () => resolve(request.result);
	});
	const transaction = db.transaction('images', 'readwrite');
	transaction.objectStore('images').put({ url, bytes, usedAt });
	await new Promise(resolve => (transaction.oncomplete = resolve));
	db.close();
}

it('opens a viewed image again without the network', async () => {
	network.mockResolvedValueOnce(image('page'));
	expect(await load(IMAGE)).toBe('page');
	expect(await load(IMAGE)).toBe('page');
	expect(network).toHaveBeenCalledOnce();
	expect(await getImageCacheSize()).toBe(4);
});

it('finds a CSNTM image again under its next signed link', async () => {
	const signed = (token: string) =>
		`https://collections.csntm.org/image-service/t/${token}/iiif/GA1/default/1r/1/full/256,/0/default.jpg`;
	network.mockResolvedValueOnce(image('page'));
	expect(await load(signed('v2.100.abc'))).toBe('page');
	expect(await load(signed('v2.200.def'))).toBe('page');
	expect(network).toHaveBeenCalledOnce();
});

it('shows but does not save images from a site without CORS, and asks it only once', async () => {
	network.mockRejectedValueOnce(new TypeError('CORS'));
	network.mockImplementation(async () => new Response('hidden'));
	const url = 'https://no-cors.test/page.jpg';
	expect(await load(url)).toBe('hidden');
	expect(await load(url)).toBe('hidden');
	expect(network).toHaveBeenCalledTimes(3);
	expect(await savedUrls()).toEqual([]);
});

it.each([
	[
		'an error',
		new Response('missing', { status: 404, headers: { 'content-type': 'image/png' } }),
	],
	['a web page', new Response('sign in', { headers: { 'content-type': 'text/html' } })],
	['an image its site forbids storing', image('page', { 'cache-control': 'no-store' })],
])('does not save %s', async (_, response) => {
	network.mockResolvedValueOnce(response);
	await load(IMAGE, { mode: 'cors' });
	expect(await savedUrls()).toEqual([]);
});

it('uses saved image details only when the network fails', async () => {
	network.mockResolvedValueOnce(Response.json('old'));
	network.mockResolvedValueOnce(Response.json('new'));
	network.mockRejectedValueOnce(new TypeError('offline'));
	expect(await load(INFO, { mode: 'cors' })).toBe('"old"');
	expect(await load(INFO, { mode: 'cors' })).toBe('"new"');
	expect(await load(INFO, { mode: 'cors' })).toBe('"new"');
});

it('removes the least recently viewed images beyond the limit', async () => {
	const url = (name: string) => `https://images.test/${name}.jpg`;
	network.mockImplementation(async () => image('page'));
	for (const name of ['a', 'b', 'c']) await load(url(name));
	const size = 200 * 1024 * 1024;
	await resizeRecord(url('a'), size, 1);
	await resizeRecord(url('b'), size, 2);
	await resizeRecord(url('c'), size, 3);
	await load(url('a'));

	network.mockResolvedValueOnce(image(LARGE_ENOUGH_TO_TRIM));
	await load(url('d'));

	expect((await savedUrls()).toSorted()).toEqual([url('a'), url('c'), url('d')]);
	expect(await getImageCacheSize()).toBe(2 * size + LARGE_ENOUGH_TO_TRIM.length);
});

it('keeps no images when browser storage is nearly full', async () => {
	storage.isNearQuota = true;
	network.mockResolvedValueOnce(image(LARGE_ENOUGH_TO_TRIM));
	await load(IMAGE);
	expect(await savedUrls()).toEqual([]);
	expect(await getImageCacheSize()).toBe(0);
});
