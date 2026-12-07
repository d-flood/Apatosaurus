import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { StoredTranscriptionDocument } from '$lib/transcription/content';
import { MemoryStoreBackend } from '$lib/storage/memory-store-backend.spec-support';
import { createProject as createProjectRepository } from './projects';
import { createCommittedCollationCheckpoint, loadTranscriptionSourceState } from './revisions';
import { createTranscription as createIndexedTranscription } from './transcriptions';
import {
	createCommittedTranscriptionCheckpointWithFiles,
	saveWorkingTranscriptionContent,
	writeWorkingTranscriptionSnapshot,
} from './transcription-files';
import { createLocalDbTestHarness, type LocalDbTestHarness } from '$lib/testing/local-db-harness';
import {
	createCollation,
	getCollationWitnessSourceStatuses,
	deleteCollation,
	listCollationsWithProjectNames,
	listProjectCollationNavItems,
	listProjectSegmentMembers,
	saveCollationArtifact,
	saveCollationProjection,
	updateCollationMetadata,
} from './collations';

vi.mock('./revisions', async importOriginal => {
	const actual = await importOriginal<typeof import('./revisions')>();
	return {
		...actual,
		loadTranscriptionSourceState: vi.fn(actual.loadTranscriptionSourceState),
	};
});

let harness: LocalDbTestHarness;
let backend: MemoryStoreBackend;

beforeEach(async () => {
	harness = createLocalDbTestHarness();
	backend = new MemoryStoreBackend();
	await createProject(harness.db, {
		id: 'default-project',
		storageSlug: 'default-project',
		name: 'Default',
	});
});

afterEach(async () => {
	await harness.destroy();
});

function createProject(
	db: Parameters<typeof createProjectRepository>[0],
	input: Parameters<typeof createProjectRepository>[1]
) {
	return createProjectRepository(db, input, { backend });
}

// Writes Current without the initial Version that file-backed creation commits.
async function createTranscription(
	db: Parameters<typeof createIndexedTranscription>[0],
	input: Parameters<typeof createIndexedTranscription>[1]
) {
	const id = await createIndexedTranscription(db, input);
	await writeWorkingTranscriptionSnapshot(db, id, new Date().toISOString(), { backend });
	return id;
}

function updateTranscriptionContent(
	db: Parameters<typeof saveWorkingTranscriptionContent>[0],
	input: Parameters<typeof saveWorkingTranscriptionContent>[1]
) {
	return saveWorkingTranscriptionContent(db, input, { backend });
}

function createCommittedTranscriptionCheckpoint(
	db: Parameters<typeof createCommittedTranscriptionCheckpointWithFiles>[0],
	input: Parameters<typeof createCommittedTranscriptionCheckpointWithFiles>[1]
) {
	return createCommittedTranscriptionCheckpointWithFiles(db, input, { backend });
}

describe('collations repository', () => {
	it('lists collations with project names without loading artifact/projection rows', async () => {
		await createProject(harness.db, {
			id: 'project-1',
			name: 'Romans',
			updatedAt: '2024-01-01T00:00:00.000Z',
		});
		await insertCollation('col-older', 'Older', '2024-01-02T00:00:00.000Z');
		await insertCollation('col-newer', 'Newer', '2024-01-03T00:00:00.000Z');

		const rows = await listCollationsWithProjectNames(harness.db);

		expect(rows).toEqual([
			{
				id: 'col-newer',
				projectId: 'project-1',
				projectName: 'Romans',
				title: 'Newer',
				verseIdentifier: 'Rom 1:1',
				status: 'setup',
				updatedAt: '2024-01-03T00:00:00.000Z',
			},
			{
				id: 'col-older',
				projectId: 'project-1',
				projectName: 'Romans',
				title: 'Older',
				verseIdentifier: 'Rom 1:1',
				status: 'setup',
				updatedAt: '2024-01-02T00:00:00.000Z',
			},
		]);
		expect(rows[0]).not.toHaveProperty('payload');
	});

	it('assigns sequential sort keys on create and lists project nav items in stable order excluding conflict copies', async () => {
		await createProject(harness.db, { id: 'project-1', name: 'Romans' });
		await createProject(harness.db, { id: 'project-2', name: 'Mark' });
		await createCollation(harness.db, {
			id: 'col-1',
			projectId: 'project-1',
			title: 'Rom 1:1',
			verseIdentifier: 'Rom 1:1',
			now: '2024-01-01T00:00:00.000Z',
		});
		await createCollation(harness.db, {
			id: 'col-2',
			projectId: 'project-1',
			title: 'Rom 1:2',
			verseIdentifier: 'Rom 1:2',
			now: '2024-01-02T00:00:00.000Z',
		});
		await createCollation(harness.db, {
			id: 'col-other',
			projectId: 'project-2',
			title: 'Mark 1:1',
			verseIdentifier: 'Mark 1:1',
			now: '2024-01-03T00:00:00.000Z',
		});
		await updateCollationMetadata(harness.db, {
			id: 'col-1',
			updatedAt: '2024-02-01T00:00:00.000Z',
		});
		await harness.db
			.insertInto('collations')
			.values({
				id: 'col-conflict',
				project_id: 'project-1',
				current_revision_id: '',
				current_content_hash: '',
				title: 'Rom 1:1 (conflict)',
				verse_identifier: 'Rom 1:1',
				status: 'draft',
				group_path: '',
				notes: '',
				sort_key: 0,
				witness_count: 0,
				variant_unit_count: 0,
				unconfirmed_unit_count: 0,
				conflict_of_collation_id: 'col-1',
				created_at: '2024-01-01T00:00:00.000Z',
				updated_at: '2024-01-01T00:00:00.000Z',
			})
			.execute();

		const items = await listProjectCollationNavItems(harness.db, 'project-1');

		expect(items).toEqual([
			{
				id: 'col-1',
				title: 'Rom 1:1',
				verseIdentifier: 'Rom 1:1',
				groupPath: '',
				sortKey: 0,
				witnessCount: 0,
				variantUnitCount: 0,
				unconfirmedUnitCount: 0,
				createdAt: '2024-01-01T00:00:00.000Z',
			},
			{
				id: 'col-2',
				title: 'Rom 1:2',
				verseIdentifier: 'Rom 1:2',
				groupPath: '',
				sortKey: 1,
				witnessCount: 0,
				variantUnitCount: 0,
				unconfirmedUnitCount: 0,
				createdAt: '2024-01-02T00:00:00.000Z',
			},
		]);
	});

	it('lists segment members of project collations regardless of verse identifier', async () => {
		await createProject(harness.db, { id: 'project-1', name: 'Romans' });
		await createProject(harness.db, { id: 'project-2', name: 'Mark' });
		const documents: Array<[string, string, string[]]> = [
			['col-custom', 'project-1', ['Rom 1:1']],
			['col-multi', 'project-1', ['Rom 1:2', 'Rom 1:3']],
			['col-other', 'project-2', ['Mark 1:1']],
		];
		for (const [id, projectId, members] of documents) {
			await createCollation(harness.db, {
				id,
				projectId,
				title: 'Custom name',
				verseIdentifier: 'Custom name',
				now: '2024-01-01T00:00:00.000Z',
			});
			await harness.db
				.insertInto('collation_artifacts')
				.values({
					id: `${id}:document`,
					collation_id: id,
					artifact_type: 'collation_document_v1',
					payload: JSON.stringify({ setup: { segment: { members } } }),
					created_at: '2024-01-01T00:00:00.000Z',
				})
				.execute();
		}

		const members = await listProjectSegmentMembers(harness.db, 'project-1');

		expect(members.sort()).toEqual(['Rom 1:1', 'Rom 1:2', 'Rom 1:3']);
	});

	it('hard deletes a collation and cascades child artifacts', async () => {
		await createProject(harness.db, { id: 'project-1', name: 'Romans' });
		await insertCollation('col-1', 'Romans 1:1', '2024-01-02T00:00:00.000Z');
		await harness.db
			.insertInto('collation_artifacts')
			.values({
				id: 'artifact-1',
				collation_id: 'col-1',
				artifact_type: 'canonical',
				payload: '{}',
				created_at: '2024-01-02T00:00:00.000Z',
			})
			.execute();

		await deleteCollation(harness.db, 'col-1');

		await expect(listCollationsWithProjectNames(harness.db)).resolves.toEqual([]);
		await expect(
			harness.db.selectFrom('collation_artifacts').selectAll().execute()
		).resolves.toEqual([]);
	});

	it('creates and updates the canonical artifact and metadata', async () => {
		await createProject(harness.db, { id: 'project-1', name: 'Romans' });
		const id = await createCollation(harness.db, {
			id: 'col-1',
			projectId: 'project-1',
			title: 'Romans 1:1',
			verseIdentifier: 'Rom 1:1',
			now: '2024-01-02T00:00:00.000Z',
		});

		const artifactId = await saveCollationArtifact(harness.db, {
			collationId: id,
			artifactId: 'artifact-1',
			artifactType: 'collation_document_v1',
			payload: '{"version":1}',
			now: '2024-01-02T00:00:00.000Z',
		});
		await saveCollationArtifact(harness.db, {
			collationId: id,
			artifactId,
			artifactType: 'collation_document_v1',
			payload: '{"version":2}',
			now: '2024-01-03T00:00:00.000Z',
		});
		await updateCollationMetadata(harness.db, {
			id,
			title: 'Romans 1:1 revised',
			updatedAt: '2024-01-04T00:00:00.000Z',
		});

		await expect(
			harness.db
				.selectFrom('collation_artifacts')
				.select(['id', 'payload'])
				.where('collation_id', '=', id)
				.execute()
		).resolves.toEqual([{ id: 'artifact-1', payload: '{"version":2}' }]);
		await expect(
			harness.db
				.selectFrom('collations')
				.select(['title', 'status', 'updated_at'])
				.where('id', '=', id)
				.executeTakeFirst()
		).resolves.toEqual({
			title: 'Romans 1:1 revised',
			status: 'draft',
			updated_at: '2024-01-04T00:00:00.000Z',
		});
	});

	it('replaces derived projection rows in one transaction', async () => {
		await createProject(harness.db, { id: 'project-1', name: 'Romans' });
		await insertCollation('col-1', 'Romans 1:1', '2024-01-02T00:00:00.000Z');

		await saveCollationProjection(harness.db, {
			collationId: 'col-1',
			witnesses: [
				{
					witnessId: 'A',
					transcriptionId: null,
					content: 'In principio',
					position: 0,
				},
			],
			tokens: [{ witnessId: 'A', tokenIndex: 0, tokenText: 'In' }],
			variationUnits: [
				{
					startIndex: 0,
					endIndex: 1,
					unitType: 'variation',
					baseText: 'In',
					readings: [
						{
							readingOrder: 0,
							readingText: 'In',
							isOmission: false,
							isLacuna: false,
							witnessIds: ['A'],
						},
					],
				},
			],
		});
		await saveCollationProjection(harness.db, {
			collationId: 'col-1',
			witnesses: [
				{
					witnessId: 'B',
					transcriptionId: null,
					content: 'Principio',
					position: 0,
				},
			],
			tokens: [{ witnessId: 'B', tokenIndex: 0, tokenText: 'Principio' }],
			variationUnits: [],
		});

		const witnesses = await harness.db
			.selectFrom('collation_witnesses')
			.select(['witness_id', 'content', 'position'])
			.where('collation_id', '=', 'col-1')
			.execute();
		expect(witnesses).toEqual([{ witness_id: 'B', content: 'Principio', position: 0 }]);
		const tokens = await harness.db
			.selectFrom('collation_tokens')
			.select(['witness_id', 'token_index', 'token_text'])
			.where('collation_id', '=', 'col-1')
			.execute();
		expect(tokens).toEqual([{ witness_id: 'B', token_index: 0, token_text: 'Principio' }]);
		const units = await harness.db
			.selectFrom('collation_variation_units')
			.select('id')
			.where('collation_id', '=', 'col-1')
			.execute();
		expect(units).toEqual([]);
	});

	it('stores witness sources for project transcription witnesses', async () => {
		await createProject(harness.db, { id: 'project-1', name: 'Romans' });
		await createTranscription(harness.db, {
			id: 'tx-1',
			projectId: 'project-1',
			projectTranscriptionId: 'pt-1',
			title: 'Witness 01',
			siglum: '01',
			transcriber: 'Editor',
			repository: 'Library',
			settlement: 'City',
			language: 'grc',
		});
		await insertCollation('col-1', 'Romans 1:1', '2024-01-02T00:00:00.000Z');

		await saveCollationProjection(harness.db, {
			collationId: 'col-1',
			witnesses: [
				{
					witnessId: '01',
					transcriptionId: 'tx-1',
					source: { kind: 'version', transcriptionId: 'tx-1', versionId: 'tx-cp-1' },
					content: 'In principio',
					position: 0,
				},
			],
			tokens: [],
			variationUnits: [],
		});

		const versionRow = await harness.db
			.selectFrom('collation_witnesses')
			.selectAll()
			.where('collation_id', '=', 'col-1')
			.executeTakeFirstOrThrow();
		expect(versionRow).toMatchObject({
			project_transcription_id: 'pt-1',
			transcription_id: 'tx-1',
			source_kind: 'version',
			source_revision_id: 'tx-cp-1',
			source_content_hash: '',
			source_captured_at: '',
		});

		await saveCollationProjection(harness.db, {
			collationId: 'col-1',
			witnesses: [
				{
					witnessId: '01',
					transcriptionId: 'tx-1',
					source: {
						kind: 'current',
						transcriptionId: 'tx-1',
						capturedAt: '2026-09-27T14:02:00.000Z',
						contentHash: 'sha256:current',
					},
					content: 'In principio',
					position: 0,
				},
			],
			tokens: [],
			variationUnits: [],
		});

		const currentRow = await harness.db
			.selectFrom('collation_witnesses')
			.selectAll()
			.where('collation_id', '=', 'col-1')
			.executeTakeFirstOrThrow();
		expect(currentRow).toMatchObject({
			project_transcription_id: 'pt-1',
			transcription_id: 'tx-1',
			source_kind: 'current',
			source_revision_id: '',
			source_content_hash: 'sha256:current',
			source_captured_at: '2026-09-27T14:02:00.000Z',
		});
	});

	it('rejects witnesses owned by another project', async () => {
		await insertProject('project-1', 'Romans');
		await insertProject('project-2', 'Galatians');
		await createTranscription(harness.db, {
			...sourceTranscription('tx-foreign', 'F'),
			projectId: 'project-2',
			projectTranscriptionId: 'pt-foreign',
		});
		await insertCollation('col-1', 'Romans 1:1', '2024-01-02T00:00:00.000Z');

		await expect(
			saveCollationProjection(harness.db, {
				collationId: 'col-1',
				witnesses: [
					{
						witnessId: 'F',
						transcriptionId: 'tx-foreign',
						projectTranscriptionId: 'pt-foreign',
						content: 'foreign',
						position: 0,
					},
				],
				tokens: [],
				variationUnits: [],
			})
		).rejects.toThrow('does not belong to collation project project-1');
	});

	it('rejects a project transcription id that does not match its witness transcription', async () => {
		await insertProject('project-1', 'Romans');
		await createTranscription(harness.db, {
			...sourceTranscription('tx-1', '01'),
			projectId: 'project-1',
			projectTranscriptionId: 'pt-1',
		});
		await createTranscription(harness.db, {
			...sourceTranscription('tx-2', '02'),
			projectId: 'project-1',
			projectTranscriptionId: 'pt-2',
		});
		await insertCollation('col-1', 'Romans 1:1', '2024-01-02T00:00:00.000Z');

		await expect(
			saveCollationProjection(harness.db, {
				collationId: 'col-1',
				witnesses: [
					{
						witnessId: '01',
						transcriptionId: 'tx-1',
						projectTranscriptionId: 'pt-2',
						content: 'local',
						position: 0,
					},
				],
				tokens: [],
				variationUnits: [],
			})
		).rejects.toThrow('does not match transcription tx-1');
	});

	it('offers a witness refresh only after its source Current changes or gains a version', async () => {
		await createProject(harness.db, { id: 'project-1', name: 'Romans' });
		await createTranscription(harness.db, {
			...sourceTranscription('tx-1', '01'),
			projectId: 'project-1',
			projectTranscriptionId: 'pt-1',
		});
		await createTranscription(harness.db, {
			...sourceTranscription('tx-2', '02'),
			projectId: 'project-1',
			projectTranscriptionId: 'pt-2',
		});
		await createCommittedTranscriptionCheckpoint(harness.db, {
			projectTranscriptionId: 'pt-2',
			checkpointId: 'tx-2-cp-1',
			createdAt: '2026-01-01T00:00:00.000Z',
		});
		const capturedHash = (await loadTranscriptionSourceState(harness.db, 'pt-1'))
			.currentContentHash;
		await createCollation(harness.db, {
			id: 'col-1',
			projectId: 'project-1',
			title: 'Romans 1:1',
			verseIdentifier: 'Rom 1:1',
		});
		await saveCollationProjection(harness.db, {
			collationId: 'col-1',
			witnesses: [
				{
					witnessId: 'current',
					transcriptionId: 'tx-1',
					source: {
						kind: 'current',
						transcriptionId: 'tx-1',
						capturedAt: '2026-01-02T00:00:00.000Z',
						contentHash: capturedHash,
					},
					content: 'In principio',
					position: 0,
				},
				{
					witnessId: 'version',
					transcriptionId: 'tx-2',
					source: { kind: 'version', transcriptionId: 'tx-2', versionId: 'tx-2-cp-1' },
					content: 'In principio',
					position: 1,
				},
			],
			tokens: [],
			variationUnits: [],
		});
		const states = async () =>
			(await getCollationWitnessSourceStatuses(harness.db, 'col-1')).map(
				witness => witness.versionState
			);

		expect(await states()).toEqual(['up-to-date', 'up-to-date']);

		await createCommittedCollationCheckpoint(harness.db, {
			collationId: 'col-1',
			checkpointId: 'col-cp-1',
		});
		expect(await states()).toEqual(['up-to-date', 'up-to-date']);

		await updateTranscriptionContent(harness.db, {
			id: 'tx-2',
			document: documentWithVerses(['Romans 1:2']),
		});
		expect(await states()).toEqual(['up-to-date', 'up-to-date']);

		await updateTranscriptionContent(harness.db, {
			id: 'tx-1',
			document: documentWithVerses(['Romans 1:2']),
		});
		expect(await states()).toEqual(['source-changed', 'up-to-date']);

		await createCommittedTranscriptionCheckpoint(harness.db, {
			projectTranscriptionId: 'pt-2',
			checkpointId: 'tx-2-cp-2',
			createdAt: '2026-01-03T00:00:00.000Z',
		});
		expect(await states()).toEqual(['source-changed', 'source-changed']);
	});

	it('loads each source transcription once for all of its hands', async () => {
		await createProject(harness.db, { id: 'project-1', name: 'Romans' });
		await createTranscription(harness.db, {
			...sourceTranscription('tx-1', '01'),
			projectId: 'project-1',
			projectTranscriptionId: 'pt-1',
		});
		const { currentContentHash } = await loadTranscriptionSourceState(harness.db, 'pt-1');
		await createCollation(harness.db, {
			id: 'col-1',
			projectId: 'project-1',
			title: 'Romans 1:1',
			verseIdentifier: 'Rom 1:1',
		});
		const source = {
			kind: 'current' as const,
			transcriptionId: 'tx-1',
			capturedAt: '2026-01-02T00:00:00.000Z',
			contentHash: currentContentHash,
		};
		await saveCollationProjection(harness.db, {
			collationId: 'col-1',
			witnesses: ['01', '01C1', '01C2'].map((witnessId, position) => ({
				witnessId,
				transcriptionId: 'tx-1',
				source,
				content: 'In principio',
				position,
			})),
			tokens: [],
			variationUnits: [],
		});
		vi.mocked(loadTranscriptionSourceState).mockClear();

		const statuses = await getCollationWitnessSourceStatuses(harness.db, 'col-1');

		expect(statuses.map(witness => witness.versionState)).toEqual([
			'up-to-date',
			'up-to-date',
			'up-to-date',
		]);
		expect(loadTranscriptionSourceState).toHaveBeenCalledTimes(1);
	});

	it('offers a Current witness refresh when its unchanged source gains a version', async () => {
		await createProject(harness.db, { id: 'project-1', name: 'Romans' });
		await createTranscription(harness.db, {
			...sourceTranscription('tx-1', '01'),
			projectId: 'project-1',
			projectTranscriptionId: 'pt-1',
		});
		const capturedHash = (await loadTranscriptionSourceState(harness.db, 'pt-1'))
			.currentContentHash;
		await createCollation(harness.db, {
			id: 'col-1',
			projectId: 'project-1',
			title: 'Romans 1:1',
			verseIdentifier: 'Rom 1:1',
		});
		await saveCollationProjection(harness.db, {
			collationId: 'col-1',
			witnesses: [
				{
					witnessId: '01',
					transcriptionId: 'tx-1',
					source: {
						kind: 'current',
						transcriptionId: 'tx-1',
						capturedAt: '2026-01-02T00:00:00.000Z',
						contentHash: capturedHash,
					},
					content: 'In principio',
					position: 0,
				},
			],
			tokens: [],
			variationUnits: [],
		});

		await createCommittedTranscriptionCheckpoint(harness.db, {
			projectTranscriptionId: 'pt-1',
			checkpointId: 'tx-cp-1',
			createdAt: '2026-01-03T00:00:00.000Z',
		});

		expect((await getCollationWitnessSourceStatuses(harness.db, 'col-1'))[0]).toMatchObject({
			versionState: 'source-changed',
		});
	});
});

async function insertCollation(id: string, title: string, updatedAt: string): Promise<void> {
	await harness.db
		.insertInto('collations')
		.values({
			id,
			project_id: 'project-1',
			current_revision_id: '',
			current_content_hash: '',
			title,
			verse_identifier: 'Rom 1:1',
			status: 'setup',
			group_path: '',
			notes: '',
			sort_key: 0,
			witness_count: 0,
			variant_unit_count: 0,
			unconfirmed_unit_count: 0,
			conflict_of_collation_id: '',
			created_at: '2024-01-01T00:00:00.000Z',
			updated_at: updatedAt,
		})
		.execute();
}

async function insertProject(id: string, name: string): Promise<void> {
	await harness.db
		.insertInto('projects')
		.values({
			id,
			storage_slug: `${id}-slug`,
			name,
			description: '',
			charter: '',
			collation_settings: '{}',
			created_at: '2024-01-01T00:00:00.000Z',
			updated_at: '2024-01-01T00:00:00.000Z',
		})
		.execute();
}

function sourceTranscription(id: string, siglum: string) {
	return {
		id,
		title: `Witness ${siglum}`,
		siglum,
		document: documentWithVerses(['Romans 1:1']),
		transcriber: 'Editor',
		repository: 'Library',
		settlement: 'City',
		language: 'grc',
	};
}

function documentWithVerses(verses: string[]): StoredTranscriptionDocument {
	return {
		type: 'transcriptionDocument',
		pages: [
			{
				type: 'page',
				id: 'page-1',
				columns: [
					{
						type: 'column',
						number: 1,
						lines: [
							{
								type: 'line',
								number: 1,
								items: verses.map(value => {
									const [book = '', chapterVerse = ''] = value.split(' ');
									const [chapter = '', verse = ''] = chapterVerse.split(':');
									return {
										type: 'milestone' as const,
										kind: 'verse' as const,
										attrs: { book, chapter, verse },
									};
								}),
							},
						],
					},
				],
			},
		],
	};
}
