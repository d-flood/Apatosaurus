import { expect, test, type Page } from '@playwright/test';
import { addIgntpTranscription, collateSharedVerse } from './editor-helpers';

test.setTimeout(120_000);

test('project libraries are clean worklists and collation configuration lives in settings', async ({
	page,
}) => {
	await createProjectWithoutNavigation(page, 'Clean Libraries');
	const projectIds = await readProjectIdsByName(page);
	const projectId = projectIds['Clean Libraries'];
	expect(projectId).toBeTruthy();
	await seedProjectDocuments(page, projectId);

	await page.goto(`/projects/${projectId}/transcriptions`);
	const transcriptionRow = page.getByRole('listitem').filter({ hasText: 'GA 459' });
	await expect(transcriptionRow).toContainText('459');
	await expect(transcriptionRow).toContainText('Updated');
	await expect(transcriptionRow.getByRole('link', { name: 'GA 459' })).toBeVisible();
	await expect(page.getByText('Text used for correctors', { exact: true })).toHaveCount(0);
	await expect(page.getByRole('heading', { name: 'Copies from other projects' })).toHaveCount(0);

	await page.goto(`/projects/${projectId}/settings`);
	await expect(page.getByRole('heading', { name: 'Details' })).toBeVisible();
	await expect(page.getByRole('heading', { name: 'How texts are compared' })).toBeVisible();
	await expect(page.getByText('Text used for correctors', { exact: true })).toBeVisible();
	await expect(page.getByRole('heading', { name: 'Copies from other projects' })).toBeVisible();

	const lowercaseToggle = page.getByRole('checkbox', { name: /Ignore capital letters/ });
	await lowercaseToggle.check();
	await expect(page.getByText('Saving project settings')).toHaveCount(0, { timeout: 30_000 });
	const treatment = page.getByRole('combobox', { name: /^Text used for correctors of/ }).first();
	await treatment.selectOption('full');
	await expect(page.getByText('Saving project settings')).toHaveCount(0, { timeout: 30_000 });
	const correctorToggle = page
		.getByRole('group', { name: /^Hands to collate/ })
		.getByRole('checkbox')
		.last();
	await correctorToggle.uncheck();
	await expect(page.getByText('Saving project settings')).toHaveCount(0, { timeout: 30_000 });
	await page.reload();
	await expect(lowercaseToggle).toBeChecked();
	await expect(treatment).toHaveValue('full');
	await expect(correctorToggle).not.toBeChecked();

	await page.goto(`/projects/${projectId}/collations`);
	const collationRow = page.getByRole('listitem').filter({ hasText: 'witnesses' });
	await expect(collationRow).toBeVisible();
	await collationRow.getByLabel(/More actions/).click();
	page.once('dialog', dialog => dialog.dismiss());
	await collationRow.getByRole('button', { name: 'Delete' }).click();
	await expect(collationRow).toBeVisible();
	page.once('dialog', dialog => dialog.accept());
	await collationRow.getByRole('button', { name: 'Delete' }).click();
	await expect(collationRow).toHaveCount(0);
	await page.reload();
	await expect(page.getByRole('listitem').filter({ hasText: 'witnesses' })).toHaveCount(0);

	await page.goto(`/projects/${projectId}/transcriptions`);
	const persistedTranscriptionRow = page.getByRole('listitem').filter({ hasText: 'GA 459' });
	await persistedTranscriptionRow.getByLabel(/More actions/).click();
	page.once('dialog', dialog => dialog.dismiss());
	await persistedTranscriptionRow.getByRole('button', { name: 'Delete' }).click();
	await expect(persistedTranscriptionRow).toBeVisible();
	page.once('dialog', dialog => dialog.accept());
	await persistedTranscriptionRow.getByRole('button', { name: 'Delete' }).click();
	await expect(persistedTranscriptionRow).toHaveCount(0);
	await page.reload();
	await expect(page.getByRole('listitem').filter({ hasText: 'GA 459' })).toHaveCount(0);
});

test('project workspace sections are bookmarkable and stay isolated across tabs', async ({
	context,
	page,
}) => {
	await createProject(page, 'Workspace Alpha');
	await createProject(page, 'Workspace Beta');
	const projectIds = await readProjectIdsByName(page);
	const alphaId = projectIds['Workspace Alpha'];
	const betaId = projectIds['Workspace Beta'];
	expect(alphaId).toBeTruthy();
	expect(betaId).toBeTruthy();

	await page.goto(`/projects/${alphaId}/transcriptions`);
	await expect(page.getByRole('heading', { name: 'Workspace Alpha' })).toBeVisible();
	await expect(page.getByRole('heading', { name: 'Transcriptions' })).toBeVisible();
	await expect
		.poll(() => page.evaluate(() => localStorage.getItem('lastOpenedProjectId')))
		.toBe(alphaId);

	const sections = [
		{ name: 'Collations', path: 'collations', heading: 'Collations' },
		{ name: 'Settings', path: 'settings', heading: 'Details' },
		{ name: 'Location', path: 'location', heading: 'Location' },
		{ name: 'Transcriptions', path: 'transcriptions', heading: 'Transcriptions' },
	] as const;
	for (const section of sections) {
		await page
			.getByRole('link', { name: section.name, exact: true })
			.filter({ visible: true })
			.click();
		await expect(page).toHaveURL(`/projects/${alphaId}/${section.path}`);
		await expect(page.getByRole('heading', { name: section.heading })).toBeVisible();
		await page.reload();
		await expect(page.getByRole('heading', { name: 'Workspace Alpha' })).toBeVisible();
		await expect(page.getByRole('heading', { name: section.heading })).toBeVisible();
	}

	const betaPage = await context.newPage();
	await betaPage.goto(`/projects/${betaId}/collations`);
	await expect(betaPage.getByRole('heading', { name: 'Workspace Beta' })).toBeVisible();
	await expect(betaPage.getByRole('heading', { name: 'Collations' })).toBeVisible();

	await page.reload();
	await expect(page).toHaveURL(`/projects/${alphaId}/transcriptions`);
	await expect(page.getByRole('heading', { name: 'Workspace Alpha' })).toBeVisible();
	await expect(betaPage).toHaveURL(`/projects/${betaId}/collations`);
	await expect(betaPage.getByRole('heading', { name: 'Workspace Beta' })).toBeVisible();
});

async function createProject(page: Page, name: string): Promise<void> {
	await page.goto('/projects');
	await expect(page.getByRole('heading', { name: 'Projects' })).toBeVisible();
	const input = page.getByPlaceholder('New project name');
	await input.fill(name);
	await input.press('Enter');
	await expect(page).toHaveURL(/\/projects\/[^/]+\/transcriptions$/);
	await expect(page.getByRole('heading', { name })).toBeVisible();
}

async function readProjectIdsByName(page: Page): Promise<Record<string, string>> {
	return page.evaluate(async () => {
		const root = await navigator.storage.getDirectory();
		const app = await root.getDirectoryHandle('apatosaurus');
		const version = await app.getDirectoryHandle('v1');
		const projects = await version.getDirectoryHandle('projects');
		const ids: Record<string, string> = {};
		for await (const handle of projects.values()) {
			if (handle.kind !== 'directory') continue;
			const manifestHandle = await handle.getFileHandle('project.json');
			const manifest = JSON.parse(await (await manifestHandle.getFile()).text()) as {
				id: string;
				name: string;
			};
			ids[manifest.name] = manifest.id;
		}
		return ids;
	});
}

async function createProjectWithoutNavigation(page: Page, name: string): Promise<void> {
	await createProject(page, name);
}

async function seedProjectDocuments(page: Page, projectId: string): Promise<void> {
	await addIgntpTranscription(page, projectId, 'NT_GRC_459_Rom.xml');
	await addIgntpTranscription(page, projectId, 'NT_GRC_010_Rom.xml');
	await collateSharedVerse(page, projectId);
}
