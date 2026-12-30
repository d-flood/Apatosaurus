import { expect, test, type Page } from '@playwright/test';
import { startTranscribing } from './editor-helpers';

test.setTimeout(120_000);

async function blockDatabase(page: Page) {
	await page.route(/db\.worker/, route => route.abort());
}

test('an unknown address offers a way back', async ({ page }) => {
	await page.goto('/nope');
	await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
	await page.getByRole('link', { name: 'Go to home' }).click();
	await expect(page).toHaveURL('/');
	await expect(page.getByRole('heading', { name: 'Page not found' })).toHaveCount(0);
});

test('a failed load shows its cause and recovers on reload', async ({ page }) => {
	await blockDatabase(page);
	await page.goto('/cbgm/unknown');
	await expect(page.getByRole('heading', { name: "This page didn't load" })).toBeVisible();
	await page.getByText('Technical details', { exact: true }).click();
	await expect(
		page.getByRole('main').getByText('Local database worker failed to start.')
	).toBeVisible();

	await page.unroute(/db\.worker/);
	await page.getByRole('button', { name: 'Reload page' }).click();
	await expect(page).toHaveURL('/projects');
});

test('home does not pose as a new workspace when the database fails', async ({ page }) => {
	await blockDatabase(page);
	await page.goto('/');
	await expect(page.getByRole('heading', { name: "Your work didn't load" })).toBeVisible();
	await expect(page.getByText('What would you like to do?')).toHaveCount(0);
});

test('missing documents link back to their lists', async ({ page }) => {
	await page.goto('/transcription/unknown');
	await expect(page.getByRole('heading', { name: 'Transcription not found' })).toBeVisible();
	await expect(page.getByRole('link', { name: 'Back to transcriptions' })).toBeVisible();

	await page.goto('/collation/unknown');
	await expect(page.getByRole('heading', { name: 'Collation not found' })).toBeVisible();
	await expect(page.getByRole('link', { name: 'Back to collations' })).toBeVisible();
});

test('a crashed page keeps the navbar working', async ({ page }) => {
	await page.goto('/transcription/new');
	await startTranscribing(page, 'Crash test', 'P1');
	const id = new URL(page.url()).pathname.split('/').at(-1);
	await page.evaluate(
		key => localStorage.setItem(key, 'not json'),
		`transcription:${id}:iiif-layout`
	);
	await page.reload();
	await expect(page.getByRole('heading', { name: 'This page stopped working' })).toBeVisible();

	await page
		.getByRole('navigation', { name: 'Primary' })
		.getByRole('link', { name: 'Transcriptions' })
		.click();
	await expect(page).toHaveURL('/projects');
	await expect(page.getByRole('heading', { name: 'This page stopped working' })).toHaveCount(0);
	await expect(page.getByRole('main')).toBeVisible();
});
