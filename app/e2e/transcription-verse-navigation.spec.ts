import { expect, test } from '@playwright/test';
import { addTeiTranscription } from './editor-helpers';

test('Go To changes verse without remounting the editor', async ({ page }) => {
	await addTeiTranscription(page, null, 'Verse navigation', 'VN');
	const editor = page.locator('.tiptap');
	await expect(editor).toBeVisible();
	const options = page.locator('#transcription-verse-index option');
	await expect.poll(() => options.count()).toBeGreaterThanOrEqual(2);
	const identifier = await options.nth(1).getAttribute('value');
	if (!identifier) throw new Error('Missing indexed verse');
	await editor.evaluate(element => {
		(element as HTMLElement).dataset.probe = '1';
	});
	await page.getByPlaceholder('Select or type a verse').fill(identifier);
	await page.getByRole('button', { name: 'Go To', exact: true }).click();
	await expect
		.poll(() => new URL(page.url()).searchParams.get('verse'))
		.toBe(identifier.split(':').at(-1));
	await expect(page.locator('.tiptap[data-probe="1"]')).toBeVisible();
	await page.setViewportSize({ width: 390, height: 844 });
	const toggle = page.getByRole('button', { name: 'Versions, verse and tutorials' });
	await toggle.click();
	const last = await options.last().getAttribute('value');
	if (!last) throw new Error('Missing final verse');
	const short = last.split(' ').at(-1)!;
	await page.getByPlaceholder('Select or type a verse').fill(short);
	await page.getByRole('button', { name: 'Go To', exact: true }).click();
	await expect(toggle).toHaveAttribute('aria-expanded', 'false');
	await expect
		.poll(() => new URL(page.url()).searchParams.get('verse'))
		.toBe(short.split(':').at(-1));
	const [chapter, verse] = short.split(':');
	const target = page
		.locator('.tiptap [data-chapter="' + chapter + '"][data-verse="' + verse + '"]')
		.first();
	await expect(target).toBeInViewport();
	await expect
		.poll(async () => {
			const [a, b] = await Promise.all([toggle.boundingBox(), target.boundingBox()]);
			return a && b && b.y >= a.y + a.height;
		})
		.toBe(true);
	await expect(page.locator('.tiptap[data-probe="1"]')).toBeVisible();
});
