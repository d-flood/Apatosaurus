import { afterEach, beforeEach, expect, it } from 'vitest';
import type { TeiElementNode, TeiNode } from '@apatosaurus/tei-transcription';

import { buildCollationDocument } from '$lib/collation/collation-document';
import type { WitnessConfig } from '$lib/collation/collation-types';
import { MemoryStoreBackend } from '$lib/storage/memory-store-backend.spec-support';
import {
	createCollationWithFiles,
	createLocalDbTestHarness,
	createTranscriptionWithFiles,
	type LocalDbTestHarness,
} from '$lib/testing/local-db-harness';
import type { StoredTranscriptionDocument } from '$lib/transcription/content';

import { loadCollationWithWorkingFile } from './collation-files';
import { createProject } from './projects';
import { loadTranscriptionContentHash } from './revisions';
import { applySiglumUpdates, listSiglumUpdates } from './siglum-updates';
import { loadTranscriptionWithWorkingFile } from './transcription-files';
import { getCollationWitnessSourceStatuses } from './collations';
import { verseMilestones } from './verse-milestones.spec-support';

let harness: LocalDbTestHarness;
let backend: MemoryStoreBackend;
let projectId: string;

beforeEach(async () => {
	harness = createLocalDbTestHarness();
	backend = new MemoryStoreBackend();
	projectId = await createProject(harness.db, { name: 'Romans' }, { backend });
});

afterEach(() => harness.destroy());

it('offers GA numbers only for witnesses still named by shelfmark', async () => {
	await addTranscription('old', 'Add MS 43725', { n: '01', shelfmark: 'Add MS 43725' });
	await addTranscription('new', '03', { n: '03', shelfmark: 'Vat. gr. 1209' });
	await addTranscription('renamed', 'My 06', { n: '06', shelfmark: 'Grec 107' });
	await addTranscription('no-ga', 'Private 12', { shelfmark: 'Private 12' });

	expect(await listSiglumUpdates(harness.db, projectId)).toEqual([
		{
			transcriptionId: 'old',
			title: 'old',
			current: 'Add MS 43725',
			proposed: '01',
			conflict: false,
		},
	]);
});

it('renames the transcription and its witnesses without marking the source changed', async () => {
	await addTranscription('old', 'Add MS 43725', {
		n: '01',
		key: '20001',
		shelfmark: 'Add MS 43725',
	});
	const collationId = await addCollation([
		await witness('w1', '20001', 'old'),
		await witness('w2', '20001 corrector1', 'old', 'corrector1'),
	]);

	const statusesBefore = await getCollationWitnessSourceStatuses(harness.db, collationId);

	await applySiglumUpdates(harness.db, projectId, ['old'], { backend });

	const transcription = await loadTranscriptionWithWorkingFile(harness.db, 'old', { backend });
	expect(transcription?.siglum).toBe('01');
	const files = [...backend.files.entries()].map(([path, text]) => [path, String(text)]);
	const transcriptionFile = files.find(([path]) => path.includes('transcriptions/'))?.[1];
	expect(transcriptionFile).toContain('<idno>Add MS 43725</idno>');

	const collation = await loadCollationWithWorkingFile(harness.db, collationId, { backend });
	const document = JSON.parse(collation!.artifact!.payload);
	expect(
		document.setup.witnesses.map((node: { id: string; siglum: string }) => [
			node.id,
			node.siglum,
		])
	).toEqual([
		['w1', '01'],
		['w2', '01 corrector1'],
	]);
	const statuses = await getCollationWitnessSourceStatuses(harness.db, collationId);
	expect(statuses.map(status => status.versionState)).toEqual(
		statusesBefore.map(status => status.versionState)
	);
	expect(await listSiglumUpdates(harness.db, projectId)).toEqual([]);
});

it('offers an update when only saved collations use the INTF document number', async () => {
	await addTranscription('t', '81', { n: '81', key: '30081', shelfmark: '81' });
	expect(await listSiglumUpdates(harness.db, projectId)).toEqual([]);
	await addCollation([await witness('w1', '30081', 't')]);
	expect(await listSiglumUpdates(harness.db, projectId)).toMatchObject([
		{ current: '30081', proposed: '81' },
	]);
});

it('leaves a witness alone when a hand-entered witness has its GA number', async () => {
	await addTranscription('old', 'Add MS 43725', { n: '01', shelfmark: 'Add MS 43725' });
	await harness.db
		.updateTable('projects')
		.set({
			collation_settings: JSON.stringify({
				manualWitnesses: [
					{ id: 'm', siglum: '01', treatment: 'full', includeInCbgm: true },
				],
			}),
		})
		.execute();

	await applySiglumUpdates(harness.db, projectId, ['old'], { backend });

	expect(await listSiglumUpdates(harness.db, projectId)).toMatchObject([{ conflict: true }]);
});

function element(
	tag: string,
	attrs: Record<string, string>,
	...children: TeiNode[]
): TeiElementNode {
	return { type: 'element', tag, attrs, children };
}

function addTranscription(
	id: string,
	siglum: string,
	{ shelfmark, ...title }: { n?: string; key?: string; shelfmark: string }
) {
	const document: StoredTranscriptionDocument = {
		type: 'transcriptionDocument',
		pages: [
			{
				type: 'page',
				id: '1r',
				columns: [
					{
						type: 'column',
						number: 1,
						lines: [
							{ type: 'line', number: 1, items: verseMilestones(['Romans 1:1']) },
						],
					},
				],
			},
		],
		teiHeader: element(
			'teiHeader',
			{},
			element(
				'fileDesc',
				{},
				element(
					'titleStmt',
					{},
					element('title', { type: 'document', ...title }, { type: 'text', text: id })
				),
				element('publicationStmt', {}),
				element(
					'sourceDesc',
					{},
					element(
						'msDesc',
						{},
						element(
							'msIdentifier',
							{},
							element('idno', {}, { type: 'text', text: shelfmark })
						)
					)
				)
			)
		),
	};
	return createTranscriptionWithFiles(
		harness.db,
		{
			id,
			projectId,
			title: id,
			siglum,
			transcriber: '',
			repository: '',
			settlement: '',
			language: 'grc',
			document,
		},
		{ backend }
	);
}

async function witness(
	witnessId: string,
	siglum: string,
	transcriptionId: string,
	handId = 'firsthand'
): Promise<WitnessConfig> {
	const { id } = await harness.db
		.selectFrom('project_transcriptions')
		.select('id')
		.where('transcription_id', '=', transcriptionId)
		.executeTakeFirstOrThrow();
	return {
		witnessId,
		siglum,
		transcriptionId,
		kind: handId === 'firsthand' ? 'firsthand' : 'corrector',
		handId,
		source: {
			kind: 'current',
			transcriptionId,
			capturedAt: '2026-01-01T00:00:00.000Z',
			contentHash: await loadTranscriptionContentHash(harness.db, id!),
		},
		content: 'λογος',
		tokens: [],
		treatment: 'full',
		isBaseText: witnessId === 'w1',
		isExcluded: false,
		overridesDefault: false,
	};
}

function addCollation(witnesses: WitnessConfig[]) {
	const segment = { id: 'segment', name: 'Romans 1:1', members: ['Romans 1:1'] };
	return createCollationWithFiles(
		harness.db,
		{
			projectId,
			title: 'Romans 1:1',
			verseIdentifier: 'Romans 1:1',
			segment,
			document: buildCollationDocument({
				collationId: 'pending',
				projectId,
				projectName: 'Romans',
				segment,
				witnesses,
				rules: [],
				ignoreWordBreaks: false,
				lowercase: false,
				ignoreTokenWhitespace: true,
				ignorePunctuation: false,
				suppliedTextMode: 'clear',
				segmentation: true,
				alignmentColumns: [],
				witnessOrder: witnesses.map(entry => entry.witnessId),
				classifiedReadings: new Map(),
				unitDecisions: new Map(),
				readingArcs: new Map(),
			}),
		},
		{ backend }
	);
}
