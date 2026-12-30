import { page } from '@vitest/browser/context';
import { beforeEach, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';

const mocks = vi.hoisted(() => ({
	goto: vi.fn(),
	options: vi.fn(),
	members: vi.fn(),
	verses: vi.fn(),
	prepare: vi.fn(),
}));

vi.mock('$app/navigation', () => ({ goto: mocks.goto }));
vi.mock('$lib/db/client', () => ({
	listProjectTranscriptionOptions: mocks.options,
	listProjectSegmentMembers: mocks.members,
}));
vi.mock('$lib/transcription/verse-index', () => ({
	rebuildVerseIndexForTranscriptions: vi.fn(),
}));
vi.mock('../gather-verses', () => ({ gatherVerses: mocks.verses }));
vi.mock('../prepare-collations', () => ({ prepareCollations: mocks.prepare }));

import NewCollation from './NewCollation.svelte';

const option = (id: string, hands = 1) => ({
	id,
	displayLabel: id,
	title: '',
	hands: Array.from({ length: hands }, (_, index) => ({ id: `${index}` })),
});
const verse = (number: string, count: number) => ({
	identifier: `Rom 1:${number}`,
	book: 'Rom',
	chapter: '1',
	verse: number,
	count,
});

beforeEach(() => {
	vi.clearAllMocks();
	mocks.options.mockResolvedValue([option('P46'), option('1739')]);
	mocks.members.mockResolvedValue(['Rom 1:1']);
	mocks.verses.mockResolvedValue([verse('1', 2), verse('2', 2), verse('3', 2), verse('4', 1)]);
	mocks.prepare.mockResolvedValue({ createdIds: ['new'], failures: [] });
});

it('collates one verse and opens its alignment', async () => {
	render(NewCollation, { projectId: 'one' });
	await page.getByRole('button', { name: 'Rom 1:2, 2 transcriptions' }).click();
	await page.getByRole('button', { name: 'Collate 1 verse' }).click();
	await expect.poll(() => mocks.goto.mock.calls).toEqual([['/collation/new/alignment']]);
	expect(mocks.prepare).toHaveBeenCalledWith(
		expect.objectContaining({
			projectId: 'one',
			verses: [{ verseIdentifier: 'Rom 1:2', groupPath: 'Rom 1' }],
		})
	);
});

it('selects a chapter without collated or unshared verses, and keeps failures on the page', async () => {
	mocks.prepare.mockResolvedValue({
		createdIds: ['new'],
		failures: [{ verseIdentifier: 'Rom 1:3', message: 'No shared text.' }],
	});
	render(NewCollation, { projectId: 'one' });
	await expect
		.element(page.getByRole('button', { name: 'Rom 1:4, 1 transcription' }))
		.not.toBeInTheDocument();
	await page.getByRole('checkbox', { name: /found in only one transcription/ }).click();
	await expect
		.element(page.getByRole('button', { name: 'Rom 1:4, 1 transcription' }))
		.toBeDisabled();
	await page.getByRole('button', { name: 'Select all 2' }).click();
	await page.getByRole('button', { name: 'Collate 2 verses' }).click();
	await expect.element(page.getByText('1 collated, 1 not collated.')).toBeVisible();
	await expect.element(page.getByText('Rom 1:3: No shared text.')).toBeVisible();
	expect(mocks.goto).not.toHaveBeenCalled();
});

it('asks for a second witness when there is only one', async () => {
	mocks.options.mockResolvedValue([option('P46')]);
	render(NewCollation, { projectId: 'one' });
	await expect.element(page.getByRole('heading', { name: 'Add one more witness' })).toBeVisible();
	await expect
		.element(page.getByRole('link', { name: 'Add transcriptions' }))
		.toHaveAttribute('href', '/transcription/import?projectId=one');
});
