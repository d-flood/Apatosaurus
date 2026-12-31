import { page } from '@vitest/browser/context';
import { expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import type { TranscriptionRecord } from '$lib/transcription/model';
import { buildHarnessTranscriptionCreatePayload } from '$lib/testing/transcriptionEditorHarness';

const mocks = vi.hoisted(() => ({
	create: vi.fn(async (_record: { contentJson: string }) => 'new-id'),
	ensureSource: vi.fn(async (input: object) => ({ id: 'source', ...input })),
	goto: vi.fn(),
	readByzantineText: vi.fn(),
	pair: vi.fn(),
}));

vi.mock('$app/navigation', () => ({ goto: mocks.goto }));
vi.mock('$lib/db/client', () => ({
	createTranscription: mocks.create,
	createTranscriptions: vi.fn(),
	ensureDefaultProject: vi.fn(async () => 'default'),
	ensureManifestSource: mocks.ensureSource,
	getProject: vi.fn(),
	getTranscription: vi.fn(),
	listProjects: vi.fn(async () => []),
	savePageCanvasLinks: mocks.pair,
	updateTranscriptionMetadata: vi.fn(),
}));
vi.mock('$lib/db/runtime', () => ({
	checkpointLocalDb: vi.fn(async () => undefined),
	ensureLocalDbRuntime: vi.fn(async () => undefined),
}));
vi.mock('$lib/reference-editions/byzantine-text', async importOriginal => ({
	...(await importOriginal<typeof import('$lib/reference-editions/byzantine-text')>()),
	readByzantineText: mocks.readByzantineText,
}));

import TranscriptionForm from './TranscriptionForm.svelte';

it('keeps an edit-session title draft when the transcription record is replaced', async () => {
	const transcription: TranscriptionRecord = {
		...buildHarnessTranscriptionCreatePayload('2026-10-14T00:00:00Z'),
		id: 'draft-record',
		project_id: 'project',
		origin_type: 'original',
		origin_project_id: null,
		origin_transcription_id: null,
		origin_revision_id: '',
		origin_content_hash: '',
		origin_captured_at: '',
		current_revision_id: '',
		current_content_hash: '',
		tags: [],
	};
	const view = render(TranscriptionForm, { data: {}, transcription });
	const title = page.getByRole('textbox', { name: 'Title', exact: true });
	await expect.element(title).toHaveValue(transcription.title);
	await title.fill('Unsaved title');
	await view.rerender({ transcription: { ...transcription, title: 'Reloaded title' } });
	await expect.element(title).toHaveValue('Unsaved title');
});

it('starts a manuscript that has no GA number from its name alone', async () => {
	render(TranscriptionForm, { data: {} });
	await page.getByRole('textbox', { name: /^Manuscript/ }).fill('Lavra B 64');
	await page.getByRole('button', { name: 'Start transcribing' }).click();
	await vi.waitFor(() => expect(mocks.goto).toHaveBeenCalledWith('/transcription/new-id'));
	expect(mocks.create).toHaveBeenCalledWith(
		expect.objectContaining({ projectId: 'default', siglum: 'Lavra B 64', title: 'Lavra B 64' })
	);
});

it('fills in details from INTF for a GA number', async () => {
	mocks.create.mockClear();
	vi.spyOn(globalThis, 'fetch').mockResolvedValue(
		new Response(
			JSON.stringify({
				data: {
					manuscript: {
						docID: 10046,
						primaryName: 'P46',
						lang: 'g',
						shelfInstances: {
							shelfInstance: {
								institution: { name: 'Chester Beatty Library', place: 'Dublin' },
							},
						},
					},
				},
			})
		)
	);
	render(TranscriptionForm, { data: {} });
	await page.getByRole('textbox', { name: /^Manuscript/ }).fill('GA p46');
	await expect.element(page.getByText('Chester Beatty Library, Dublin')).toBeVisible();
	await page.getByRole('button', { name: 'Start transcribing' }).click();
	await vi.waitFor(() =>
		expect(mocks.create).toHaveBeenCalledWith(
			expect.objectContaining({
				siglum: 'P46',
				repository: 'Chester Beatty Library',
				settlement: 'Dublin',
				language: 'grc',
			})
		)
	);
});

it('starts from the INTF transcription with its pages paired to their images', async () => {
	mocks.create.mockClear();
	const pageWith = (pageID: number, folio: string) => ({
		pageID,
		folio,
		sortOrder: pageID,
		transcriptions: { transcription: { uri: 'x' } },
		images: { image: { webFriendlyURL: `https://ntmss.info/${folio}.jpg` } },
	});
	const fetched = vi.spyOn(globalThis, 'fetch').mockImplementation(async input =>
		String(input).includes('transcript/get')
			? new Response(
					'<TEI xmlns="http://www.tei-c.org/ns/1.0"><teiHeader/><text><body><pb n="008r" type="folio"/><cb n="1"/><lb n="1"/><ab><w>λογοσ</w></ab></body></text></TEI>'
				)
			: new Response(
					JSON.stringify({
						data: {
							manuscript: {
								docID: 10046,
								primaryName: 'P46',
								pages: { page: [pageWith(10, '8r'), pageWith(20, '8v')] },
							},
						},
					})
				)
	);
	render(TranscriptionForm, { data: {} });
	await page.getByRole('textbox', { name: /^Manuscript/ }).fill('P46');
	await page.getByRole('radio', { name: /INTF’s transcription of 2 pages/ }).click();
	await page.getByRole('button', { name: 'Start transcribing' }).click();
	await vi.waitFor(() => expect(mocks.pair).toHaveBeenCalled());
	expect(String(fetched.mock.lastCall?.[0])).toContain('docID=10046&pageID=ALL&format=teiraw');
	expect(mocks.create.mock.lastCall?.[0].contentJson).toContain('λογοσ');
	expect(mocks.pair).toHaveBeenCalledWith([
		expect.objectContaining({ pageNameSnapshot: '008r', canvasLabel: '8r' }),
	]);
});

it('starts from a bundled IGNTP book even when INTF does not answer', async () => {
	mocks.create.mockClear();
	const fetched = vi.spyOn(globalThis, 'fetch').mockImplementation(async input => {
		if (!String(input).startsWith('/igntp/')) throw new TypeError('Failed to fetch');
		return new Response(
			'<TEI xmlns="http://www.tei-c.org/ns/1.0"><teiHeader/><text><body><pb n="1r" type="folio"/><cb n="1"/><lb n="1"/><ab><w>παυλοσ</w></ab></body></text></TEI>'
		);
	});
	render(TranscriptionForm, { data: {} });
	const manuscript = page.getByRole('textbox', { name: /^Manuscript/ });
	await manuscript.fill('P46');
	const romans = page.getByRole('radio', { name: 'IGNTP’s transcription of Romans' });
	await expect.element(page.getByRole('radio', { name: 'A blank page' })).toBeChecked();
	await romans.click();
	await page.getByRole('button', { name: 'Start transcribing' }).click();
	await vi.waitFor(() => expect(mocks.create).toHaveBeenCalled());
	expect(fetched.mock.lastCall?.[0]).toBe(
		'/igntp/Romans_Greek_transcriptions/NT_GRC_P46_Rom.xml'
	);
	expect(mocks.create.mock.lastCall?.[0]).toMatchObject({
		siglum: 'P46',
		title: 'A transcription of Romans in P46',
		contentJson: expect.stringContaining('παυλοσ'),
	});
});

it('forgets the chosen book when the manuscript changes', async () => {
	mocks.create.mockClear();
	vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'));
	render(TranscriptionForm, { data: {} });
	const manuscript = page.getByRole('textbox', { name: /^Manuscript/ });
	await manuscript.fill('P46');
	await page.getByRole('radio', { name: 'IGNTP’s transcription of Romans' }).click();
	await manuscript.fill('1739');
	await expect.element(page.getByRole('radio', { name: 'A blank page' })).toBeChecked();
	await page.getByRole('button', { name: 'Start transcribing' }).click();
	await vi.waitFor(() =>
		expect(mocks.create).toHaveBeenCalledWith(
			expect.objectContaining({ siglum: '1739', title: '1739' })
		)
	);
});

it('starts from a range of books of the Byzantine text', async () => {
	mocks.create.mockClear();
	mocks.readByzantineText.mockResolvedValue({ type: 'transcriptionDocument', pages: [] });
	vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'));
	render(TranscriptionForm, { data: {} });
	await page.getByRole('textbox', { name: /^Manuscript/ }).fill('1739');
	await page.getByRole('radio', { name: /Robinson–Pierpont/ }).click();
	const from = page.getByRole('combobox', { name: 'From' });
	const to = page.getByRole('combobox', { name: 'To', exact: true });
	await from.selectOptions('Romans');
	await expect.element(to).toHaveDisplayValue('Romans');
	await to.selectOptions('Hebrews');
	await page.getByRole('button', { name: 'Start transcribing' }).click();
	await vi.waitFor(() => expect(mocks.create).toHaveBeenCalled());
	expect(mocks.readByzantineText).toHaveBeenCalledWith(5, 18);
	expect(mocks.create).toHaveBeenCalledWith(
		expect.objectContaining({ siglum: '1739', title: '1739' })
	);
});
