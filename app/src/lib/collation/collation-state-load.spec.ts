import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { deserializeAlignmentColumns } from './alignment-snapshot';
import {
	buildCollationDocument,
	parseCollationDocument,
	serializeCollationDocument,
} from './collation-document';
import { readCollationViewState, writeCollationViewState } from './collation-view-state';
import { COLLATION_PHASES } from './collation-types';

const {
	loadCollation,
	createCollation,
	saveCollationArtifact,
	saveCollationProjection,
	updateCollationMetadata,
	getProject,
	getProjectTranscriptionIds,
	getVerseIndexRowsForVerse,
	createProject,
	updateProjectMetadata,
	getCollationVersionStatus,
	listTranscriptionVersions,
	loadCommittedTranscriptionCheckpointPayload,
	findOrphanedSegmentMembers,
	gatherWitnessesForSegment,
	prepareWitnessesFromDocument,
	coerceTranscriptionDocument,
	runCollationInWorker,
} = vi.hoisted(() => ({
	loadCollation: vi.fn(),
	createCollation: vi.fn(),
	saveCollationArtifact: vi.fn(),
	saveCollationProjection: vi.fn(),
	updateCollationMetadata: vi.fn(),
	getProject: vi.fn(),
	getProjectTranscriptionIds: vi.fn(),
	getVerseIndexRowsForVerse: vi.fn(),
	createProject: vi.fn(),
	updateProjectMetadata: vi.fn(),
	getCollationVersionStatus: vi.fn(),
	listTranscriptionVersions: vi.fn(),
	loadCommittedTranscriptionCheckpointPayload: vi.fn(),
	findOrphanedSegmentMembers: vi.fn(),
	gatherWitnessesForSegment: vi.fn(),
	prepareWitnessesFromDocument: vi.fn(),
	coerceTranscriptionDocument: vi.fn(),
	runCollationInWorker: vi.fn(),
}));

vi.mock('$lib/db/client', () => ({
	loadCollation,
	createCollation,
	saveCollationArtifact,
	saveCollationProjection,
	updateCollationMetadata,
	getProject,
	getProjectTranscriptionIds,
	getVerseIndexRowsForVerse,
	createProject,
	updateProjectMetadata,
	getCollationVersionStatus,
	listTranscriptionVersions,
	loadCommittedTranscriptionCheckpointPayload,
}));

vi.mock('./collation-runner', () => ({
	findOrphanedSegmentMembers,
	gatherWitnessesForSegment,
	prepareWitnessesFromDocument,
}));

vi.mock('$lib/transcription/content', () => ({
	coerceTranscriptionDocument,
}));

vi.mock('./collation-service', async importOriginal => ({
	...(await importOriginal<typeof import('./collation-service')>()),
	runCollationInWorker,
}));

function makeWitness(witnessId: string, content: string, isBaseText: boolean = false) {
	return {
		witnessId,
		siglum: witnessId,
		transcriptionId: `${witnessId}-tx`,
		source: {
			kind: 'version' as const,
			transcriptionId: `${witnessId}-tx`,
			versionId: 'cp-initial',
		},
		content,
		tokens: content
			.split(/\s+/)
			.filter(Boolean)
			.map(token => ({
				kind: 'text' as const,
				original: token,
				segments: [
					{
						text: token,
						hasUnclear: false,
						isPunctuation: false,
						isSupplied: false,
					},
				],
				gap: null,
			})),
		treatment: 'inherit' as const,
		isBaseText,
		isExcluded: false,
		overridesDefault: false,
	};
}

function makeTextCell(text: string) {
	return {
		text,
		regularizedText: text,
		alignmentValue: text,
		sourceTokenIds: [],
		kind: 'text' as const,
		gap: null,
		isOmission: false,
		isLacuna: false,
		isRegularized: false,
		ruleIds: [],
		regularizationTypes: [],
	};
}

function makePreparedWitness(transcriptionId: string, content: string, versionId: string) {
	const tokens = content
		.split(/\s+/)
		.filter(Boolean)
		.map(token => ({
			kind: 'text' as const,
			original: token,
			segments: [
				{
					text: token,
					hasUnclear: false,
					isPunctuation: false,
					isSupplied: false,
				},
			],
			gap: null,
		}));
	return {
		id: 'A',
		siglum: 'A',
		kind: 'firsthand' as const,
		handId: 'firsthand',
		content,
		tokens,
		fullContent: content,
		fullTokens: tokens,
		transcriptionUid: transcriptionId,
		source: { kind: 'version' as const, transcriptionId, versionId },
	};
}

function makeCurrentPreparedWitness(transcriptionId: string, content: string, contentHash: string) {
	return {
		...makePreparedWitness(transcriptionId, content, ''),
		source: {
			kind: 'current' as const,
			transcriptionId,
			capturedAt: new Date().toISOString(),
			contentHash,
		},
	};
}

function makeWitnessStatus(
	witnessId: string,
	source: Record<string, unknown>,
	versionState: 'up-to-date' | 'source-changed'
) {
	return {
		witnessId,
		position: witnessId === 'A' ? 0 : 1,
		projectTranscriptionId: `pt-${witnessId.toLowerCase()}`,
		projectOwnedTranscriptionId: `${witnessId}-tx`,
		source,
		sourceVersionLabel: null,
		versionState,
	};
}

function makeVersionStatus(witnesses: ReturnType<typeof makeWitnessStatus>[]) {
	return {
		projectId: 'proj-1',
		collationId: 'col-1',
		title: 'Romans 1:1',
		verseIdentifier: 'Romans 1:1',
		currentCheckpoint: null,
		workingContentHash: 'sha256:working',
		dirtyToCheckpoint: true,
		commitState: 'dirty',
		witnesses,
	};
}

function makeDocumentPayload() {
	return serializeCollationDocument(
		buildCollationDocument({
			collationId: 'col-1',
			projectId: 'proj-1',
			projectName: 'Project 1',
			segment: { id: 'segment-1', name: 'Romans 1:1', members: ['Romans 1:1'] },
			witnesses: [makeWitness('A', 'και θεος', true), makeWitness('B', 'και λογος')],
			rules: [],
			ignoreWordBreaks: false,
			lowercase: false,
			ignoreTokenWhitespace: true,
			ignorePunctuation: false,
			suppliedTextMode: 'clear',
			segmentation: true,
			alignmentColumns: [],
			witnessOrder: ['A', 'B'],
			classifiedReadings: new Map(),
			unitDecisions: new Map(),
			readingArcs: new Map(),
		})
	);
}

function makeDecisionDocumentPayload(corruptPersistedReadings = false) {
	const document = buildCollationDocument({
		collationId: 'col-1',
		projectId: 'proj-1',
		projectName: 'Project 1',
		segment: { id: 'segment-1', name: 'Romans 1:1', members: ['Romans 1:1'] },
		witnesses: [makeWitness('A', 'alpha', true), makeWitness('B', 'beta')],
		rules: [],
		ignoreWordBreaks: false,
		lowercase: false,
		ignoreTokenWhitespace: true,
		ignorePunctuation: false,
		suppliedTextMode: 'clear',
		segmentation: true,
		alignmentColumns: deserializeAlignmentColumns([
			{
				id: 'col-1',
				index: 0,
				merged: false,
				cells: [
					['A', makeTextCell('alpha')],
					['B', makeTextCell('beta')],
				],
			},
		]),
		witnessOrder: ['A', 'B'],
		classifiedReadings: new Map(),
		unitDecisions: new Map([
			[
				'unit:col-1',
				{
					subreadingOf: {
						'col-1::beta::original': 'col-1::alpha::original',
					},
				},
			],
		]),
		readingArcs: new Map(),
	});
	if (corruptPersistedReadings && document.apparatus?.units[0]) {
		document.apparatus.units[0].readings = [];
	}
	return serializeCollationDocument(document);
}

function makeMalformedApparatusConnectivityPayload(connectivity: unknown) {
	const document = JSON.parse(makeDecisionDocumentPayload()) as {
		apparatus: { units: Array<{ decisions: Record<string, unknown> }> };
	};
	document.apparatus.units[0]!.decisions.connectivity = connectivity;
	return JSON.stringify(document);
}

function makeReadingTypeDocumentPayload() {
	return serializeCollationDocument(
		buildCollationDocument({
			collationId: 'col-1',
			projectId: 'proj-1',
			projectName: 'Project 1',
			segment: { id: 'segment-1', name: 'Romans 1:1', members: ['Romans 1:1'] },
			witnesses: [makeWitness('A', 'alpha', true), makeWitness('B', 'beta')],
			rules: [],
			ignoreWordBreaks: false,
			lowercase: false,
			ignoreTokenWhitespace: true,
			ignorePunctuation: false,
			suppliedTextMode: 'clear',
			segmentation: true,
			alignmentColumns: deserializeAlignmentColumns([
				{
					id: 'col-1',
					index: 0,
					merged: false,
					cells: [
						['A', makeTextCell('alpha')],
						['B', makeTextCell('beta')],
					],
				},
			]),
			witnessOrder: ['A', 'B'],
			classifiedReadings: new Map(),
			unitDecisions: new Map([
				[
					'unit:col-1',
					{
						readingType: { 'col-1::beta::original': 'itacism' },
						certainty: { 'col-1::beta::original': 'low' as const },
					},
				],
			]),
			readingArcs: new Map(),
		})
	);
}

async function importState() {
	const mod = await import('./collation-state.svelte');
	return mod.collationState;
}

function memoryStorage(): Storage {
	const entries = new Map<string, string>();
	return {
		get length() {
			return entries.size;
		},
		clear: () => entries.clear(),
		getItem: key => entries.get(key) ?? null,
		key: index => [...entries.keys()][index] ?? null,
		removeItem: key => void entries.delete(key),
		setItem: (key, value) => void entries.set(key, String(value)),
	};
}

describe('collationState artifact-first persistence', () => {
	beforeEach(() => {
		vi.useFakeTimers();
		vi.clearAllMocks();
		vi.stubGlobal('localStorage', memoryStorage());
		loadCollation.mockResolvedValue({
			row: {
				id: 'col-1',
				projectId: 'proj-1',
				title: 'Romans 1:1',
				verseIdentifier: 'Romans 1:1',
				status: 'alignment',
				groupPath: '',
				notes: '',
				sortKey: 0,
				createdAt: '2026-03-10T00:00:00.000Z',
				updatedAt: '2026-03-10T00:00:00.000Z',
			},
			artifact: {
				id: 'artifact-1',
				artifactType: 'collation_document_v1',
				payload: makeDocumentPayload(),
				createdAt: '2026-03-10T00:00:00.000Z',
			},
		});
		createCollation.mockResolvedValue('col-new');
		saveCollationArtifact.mockResolvedValue({
			artifactId: 'artifact-existing',
			versionStatus: makeVersionStatus([]),
		});
		saveCollationProjection.mockResolvedValue(undefined);
		updateCollationMetadata.mockResolvedValue(undefined);
		createProject.mockResolvedValue('proj-new');
		updateProjectMetadata.mockResolvedValue(undefined);
		getProject.mockResolvedValue({
			id: 'proj-1',
			name: 'Project 1',
			description: '',
			charter: '',
			collationSettings: {
				regularizationRules: [],
				ignoreWordBreaks: false,
				lowercase: false,
				ignoreTokenWhitespace: true,
				ignorePunctuation: false,
				suppliedTextMode: 'clear',
				segmentation: true,
				transcriptionWitnessTreatments: {},
			},
			createdAt: '2026-03-10T00:00:00.000Z',
			updatedAt: '2026-03-10T00:00:00.000Z',
		});
		getProjectTranscriptionIds.mockResolvedValue(['A-tx', 'B-tx']);
		getVerseIndexRowsForVerse.mockResolvedValue([
			{
				id: 'verse-row-a',
				transcription_id: 'A-tx',
				verse_identifier: 'Romans 1:1',
				book: 'Romans',
				chapter: '1',
				verse: '1',
				last_indexed_at: '2026-03-10T00:00:00.000Z',
			},
			{
				id: 'verse-row-b',
				transcription_id: 'B-tx',
				verse_identifier: 'Romans 1:1',
				book: 'Romans',
				chapter: '1',
				verse: '1',
				last_indexed_at: '2026-03-10T00:00:00.000Z',
			},
		]);
		gatherWitnessesForSegment.mockResolvedValue({
			witnesses: [],
			orphanedMembers: [],
			error: null,
		});
		findOrphanedSegmentMembers.mockResolvedValue([]);
		prepareWitnessesFromDocument.mockReturnValue([]);
		coerceTranscriptionDocument.mockReturnValue(null);
		getCollationVersionStatus.mockResolvedValue(null);
		loadCommittedTranscriptionCheckpointPayload.mockResolvedValue(null);
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	it('loads from the canonical artifact without refreshing unchanged witnesses', async () => {
		const collationState = await importState();
		collationState.reset();

		const loaded = await collationState.loadCollationById('col-1');
		await vi.waitFor(() => expect(collationState.selectedVerse).not.toBeNull());

		expect(loaded).toBe(true);
		expect(collationState.segment).toEqual({
			id: 'segment-1',
			name: 'Romans 1:1',
			members: ['Romans 1:1'],
		});
		expect(collationState.selectedVerse).toEqual({
			identifier: 'Romans 1:1',
			book: 'Romans',
			chapter: '1',
			verse: '1',
			count: 2,
		});
		expect(collationState.phase).toBe('setup');
		expect(collationState.alignmentLayout).toBe('grid');
		expect(collationState.ignoreWordBreaks).toBe(false);
	}, 30000);

	it('remembers phase and alignment view on this device without saving or emitting presence edits', async () => {
		const state = await importState();
		state.reset();
		expect(await state.loadCollationById('col-1')).toBe(true);
		const listener = vi.fn();
		const unsubscribe = state.onEdit(listener);
		try {
			state.setPhase('readings');
			state.setAlignmentDisplayMode('original');
			state.setAlignmentLayout('variation-units');
			expect(state.saveStatus).toBe('saved');
			expect(listener).not.toHaveBeenCalled();
			expect(readCollationViewState('col-1')).toEqual({
				phase: 'readings',
				alignmentDisplayMode: 'original',
				alignmentLayout: 'variation-units',
			});
		} finally {
			unsubscribe();
		}
	});

	it('falls back to Setup when a reloaded document has no alignment', async () => {
		const loaded = await loadCollation();
		loadCollation.mockResolvedValue({
			...loaded,
			artifact: { ...loaded.artifact, payload: makeDecisionDocumentPayload() },
		});
		const state = await importState();
		state.reset();
		expect(await state.loadCollationById('col-1')).toBe(true);
		state.setPhase('readings');

		loadCollation.mockResolvedValue(loaded);
		expect(await state.reloadCollation()).toBe(true);

		expect(state.alignmentColumns).toHaveLength(0);
		expect(state.phase).toBe('setup');
		expect(readCollationViewState('col-1')?.phase).toBe('setup');
	});

	it('recomputes readings from alignment and decisions instead of loading persisted readings', async () => {
		const loadedValue = await loadCollation();
		loadCollation.mockResolvedValue({
			...loadedValue,
			artifact: {
				...loadedValue.artifact,
				payload: makeDecisionDocumentPayload(true),
			},
		});
		const collationState = await importState();
		collationState.reset();

		expect(await collationState.loadCollationById('col-1')).toBe(true);
		expect(
			collationState
				.getReadingsForUnit(`unit:${collationState.alignmentColumns[0].id}`)
				.map(reading => ({
					text: reading.text,
					parentReadingId: reading.parentReadingId,
				}))
		).toEqual([
			{ text: 'alpha', parentReadingId: null },
			{ text: 'beta', parentReadingId: 'col-1::alpha::original' },
		]);
	}, 30000);

	it('refuses artifacts with apparatus connectivity instead of silently stripping it', async () => {
		for (const connectivity of [10, 0, 'absolute', '0']) {
			expect(
				parseCollationDocument(makeMalformedApparatusConnectivityPayload(connectivity))
			).toBeNull();
		}

		const loadedValue = await loadCollation();
		loadCollation.mockResolvedValue({
			...loadedValue,
			artifact: {
				...loadedValue.artifact,
				payload: makeMalformedApparatusConnectivityPayload('absolute'),
			},
		});
		const collationState = await importState();
		collationState.reset();

		expect(await collationState.loadCollationById('col-1')).toBe(false);
	}, 30000);

	it('round-trips a project-supplied reading type through the store and the document', async () => {
		const loadedValue = await loadCollation();
		loadCollation.mockResolvedValue({
			...loadedValue,
			artifact: { ...loadedValue.artifact, payload: makeReadingTypeDocumentPayload() },
		});
		const collationState = await importState();
		collationState.reset();
		expect(await collationState.loadCollationById('col-1')).toBe(true);

		const beta = collationState
			.getReadingsForUnit(`unit:${collationState.alignmentColumns[0].id}`)
			.find(reading => reading.text === 'beta')!;
		expect([beta.readingType, beta.certainty]).toEqual(['itacism', 'low']);

		collationState.setReadingType(
			`unit:${collationState.alignmentColumns[0].id}`,
			beta.id,
			'scribal-leap'
		);
		expect(await collationState.flushPendingSave()).toBe(true);
		expect(saveCollationArtifact).toHaveBeenCalledWith(
			expect.objectContaining({ payload: expect.stringContaining('scribal-leap') })
		);
	}, 30000);

	it('persists new tags to the project and collation, reusing saved labels', async () => {
		const project = await getProject();
		getProject.mockResolvedValue({
			...project,
			collationSettings: {
				...project.collationSettings,
				readingTags: [{ id: 'ns', label: 'Nomen sacrum' }],
			},
		});
		const loaded = await loadCollation();
		loadCollation.mockResolvedValue({
			...loaded,
			artifact: {
				...loaded.artifact,
				payload: makeReadingTypeDocumentPayload(),
			},
		});
		const state = await importState();
		state.reset();
		expect(await state.loadCollationById('col-1')).toBe(true);
		const beta = state
			.getReadingsForUnit(`unit:${state.alignmentColumns[0].id}`)
			.find(reading => reading.text === 'beta')!;
		await state.addReadingTag(
			`unit:${state.alignmentColumns[0].id}`,
			beta.id,
			' nomen SACRUM '
		);
		await state.addReadingTag(`unit:${state.alignmentColumns[0].id}`, beta.id, 'Abbreviation');
		expect(state.getReadingTags()).toHaveLength(2);
		expect(updateProjectMetadata).toHaveBeenLastCalledWith(
			expect.objectContaining({
				projectId: 'proj-1',
				collationSettings: expect.objectContaining({
					readingTags: [
						{ id: 'ns', label: 'Nomen sacrum' },
						{ id: expect.any(String), label: 'Abbreviation' },
					],
				}),
			})
		);
		expect(await state.flushPendingSave()).toBe(true);
		const payload = JSON.parse(saveCollationArtifact.mock.lastCall![0].payload);
		expect(payload.apparatus.units[0].decisions.readingTags[beta.id]).toEqual(
			state.getReadingTags().map(tag => tag.id)
		);
		state.reset();
		expect(state.getReadingTags()).toEqual([]);
	}, 30000);

	it('drops a project reading-type vocabulary on reset', async () => {
		getProject.mockResolvedValue({
			id: 'proj-1',
			name: 'Project 1',
			description: '',
			charter: '',
			collationSettings: {
				regularizationRules: [],
				ignoreWordBreaks: false,
				lowercase: false,
				ignoreTokenWhitespace: true,
				ignorePunctuation: false,
				suppliedTextMode: 'clear',
				segmentation: true,
				transcriptionWitnessTreatments: {},
				readingTypes: [
					{
						id: 'itacism',
						label: 'Itacism',
						description: '',
						selectable: true,
						suffix: 'i',
					},
				],
			},
			createdAt: '2026-03-10T00:00:00.000Z',
			updatedAt: '2026-03-10T00:00:00.000Z',
		});
		const collationState = await importState();
		collationState.reset();
		expect(await collationState.loadCollationById('col-1')).toBe(true);
		expect(collationState.getReadingTypeVocabulary().map(type => type.id)).toContain('itacism');

		collationState.reset();
		expect(collationState.getReadingTypeVocabulary().map(type => type.id)).not.toContain(
			'itacism'
		);
	}, 30000);

	it('leaves the selected verse orphaned when its member is absent from the project index', async () => {
		getProjectTranscriptionIds.mockResolvedValue([]);
		getVerseIndexRowsForVerse.mockResolvedValue([]);
		const collationState = await importState();
		collationState.reset();

		const loaded = await collationState.loadCollationById('col-1');
		await vi.waitFor(() => expect(collationState.orphanedMembers).toEqual(['Romans 1:1']));

		expect(loaded).toBe(true);
		expect(collationState.selectedVerse).toBeNull();
		expect(collationState.selectedBook).toBe('');
		expect(collationState.selectedChapter).toBe('');
		expect(collationState.selectedVerseNum).toBe('');
		expect(gatherWitnessesForSegment).not.toHaveBeenCalled();
		expect(collationState.saveStatus).toBe('saved');
	}, 30000);

	it('does not automatically refresh changed witnesses on load (pinned witness model)', async () => {
		const collationState = await importState();
		collationState.reset();

		const loaded = await collationState.loadCollationById('col-1');
		await Promise.resolve();
		await Promise.resolve();

		expect(loaded).toBe(true);
	}, 30000);

	it('can refresh witness tokens from source before rerunning collation', async () => {
		gatherWitnessesForSegment.mockResolvedValue({
			witnesses: [
				{
					id: 'A',
					siglum: 'A',
					content: 'κλη\\nτος',
					tokens: [
						{
							kind: 'text',
							original: 'κλη\\nτος',
							segments: [
								{
									text: 'κλη\\nτος',
									hasUnclear: false,
									isPunctuation: false,
									isSupplied: false,
								},
							],
							gap: null,
						},
					],
					transcriptionUid: 'A-tx',
					source: {
						kind: 'current',
						transcriptionId: 'A-tx',
						capturedAt: '2026-03-10T00:00:00.000Z',
						contentHash: 'sha256:a-current',
					},
				},
			],
			orphanedMembers: [],
			error: null,
		});
		findOrphanedSegmentMembers.mockResolvedValue(['Romans 1:1']);
		const collationState = await importState();
		collationState.reset();
		await collationState.loadCollationById('col-1');

		const changed = await collationState.refreshWitnessesFromSource(['A-tx']);

		expect(changed).toBe(true);
		expect(gatherWitnessesForSegment).toHaveBeenCalledWith(
			{ members: ['Romans 1:1'] },
			['A-tx'],
			{
				ignoreWordBreaks: false,
			},
			'proj-1'
		);
		expect(collationState.witnesses[0]?.tokens[0]?.original).toBe('κλη\\nτος');
		expect(collationState.orphanedMembers).toEqual(['Romans 1:1']);
	}, 30000);

	it('recomputes orphaned members across the project after a partial source refresh', async () => {
		const collationState = await importState();
		collationState.reset();
		await collationState.loadCollationById('col-1');
		collationState.setSegmentMembers(['A 1:1', 'B 1:1']);
		collationState.setOrphanedMembers(['A 1:1']);
		vi.clearAllMocks();

		gatherWitnessesForSegment.mockResolvedValue({
			witnesses: [makePreparedWitness('A-tx', 'refreshed A', 'source-a')],
			orphanedMembers: ['B 1:1'],
			error: null,
		});
		findOrphanedSegmentMembers.mockResolvedValue([]);

		const changed = await collationState.refreshWitnessesFromSource(['A-tx']);

		expect(changed).toBe(true);
		expect(collationState.witnesses[0]?.content).toBe('refreshed A');
		expect(collationState.orphanedMembers).toEqual([]);
		expect(getProjectTranscriptionIds).toHaveBeenCalledWith('proj-1');
		expect(gatherWitnessesForSegment).toHaveBeenCalledTimes(1);
		expect(findOrphanedSegmentMembers).toHaveBeenLastCalledWith(
			['A 1:1', 'B 1:1'],
			['A-tx', 'B-tx']
		);
	}, 30000);

	it('reports all members as orphaned when source refresh receives an empty scope', async () => {
		findOrphanedSegmentMembers.mockResolvedValue(['Romans 1:1']);
		const collationState = await importState();
		collationState.reset();
		await collationState.loadCollationById('col-1');
		vi.clearAllMocks();

		const changed = await collationState.refreshWitnessesFromSource([]);

		expect(changed).toBe(false);
		expect(gatherWitnessesForSegment).toHaveBeenCalledWith(
			{ members: ['Romans 1:1'] },
			[],
			{ ignoreWordBreaks: false },
			'proj-1'
		);
		expect(collationState.orphanedMembers).toEqual(['Romans 1:1']);
	}, 30000);

	it('refreshWitnessSource replaces witness content from a named version and marks dirty', async () => {
		const checkpointDocument = { type: 'transcriptionDocument', pages: [] };
		coerceTranscriptionDocument.mockReturnValue(checkpointDocument);
		prepareWitnessesFromDocument.mockReturnValue([
			{
				id: 'A',
				siglum: 'A',
				kind: 'firsthand',
				handId: 'firsthand',
				content: 'refreshed',
				tokens: [
					{
						kind: 'text' as const,
						original: 'refreshed',
						segments: [
							{
								text: 'refreshed',
								hasUnclear: false,
								isPunctuation: false,
								isSupplied: false,
							},
						],
						gap: null,
					},
				],
				transcriptionUid: 'A-tx',
				source: { kind: 'version', transcriptionId: 'A-tx', versionId: 'cp-refreshed' },
			},
		]);
		loadCommittedTranscriptionCheckpointPayload.mockResolvedValue({
			id: 'cp-refreshed',
			transcriptionId: 'A-tx',
			parentCheckpointId: null,
			contentHash: 'sha256:refreshed',
			isCommitted: true,
			commitMessage: null,
			authorName: '',
			createdAt: '2026-06-20T00:00:00.000Z',
			payload: {
				project_transcription_id: 'pt-a',
				id: 'A-tx',
				format: 'tei',
				title: 'Witness A',
				siglum: 'A',
				description: '',
				content_json: checkpointDocument,
				owner: null,
				is_public: false,
				tags: [],
				transcriber: '',
				repository: '',
				settlement: '',
				language: 'grc',
				iiif_manifest_sources: [],
				page_canvas_links: [],
				canvas_annotations: [],
			},
		});

		const collationState = await importState();
		collationState.reset();
		await collationState.loadCollationById('col-1');
		vi.clearAllMocks();

		const refreshed = await collationState.refreshWitnessSource('A', 'cp-refreshed');

		expect(refreshed).toBe(true);
		expect(loadCommittedTranscriptionCheckpointPayload).toHaveBeenCalledWith(
			'A-tx',
			'cp-refreshed'
		);
		expect(prepareWitnessesFromDocument).toHaveBeenCalledWith(
			expect.objectContaining({
				verseIdentifier: 'Romans 1:1',
				transcriptionId: 'A-tx',
				source: { kind: 'version', transcriptionId: 'A-tx', versionId: 'cp-refreshed' },
			})
		);
		expect(collationState.witnesses[0]?.content).toBe('refreshed');
		expect(collationState.witnesses[0]?.source).toEqual({
			kind: 'version',
			transcriptionId: 'A-tx',
			versionId: 'cp-refreshed',
		});
		expect(collationState.saveStatus).toBe('unsaved');

		const flushed = await collationState.flushPendingSave();

		expect(flushed).toBe(true);
		expect(saveCollationArtifact).toHaveBeenCalledWith(
			expect.objectContaining({
				payload: expect.stringContaining('cp-refreshed'),
			})
		);
	}, 30000);

	it('refreshes a checkpoint witness from a later segment member', async () => {
		const checkpointDocument = { type: 'transcriptionDocument', pages: [] };
		const prepared = makePreparedWitness('A-tx', 'later refreshed', 'cp-later');
		const collationState = await importState();
		collationState.reset();
		await collationState.loadCollationById('col-1');
		collationState.setSegmentMembers(['Romans 1:1', 'Later 1:1']);
		vi.clearAllMocks();
		coerceTranscriptionDocument.mockReturnValue(checkpointDocument);
		prepareWitnessesFromDocument.mockImplementation(input =>
			input.verseIdentifier === 'Later 1:1' ? [prepared] : []
		);
		loadCommittedTranscriptionCheckpointPayload.mockResolvedValue({
			id: 'cp-later',
			contentHash: 'sha256:later',
			payload: { siglum: 'A', content_json: checkpointDocument },
		});

		const refreshed = await collationState.refreshWitnessSource('A', 'cp-later');

		expect(refreshed).toBe(true);
		expect(prepareWitnessesFromDocument).toHaveBeenCalledWith(
			expect.objectContaining({ verseIdentifier: 'Romans 1:1' })
		);
		expect(prepareWitnessesFromDocument).toHaveBeenCalledWith(
			expect.objectContaining({ verseIdentifier: 'Later 1:1' })
		);
		expect(collationState.witnesses[0]?.content).toBe('later refreshed');
	});

	it('refuses a checkpoint refresh when one transcription matches distinct segment members', async () => {
		const checkpointDocument = { type: 'transcriptionDocument', pages: [] };
		const prepared = makePreparedWitness('A-tx', 'ambiguous', 'cp-ambiguous');
		const collationState = await importState();
		collationState.reset();
		await collationState.loadCollationById('col-1');
		collationState.setSegmentMembers(['Romans 1:1', 'Later 1:1']);
		vi.clearAllMocks();
		coerceTranscriptionDocument.mockReturnValue(checkpointDocument);
		prepareWitnessesFromDocument.mockReturnValue([prepared]);
		loadCommittedTranscriptionCheckpointPayload.mockResolvedValue({
			id: 'cp-ambiguous',
			contentHash: 'sha256:ambiguous',
			payload: { siglum: 'A', content_json: checkpointDocument },
		});

		const refreshed = await collationState.refreshWitnessSource('A', 'cp-ambiguous');

		expect(refreshed).toBe(false);
		expect(collationState.witnesses[0]?.content).toBe('και θεος');
	});

	it('does not apply a checkpoint after any captured segment member changes', async () => {
		const collationState = await importState();
		collationState.reset();
		await collationState.loadCollationById('col-1');
		collationState.setSegmentMembers(['Romans 1:1', 'Later 1:1']);
		vi.clearAllMocks();

		let resolveLoaded!: (value: unknown) => void;
		loadCommittedTranscriptionCheckpointPayload.mockReturnValue(
			new Promise(resolve => {
				resolveLoaded = resolve;
			})
		);

		const refreshPromise = collationState.refreshWitnessSource('A', 'cp-delayed');
		await Promise.resolve();
		collationState.setSegmentMembers(['Romans 1:1', 'Later 1:1', 'Changed 1:1']);
		resolveLoaded({
			id: 'cp-delayed',
			contentHash: 'sha256:delayed',
			payload: { siglum: 'A', content_json: {} },
		});

		expect(await refreshPromise).toBe(false);
		expect(prepareWitnessesFromDocument).not.toHaveBeenCalled();
		expect(collationState.witnesses[0]?.content).toBe('και θεος');
	});

	it('refreshAllStaleWitnessSources refreshes all stale witnesses before one dirty mark', async () => {
		const checkpointDocument = { type: 'transcriptionDocument', pages: [] };
		coerceTranscriptionDocument.mockReturnValue(checkpointDocument);
		prepareWitnessesFromDocument.mockImplementation(input => {
			const transcriptionId = String(input.transcriptionId);
			const witnessId = transcriptionId.startsWith('A') ? 'A' : 'B';
			const content = `${witnessId.toLowerCase()} refreshed`;
			return [
				{
					id: witnessId,
					siglum: witnessId,
					kind: 'firsthand',
					handId: 'firsthand',
					content,
					tokens: [
						{
							kind: 'text' as const,
							original: content,
							segments: [
								{
									text: content,
									hasUnclear: false,
									isPunctuation: false,
									isSupplied: false,
								},
							],
							gap: null,
						},
					],
					transcriptionUid: transcriptionId,
					source: input.source,
				},
			];
		});
		loadCommittedTranscriptionCheckpointPayload.mockImplementation(
			(transcriptionId, checkpointId) =>
				Promise.resolve({
					id: checkpointId,
					transcriptionId,
					parentCheckpointId: null,
					contentHash: `sha256:${checkpointId}`,
					isCommitted: true,
					commitMessage: null,
					authorName: '',
					createdAt: '2026-06-20T00:00:00.000Z',
					payload: {
						project_transcription_id: `pt-${transcriptionId}`,
						id: transcriptionId,
						format: 'tei',
						title: `Witness ${transcriptionId}`,
						siglum: transcriptionId.startsWith('A') ? 'A' : 'B',
						description: '',
						content_json: checkpointDocument,
						owner: null,
						is_public: false,
						tags: [],
						transcriber: '',
						repository: '',
						settlement: '',
						language: 'grc',
						iiif_manifest_sources: [],
						page_canvas_links: [],
						canvas_annotations: [],
					},
				})
		);
		getCollationVersionStatus.mockResolvedValue(
			makeVersionStatus([
				makeWitnessStatus(
					'A',
					{ kind: 'version', transcriptionId: 'A-tx', versionId: 'cp-a-old' },
					'source-changed'
				),
				makeWitnessStatus(
					'B',
					{ kind: 'version', transcriptionId: 'B-tx', versionId: 'cp-b-old' },
					'source-changed'
				),
			])
		);
		listTranscriptionVersions.mockImplementation(async (transcriptionId: string) => [
			{ id: transcriptionId.startsWith('A') ? 'cp-a-new' : 'cp-b-new' },
		]);
		const collationState = await importState();
		collationState.reset();
		await collationState.loadCollationById('col-1');
		vi.clearAllMocks();

		const refreshedCount = await collationState.refreshAllStaleWitnessSources();

		expect(refreshedCount).toBe(2);
		expect(loadCommittedTranscriptionCheckpointPayload).toHaveBeenCalledWith(
			'A-tx',
			'cp-a-new'
		);
		expect(loadCommittedTranscriptionCheckpointPayload).toHaveBeenCalledWith(
			'B-tx',
			'cp-b-new'
		);
		expect(collationState.witnesses.map(witness => witness.source)).toEqual([
			{ kind: 'version', transcriptionId: 'A-tx', versionId: 'cp-a-new' },
			{ kind: 'version', transcriptionId: 'B-tx', versionId: 'cp-b-new' },
		]);
		expect(collationState.saveStatus).toBe('unsaved');
	}, 30000);

	it('records the captured Current hash when a witness is added from Current', async () => {
		gatherWitnessesForSegment.mockResolvedValue({
			witnesses: [makeCurrentPreparedWitness('A-tx', 'from current', 'sha256:a-current')],
			orphanedMembers: [],
			error: null,
		});
		const collationState = await importState();
		collationState.reset();
		await collationState.loadCollationById('col-1');

		expect(await collationState.refreshWitnessesFromSource(['A-tx'])).toBe(true);
		expect(collationState.witnesses[0]?.source).toMatchObject({
			kind: 'current',
			transcriptionId: 'A-tx',
			contentHash: 'sha256:a-current',
		});
		expect(await collationState.flushPendingSave()).toBe(true);
		const payload = JSON.parse(saveCollationArtifact.mock.lastCall?.[0].payload ?? '{}');
		expect(payload.setup.witnesses[0].source).toMatchObject({
			kind: 'current',
			contentHash: 'sha256:a-current',
			capturedAt: expect.any(String),
		});
	}, 30000);

	it('keeps the captured Current source when re-gathering finds the same hash', async () => {
		gatherWitnessesForSegment.mockResolvedValue({
			witnesses: [makeCurrentPreparedWitness('A-tx', 'from current', 'sha256:a-current')],
			orphanedMembers: [],
			error: null,
		});
		const collationState = await importState();
		collationState.reset();
		await collationState.loadCollationById('col-1');
		await collationState.refreshWitnessesFromSource(['A-tx']);
		const captured = collationState.witnesses[0]?.source;
		gatherWitnessesForSegment.mockResolvedValue({
			witnesses: [
				{
					...makeCurrentPreparedWitness('A-tx', 'from current', 'sha256:a-current'),
					source: {
						kind: 'current',
						transcriptionId: 'A-tx',
						capturedAt: '2099-01-01T00:00:00.000Z',
						contentHash: 'sha256:a-current',
					},
				},
			],
			orphanedMembers: [],
			error: null,
		});

		expect(await collationState.refreshWitnessesFromSource(['A-tx'])).toBe(false);
		expect(collationState.witnesses[0]?.source).toEqual(captured);
	}, 30000);

	it('refreshes only witnesses whose source changed, from Current or the newest version', async () => {
		gatherWitnessesForSegment.mockResolvedValue({
			witnesses: [makeCurrentPreparedWitness('A-tx', 'a current', 'sha256:a-new')],
			orphanedMembers: [],
			error: null,
		});
		getCollationVersionStatus.mockResolvedValue(
			makeVersionStatus([
				makeWitnessStatus(
					'A',
					{
						kind: 'current',
						transcriptionId: 'A-tx',
						capturedAt: '2026-03-10T00:00:00.000Z',
						contentHash: 'sha256:a-old',
					},
					'source-changed'
				),
				makeWitnessStatus(
					'B',
					{ kind: 'version', transcriptionId: 'B-tx', versionId: 'cp-initial' },
					'up-to-date'
				),
			])
		);
		const collationState = await importState();
		collationState.reset();
		await collationState.loadCollationById('col-1');
		vi.clearAllMocks();

		expect(await collationState.refreshAllStaleWitnessSources()).toBe(1);
		expect(gatherWitnessesForSegment).toHaveBeenCalledTimes(1);
		expect(gatherWitnessesForSegment).toHaveBeenCalledWith(
			{ members: ['Romans 1:1'] },
			['A-tx'],
			{ ignoreWordBreaks: false },
			'proj-1'
		);
		expect(loadCommittedTranscriptionCheckpointPayload).not.toHaveBeenCalled();
		expect(collationState.witnesses.map(witness => witness.content)).toEqual([
			'a current',
			'και λογος',
		]);
		expect(collationState.witnesses[0]?.source).toMatchObject({ contentHash: 'sha256:a-new' });
	}, 30000);

	it('never refreshes witnesses whose sources are up to date', async () => {
		getCollationVersionStatus.mockResolvedValue(
			makeVersionStatus([
				makeWitnessStatus(
					'A',
					{ kind: 'version', transcriptionId: 'A-tx', versionId: 'cp-initial' },
					'up-to-date'
				),
				makeWitnessStatus(
					'B',
					{ kind: 'version', transcriptionId: 'B-tx', versionId: 'cp-initial' },
					'up-to-date'
				),
			])
		);
		const collationState = await importState();
		collationState.reset();
		await collationState.loadCollationById('col-1');
		vi.clearAllMocks();

		expect(await collationState.refreshAllStaleWitnessSources()).toBe(0);
		expect(gatherWitnessesForSegment).not.toHaveBeenCalled();
		expect(loadCommittedTranscriptionCheckpointPayload).not.toHaveBeenCalled();
		expect(collationState.saveStatus).toBe('saved');
	}, 30000);

	it('refreshes witness tokens after load when project preprocessing differs from the artifact', async () => {
		getProject.mockResolvedValue({
			id: 'proj-1',
			name: 'Project 1',
			description: '',
			charter: '',
			collationSettings: {
				regularizationRules: [],
				ignoreWordBreaks: true,
				lowercase: false,
				ignoreTokenWhitespace: true,
				ignorePunctuation: false,
				suppliedTextMode: 'clear',
				segmentation: true,
				transcriptionWitnessTreatments: {},
			},
			createdAt: '2026-03-10T00:00:00.000Z',
			updatedAt: '2026-03-10T00:00:00.000Z',
		});
		gatherWitnessesForSegment.mockResolvedValue({
			witnesses: [
				{
					id: 'A',
					siglum: 'A',
					content: 'κλητος',
					tokens: [
						{
							kind: 'text',
							original: 'κλητος',
							segments: [
								{
									text: 'κλητος',
									hasUnclear: false,
									isPunctuation: false,
									isSupplied: false,
								},
							],
							gap: null,
						},
					],
					transcriptionUid: 'A-tx',
					source: {
						kind: 'current',
						transcriptionId: 'A-tx',
						capturedAt: '2026-03-10T00:00:00.000Z',
						contentHash: 'sha256:a-current',
					},
				},
			],
			error: null,
		});
		const collationState = await importState();
		collationState.reset();

		const loaded = await collationState.loadCollationById('col-1');

		expect(loaded).toBe(true);
		expect(collationState.ignoreWordBreaks).toBe(true);
		expect(gatherWitnessesForSegment).toHaveBeenCalledWith(
			{ members: ['Romans 1:1'] },
			['A-tx', 'B-tx'],
			{
				ignoreWordBreaks: true,
			},
			'proj-1'
		);
		expect(collationState.witnesses[0]?.tokens[0]?.original).toBe('κλητος');
	});

	it('delegates projection writes to semantic document persistence', async () => {
		const collationState = await importState();
		collationState.reset();
		await collationState.selectProject('proj-1');
		await vi.advanceTimersByTimeAsync(801);
		vi.clearAllMocks();

		const collationId = await collationState.createNewCollation(
			'Romans 1:1',
			'Romans 1:1',
			'Romans 1:1'
		);
		vi.clearAllMocks();

		collationState.selectedVerse = {
			identifier: 'Romans 1:1',
			book: 'Romans',
			chapter: '1',
			verse: '1',
			count: 2,
		};
		collationState.setWitnesses([
			makeWitness('A', 'και θεος', true),
			makeWitness('B', 'και λογος'),
		]);
		collationState.nextPhase();
		await vi.advanceTimersByTimeAsync(801);

		expect(saveCollationArtifact).toHaveBeenCalledWith(
			expect.objectContaining({
				collationId,
				metadata: { verseIdentifier: 'Romans 1:1', notes: '' },
			})
		);
		expect(updateCollationMetadata).not.toHaveBeenCalled();
		expect(saveCollationProjection).not.toHaveBeenCalled();
	});

	it('reports setup edits as unsaved, not failed, before the collation exists', async () => {
		const collationState = await importState();
		collationState.reset();
		await collationState.selectProject('proj-1');
		await vi.advanceTimersByTimeAsync(801);

		collationState.setWitnesses([
			makeWitness('A', 'και θεος', true),
			makeWitness('B', 'και λογος'),
		]);
		await vi.advanceTimersByTimeAsync(801);

		expect(collationState.collationId).toBeNull();
		expect(collationState.saveStatus).toBe('unsaved');
	});

	it('persists a renamed segment as the collation display metadata', async () => {
		const collationState = await importState();
		collationState.reset();
		await collationState.loadCollationById('col-1');
		vi.clearAllMocks();

		collationState.setSegmentName('Romans 1:1 (critical text)');
		await collationState.flushPendingSave();

		expect(saveCollationArtifact).toHaveBeenCalledWith(
			expect.objectContaining({
				collationId: 'col-1',
				metadata: expect.objectContaining({
					verseIdentifier: 'Romans 1:1 (critical text)',
				}),
			})
		);
	});

	it('persists the semantic document when the collation is saved in Review', async () => {
		const collationState = await importState();
		collationState.reset();
		await collationState.selectProject('proj-1');
		await vi.advanceTimersByTimeAsync(801);
		vi.clearAllMocks();

		const collationId = await collationState.createNewCollation(
			'Romans 1:1',
			'Romans 1:1',
			'Romans 1:1'
		);
		vi.clearAllMocks();

		collationState.selectedVerse = {
			identifier: 'Romans 1:1',
			book: 'Romans',
			chapter: '1',
			verse: '1',
			count: 2,
		};
		collationState.setWitnesses([
			makeWitness('A', 'και θεος', true),
			makeWitness('B', 'και λογος'),
		]);
		collationState.nextPhase();
		collationState.setAlignmentSnapshot({
			witnessOrder: ['A', 'B'],
			columns: [
				{
					id: 'col-1',
					index: 0,
					merged: false,
					cells: [
						[
							'A',
							{
								text: 'και',
								regularizedText: 'και',
								alignmentValue: 'και',
								sourceTokenIds: ['A::source::0'],
								kind: 'text',
								gap: null,
								isOmission: false,
								isLacuna: false,
								isRegularized: false,
								ruleIds: [],
								regularizationTypes: [],
							},
						],
						[
							'B',
							{
								text: 'και',
								regularizedText: 'και',
								alignmentValue: 'και',
								sourceTokenIds: ['B::source::0'],
								kind: 'text',
								gap: null,
								isOmission: false,
								isLacuna: false,
								isRegularized: false,
								ruleIds: [],
								regularizationTypes: [],
							},
						],
					],
				},
			],
		});
		expect(collationState.canNavigateTo('review')).toBe(true);
		collationState.nextPhase();
		collationState.nextPhase();
		collationState.nextPhase();
		collationState.nextPhase();
		expect(collationState.phase).toBe('review');
		await vi.advanceTimersByTimeAsync(801);

		expect(saveCollationProjection).not.toHaveBeenCalled();
		expect(saveCollationArtifact).toHaveBeenCalledWith(
			expect.objectContaining({
				collationId,
				artifactType: 'collation_document_v1',
				metadata: { verseIdentifier: 'Romans 1:1', notes: '' },
			})
		);
	});

	describe('flushPendingSave', () => {
		it('returns true without persisting when there are no pending changes', async () => {
			const collationState = await importState();
			collationState.reset();
			await collationState.loadCollationById('col-1');
			await Promise.resolve();
			await Promise.resolve();
			vi.clearAllMocks();

			expect(collationState.saveStatus).toBe('saved');

			const result = await collationState.flushPendingSave();

			expect(result).toBe(true);
			expect(saveCollationArtifact).not.toHaveBeenCalled();
		});

		it('persists pending unsaved state before returning', async () => {
			const collationState = await importState();
			collationState.reset();
			await collationState.loadCollationById('col-1');
			await Promise.resolve();
			await Promise.resolve();
			vi.clearAllMocks();
			saveCollationArtifact.mockResolvedValue({
				artifactId: 'artifact-existing',
				versionStatus: makeVersionStatus([]),
			});
			saveCollationProjection.mockResolvedValue(undefined);
			updateCollationMetadata.mockResolvedValue(undefined);

			collationState.selectedVerse = {
				identifier: 'Romans 1:2',
				book: 'Romans',
				chapter: '1',
				verse: '2',
				count: 2,
			};
			expect(collationState.saveStatus).toBe('unsaved');

			const result = await collationState.flushPendingSave();

			expect(result).toBe(true);
			expect(collationState.saveStatus).toBe('saved');
			expect(saveCollationArtifact).toHaveBeenCalledTimes(1);
			expect(updateCollationMetadata).not.toHaveBeenCalled();
		});

		it('awaits an in-flight save instead of starting a concurrent save', async () => {
			const collationState = await importState();
			collationState.reset();
			await collationState.loadCollationById('col-1');
			await Promise.resolve();
			await Promise.resolve();
			vi.clearAllMocks();
			saveCollationProjection.mockResolvedValue(undefined);
			updateCollationMetadata.mockResolvedValue(undefined);

			let resolveSave!: (value: unknown) => void;
			const savePromise = new Promise(resolve => {
				resolveSave = resolve;
			});
			saveCollationArtifact.mockReturnValue(savePromise);

			collationState.selectedVerse = {
				identifier: 'Romans 1:2',
				book: 'Romans',
				chapter: '1',
				verse: '2',
				count: 2,
			};
			await vi.advanceTimersByTimeAsync(801);

			expect(collationState.saveStatus).toBe('saving');
			let flushResolved = false;
			const flushPromise = collationState.flushPendingSave().then(result => {
				flushResolved = true;
				return result;
			});
			await Promise.resolve();
			await Promise.resolve();

			expect(flushResolved).toBe(false);
			expect(saveCollationArtifact).toHaveBeenCalledTimes(1);

			resolveSave({ artifactId: 'artifact-existing', versionStatus: makeVersionStatus([]) });
			const result = await flushPromise;

			expect(result).toBe(true);
			expect(flushResolved).toBe(true);
			expect(collationState.saveStatus).toBe('saved');
			expect(saveCollationArtifact).toHaveBeenCalledTimes(1);
		});

		it('returns false when persistence fails', async () => {
			const collationState = await importState();
			collationState.reset();
			await collationState.loadCollationById('col-1');
			await Promise.resolve();
			await Promise.resolve();
			vi.clearAllMocks();
			saveCollationArtifact.mockRejectedValue(new Error('disk full'));
			saveCollationProjection.mockResolvedValue(undefined);
			updateCollationMetadata.mockResolvedValue(undefined);

			collationState.selectedVerse = {
				identifier: 'Romans 1:2',
				book: 'Romans',
				chapter: '1',
				verse: '2',
				count: 2,
			};

			const result = await collationState.flushPendingSave();

			expect(result).toBe(false);
			expect(collationState.saveStatus).toBe('error');
		});
	});

	describe('writes per state change', () => {
		async function loadWith(payload: string) {
			const loaded = await loadCollation();
			loadCollation.mockResolvedValue({
				...loaded,
				artifact: { ...loaded.artifact, payload },
			});
			const state = await importState();
			state.reset();
			expect(await state.loadCollationById('col-1')).toBe(true);
			await vi.advanceTimersByTimeAsync(0);
			vi.clearAllMocks();
			return state;
		}

		async function settle() {
			await vi.advanceTimersByTimeAsync(2000);
		}

		it('writes once on Proceed after creating, even with a setup edit pending', async () => {
			const state = await importState();
			state.reset();
			await state.selectProject('proj-1');
			state.setWitnesses([makeWitness('A', 'και θεος', true), makeWitness('B', 'και λογος')]);
			await vi.advanceTimersByTimeAsync(400);
			vi.clearAllMocks();
			createCollation.mockResolvedValue('col-new');

			await state.createNewCollation('Romans 1:1', 'Romans 1:1', 'Romans 1:1');
			await vi.advanceTimersByTimeAsync(800);
			state.setPhase('alignment');
			await state.flushPendingSave();
			await settle();

			expect(createCollation).toHaveBeenCalledOnce();
			expect(saveCollationArtifact).toHaveBeenCalledOnce();
			expect(getCollationVersionStatus).not.toHaveBeenCalled();
		});

		it.each(COLLATION_PHASES)('writes nothing when opened at %s', async phase => {
			writeCollationViewState('col-1', {
				phase,
				alignmentDisplayMode: 'regularized',
				alignmentLayout: 'grid',
			});
			const loaded = await loadCollation();
			loadCollation.mockResolvedValue({
				...loaded,
				artifact: { ...loaded.artifact, payload: makeDecisionDocumentPayload() },
			});
			const state = await importState();
			state.reset();
			expect(await state.loadCollationById('col-1')).toBe(true);
			expect(state.phase).toBe(phase);
			state.setPhase(phase);
			await settle();

			expect(saveCollationArtifact).not.toHaveBeenCalled();
			expect(updateCollationMetadata).not.toHaveBeenCalled();
			expect(createCollation).not.toHaveBeenCalled();
			expect(getCollationVersionStatus).toHaveBeenCalledOnce();
			expect(state.saveStatus).toBe('saved');
		});

		it('paints after the collation and project load, then looks up verse links once each', async () => {
			const loaded = await loadCollation();
			loadCollation.mockResolvedValue({
				...loaded,
				artifact: { ...loaded.artifact, payload: makeDecisionDocumentPayload() },
			});
			getVerseIndexRowsForVerse.mockResolvedValue([
				{
					id: 'verse-row-a',
					transcription_id: 'A-tx',
					verse_identifier: 'Romans 1:1',
					book: 'Romans',
					chapter: '1',
					verse: '1',
					last_indexed_at: '2026-03-10T00:00:00.000Z',
				},
				{
					id: 'verse-row-other-project',
					transcription_id: 'other-tx',
					verse_identifier: 'Romans 1:1',
					book: 'Romans',
					chapter: '1',
					verse: '1',
					last_indexed_at: '2026-03-10T00:00:00.000Z',
				},
			]);
			let resolveIds!: (ids: string[]) => void;
			getProjectTranscriptionIds.mockReturnValue(
				new Promise(resolve => (resolveIds = resolve))
			);
			const state = await importState();
			state.reset();
			vi.clearAllMocks();

			expect(await state.loadCollationById('col-1')).toBe(true);

			expect(state.isLoading).toBe(false);
			expect(state.selectedVerse).toBeNull();
			const [loadOrder] = loadCollation.mock.invocationCallOrder;
			const [projectOrder] = getProject.mock.invocationCallOrder;
			expect(loadOrder).toBeLessThan(projectOrder);
			for (const lookup of [getProjectTranscriptionIds, getVerseIndexRowsForVerse]) {
				expect(lookup).toHaveBeenCalledOnce();
				expect(lookup.mock.invocationCallOrder[0]).toBeGreaterThan(projectOrder);
			}
			expect(getVerseIndexRowsForVerse).toHaveBeenCalledWith('Romans 1:1');
			resolveIds(['A-tx', 'B-tx']);
			await settle();

			expect(state.selectedVerse).toMatchObject({ identifier: 'Romans 1:1', count: 1 });
			expect(state.orphanedMembers).toEqual([]);
			expect(getProjectTranscriptionIds).toHaveBeenCalledOnce();
			expect(getVerseIndexRowsForVerse).toHaveBeenCalledOnce();
			expect(findOrphanedSegmentMembers).not.toHaveBeenCalled();
			expect(getCollationVersionStatus).toHaveBeenCalledOnce();
			expect(saveCollationArtifact).not.toHaveBeenCalled();
			expect(updateCollationMetadata).not.toHaveBeenCalled();
			expect(createCollation).not.toHaveBeenCalled();
		});

		it('writes nothing when the phase, display mode or layout changes', async () => {
			const state = await loadWith(makeDecisionDocumentPayload());

			for (const phase of COLLATION_PHASES) state.setPhase(phase);
			state.setPhase('alignment');
			state.nextPhase();
			state.setAlignmentDisplayMode('original');
			state.setAlignmentLayout('variation-units');
			await settle();

			expect(state.phase).toBe('readings');
			expect(saveCollationArtifact).not.toHaveBeenCalled();
			expect(updateCollationMetadata).not.toHaveBeenCalled();
			expect(getCollationVersionStatus).not.toHaveBeenCalled();
			expect(state.saveStatus).toBe('saved');
		});

		it('navigates every phase with an alignment and only Setup without one', async () => {
			const unaligned = await loadWith(makeDocumentPayload());
			expect(COLLATION_PHASES.filter(phase => unaligned.canNavigateTo(phase))).toEqual([
				'setup',
			]);
			const aligned = await loadWith(makeDecisionDocumentPayload());
			expect(COLLATION_PHASES.every(phase => aligned.canNavigateTo(phase))).toBe(true);
		});

		it('opens at the remembered phase and view, or the default for the alignment', async () => {
			const fresh = await loadWith(makeDecisionDocumentPayload());
			expect(fresh.phase).toBe('alignment');
			fresh.setPhase('stemma');
			fresh.setAlignmentLayout('variation-units');

			const reopened = await loadWith(makeDecisionDocumentPayload());
			expect(reopened.phase).toBe('stemma');
			expect(reopened.alignmentDisplayMode).toBe('regularized');
			expect(reopened.alignmentLayout).toBe('variation-units');
			expect(saveCollationArtifact).not.toHaveBeenCalled();
		});

		it('seeds view state from a legacy workflow block and saves without it', async () => {
			const legacy = JSON.parse(makeDecisionDocumentPayload());
			legacy.flow = {
				phase: 'review',
				furthestPhase: 'review',
				alignmentDisplayMode: 'original',
				alignmentLayout: 'variation-units',
			};
			const state = await loadWith(JSON.stringify(legacy));
			const seeded = {
				phase: 'review',
				alignmentDisplayMode: 'original',
				alignmentLayout: 'variation-units',
			};
			expect(state).toMatchObject(seeded);
			expect(readCollationViewState('col-1')).toEqual(seeded);
			await settle();
			expect(saveCollationArtifact).not.toHaveBeenCalled();

			state.setConnectivity(`unit:${state.alignmentColumns[0].id}`, 3);
			await settle();

			expect(saveCollationArtifact).toHaveBeenCalledOnce();
			const saved = JSON.parse(saveCollationArtifact.mock.lastCall![0].payload);
			expect(saved).not.toHaveProperty('flow');
			expect(saved.stemma.units[0].connectivity).toBe(3);
		});

		it('prefers the remembered view over a legacy workflow block', async () => {
			writeCollationViewState('col-1', {
				phase: 'readings',
				alignmentDisplayMode: 'regularized',
				alignmentLayout: 'grid',
			});
			const legacy = JSON.parse(makeDecisionDocumentPayload());
			legacy.flow = { phase: 'review', alignmentDisplayMode: 'original' };
			const state = await loadWith(JSON.stringify(legacy));

			expect(state.phase).toBe('readings');
			expect(state.alignmentDisplayMode).toBe('regularized');
		});

		it('writes once per edit, skipping the status echo of its own save', async () => {
			let resolveSave!: (value: unknown) => void;
			saveCollationArtifact.mockReturnValue(new Promise(resolve => (resolveSave = resolve)));
			const state = await loadWith(makeDecisionDocumentPayload());

			state.setConnectivity(`unit:${state.alignmentColumns[0].id}`, 3);
			await vi.advanceTimersByTimeAsync(800);
			expect(saveCollationArtifact).toHaveBeenCalledOnce();
			state.handleCollationsInvalidated();
			resolveSave({ artifactId: 'artifact-1', versionStatus: makeVersionStatus([]) });
			await settle();

			expect(saveCollationArtifact).toHaveBeenCalledOnce();
			expect(getCollationVersionStatus).not.toHaveBeenCalled();
		});

		it('saves a change made during an in-flight save once that save finishes', async () => {
			let resolveSave!: (value: unknown) => void;
			saveCollationArtifact.mockReturnValueOnce(
				new Promise(resolve => (resolveSave = resolve))
			);
			const state = await loadWith(makeDecisionDocumentPayload());
			const unit = `unit:${state.alignmentColumns[0].id}`;

			state.setConnectivity(unit, 3);
			void state.flushPendingSave();
			await vi.advanceTimersByTimeAsync(0);
			state.setConnectivity(unit, 5);
			await vi.advanceTimersByTimeAsync(0);
			resolveSave({ artifactId: 'artifact-1', versionStatus: makeVersionStatus([]) });
			await settle();

			expect(saveCollationArtifact).toHaveBeenCalledTimes(2);
			expect(
				JSON.parse(saveCollationArtifact.mock.lastCall![0].payload).stemma.units[0]
					.connectivity
			).toBe(5);
			expect(state.saveStatus).toBe('saved');
		});

		const unitId = (state: Awaited<ReturnType<typeof importState>>) =>
			`unit:${state.alignmentColumns[0].id}`;
		const reading = (state: Awaited<ReturnType<typeof importState>>, text: string) =>
			state.getReadingsForUnit(unitId(state)).find(entry => entry.text === text)!;

		it.each([
			[
				'reading type',
				s => s.setReadingType(unitId(s), reading(s, 'beta').id, 'scribal-leap'),
			],
			[
				'reading certainty',
				s => s.setReadingCertainty(unitId(s), reading(s, 'beta').id, 'high'),
			],
			['reading note', s => s.setReadingNote(unitId(s), reading(s, 'beta').id, 'note')],
			['lemma', s => s.setLemmaReading(unitId(s), reading(s, 'beta').id)],
			[
				'reading parent',
				s => s.setReadingParent(unitId(s), reading(s, 'beta').id, reading(s, 'alpha').id),
			],
			['added reading', s => s.addReading(unitId(s))],
			['connectivity', s => s.setConnectivity(unitId(s), 3)],
			['declared unit', s => s.declareUnit([s.alignmentColumns[0].id])],
			[
				'undo',
				s => {
					s.setReadingNote(unitId(s), reading(s, 'beta').id, 'note');
					s.undo();
				},
			],
		] as Array<[string, (state: Awaited<ReturnType<typeof importState>>) => unknown]>)(
			'writes once for a %s change',
			async (_kind, act) => {
				const state = await loadWith(makeReadingTypeDocumentPayload());

				act(state);
				expect(state.saveStatus).toBe('unsaved');
				await settle();

				expect(saveCollationArtifact).toHaveBeenCalledOnce();
				expect(updateCollationMetadata).not.toHaveBeenCalled();
				expect(getCollationVersionStatus).not.toHaveBeenCalled();
			}
		);
	});

	describe('rapid collation switching', () => {
		function makeLoadedRow(id: string, name: string, aligned: boolean) {
			const payload = serializeCollationDocument(
				buildCollationDocument({
					collationId: id,
					projectId: 'proj-1',
					projectName: 'Project 1',
					segment: { id: `seg-${id}`, name, members: [name] },
					witnesses: [makeWitness('A', 'alpha', true), makeWitness('B', 'beta')],
					rules: [],
					ignoreWordBreaks: false,
					lowercase: false,
					ignoreTokenWhitespace: true,
					ignorePunctuation: false,
					suppliedTextMode: 'clear',
					segmentation: true,
					alignmentColumns: aligned
						? deserializeAlignmentColumns([
								{
									id: `col-${id}`,
									index: 0,
									merged: false,
									cells: [
										['A', makeTextCell('alpha')],
										['B', makeTextCell('beta')],
									],
								},
							])
						: [],
					witnessOrder: ['A', 'B'],
					classifiedReadings: new Map(),
					unitDecisions: new Map(),
					readingArcs: new Map(),
				})
			);
			return {
				row: {
					id,
					projectId: 'proj-1',
					title: name,
					verseIdentifier: name,
					status: 'draft',
					groupPath: 'Chapter 1',
					notes: '',
					sortKey: 0,
					createdAt: '2026-03-10T00:00:00.000Z',
					updatedAt: '2026-03-10T00:00:00.000Z',
				},
				artifact: {
					id: `artifact-${id}`,
					artifactType: 'collation_document_v1',
					payload,
					createdAt: '2026-03-10T00:00:00.000Z',
				},
			};
		}

		it('flushes pending edits before switching, reuses same-project context, and keeps preferredPhase when allowed', async () => {
			const first = makeLoadedRow('col-1', 'Romans 1:1', true);
			const second = makeLoadedRow('col-2', 'Romans 1:2', true);
			const unaligned = makeLoadedRow('col-3', 'Romans 1:3', false);
			loadCollation.mockImplementation(async (id: string) => {
				if (id === 'col-1') return first;
				if (id === 'col-2') return second;
				if (id === 'col-3') return unaligned;
				return null;
			});

			const state = await importState();
			state.reset();
			expect(await state.loadCollationById('col-1')).toBe(true);
			expect(getProject).toHaveBeenCalledTimes(1);

			state.setNotes('Unsaved note on verse 1');
			expect(state.saveStatus).toBe('unsaved');

			expect(await state.loadCollationById('col-2', { preferredPhase: 'readings' })).toBe(
				true
			);
			expect(saveCollationArtifact).toHaveBeenCalledTimes(1);
			expect(saveCollationArtifact.mock.calls[0][0]).toMatchObject({
				collationId: 'col-1',
				metadata: expect.objectContaining({ notes: 'Unsaved note on verse 1' }),
			});
			expect(state.collationId).toBe('col-2');
			expect(state.segment?.name).toBe('Romans 1:2');
			expect(state.phase).toBe('readings');
			expect(getProject).toHaveBeenCalledTimes(1);

			expect(await state.loadCollationById('col-3', { preferredPhase: 'readings' })).toBe(
				true
			);
			expect(state.collationId).toBe('col-3');
			expect(state.phase).toBe('setup');
		});

		it('ignores stale out-of-order loads when switching rapidly', async () => {
			const first = makeLoadedRow('col-1', 'Romans 1:1', true);
			const second = makeLoadedRow('col-2', 'Romans 1:2', true);
			const third = makeLoadedRow('col-3', 'Romans 1:3', true);
			let resolveSecond!: (value: typeof second) => void;
			let resolveThird!: (value: typeof third) => void;
			loadCollation.mockImplementation((id: string) => {
				if (id === 'col-1') return Promise.resolve(first);
				if (id === 'col-2')
					return new Promise(resolve => {
						resolveSecond = resolve;
					});
				if (id === 'col-3')
					return new Promise(resolve => {
						resolveThird = resolve;
					});
				return Promise.resolve(null);
			});

			const state = await importState();
			state.reset();
			expect(await state.loadCollationById('col-1')).toBe(true);

			const loadSecond = state.loadCollationById('col-2', { preferredPhase: 'readings' });
			const loadThird = state.loadCollationById('col-3', { preferredPhase: 'readings' });

			resolveThird(third);
			expect(await loadThird).toBe(true);
			expect(state.collationId).toBe('col-3');
			expect(state.segment?.name).toBe('Romans 1:3');
			expect(state.isLoading).toBe(false);

			resolveSecond(second);
			expect(await loadSecond).toBe(false);
			expect(state.collationId).toBe('col-3');
			expect(state.segment?.name).toBe('Romans 1:3');
			expect(state.isLoading).toBe(false);
		});

		function deferredLoad(id: string, row: ReturnType<typeof makeLoadedRow>) {
			let resolve!: () => void;
			const pending = new Promise<typeof row>(done => {
				resolve = () => done(row);
			});
			const first = makeLoadedRow('col-1', 'Romans 1:1', true);
			loadCollation.mockImplementation((requested: string) =>
				requested === id ? pending : Promise.resolve(requested === 'col-1' ? first : null)
			);
			return resolve;
		}

		it('keeps the open collation when its save fails during a switch', async () => {
			deferredLoad('col-2', makeLoadedRow('col-2', 'Romans 1:2', true))();
			const state = await importState();
			state.reset();
			expect(await state.loadCollationById('col-1')).toBe(true);
			state.setNotes('Unsaved note on verse 1');
			saveCollationArtifact.mockRejectedValueOnce(new Error('disk full'));

			await expect(state.loadCollationById('col-2')).rejects.toThrow('could not be saved');
			expect(state.collationId).toBe('col-1');
			expect(state.notes).toBe('Unsaved note on verse 1');
			expect(state.saveStatus).toBe('error');
			expect(state.isLoading).toBe(false);
		});

		it('saves edits made while the next collation loads before swapping', async () => {
			const resolveSecond = deferredLoad('col-2', makeLoadedRow('col-2', 'Romans 1:2', true));
			const state = await importState();
			state.reset();
			expect(await state.loadCollationById('col-1')).toBe(true);

			const loadSecond = state.loadCollationById('col-2');
			state.setNotes('Edited during switch');
			resolveSecond();

			expect(await loadSecond).toBe(true);
			expect(state.collationId).toBe('col-2');
			expect(saveCollationArtifact).toHaveBeenCalledWith(
				expect.objectContaining({
					collationId: 'col-1',
					metadata: expect.objectContaining({ notes: 'Edited during switch' }),
				})
			);
		});

		it('cancels a pending switch when the open collation is requested again', async () => {
			const resolveSecond = deferredLoad('col-2', makeLoadedRow('col-2', 'Romans 1:2', true));
			const state = await importState();
			state.reset();
			expect(await state.loadCollationById('col-1')).toBe(true);

			const loadSecond = state.loadCollationById('col-2');
			state.setNotes('Unsaved note on verse 1');
			expect(await state.loadCollationById('col-1')).toBe(true);
			expect(state.isLoading).toBe(false);
			resolveSecond();

			expect(await loadSecond).toBe(false);
			expect(state.collationId).toBe('col-1');
			expect(state.notes).toBe('Unsaved note on verse 1');
		});

		it('discards an alignment that finishes after switching collations', async () => {
			loadCollation.mockImplementation(async (id: string) =>
				makeLoadedRow(id, id === 'col-1' ? 'Romans 1:1' : 'Romans 1:2', id === 'col-2')
			);
			let finishAlignment!: () => void;
			runCollationInWorker.mockImplementation(
				() =>
					new Promise(resolve => {
						finishAlignment = () =>
							resolve({ snapshot: { columns: [], witnessOrder: [] } });
					})
			);
			const state = await importState();
			state.reset();
			expect(await state.loadCollationById('col-1')).toBe(true);

			const collating = state.collate();
			expect(await state.loadCollationById('col-2')).toBe(true);
			const columnIds = state.alignmentColumns.map(column => column.id);
			finishAlignment();

			expect(await collating).toBe(false);
			expect(state.collationId).toBe('col-2');
			expect(state.alignmentColumns.map(column => column.id)).toEqual(columnIds);
			expect(state.saveStatus).toBe('saved');
		});

		it('confirms all unconfirmed attestations in a verse in one undoable command', async () => {
			const payload = serializeCollationDocument(
				buildCollationDocument({
					collationId: 'col-unconfirmed',
					projectId: 'proj-1',
					projectName: 'Project 1',
					segment: { id: 'seg-u', name: 'Romans 1:4', members: ['Romans 1:4'] },
					witnesses: [makeWitness('A', 'alpha gamma', true), makeWitness('B', 'beta delta')],
					rules: [],
					ignoreWordBreaks: false,
					lowercase: false,
					ignoreTokenWhitespace: true,
					ignorePunctuation: false,
					suppliedTextMode: 'clear',
					segmentation: true,
					alignmentColumns: deserializeAlignmentColumns([
						{
							id: 'c1',
							index: 0,
							merged: false,
							cells: [
								['A', makeTextCell('alpha')],
								['B', makeTextCell('beta')],
							],
						},
						{
							id: 'c2',
							index: 1,
							merged: false,
							cells: [
								['A', makeTextCell('gamma')],
								['B', makeTextCell('delta')],
							],
						},
					]),
					witnessOrder: ['A', 'B'],
					classifiedReadings: new Map(),
					unitDecisions: new Map([
						['unit:c1', { unconfirmedWitnessIds: ['A', 'B'] }],
						['unit:c2', { unconfirmedWitnessIds: ['A', 'B'] }],
					]),
					readingArcs: new Map(),
				})
			);
			loadCollation.mockResolvedValue({
				row: {
					id: 'col-unconfirmed',
					projectId: 'proj-1',
					title: 'Romans 1:4',
					verseIdentifier: 'Romans 1:4',
					status: 'draft',
					groupPath: 'Chapter 1',
					notes: '',
					sortKey: 0,
					createdAt: '2026-03-10T00:00:00.000Z',
					updatedAt: '2026-03-10T00:00:00.000Z',
				},
				artifact: {
					id: 'artifact-u',
					artifactType: 'collation_document_v1',
					payload,
					createdAt: '2026-03-10T00:00:00.000Z',
				},
			});

			const state = await importState();
			state.reset();
			expect(await state.loadCollationById('col-unconfirmed')).toBe(true);
			expect(state.unconfirmedUnitCount).toBe(2);

			expect(state.confirmAllUnitAttestations()).toBe(2);
			expect(state.unconfirmedUnitCount).toBe(0);
			expect(state.saveStatus).toBe('unsaved');

			state.undo();
			expect(state.unconfirmedUnitCount).toBe(2);
		});
	});
});
