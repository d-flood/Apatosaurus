import { expect, test } from '@playwright/test';
import { placeCaretAtLineEnd } from './editor-helpers';

test.setTimeout(120_000);

test('an image starts its own page, and images and text follow each other in both windows', async ({
	page,
	context,
	baseURL,
}) => {
	page.setDefaultTimeout(10_000);
	await page.setViewportSize({ width: 1600, height: 1000 });
	const origin = baseURL!;
	await context.route('**/__iiif/*', async route => {
		const url = route.request().url();
		if (url.endsWith('.svg')) {
			await route.fulfill({
				contentType: 'image/svg+xml',
				body: '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="800"><rect width="600" height="800" fill="lightgray"/></svg>',
			});
			return;
		}
		const source = url.endsWith('a.json') ? 'A' : 'B';
		await route.fulfill({
			json: {
				'@context': 'http://iiif.io/api/presentation/3/context.json',
				id: url,
				type: 'Manifest',
				label: { en: [`Sync source ${source}`] },
				items: [1, 2].map(index => ({
					id: `${url}/canvas/${index}`,
					type: 'Canvas',
					width: 600,
					height: 800,
					label: { en: [`Canvas ${source}${index}`] },
					items: [
						{
							id: `${url}/page/${index}`,
							type: 'AnnotationPage',
							items: [
								{
									id: `${url}/annotation/${index}`,
									type: 'Annotation',
									motivation: 'painting',
									target: `${url}/canvas/${index}`,
									body: {
										id: `${origin}/__iiif/image.svg`,
										type: 'Image',
										format: 'image/svg+xml',
										width: 600,
										height: 800,
									},
								},
							],
						},
					],
				})),
			},
		});
	});
	await page.goto('/transcription/harness');
	await expect(page.getByTestId('harness-ready')).toBeVisible();
	await page.goto('/transcription/11111111-1111-4111-8111-111111111111');
	const firstLine = page.locator('[data-page-id="harness-page-1"] .line-content').first();
	await expect(firstLine).toBeVisible();
	await placeCaretAtLineEnd(firstLine);
	await page.getByRole('button', { name: 'Manuscript images', exact: true }).click();
	await page.getByLabel('Where are the images?').fill(`${origin}/__iiif/a.json`);
	await page.getByRole('button', { name: 'Add images', exact: true }).click();

	const image = page.getByRole('button', { name: /^Go to image/ });
	await expect(image).toHaveText('1 / 2');
	await page.getByRole('button', { name: 'Use for Harness Page 1', exact: true }).click();
	await expect(page.getByText('✓ Canvas A1 · Harness Page 1')).toBeVisible();

	await page.getByRole('button', { name: 'Next image', exact: true }).click();
	const pages = page.locator('.ProseMirror .page');
	await expect(pages).toHaveCount(2);
	await page.getByLabel('First line of the new page').click();
	await page.keyboard.type('λογος');
	await expect(pages).toHaveCount(3);
	await expect(pages.nth(1)).toContainText('λογος');
	await expect(page.getByText(/✓ Canvas A2/)).toBeVisible();
	await page.keyboard.type(' ην');
	await expect(page.getByText(/^Saved locally/)).toBeVisible();
	await expect(page.getByText('Open conflict copy')).toHaveCount(0);

	await placeCaretAtLineEnd(firstLine);
	await expect(image).toHaveText('1 / 2');

	await image.click();
	await page.getByRole('menuitem', { name: /Canvas A2/ }).click();
	await expect
		.poll(() =>
			pages.nth(1).evaluate(element => element.contains(getSelection()?.anchorNode ?? null))
		)
		.toBe(true);
	await placeCaretAtLineEnd(firstLine);
	await expect(image).toHaveText('1 / 2');

	const popupPromise = page.waitForEvent('popup');
	await page.getByRole('button', { name: 'Image options', exact: true }).click();
	await page.getByRole('button', { name: 'Open in a second window', exact: true }).click();
	const popup = await popupPromise;
	const popupImage = popup.getByRole('button', { name: /^Go to image/ });
	await expect(popupImage).toHaveText('1 / 2');
	await popup.getByRole('button', { name: 'Next image', exact: true }).click();
	await expect
		.poll(() =>
			pages.nth(1).evaluate(element => element.contains(getSelection()?.anchorNode ?? null))
		)
		.toBe(true);
	await placeCaretAtLineEnd(firstLine);
	await expect(popupImage).toHaveText('1 / 2');
	await popup.close();
	await expect(image).toHaveText('1 / 2');
});
