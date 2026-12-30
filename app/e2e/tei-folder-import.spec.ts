import { expect, test } from '@playwright/test';
import { copyFileSync, cpSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test.setTimeout(120_000);

test('adds a folder of TEI files, explains failures, and replaces duplicates on request', async ({
	page,
}, testInfo) => {
	const folder = mkdtempSync(join(tmpdir(), `tei-folder-${testInfo.workerIndex}-`));
	copyFileSync(
		join(import.meta.dirname, '../src/lib/tei/NT_GRC_01_Rom.xml'),
		join(folder, '01.xml')
	);
	const writeSparse = (root: string, word: string) =>
		writeFileSync(
			join(root, 'Sparse.xml'),
			`<TEI xmlns="http://www.tei-c.org/ns/1.0"><teiHeader><fileDesc><titleStmt/></fileDesc></teiHeader><text><body><pb n="1r"/><cb n="1"/><lb n="1"/><w>${word}</w></body></text></TEI>`
		);
	writeSparse(folder, 'λογος');
	writeFileSync(join(folder, 'broken.xml'), '<TEI><teiHeader>');
	writeFileSync(join(folder, 'notes.txt'), 'ignore me');

	await page.goto('/projects');
	const projectName = page.getByPlaceholder('New project name');
	await projectName.fill('TEI Folder Project');
	await projectName.press('Enter');
	await expect(page).toHaveURL(/\/projects\/[^/]+\/transcriptions$/);
	const transcriptionsUrl = page.url();
	await page.getByRole('link', { name: 'Add transcriptions' }).click();
	const results = page.getByTestId('import-results');
	await page.getByTestId('tei-folder-input').setInputFiles(folder);
	await expect(results.getByRole('heading')).toHaveText('2 added, 1 not added', {
		timeout: 60_000,
	});
	await expect(results.getByRole('row', { name: /^broken\.xml/ })).toContainText(
		'This file is not valid XML'
	);

	const updated = mkdtempSync(join(tmpdir(), `tei-folder-updated-${testInfo.workerIndex}-`));
	cpSync(folder, updated, { recursive: true });
	writeSparse(updated, 'ἀγαπη');
	await page.getByTestId('tei-folder-input').setInputFiles(updated);
	await expect(results.getByRole('heading')).toHaveText('2 already here, 1 not added', {
		timeout: 60_000,
	});
	await results.getByRole('button', { name: 'Replace them with the new text' }).click();
	await expect(results.getByRole('heading')).toHaveText('2 replaced, 1 not added', {
		timeout: 60_000,
	});

	await page.goto(transcriptionsUrl);
	await page
		.getByRole('list', { name: 'Transcriptions' })
		.getByRole('link', { name: 'Sparse' })
		.click();
	await expect(page.locator('.ProseMirror')).toContainText('ἀγαπη', { timeout: 30_000 });
});
