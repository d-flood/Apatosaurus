import { expect, test, type Page } from '@playwright/test';
import { placeCaretAtLineEnd } from './editor-helpers';

test.setTimeout(120_000);

test('Continue resumes a collation at its current phase and About preserves the feature overview', async ({
	page,
}) => {
	const projectId = await createProject(page, 'Dashboard Romans');
	await importRomansTranscription(page, projectId);
	await importRomansTranscription(page, projectId, 'NT_GRC_010_Rom.xml');
	const collationPath = await createRomansCollation(page, projectId);

	await page.goto('/');
	const collationRow = page.getByRole('listitem').filter({ hasText: 'Collation Rom' });
	await expect(collationRow).toContainText('Collation');
	await expect(collationRow).toContainText('Dashboard Romans');
	await collationRow.getByRole('link', { name: 'Open' }).click();
	await expect(page).toHaveURL(collationPath);

	await page.goto('/about');
	await expect(page.getByRole('heading', { name: 'Transcription Editor' })).toBeVisible();
	await expect(page.getByText('Automated alignment with interactive fine-tuning.')).toBeVisible();
	await expect(page.getByRole('heading', { name: 'Local and Offline First' })).toBeVisible();
});

test('a fresh user creates and edits a project without signing in, and a dismissible banner links to storage options', async ({
	page,
	context,
}) => {
	const banner = page.getByRole('region', { name: 'Storage', exact: true });
	await page.goto('/');
	await expect(page.getByRole('link', { name: 'Create your first project' })).toBeVisible();
	await expect(banner).toHaveCount(0);

	const projectId = await createProject(page, 'Fresh Romans');
	await expect(banner).toContainText('This browser only');
	await expect(banner.getByRole('link', { name: 'Storage options' })).toHaveAttribute(
		'href',
		'/data'
	);

	await importRomansTranscription(page, projectId);
	await page.goto(`/projects/${projectId}/transcriptions`);
	await page
		.locator('div.rounded-box', { hasText: 'GA 459' })
		.last()
		.getByRole('link', { name: 'Open' })
		.click();
	const line = page.locator('.line-content').filter({ hasText: /\S/ }).first();
	await placeCaretAtLineEnd(line);
	await page.keyboard.type(' fresh-edit');
	await expect(page.getByText('Unsaved local edits')).toBeVisible();
	await expect(banner).toBeVisible();

	await page.goto('/');
	await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
	await expect(
		page.getByRole('heading', { name: 'Choose where this project lives' })
	).toHaveCount(0);
	await banner.getByRole('button', { name: 'Dismiss' }).click();
	await expect(banner).toHaveCount(0);
	await page.goto('/projects');
	await expect(page.getByRole('heading', { name: 'Projects', level: 1 })).toBeVisible();
	await expect(banner).toHaveCount(0);

	const relaunched = await context.newPage();
	await relaunched.goto('/');
	await expect(relaunched.getByRole('region', { name: 'Storage', exact: true })).toContainText(
		'This browser only'
	);
});

test('Start something creates in its named project', async ({ page }) => {
	const projectId = await createProject(page, 'Dashboard Creation');
	await page.goto('/');
	await page.getByRole('link', { name: 'New Transcription in Dashboard Creation' }).click();
	await expect(page.getByRole('combobox', { name: 'Project*' })).toHaveValue(projectId);
	await fillTranscriptionForm(page, 'Dashboard Witness', 'DASH');
	await page.getByRole('button', { name: 'Create Transcription' }).click();
	await expect(page.getByRole('heading', { name: 'Dashboard Witness' })).toBeVisible({
		timeout: 30_000,
	});

	await page.goto(`/projects/${projectId}/transcriptions`);
	await expect(page.getByText('Dashboard Witness', { exact: true }).first()).toBeVisible();
});

test('a fresh profile shows only the first-project welcome card', async ({ page }) => {
	await page.goto('/');

	await expect(page.getByRole('link', { name: 'Create your first project' })).toBeVisible();
	await expect(page.getByRole('heading', { name: 'Continue where you left off' })).toHaveCount(0);
	await expect(page.getByRole('heading', { name: 'Needs attention' })).toHaveCount(0);
	await expect(page.getByRole('heading', { name: 'Start something' })).toHaveCount(0);
	await expect(page.getByRole('link', { name: 'About Apatosaurus' })).toHaveCount(0);
});

async function createProject(page: Page, name: string): Promise<string> {
	await page.goto('/projects');
	await expect(page.getByRole('heading', { name: 'Projects' })).toBeVisible();
	const input = page.getByPlaceholder('New project name');
	await input.fill(name);
	await input.press('Enter');
	await expect(page).toHaveURL(/\/projects\/[^/]+\/transcriptions$/);
	await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
	const match = new URL(page.url()).pathname.match(/^\/projects\/([^/]+)\/transcriptions$/);
	if (!match?.[1]) throw new Error(`Project URL did not identify ${name}`);
	return match[1];
}

async function importRomansTranscription(
	page: Page,
	projectId: string,
	file = 'NT_GRC_459_Rom.xml'
): Promise<void> {
	await page.goto(`/transcription/igntp?projectId=${projectId}`);
	await page.getByRole('combobox', { name: 'Import into project' }).selectOption(projectId);
	await page.getByRole('searchbox', { name: 'Search provided transcriptions' }).fill(file);
	await page.getByRole('checkbox', { name: file }).check();
	await page.getByRole('button', { name: 'Import Selected (1)' }).click();
	await expect(page.getByText(/^Imported (?!and ).+\.$/).last()).toBeVisible({ timeout: 60_000 });
}

async function createRomansCollation(page: Page, projectId: string): Promise<string> {
	await page.goto(`/collation/new?projectId=${projectId}`);
	await expect(page.getByRole('heading', { name: 'Verse Selector' })).toBeVisible({
		timeout: 30_000,
	});
	await expect(page.getByText('GA 459', { exact: true }).first()).toBeVisible({
		timeout: 30_000,
	});
	await page
		.getByRole('button', { name: /^Rom .* 2 witness sources/ })
		.first()
		.click();
	const memberName = await page.locator('span.min-w-0.truncate.font-mono').first().innerText();
	await page.getByRole('textbox', { name: /Segment name/ }).fill(memberName);
	const proceed = page.getByRole('button', { name: 'Proceed to Alignment' });
	await expect(proceed).toBeEnabled({ timeout: 30_000 });
	await proceed.click();
	await expect(page).toHaveURL(/\/collation\/[^/]+\/alignment$/);
	return new URL(page.url()).pathname;
}

async function fillTranscriptionForm(page: Page, title: string, siglum: string): Promise<void> {
	await page.locator('input[name="title"]').fill(title);
	await page.locator('input[name="siglum"]').fill(siglum);
	await page.locator('input[name="transcriber"]').fill('E2E Editor');
	await page.locator('input[name="repository"]').fill('E2E Library');
	await page.locator('input[name="settlement"]').fill('Test City');
	await page.locator('input[name="language"]').fill('Greek');
}

test('clearing one or all witness sources preserves the library and another tab receives saved text', async ({
	page,
	context,
}) => {
	const id = await createProject(page, 'Sources');
	await importRomansTranscription(page, id, 'NT_GRC_P118_Rom.xml');
	await page.goto('/collation/new?projectId=' + id);
	const source = page.getByRole('checkbox', { name: /Romans in P118/ });
	const all = page.getByRole('checkbox', { name: /Select all/ });
	await expect(source).toBeChecked();
	await source.uncheck();
	await expect(all).not.toBeChecked();
	await all.check();
	await expect(source).toBeChecked();
	await all.uncheck();
	await expect(source).not.toBeChecked();
	await expect(source).toBeEnabled();
	await page.goto('/projects/' + id + '/transcriptions');
	await page.getByRole('link', { name: 'Open', exact: true }).click();
	const lines = (p: Page) => p.locator('.ProseMirror .line-content').filter({ hasText: /\S/ });
	await expect(lines(page).first()).toBeVisible();
	const other = await context.newPage();
	await other.goto(page.url());
	await expect(lines(other).first()).toBeVisible();
	await page.bringToFront();
	await placeCaretAtLineEnd(lines(page).first());
	await page.keyboard.type(' ALPHAMARK');
	await expect(page.getByText('Unsaved local edits')).toBeVisible();
	await expect(page.getByText('Unsaved local edits')).toBeHidden({ timeout: 20000 });
	await other.bringToFront();
	await expect(lines(other).first()).toContainText('ALPHAMARK');
	await placeCaretAtLineEnd(lines(other).last());
	await other.keyboard.type(' BETAMARK');
	await expect(other.getByText('Unsaved local edits')).toBeVisible();
	await expect(other.getByText('Unsaved local edits')).toBeHidden({ timeout: 20000 });
	await page.reload();
	await expect(lines(page).first()).toContainText('ALPHAMARK');
	await expect(lines(page).last()).toContainText('BETAMARK');
});
