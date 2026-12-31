import { page } from '@vitest/browser/context';
import { expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import ImportPage from './+page.svelte';

const mocks = vi.hoisted(() => ({
	options: vi.fn(),
	create: vi.fn(),
	replace: vi.fn(),
}));

vi.mock('$lib/db/client', () => ({
	listProjects: async () => [
		{ id: 'one', name: 'One' },
		{ id: 'two', name: 'Two' },
	],
	listProjectTranscriptionOptions: mocks.options,
	subscribeLocalDbInvalidations: () => () => {},
	ensureDefaultProject: vi.fn(),
	getProject: async (id: string) => ({ id }),
	createTranscriptions: mocks.create,
	createTranscription: vi.fn(),
	reimportTranscriptionContent: mocks.replace,
}));
vi.mock('$lib/db/runtime', () => ({
	ensureLocalDbRuntime: async () => {},
	checkpointLocalDb: async () => {},
}));

it('waits for the chosen project and rechecks duplicates before fetching XML', async () => {
	const fetched = vi.spyOn(globalThis, 'fetch');
	const stale = Promise.withResolvers<unknown[]>();
	const duplicate = [
		{ id: 'existing', siglum: 'Inv. Nr. 10311', title: 'A transcription of Romans in P118' },
	];
	mocks.options
		.mockReturnValueOnce(stale.promise)
		.mockResolvedValueOnce([])
		.mockResolvedValue(duplicate);
	render(ImportPage, { data: { projectId: 'one', source: 'igntp' } });
	const projects = page.getByRole('combobox', { name: 'Add to project' });
	const witness = page.getByRole('checkbox', { name: 'NT_GRC_P118_Rom.xml' });
	await expect.element(projects).toHaveValue('one');
	await page.getByRole('searchbox', { name: 'Search the IGNTP library' }).fill('P118');
	await expect.element(witness).toBeDisabled();
	await projects.selectOptions('two');
	await expect.element(witness).toBeEnabled();
	stale.resolve(duplicate);
	await witness.click();
	await page.getByRole('button', { name: 'Add 1 transcription' }).click();
	await expect.element(page.getByRole('heading', { name: '1 already here' })).toBeVisible();
	await expect.element(witness).toBeDisabled();
	expect(mocks.options.mock.calls).toEqual([['one'], ['two'], ['two'], ['two']]);
	expect(fetched).not.toHaveBeenCalled();
	expect(mocks.create).not.toHaveBeenCalled();
});

it('adds dropped files, explains the ones it cannot read, and replaces duplicates on request', async () => {
	const tei = (word: string) =>
		`<TEI xmlns="http://www.tei-c.org/ns/1.0"><teiHeader><fileDesc><titleStmt/></fileDesc></teiHeader><text><body><pb n="1r"/><cb n="1"/><lb n="1"/><div type="book" n="Rom"><div type="chapter" n="Rom.1"><ab n="Rom.1.1"><w>${word}</w></ab></div></div></body></text></TEI>`;
	mocks.options.mockReset().mockResolvedValue([{ id: 'old', siglum: 'P46', title: 'P46' }]);
	mocks.create.mockReset().mockResolvedValue(['new']);
	render(ImportPage, { data: { projectId: 'one', source: 'files' } });
	const input = page.getByTestId('tei-file-input');
	await expect.element(input).toBeEnabled();
	const files = new DataTransfer();
	files.items.add(new File([tei('λογος')], 'P46.xml'));
	files.items.add(new File([tei('λογος')], '1739.xml'));
	files.items.add(new File(['<TEI><teiHeader>'], 'broken.xml'));
	const element = input.element() as HTMLInputElement;
	element.files = files.files;
	element.dispatchEvent(new Event('change', { bubbles: true }));
	await expect
		.element(page.getByRole('heading', { name: '1 added, 1 already here, 1 not added' }))
		.toBeVisible();
	await expect
		.element(page.getByRole('link', { name: '1739' }))
		.toHaveAttribute('href', '/transcription/new');
	await expect.element(page.getByRole('row', { name: /^1739 Rom 1 Added/ })).toBeVisible();
	await page.getByRole('button', { name: 'Replace it with the new text' }).click();
	await expect
		.element(page.getByRole('heading', { name: '1 added, 1 replaced, 1 not added' }))
		.toBeVisible();
	expect(mocks.replace).toHaveBeenCalledWith('old', expect.stringContaining('λογος'));
});
