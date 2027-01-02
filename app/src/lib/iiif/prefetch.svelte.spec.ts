import { afterEach, expect, it, vi } from 'vitest';

import { loadAfter } from './prefetch';

const image = (name: string) =>
	`${location.origin}/favicon.ico?image=${name}-${crypto.randomUUID()}`;
const requests = (url: string) => performance.getEntriesByName(url).length;
const show = (url: string) => Object.assign(new Image(), { src: url }).decode();

let stop = () => {};
afterEach(() => stop());

it('loads the next image only once the shown one has arrived', async () => {
	const [shown, next] = [image('shown'), image('next')];
	stop = loadAfter(shown, next);
	await show(image('other'));
	expect(requests(next)).toBe(0);
	await show(shown);
	await vi.waitFor(() => expect(requests(next)).toBe(1));
});

it('loads nothing once the reader has moved on', async () => {
	const [shown, next] = [image('shown'), image('next')];
	loadAfter(shown, next)();
	await show(shown);
	await new Promise(resolve => setTimeout(resolve, 200));
	expect(requests(next)).toBe(0);
});
