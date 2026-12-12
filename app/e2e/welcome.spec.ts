import { expect, test } from '@playwright/test';
import { FakeGoogleSignIn } from './fake-google-sign-in';

test.use({ serviceWorkers: 'block', storageState: { cookies: [], origins: [] } });

const HEADLINE = 'Welcome to Apatosaurus';

async function apatosaurusFolderNames(harness: FakeGoogleSignIn): Promise<string[]> {
	const root = harness.drive.findByName('Apatosaurus');
	if (!root) return [];
	const params = new URLSearchParams({
		q: `'${root.id}' in parents and trashed = false`,
		pageSize: '100',
		supportsAllDrives: 'true',
	});
	const response = await harness.drive.fetch(
		`https://www.googleapis.com/drive/v3/files?${params}`,
		{ headers: { Authorization: `Bearer ${await harness.drive.tokens.getAccessToken()}` } }
	);
	const { files } = (await response.json()) as { files: { name: string }[] };
	return files.map(file => file.name);
}

test('a fresh device opening the Dashboard or Projects lands on the welcome page, but About does not', async ({
	page,
}) => {
	for (const path of ['/', '/projects']) {
		await page.goto(path);
		await expect(page).toHaveURL(/\/welcome$/);
		await expect(page.getByRole('heading', { name: HEADLINE, level: 1 })).toBeVisible();
		await expect(page.getByRole('navigation', { name: 'Primary' })).toHaveCount(0);
	}

	await page.goto('/about');
	await expect(page.getByRole('heading', { name: 'Apatosaurus', level: 1 })).toBeVisible();
	await expect(page).toHaveURL(/\/about$/);
});

test('continuing without signing in reaches Projects, and the Dashboard then opens', async ({
	page,
}) => {
	await page.goto('/');
	await page.getByRole('link', { name: 'Create a project' }).click();
	await expect(page.getByRole('heading', { name: 'Projects', level: 1 })).toBeVisible();
	await expect(page).toHaveURL(/\/projects$/);

	await page.goto('/');
	await expect(page.getByRole('link', { name: 'Create your first project' })).toBeVisible();
	await expect(page.getByRole('heading', { name: HEADLINE })).toHaveCount(0);
	await expect(page).not.toHaveURL(/\/welcome$/);
});

test('opening a storage account lets the scholar choose an identified Drive folder', async ({
	page,
}) => {
	const harness = new FakeGoogleSignIn();
	await harness.install(page);
	await page.goto('/');
	await page.getByRole('link', { name: 'Open from a folder or account' }).click();
	await page.getByRole('button', { name: 'Sign in with Google Drive' }).click();
	await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
	await page.getByRole('link', { name: 'Open projects', exact: true }).click();
	await expect(
		page.getByRole('combobox', { name: 'Location', exact: true }).locator('option:checked')
	).toContainText('scholar@example.com');
	await page.getByRole('link', { name: 'Restore a ZIP', exact: true }).click();
	await expect(page.getByPlaceholder('New project name')).toBeHidden();
	await expect(page.getByRole('combobox', { name: 'Import location' })).toHaveValue('');
	await page.getByRole('link', { name: 'New project', exact: true }).click();
	await page.getByPlaceholder('New project name').fill('Welcome Romans');
	await page.getByRole('button', { name: 'Create', exact: true }).click();
	await expect(page).toHaveURL(/\/projects\/[^/]+\/transcriptions$/);
	await expect
		.poll(() => apatosaurusFolderNames(harness), { timeout: 30_000 })
		.toContainEqual(expect.stringMatching(/^welcome-romans-/));
});

test('a project can stay in the browser offline', async ({ page, context }) => {
	await page.goto('/projects');
	await page.getByRole('link', { name: 'Create a project' }).click();
	await expect(page.getByRole('combobox', { name: 'Location', exact: true })).toHaveValue('');
	await context.setOffline(true);
	await page.getByPlaceholder('New project name').fill('Offline work');
	await expect(page.getByRole('button', { name: 'Create', exact: true })).toBeEnabled();
	await expect(page.getByText(/Clearing site data/).first()).toBeVisible();
});

test('a cancelled sign-in can be retried without losing the storage page', async ({ page }) => {
	const harness = new FakeGoogleSignIn();
	await harness.install(page);
	harness.cancelNextSignIn();
	await page.goto('/welcome');
	await page.getByRole('link', { name: 'Open from a folder or account' }).click();
	await page.getByRole('button', { name: 'Sign in with Google Drive' }).click();
	const alert = page.getByRole('alert').filter({ hasText: 'Sign-in was cancelled.' });
	await expect(alert).toBeVisible();
	await alert.getByRole('button', { name: 'Sign in with Google Drive' }).click();
	await expect(alert).toBeHidden();
	await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
	await expect(page).toHaveURL(/\/data$/);
});

test('creation and import wait for the signed-in personal location', async ({ page }) => {
	const harness = new FakeGoogleSignIn();
	await harness.install(page);
	let releaseProfile!: () => void;
	const holdProfile = new Promise<void>(resolve => {
		releaseProfile = resolve;
	});
	await page.route('https://openidconnect.googleapis.com/v1/userinfo', async route => {
		await holdProfile;
		await route.fallback();
	});
	try {
		await page.goto('/auth/google/start?return_to=%2Fprojects');
		await page.getByPlaceholder('New project name').fill('Ready Romans');
		await expect(page.getByRole('button', { name: 'Create', exact: true })).toBeDisabled();
		await expect(page.locator('input[type="file"]')).toBeDisabled();
	} finally {
		releaseProfile();
	}
	await expect(
		page.getByRole('combobox', { name: 'Location', exact: true }).locator('option:checked')
	).toContainText('scholar@example.com');
	await page.getByRole('button', { name: 'Create', exact: true }).click();
	await expect(page).toHaveURL(/\/projects\/[^/]+\/transcriptions$/);
	await expect
		.poll(() => apatosaurusFolderNames(harness), { timeout: 30_000 })
		.toContainEqual(expect.stringMatching(/^ready-romans-/));
});

test('on a phone all three starting actions fit the viewport and ZIP restore opens import', async ({
	page,
}) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto('/welcome');
	const links = page.getByRole('main').getByRole('link');
	await expect(links).toHaveCount(3);
	await expect
		.poll(async () =>
			links.evaluateAll(elements =>
				elements.every((el, index) => {
					const rect = el.getBoundingClientRect();
					return (
						rect.width > 0 &&
						rect.left >= 0 &&
						rect.right <= window.innerWidth &&
						(!index || elements[index - 1].getBoundingClientRect().bottom <= rect.top)
					);
				})
			)
		)
		.toBe(true);
	await page.getByRole('link', { name: 'Restore a ZIP' }).click();
	await expect(page).toHaveURL(/\/projects#restore$/);
	await expect(page.getByRole('heading', { name: 'Import Project Backup' })).toBeVisible();
	await expect(page.getByPlaceholder('New project name')).toBeHidden();
});

test('a phone retains the project name across sign-in and keeps the account in bounds', async ({
	page,
}) => {
	await page.setViewportSize({ width: 390, height: 844 });
	const harness = new FakeGoogleSignIn();
	await harness.install(page);
	await page.goto('/');
	await page.getByRole('link', { name: 'Create a project' }).click();
	const name = page.getByPlaceholder('New project name');
	await name.fill('Draft Romans');
	await page.getByRole('link', { name: 'Connect an account' }).click();
	await page.getByRole('button', { name: 'Sign in with Google Drive' }).click();
	await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
	await page.getByRole('link', { name: 'Open projects', exact: true }).click();
	await expect(name).toHaveValue('Draft Romans');
	await expect(
		page.getByRole('combobox', { name: 'Location', exact: true }).locator('option:checked')
	).toContainText('scholar@example.com');
	await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
	await page.getByRole('button', { name: 'Create', exact: true }).click();
	await expect(page).toHaveURL(/\/projects\/[^/]+\/transcriptions$/);
	await page.goto('/projects');
	await expect(name).toHaveValue('');
});
