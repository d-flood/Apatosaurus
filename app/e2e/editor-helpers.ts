import { expect, type Locator, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const P118 = fileURLToPath(new URL('../src/lib/tei/NT_GRC_P118_Rom.xml', import.meta.url));

export async function placeCaretAtLineEnd(line: Locator): Promise<void> {
	for (let attempt = 0; attempt < 3; attempt += 1) {
		const box = await line.boundingBox();
		if (!box) throw new Error('line bounding box not available');

		await line.click({
			position: {
				x: Math.max(0, box.width - 2),
				y: box.height / 2,
			},
		});
		const hasCollapsedCaret = await line.evaluate(element => {
			const selection = window.getSelection();
			return Boolean(
				selection?.isCollapsed &&
				selection.anchorNode &&
				(element === selection.anchorNode || element.contains(selection.anchorNode))
			);
		});
		if (hasCollapsedCaret) {
			// ProseMirror reconciles the browser selection asynchronously.
			await line.page().waitForTimeout(100);
			return;
		}
	}

	throw new Error('failed to place a collapsed caret at the end of the line');
}

/** Completes the new transcription form and waits for the editor. */
export async function startTranscribing(page: Page, title: string, siglum: string): Promise<void> {
	await page.getByRole('textbox', { name: 'Manuscript' }).fill(siglum);
	await page.getByText('More details (optional)').click();
	await page.locator('input[name="title"]').fill(title);
	await page.getByRole('button', { name: 'Start transcribing' }).click();
	await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible({
		timeout: 30_000,
	});
}

/** Adds a TEI file under its own title and siglum, then opens it. */
export async function addTeiTranscription(
	page: Page,
	projectId: string | null,
	title: string,
	siglum: string,
	xml?: string
): Promise<void> {
	const header = `<teiHeader><fileDesc><titleStmt><title>${title}</title></titleStmt></fileDesc></teiHeader>`;
	const source = xml ?? (await readFile(P118, 'utf8'));
	await page.goto(`/transcription/import${projectId ? `?projectId=${projectId}` : ''}`);
	const input = page.getByTestId('tei-file-input');
	await expect(input).toBeEnabled();
	await input.setInputFiles({
		name: `${siglum}.xml`,
		mimeType: 'application/xml',
		buffer: Buffer.from(source.replace(/<teiHeader[\s\S]*<\/teiHeader>/, header)),
	});
	const results = page.getByTestId('import-results');
	await expect(results.getByRole('heading', { name: '1 added' })).toBeVisible({
		timeout: 60_000,
	});
	await results.getByRole('link', { name: siglum, exact: true }).click();
	await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible({
		timeout: 30_000,
	});
}

/** Adds one transcription from the IGNTP library. */
export async function addIgntpTranscription(
	page: Page,
	projectId: string,
	file: string
): Promise<void> {
	await page.goto(`/transcription/import?projectId=${projectId}&source=igntp`);
	await page.getByRole('searchbox', { name: 'Search the IGNTP library' }).fill(file);
	await page.getByRole('checkbox', { name: file }).check();
	await page.getByRole('button', { name: 'Add 1 transcription' }).click();
	await expect(page.getByRole('heading', { name: '1 added' })).toBeVisible({ timeout: 60_000 });
}

/** Collates the first verse that two transcriptions share. */
export async function collateSharedVerse(page: Page, projectId: string): Promise<string> {
	await page.goto(`/collation/new?projectId=${projectId}`);
	const verse = page.getByRole('button', { name: /, 2 transcriptions$/ }).first();
	const identifier = (await verse.getAttribute('aria-label'))!.split(',')[0];
	await verse.click();
	await page.getByRole('button', { name: 'Collate 1 verse' }).click();
	await expect(page).toHaveURL(/\/collation\/[^/]+\/alignment$/, { timeout: 30_000 });
	await expect(page.getByRole('button', { name: 'Re-align', exact: true })).toBeVisible({
		timeout: 30_000,
	});
	return identifier;
}
