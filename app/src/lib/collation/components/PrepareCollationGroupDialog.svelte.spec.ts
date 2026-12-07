import { page } from '@vitest/browser/context';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';

const {
	getProjectTranscriptionIds,
	listProjectTranscriptionOptions,
	listProjectSegmentMembers,
	gatherVerses,
	prepareCollationGroup,
} = vi.hoisted(() => ({
	getProjectTranscriptionIds: vi.fn(),
	listProjectTranscriptionOptions: vi.fn(),
	listProjectSegmentMembers: vi.fn(),
	gatherVerses: vi.fn(),
	prepareCollationGroup: vi.fn(),
}));

vi.mock('$app/paths', () => ({
	resolve: (route: string, params?: Record<string, string>) => {
		if (!params) return route;
		return route.replace(/\[(\w+)\]/g, (_, key) => params[key] ?? '');
	},
}));
vi.mock('$lib/db/client', () => ({
	getProjectTranscriptionIds,
	listProjectTranscriptionOptions,
	listProjectSegmentMembers,
}));
vi.mock('../gather-verses', () => ({
	gatherVerses,
}));
vi.mock('../prepare-collation-group', () => ({
	prepareCollationGroup,
}));

import PrepareCollationGroupDialog from './PrepareCollationGroupDialog.svelte';

describe('PrepareCollationGroupDialog', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		getProjectTranscriptionIds.mockResolvedValue(['tx-a', 'tx-b']);
		listProjectTranscriptionOptions.mockResolvedValue([
			{ id: 'tx-a', siglum: '01', title: 'Sinaiticus' },
			{ id: 'tx-b', siglum: '03', title: 'Vaticanus' },
		]);
		listProjectSegmentMembers.mockResolvedValue(['John 1:1']);
		gatherVerses.mockResolvedValue([
			{ identifier: 'John 1:1', book: 'John', chapter: '1', verse: '1', count: 2 },
			{ identifier: 'John 1:2', book: 'John', chapter: '1', verse: '2', count: 2 },
			{ identifier: 'John 1:3', book: 'John', chapter: '1', verse: '3', count: 1 },
		]);
		prepareCollationGroup.mockResolvedValue({
			createdIds: ['col-2', 'col-3'],
			skippedVerses: [],
			failures: [],
			cancelled: false,
		});
	});

	it('marks existing verses, defaults segment names, lets scholar edit names, and runs preparation', async () => {
		const onclose = vi.fn();
		const onprepared = vi.fn();
		render(PrepareCollationGroupDialog, { projectId: 'proj-1', onclose, onprepared });

		await expect.element(page.getByText('Existing')).toBeVisible();
		await expect.element(page.getByLabelText('Select John 1:1')).toBeDisabled();
		await expect.element(page.getByLabelText('Select John 1:2')).toBeChecked();
		await expect.element(page.getByLabelText('Select John 1:3')).toBeChecked();
		await expect.element(page.getByLabelText('Collation group name')).toHaveValue('John 1');

		const segInput = page.getByLabelText('Segment name for John 1:2');
		await segInput.fill('Jn 1:2');

		await page.getByRole('button', { name: 'Prepare 2 verses' }).click();

		expect(prepareCollationGroup).toHaveBeenCalledWith(
			expect.objectContaining({
				projectId: 'proj-1',
				groupName: 'John 1',
				verses: [
					{ verseIdentifier: 'John 1:2', segmentName: 'Jn 1:2' },
					{ verseIdentifier: 'John 1:3', segmentName: 'John 1:3' },
				],
			})
		);
		await expect.element(page.getByText('Preparation complete')).toBeVisible();
		await expect.element(page.getByRole('link', { name: 'Start reviewing' })).toHaveAttribute(
			'href',
			'/collation/col-2/readings'
		);
		await page.getByRole('button', { name: 'Done' }).click();
		expect(onprepared).toHaveBeenCalledOnce();
	});
});
