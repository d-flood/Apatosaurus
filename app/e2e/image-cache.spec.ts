import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, test } from '@playwright/test';

const SVG =
	'<svg xmlns="http://www.w3.org/2000/svg" width="600" height="800"><rect width="600" height="800" fill="tan"/></svg>';

test('keeps viewed images on this device except restricted ones', async ({ page }) => {
	test.setTimeout(120_000);
	const served: string[] = [];
	const library = createServer((request, response) => {
		served.push(request.url!);
		response.setHeader('content-type', 'image/svg+xml');
		response.setHeader('cache-control', 'no-cache');
		if (request.url !== '/without-cors.svg')
			response.setHeader('access-control-allow-origin', '*');
		response.end(SVG);
	});
	await new Promise<void>(resolve => library.listen(0, '127.0.0.1', resolve));
	const origin = `http://127.0.0.1:${(library.address() as AddressInfo).port}`;
	const savedImages = () =>
		page.evaluate(async () =>
			(await (await caches.open('apato-images')).keys()).map(request => request.url)
		);
	const showsImage = (name: string) =>
		page.evaluate(async url => {
			const image = new Image();
			image.src = url;
			return image.decode().then(
				() => true,
				() => false
			);
		}, `${origin}/${name}`);
	const intfPage = (folio: string, id: string, accessLevel: number, name: string) => ({
		folio,
		pageID: id,
		sortOrder: id,
		images: { image: { accessLevel, webFriendlyURL: `${origin}/${name}` } },
	});

	try {
		await page.goto('/transcription/harness');
		await expect(page.getByTestId('harness-ready')).toBeVisible();
		await page.evaluate(() => navigator.serviceWorker.ready);
		await page.goto('/transcription/11111111-1111-4111-8111-111111111111');
		await page.getByRole('button', { name: 'Manuscript images', exact: true }).click();
		await page.getByLabel('Where are the images?').fill(
			JSON.stringify({
				data: {
					manuscript: {
						docID: '20001',
						primaryName: '01',
						pages: {
							page: [
								intfPage('1r', '1', 0, 'open.svg'),
								intfPage('1v', '2', 1, 'restricted.svg'),
							],
						},
					},
				},
			})
		);
		await page.getByRole('button', { name: 'Add images', exact: true }).click();
		await expect.poll(savedImages).toEqual([`${origin}/open.svg`]);
		await page.getByRole('button', { name: 'Next image', exact: true }).click();
		await expect.poll(() => served).toContain('/restricted.svg');
		expect(await showsImage('without-cors.svg')).toBe(true);
		expect(await savedImages()).toEqual([`${origin}/open.svg`]);

		library.closeAllConnections();
		await new Promise(resolve => library.close(resolve));
		await page.goto('/data');
		expect(await showsImage('open.svg')).toBe(true);
		expect(await showsImage('without-cors.svg')).toBe(false);

		await page.getByText('Advanced', { exact: true }).click();
		await page.getByRole('button', { name: 'Clear saved images' }).click();
		await expect(page.getByRole('button', { name: 'Clear saved images' })).toBeHidden();
		expect(await savedImages()).toEqual([]);
	} finally {
		library.close();
	}
});
