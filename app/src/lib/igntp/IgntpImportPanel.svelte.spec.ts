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
					duplicateKey: '01',
					isSupported: true,
				},
				{
					directory: 'Romans_Greek_transcriptions',
					fileName: 'NT_GRC_02_Rom.xml',
					path: 'Romans_Greek_transcriptions/NT_GRC_02_Rom.xml',
					title: 'Romans witness 02',
					siglum: '02',
					duplicateKey: '02',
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
		await page.getByRole('button', { name: 'Select Visible' }).click();
		await expect
			.element(page.getByRole('button', { name: 'Import Selected (2)' }))
			.toBeEnabled();
		await view.rerender({ importedKeys: ['01', '02'] });
		await expect
			.element(page.getByRole('button', { name: 'Import Selected (0)' }))
			.toBeDisabled();
		await view.rerender({ importedKeys: ['01'] });
		await page.getByRole('button', { name: 'Import Selected (1)' }).click();
		expect(onImport).toHaveBeenCalledWith(['Romans_Greek_transcriptions/NT_GRC_02_Rom.xml']);
	});
	it('renders grouped entries and disables already imported witnesses', async () => {
		render(IgntpImportPanel, {
			catalog,
			importedKeys: ['01'],
			isImporting: false,
			onImport: vi.fn(),
		});

		await expect
			.element(browserPage.getByRole('heading', { name: 'Romans_Greek_transcriptions' }))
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

		await browserPage.getByLabelText('Search provided transcriptions').fill('02');
		await browserPage.getByRole('button', { name: 'Select Visible' }).click();
		const search = browserPage.getByLabelText('Search provided transcriptions');
		await search.fill('01');
		await browserPage.getByRole('button', { name: 'Show selected' }).click();
		await expect.element(browserPage.getByLabelText('NT_GRC_02_Rom.xml')).toBeChecked();
		await expect
			.element(browserPage.getByLabelText('NT_GRC_01_Rom.xml'))
			.not.toBeInTheDocument();
		await browserPage.getByRole('button', { name: 'Back to results' }).click();
		await expect.element(search).toHaveValue('01');
		await browserPage.getByRole('button', { name: 'Import Selected (1)' }).click();

		expect(onImport).toHaveBeenCalledOnce();
		expect(onImport).toHaveBeenCalledWith(['Romans_Greek_transcriptions/NT_GRC_02_Rom.xml']);
	});
});
