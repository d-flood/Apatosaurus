import { page } from '@vitest/browser/context';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';

import type { IgntpCatalog } from '$lib/igntp/types';

import IgntpImportPanel from './IgntpImportPanel.svelte';

const browserPage = page as any;

const catalog: IgntpCatalog = {
	generatedAt: '2026-03-13T00:00:00.000Z',
	groups: [
		{
			name: 'Romans_Greek_transcriptions',
			entries: [
				{
					directory: 'Romans_Greek_transcriptions',
					fileName: 'NT_GRC_01_Rom.xml',
					path: 'Romans_Greek_transcriptions/NT_GRC_01_Rom.xml',
					title: 'Romans witness 01',
					siglum: '01',
					matchKeys: ['01'],
					isSupported: true,
				},
				{
					directory: 'Romans_Greek_transcriptions',
					fileName: 'NT_GRC_02_Rom.xml',
					path: 'Romans_Greek_transcriptions/NT_GRC_02_Rom.xml',
					title: 'Romans witness 02',
					siglum: '02',
					matchKeys: ['02'],
					isSupported: true,
				},
			],
		},
	],
};

describe('IgntpImportPanel', () => {
	it('hides invalid selections and restores them when they become importable again', async () => {
		const onImport = vi.fn();
		const view = render(IgntpImportPanel, { catalog, importedKeys: [], onImport });
		await page.getByRole('button', { name: 'Select all 2' }).click();
		await expect
			.element(page.getByRole('button', { name: 'Add 2 transcriptions' }))
			.toBeEnabled();
		await view.rerender({ importedKeys: ['01', '02'] });
		await expect
			.element(page.getByRole('button', { name: 'Add transcriptions' }))
			.toBeDisabled();
		await view.rerender({ importedKeys: ['01'] });
		await page.getByRole('button', { name: 'Add 1 transcription' }).click();
		expect(onImport).toHaveBeenCalledWith([catalog.groups[0].entries[1]]);
	});
	it('renders grouped entries and disables already imported witnesses', async () => {
		render(IgntpImportPanel, {
			catalog,
			importedKeys: ['01'],
			isImporting: false,
			onImport: vi.fn(),
		});

		await expect
			.element(browserPage.getByRole('heading', { name: 'Romans Greek' }))
			.toBeInTheDocument();
		await expect.element(browserPage.getByLabelText('NT_GRC_01_Rom.xml')).toBeDisabled();
	});

	it('filters, selects visible entries, and submits the selected paths', async () => {
		const onImport = vi.fn(async () => undefined);

		render(IgntpImportPanel, {
			catalog,
			importedKeys: [],
			isImporting: false,
			onImport,
		});

		await browserPage.getByLabelText('Search the IGNTP library').fill('02');
		await browserPage.getByRole('button', { name: 'Select all 1' }).click();
		const search = browserPage.getByLabelText('Search the IGNTP library');
		await search.fill('01');
		await browserPage.getByRole('button', { name: 'Show selected' }).click();
		await expect.element(browserPage.getByLabelText('NT_GRC_02_Rom.xml')).toBeChecked();
		await expect
			.element(browserPage.getByLabelText('NT_GRC_01_Rom.xml'))
			.not.toBeInTheDocument();
		await browserPage.getByRole('button', { name: 'Back to the library' }).click();
		await expect.element(search).toHaveValue('01');
		await browserPage.getByRole('button', { name: 'Add 1 transcription' }).click();

		expect(onImport).toHaveBeenCalledOnce();
		expect(onImport).toHaveBeenCalledWith([catalog.groups[0].entries[1]]);
	});

	it('keeps books closed until they are opened or searched, and open while selecting', async () => {
		const [romans] = catalog.groups;
		const view = render(IgntpImportPanel, {
			catalog: {
				...catalog,
				groups: [
					romans,
					{
						name: 'John_Greek_transcriptions',
						entries: [
							{
								...romans.entries[0],
								path: 'John_Greek_transcriptions/04_05.xml',
								fileName: '04_05.xml',
								title: 'GA 05 (John)',
							},
						],
					},
				],
			},
			onImport: vi.fn(),
		});

		const john = browserPage.getByLabelText('04_05.xml');
		await expect.element(john).not.toBeVisible();
		await browserPage.getByText('John Greek').click();
		await expect.element(john).toBeVisible();
		await browserPage.getByRole('button', { name: 'Select all 1' }).click();
		await expect.element(john).toBeChecked();
		await view.rerender({ importedKeys: ['02'] });
		await new Promise(resolve => setTimeout(resolve, 500));
		await expect.element(john).toBeVisible();
		await browserPage.getByLabelText('Search the IGNTP library').fill('romans');
		await expect.element(browserPage.getByLabelText('NT_GRC_01_Rom.xml')).toBeVisible();
	});
});
