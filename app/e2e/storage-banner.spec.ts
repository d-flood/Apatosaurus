import { expect, test, type Page } from '@playwright/test';
import { FakeGoogleSignIn } from './fake-google-sign-in';

test.use({ serviceWorkers: 'block' });

function storageBanner(page: Page) {
	return page.getByRole('region', { name: 'Storage', exact: true });
}

async function createProject(page: Page, name: string): Promise<void> {
	await page.goto('/projects');
	await page.getByPlaceholder('New project name').fill(name);
	await page.getByRole('button', { name: 'Create', exact: true }).click();
	await expect(page).toHaveURL(/\/projects\/[^/]+\/transcriptions$/);
}

test('signing out while keeping projects shows a persistent signed-out banner with Sign in', async ({
	page,
}) => {
	const harness = new FakeGoogleSignIn();
	await harness.install(page);
	await page.goto(`/auth/google/start?return_to=${encodeURIComponent('/projects')}`);
	await expect(page.getByRole('heading', { name: 'Projects', level: 1 })).toBeVisible();
	await expect(
		page.getByRole('combobox', { name: 'Location', exact: true }).locator('option:checked')
	).toContainText('scholar@example.com');
	await createProject(page, 'Banner Romans');
	await expect(storageBanner(page)).toHaveCount(0);

	await page.goto('/data');
	await page.getByRole('button', { name: 'Sign out', exact: true }).click();
	const dialog = page.getByRole('dialog', { name: 'Sign out' });
	await expect(dialog.getByRole('radio', { name: /Keep on this device/ })).toBeChecked();
	await dialog.getByRole('button', { name: 'Sign out' }).click();
	await expect(dialog).toBeHidden();

	await page.goto('/projects');
	const banner = storageBanner(page);
	await expect(banner).toContainText('Banner Romans');
	await expect(banner).toContainText('scholar@example.com');
	await expect(banner).toContainText('Signed out');
	const picker = page.getByRole('combobox', { name: 'Location', exact: true });
	await expect(picker).toHaveValue('');
	const disabledAccount = picker.locator('option').filter({ hasText: 'Google Drive' });
	await expect(disabledAccount).toContainText('Signed out');
	await expect(disabledAccount).toHaveJSProperty('disabled', true);
	await page.getByRole('link', { name: 'Restore a ZIP', exact: true }).click();
	await expect(page.getByPlaceholder('New project name')).toBeHidden();
	await expect(page.getByRole('combobox', { name: 'Import location' })).toHaveValue('');
	await page.getByRole('link', { name: 'New project', exact: true }).click();
	await expect(banner.getByRole('button', { name: 'Dismiss' })).toHaveCount(0);

	await banner.getByRole('button', { name: 'Sign in', exact: true }).click();
	await expect(page.getByRole('heading', { name: 'Projects', level: 1 })).toBeVisible();
	await expect(page).toHaveURL(/\/projects$/);
	await expect(storageBanner(page)).toHaveCount(0);
});

test('a phone banner names the affected project and offers storage choices', async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await createProject(page, 'Phone Romans');
	const banner = storageBanner(page);
	await expect(banner).toContainText('Phone Romans');
	await expect(banner).toContainText('saved only in this browser');
	await banner.getByRole('link', { name: 'Keep a copy' }).click();
	await expect(page.getByRole('button', { name: 'Sign in with Google Drive' })).toBeVisible();
	await expect(page.getByRole('button', { name: 'Sign in with Dropbox' })).toBeVisible();
	await expect(page.getByRole('button', { name: 'Export all projects' })).toBeVisible();
});

test('the browser-only warning identifies a different project than the synced one on screen', async ({
	page,
}) => {
	const harness = new FakeGoogleSignIn();
	await harness.install(page);
	await page.goto('/auth/google/start?return_to=%2Fprojects');
	const picker = page.getByRole('combobox', { name: 'Location', exact: true });
	await expect(picker.locator('option:checked')).toContainText('scholar@example.com');
	await page.getByPlaceholder('New project name').fill('Corinthians');
	await page.getByRole('button', { name: 'Create', exact: true }).click();
	await expect(page).toHaveURL(/\/projects\/[^/]+\/transcriptions$/);
	const projectUrl = page.url();
	await page.goto('/projects');
	await picker.selectOption({ value: '' });
	await page.getByPlaceholder('New project name').fill('Romans');
	await page.getByRole('button', { name: 'Create', exact: true }).click();
	await expect(page).toHaveURL(/\/projects\/[^/]+\/transcriptions$/);
	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto(projectUrl);
	const banner = storageBanner(page);
	await expect(banner).toContainText('Romans is saved only in this browser.');
	await expect(banner).not.toContainText('Corinthians');
	await expect(page.getByRole('heading', { name: 'Corinthians' })).toBeVisible();
	await expect(page.getByRole('link', { name: /scholar@example.com.*Synced/ })).toBeVisible();
	await expect
		.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
		.toBe(true);
});
