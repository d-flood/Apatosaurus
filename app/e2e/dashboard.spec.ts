import { expect, test, type Page } from '@playwright/test';
import {
	addIgntpTranscription,
	collateSharedVerse,
	placeCaretAtLineEnd,
	startTranscribing,
} from './editor-helpers';

test.setTimeout(120_000);

test('Continue resumes a collation at its current phase and About preserves the feature overview', async ({
	page,
}) => {
	const projectId = await createProject(page, 'Dashboard Romans');
	await addIgntpTranscription(page, projectId, 'NT_GRC_459_Rom.xml');
	await addIgntpTranscription(page, projectId, 'NT_GRC_010_Rom.xml');
	await collateSharedVerse(page, projectId);
	const collationPath = new URL(page.url()).pathname;

	await page.goto('/');
	const collationRow = page.getByRole('listitem').filter({ hasText: 'Collation' });
	await expect(collationRow).toContainText('Collation');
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
	await expect(page.getByRole('heading', { name: 'What would you like to do?' })).toBeVisible();
	await expect(banner).toHaveCount(0);

	const projectId = await createProject(page, 'Fresh Romans');
	await expect(banner).toContainText('saved only in this browser');
	await expect(banner.getByRole('link', { name: 'Keep a copy' })).toHaveAttribute(
		'href',
		'/data'
	);

	await addIgntpTranscription(page, projectId, 'NT_GRC_459_Rom.xml');
	await page.goto(`/projects/${projectId}/transcriptions`);
	await page.getByRole('listitem').getByRole('link', { name: 'GA 459' }).click();
	const line = page.locator('.line-content').filter({ hasText: /\S/ }).first();
	await placeCaretAtLineEnd(line);
	await page.keyboard.type(' fresh-edit');
	await expect(page.getByText('Unsaved local edits')).toBeVisible();
	await expect(banner).toBeVisible();

	await page.goto('/');
	await expect(page.getByRole('heading', { name: 'Continue where you left off' })).toBeVisible();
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
		'saved only in this browser'
	);
});

test('Start something creates in its named project', async ({ page }) => {
	const projectId = await createProject(page, 'Dashboard Creation');
	await page.goto('/');
	await page.getByRole('link', { name: /^Transcribe a manuscript/ }).click();
	await startTranscribing(page, 'Dashboard Witness', 'DASH');

	await page.goto(`/projects/${projectId}/transcriptions`);
	await expect(page.getByText('Dashboard Witness', { exact: true }).first()).toBeVisible();
});

test('a fresh profile shows the ways to start and nothing else', async ({ page }) => {
	await page.goto('/');

	const start = page.getByTestId('dashboard-start');
	await expect(start.getByRole('link', { name: /^Transcribe a manuscript/ })).toBeVisible();
	await expect(start.getByRole('link', { name: /^Add transcriptions/ })).toBeVisible();
	await expect(page.getByRole('heading', { name: 'Continue where you left off' })).toHaveCount(0);
	await expect(page.getByRole('heading', { name: 'Needs attention' })).toHaveCount(0);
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

test('another tab receives saved text', async ({ page, context }) => {
	const id = await createProject(page, 'Sources');
	await addIgntpTranscription(page, id, 'NT_GRC_P118_Rom.xml');
	await page.goto('/projects/' + id + '/transcriptions');
	await page.getByRole('list', { name: 'Transcriptions' }).getByRole('link').click();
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
