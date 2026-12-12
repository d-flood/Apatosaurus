import { page } from '@vitest/browser/context';
import { expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import ImportPage from './+page.svelte';

const mocks = vi.hoisted(() => ({
	options: vi.fn(),
	read: vi.fn(),
	create: vi.fn(),
}));

vi.mock('$lib/db/client', () => ({
	listProjects: async () => [
		{ id: 'one', name: 'One' },
		{ id: 'two', name: 'Two' },
	],
	listProjectTranscriptionOptions: mocks.options,
	subscribeLocalDbInvalidations: () => () => {},
	getProject: async (id: string) => ({ id }),
	createTranscriptions: mocks.create,
	createTranscription: vi.fn(),
	reimportTranscriptionContent: vi.fn(),
}));
vi.mock('$lib/db/runtime', () => ({
	ensureLocalDbRuntime: async () => {},
	checkpointLocalDb: async () => {},
}));
vi.mock('$lib/igntp/igntp-import', () => ({ fetchAndPrepareIgntpImport: mocks.read }));

it('waits for the chosen project and rechecks duplicates before fetching XML', async () => {
	const stale = Promise.withResolvers<unknown[]>();
	const duplicate = [{ id: 'existing', siglum: 'Inv. Nr. 10311' }];
	mocks.options
		.mockReturnValueOnce(stale.promise)
		.mockResolvedValueOnce([])
		.mockResolvedValue(duplicate);
	render(ImportPage, { data: { projectId: 'one' } });
	const projects = page.getByRole('combobox', { name: 'Import into project' });
	const witness = page.getByRole('checkbox', { name: 'NT_GRC_P118_Rom.xml' });
	await expect.element(projects).toHaveValue('one');
	await expect.element(witness).toBeDisabled();
	await projects.selectOptions('two');
	await expect.element(witness).toBeEnabled();
	stale.resolve(duplicate);
	await witness.click();
	await page.getByRole('button', { name: 'Import Selected (1)' }).click();
	await expect.element(page.getByText('Already imported; not updated.')).toBeVisible();
	await expect.element(witness).toBeDisabled();
	expect(mocks.options.mock.calls).toEqual([['one'], ['two'], ['two'], ['two']]);
	expect(mocks.read).not.toHaveBeenCalled();
	expect(mocks.create).not.toHaveBeenCalled();
});
