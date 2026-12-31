import { page } from '@vitest/browser/context';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';

import { downloadImage, forgetHtrToken, htrAccess, sendImage } from '../service.svelte';
import HtrTokenForm from './HtrTokenForm.svelte';

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
let answer: (url: string, init?: RequestInit) => Response;

beforeEach(() => {
	vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) =>
		answer(String(input), init)
	);
});
afterEach(() => {
	forgetHtrToken();
	vi.restoreAllMocks();
});

const problem = (status: number, code: string) =>
	Response.json({ error: { code, message: '' } }, { status });

async function enterToken(token: string) {
	const onAccepted = vi.fn();
	render(HtrTokenForm, { onAccepted, onCancel: vi.fn() });
	await page.getByLabelText('Access token', { exact: true }).last().fill(token);
	await page.getByRole('button', { name: 'Save' }).click();
	return onAccepted;
}

it('keeps a token only after the service accepts it', async () => {
	answer = (_url, init) =>
		new Headers(init?.headers).get('authorization') === 'Bearer good'
			? Response.json({ pages: { remaining: 20 } })
			: problem(401, 'unauthorized');

	const onAccepted = await enterToken('bad');
	await expect.element(page.getByRole('alert')).toHaveTextContent('did not accept');
	expect(htrAccess.token).toBeNull();

	await page.getByLabelText('Access token', { exact: true }).last().fill(' good ');
	await page.getByRole('button', { name: 'Save' }).click();
	await vi.waitFor(() => expect(onAccepted).toHaveBeenCalledOnce());
	expect(htrAccess.token).toBe('good');
});

it('forgets a revoked token, but not one that ran out of pages', async () => {
	answer = () => Response.json({ pages: { remaining: 1 } });
	const onAccepted = await enterToken('good');
	await vi.waitFor(() => expect(onAccepted).toHaveBeenCalledOnce());
	const image = new Blob([JPEG], { type: 'image/jpeg' });

	answer = () => problem(429, 'quota_exceeded');
	await expect(sendImage(image, 'ref')).rejects.toThrow('too few pages left');
	expect(htrAccess.token).toBe('good');

	answer = () => problem(401, 'unauthorized');
	await expect(sendImage(image, 'ref')).rejects.toThrow('did not accept');
	expect(htrAccess.token).toBeNull();
});

it('takes the first link that gives an image, whatever type the library claims', async () => {
	answer = url => {
		if (url.endsWith('/max')) return new Response('', { status: 400 });
		if (url.endsWith('/page')) return new Response('<html>');
		return new Response(JPEG, { headers: { 'content-type': 'application/octet-stream' } });
	};
	expect((await downloadImage(['https://a/max', 'https://a/page', 'https://a/full'])).type).toBe(
		'image/jpeg'
	);
	await expect(downloadImage(['https://a/max'])).rejects.toThrow('did not download');
});
