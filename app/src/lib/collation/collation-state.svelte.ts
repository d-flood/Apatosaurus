import {
	createCollation,
	createProject as createLocalProject,
	getCollationVersionStatus,
	getProject,
	getProjectTranscriptionIds,
	getVerseIndexRowsForVerse,
	loadCollation,
	loadCommittedTranscriptionCheckpointPayload,
	listTranscriptionVersions,
	saveCollationArtifact,
	updateProjectMetadata,
} from '$lib/db/client';
import { coerceTranscriptionDocument } from '$lib/transcription/content';
import {
	deserializeAlignmentColumns,
	serializeAlignmentColumns,
	witnessInputFromAlignment,
	type AlignmentCell,
	type AlignmentColumn,
	type AlignmentSnapshot,
} from './alignment-snapshot';
import {
	canMergeCells,
	canShiftToken as canShiftAlignmentToken,
	canSplitColumn as canSplitAlignmentColumn,
	cellSelectionKey,
	mergeCellsIn,
	mergeColumnsIn,
	shiftTokenIn,
	splitColumnIn,
	type AlignmentEditContext,
} from './alignment-edits';
import { collateToAlignmentSnapshot } from './collation-adapter';
import { runCollationAlignment } from './prepare-collation';
import { placeWitnessRow } from './alignment-placement';
import { recognizeColumns } from './alignment-recognition';
import { alignmentCellFromTokens } from './alignment-cell';
import {
	applyWitnessTreatmentSource,
	buildWitnessConfigFromPrepared,
	buildWitnessSourceKey,
	cloneWitnessSourceTokens,
	didPreparedWitnessChangeSource,
	ensureBaseTextSelection,
	isSameWitnessSource,
} from './witness-config';
import {
	COLLATION_DOCUMENT_ARTIFACT_TYPE,
	buildCollationDocument,
	findBaseTextWitnessId,
	hydrateCollationDocument,
	parseCollationDocument,
	serializeCollationDocument,
	type CollationSegment,
	type ImportNote,
} from './collation-document';
import {
	findOrphanedSegmentMembers,
	gatherWitnessesForSegment,
	prepareWitnessesFromDocument,
	type PreparedWitness,
} from './collation-runner';
import {
	COLLATION_PHASES,
	type AlignmentDisplayMode,
	type AlignmentLayout,
	type ClassifiedReading,
	type ManualWitnessDefinition,
	type ManualWitnessOverride,
	type CollationPhase,
	type RegularizationRule,
	type RegularizationType,
	type ReadingArc,
	type SuppliedTextMode,
	type WitnessConfig,
	type WitnessTreatment,
} from './collation-types';
import {
	buildReadingProposal,
	getReadingFamilyKey,
	isUntypedSubreading,
	makeMainReadingIdOf,
	relabelReadings,
	type NonAttestation,
	type ReadingProposal,
} from './collation-reading-proposal';
import {
	applyDecisions,
	applyOverlapDecisions,
	type OverlapResolution,
	manualWitnessMembers,
	cloneUnitDecisions,
	findOrphanedUnitDecisions,
	withAmbiguousAttestation,
	type AmbiguousAttestationError,
	type OrphanedDecision,
	type UnitDecisions,
	type UnitView,
} from './collation-decisions';
import {
	resolveReadingTypeVocabulary,
	type Certainty,
	type ReadingTypeDefinition,
	type ReadingTypeId,
} from './reading-types';
import {
	buildDisplayedColumnSlots,
	buildSegmentSequence,
	type DisplayedColumnSlot,
	type Segment,
} from './collation-apparatus';
import {
	projectLocalStemma,
	wouldCreateCycle,
	type LocalStemma,
	type SourceDecision,
	type StemmaViolation,
} from './collation-stemma';
import { variationUnitId } from './collation-unit-id';
import {
	defaultCollationViewState,
	readCollationViewState,
	writeCollationViewState,
} from './collation-view-state';
import {
	buildReadingFamilyGroups,
	buildVariationUnitSpans,
	validDeclaredUnits,
	type DeclaredUnit,
	readingText,
	type VariationUnitSpan,
} from './collation-variation-units';
import type { CollationWitnessInput } from './collation-worker-types';
import type { CollationVersionStatus } from '$lib/db/repositories/collations';
import type { AggregatedVerse } from './gather-verses';
import {
	createProjectCollationSettings,
	mergeProjectRules,
	parseProjectCollationSettings,
} from './project-settings';
import {
	deriveCollationInput,
	validateRegularizationRule,
	type DerivedCollationInput,
	type RegularizationRuleEffect,
} from './regularization';
import { isPunctuationToken, joinTokenTexts } from './token-text';
import {
	attestingWitnessIds,
	countLabel,
	emptyReading,
	mergeReadingsInto,
	moveReadingBeforeIn,
	moveReadingByOffsetIn,
	moveWitnesses,
	parentAttachmentError,
	promoteFamilyParent,
	redirectSubreadingAttachments,
	splitWitnesses,
	withNormalizedReadingText,
	withoutReading,
	withReadingText,
} from './reading-edits';

export type { CollationPhase, WitnessConfig, WitnessTreatment };

type DepsCache<T> = Map<string, { deps: unknown[]; value: T }>;

function memoByDeps<T>(cache: DepsCache<T>, key: string, deps: unknown[], build: () => T): T {
	const hit = cache.get(key);
	if (hit && hit.deps.length === deps.length && hit.deps.every((dep, i) => dep === deps[i]))
		return hit.value;
	if (cache.size > 4096) cache.clear();
	const value = build();
	cache.set(key, { deps, value });
	return value;
}

interface ReadingFamilyView {
	id: string;
	familyKey: string;
	parent: ClassifiedReading;
	children: ClassifiedReading[];
	members: ClassifiedReading[];
}

export type ReorderResult =
	{ ok: true } | { ok: false; error: 'reading-not-found' | 'different-group' | 'at-boundary' };

type MoveWitnessesResult =
	| { ok: true; moved: number; movedWitnessIds: string[] }
	| { ok: false; error: 'reading-not-found' | 'no-attesting-witnesses' };

type SplitWitnessesResult =
	| { ok: true; readingId: string }
	| { ok: false; error: 'reading-not-found' | 'no-attesting-witnesses' | 'whole-reading' };

type MergeReadingsResult =
	| { ok: true }
	| { ok: false; error: 'reading-not-found' | 'nothing-to-merge' | 'target-under-source' };

interface ReadingDisplayValue {
	sourceOriginalText: string | null;
	sourceNormalizedText: string | null;
	originalDisplayText: string;
	regularizedDisplayText: string;
}

type SaveStatus = 'saved' | 'unsaved' | 'saving' | 'error';

interface CommandEntry {
	type: string;
	undo: () => void;
	redo: () => void;
	description: string;
	phase: CollationPhase;
}

type PendingCommandEntry = Omit<CommandEntry, 'phase'>;

function coerceRegularizationType(value: unknown): RegularizationType {
	return value === 'ns' ? 'ns' : 'none';
}

function hasTokens(column: AlignmentColumn): boolean {
	return [...column.cells.values()].some(
		cell => cell.sourceTokenIds.length > 0 || cell.kind === 'text'
	);
}

function withoutEmptyColumns(
	columns: AlignmentColumn[],
	frozenIds: ReadonlySet<string>
): AlignmentColumn[] {
	return columns
		.filter(column => frozenIds.has(column.id) || hasTokens(column))
		.map((column, index) => ({ ...column, index }));
}

function removeAmbiguousWitness(decisions: UnitDecisions, witnessId: string) {
	decisions.ambiguousAttestations = decisions.ambiguousAttestations
		?.map(attestation => ({
			...attestation,
			witnessIds: attestation.witnessIds.filter(id => id !== witnessId),
		}))
		.filter(attestation => attestation.witnessIds.length > 0);
}

class PendingSaveError extends Error {}

function createCollationState() {
	let phase = $state<CollationPhase>('setup');
	let saveStatus = $state<SaveStatus>('saved');
	let collationId = $state<string | null>(null);
	let projectId = $state<string | null>(null);
	let projectName = $state<string | null>(null);
	let workspaceArtifactId = $state<string | null>(null);
	let isLoading = $state(false);
	let versionStatus = $state<CollationVersionStatus | null>(null);
	let versionStatusError = $state<string | null>(null);
	let loadRunId = 0;
	let cachedProject: Awaited<ReturnType<typeof getProject>> = null;

	let segment = $state<CollationSegment | null>(null);
	let orphanedMembers = $state<string[]>([]);
	let selectedVerse = $state<AggregatedVerse | null>(null);
	let witnesses = $state.raw<WitnessConfig[]>([]);
	let selectedBook = $state('');
	let selectedChapter = $state('');
	let selectedVerseNum = $state('');

	let rules = $state<RegularizationRule[]>([]);
	let lastAlignmentInputSignature = $state<string | null>(null);
	let lowercase = $state(false);
	let ignoreWordBreaks = $state(false);
	let ignoreTokenWhitespace = $state(true);
	let ignorePunctuation = $state(false);
	let suppliedTextMode = $state<SuppliedTextMode>('clear');
	let segmentation = $state(true);
	const collationInput = $derived(
		deriveCollationInput(
			witnesses,
			{ lowercase, ignoreTokenWhitespace, ignorePunctuation, suppliedTextMode },
			rules
		)
	);

	let transcriptionWitnessTreatments = $state<Map<string, WitnessTreatment>>(new Map());
	let transcriptionWitnessExcludedHands = $state<Map<string, string[]>>(new Map());
	let projectReadingTypes = $state<ReadingTypeDefinition[]>([]);
	let projectReadingTags = $state<Array<{ id: string; label: string }>>([]);
	let projectManualWitnesses = $state<ManualWitnessDefinition[]>([]);
	let manualWitnessOverrides = $state<ManualWitnessOverride[]>([]);
	let importNotes = $state<ImportNote[]>([]);
	let notes = $state('');

	let alignmentColumns = $state.raw<AlignmentColumn[]>([]);
	let declaredUnits = $state<DeclaredUnit[]>([]);
	const variationUnitSpans = $derived(buildVariationUnitSpans(alignmentColumns, declaredUnits));
	let witnessOrder = $state<string[]>([]);
	let selectedColumnIds = $state<Set<string>>(new Set());
	let selectedCells = $state<Set<string>>(new Set());
	let focusedColumn = $state<number>(-1);
	let focusedRow = $state<number>(-1);
	let alignmentDisplayMode = $state<AlignmentDisplayMode>('regularized');
	let alignmentLayout = $state<AlignmentLayout>('grid');

	let selectedUnitId = $state<string | null>(null);
	const effectiveSelectedUnitId = $derived(normalizeVariationUnitId(selectedUnitId));
	let classifiedReadings = $state<Map<string, ClassifiedReading[]>>(new Map());
	let unitDecisions = $state<Map<string, UnitDecisions>>(new Map());
	let readingArcs = $state<Map<string, ReadingArc[]>>(new Map());
	const unconfirmedUnitCount = $derived.by(() => {
		let count = 0;
		for (const span of variationUnitSpans) {
			if (unitDecisions.get(span.unitId)?.unconfirmedWitnessIds?.length) count++;
		}
		return count;
	});

	const spanByUnitId = $derived(
		new Map(variationUnitSpans.toReversed().map(span => [span.unitId, span]))
	);
	const orderedActiveWitnessIds = $derived(orderActiveWitnessIds());
	const baseTextWitnessId = $derived(findBaseTextWitnessId(witnesses));
	const readingTypeVocabulary = $derived(resolveReadingTypeVocabulary(projectReadingTypes));
	let lastManualMembers: ReturnType<typeof manualWitnessMembers> = [];
	// Keeps the previous array while membership is unchanged, so unit views stay cached.
	const manualMembers = $derived.by(() => {
		const next = manualWitnessMembers(
			projectManualWitnesses,
			manualWitnessOverrides,
			unitDecisions.values()
		);
		if (JSON.stringify(next) !== JSON.stringify(lastManualMembers)) lastManualMembers = next;
		return lastManualMembers;
	});
	const decisionContext = $derived({
		baseWitnessId: baseTextWitnessId,
		vocabulary: readingTypeVocabulary,
		manualWitnesses: manualMembers,
	});
	const spanningSourceSpans = $derived(
		variationUnitSpans.filter(
			span => unitDecisions.get(span.unitId)?.spanningReadingIds?.length
		)
	);
	const alignmentInputSignature = $derived(buildAlignmentInputSignature());
	const proposalCache: DepsCache<ReadingProposal | null> = new Map();
	const baseViewCache: DepsCache<UnitView> = new Map();
	const unitViewCache: DepsCache<UnitView> = new Map();
	const nonAttestationCache: DepsCache<NonAttestation> = new Map();
	const localStemmaCache: DepsCache<LocalStemma> = new Map();
	const familiesByReadings = new WeakMap<ClassifiedReading[], ReadingFamilyView[]>();

	let commandHistory = $state.raw<CommandEntry[]>([]);
	let commandIndex = $state(-1);

	function segmentMember(): string {
		return segment?.members[0] ?? '';
	}

	function applyCollationDocumentPayload(rawDocument: unknown, preferredPhase?: CollationPhase) {
		const document = parseCollationDocument(rawDocument);
		if (!document) throw new Error('Invalid collation document artifact.');
		const hydrated = hydrateCollationDocument(document);
		segment = hydrated.segment;
		orphanedMembers = [];
		selectedVerse = null;
		selectedBook = '';
		selectedChapter = '';
		selectedVerseNum = '';
		witnesses = hydrated.witnesses;
		manualWitnessOverrides = hydrated.manualWitnessOverrides ?? [];
		importNotes = hydrated.importNotes ?? [];
		rules = hydrated.rules.map(rule => ({
			...rule,
			type: coerceRegularizationType((rule as { type?: unknown }).type),
		}));
		lowercase = hydrated.lowercase;
		ignoreWordBreaks = hydrated.ignoreWordBreaks;
		ignoreTokenWhitespace = hydrated.ignoreTokenWhitespace;
		ignorePunctuation = hydrated.ignorePunctuation;
		suppliedTextMode = hydrated.suppliedTextMode;
		segmentation = hydrated.segmentation;
		transcriptionWitnessTreatments = new Map();
		alignmentColumns = deserializeAlignmentColumns(hydrated.alignmentColumns);
		declaredUnits = validDeclaredUnits(alignmentColumns, hydrated.declaredUnits);
		witnessOrder = hydrated.witnessOrder;
		selectedUnitId = normalizeVariationUnitId(null);
		classifiedReadings = new Map(hydrated.classifiedReadings);
		unitDecisions = new Map(hydrated.unitDecisions);
		readingArcs = new Map(hydrated.readingArcs);
		const remembered = collationId ? readCollationViewState(collationId) : null;
		const view =
			remembered ??
			hydrated.legacyView ??
			defaultCollationViewState(alignmentColumns.length > 0);
		phase =
			preferredPhase && canNavigateTo(preferredPhase)
				? preferredPhase
				: canNavigateTo(view.phase)
					? view.phase
					: 'setup';
		alignmentDisplayMode = view.alignmentDisplayMode;
		alignmentLayout = view.alignmentLayout;
		if (!remembered || phase !== view.phase) rememberView();
		lastAlignmentInputSignature = alignmentColumns.length > 0 ? alignmentInputSignature : null;
		selectedColumnIds = new Set();
		selectedCells = new Set();
		focusedColumn = -1;
		focusedRow = -1;
		commandHistory = [];
		commandIndex = -1;
	}

	function buildCollationDocumentPayload() {
		if (!segment) throw new Error('Collation segment is required.');
		return buildCollationDocument({
			collationId,
			projectId,
			projectName,
			segment,
			witnesses,
			manualWitnessOverrides,
			importNotes,
			rules,
			ignoreWordBreaks,
			lowercase,
			ignoreTokenWhitespace,
			ignorePunctuation,
			suppliedTextMode,
			segmentation,
			alignmentColumns,
			declaredUnits: validDeclaredUnits(alignmentColumns, declaredUnits),
			variationUnitSpans,
			witnessOrder,
			classifiedReadings,
			unitDecisions,
			readingArcs,
		});
	}

	async function persistDocument(): Promise<boolean> {
		const id = collationId;
		if (!id) return false;
		try {
			if (!segment) throw new Error('Collation segment is required.');
			const now = new Date().toISOString();
			const payload = serializeCollationDocument(buildCollationDocumentPayload());
			const saved = await saveCollationArtifact({
				artifactId: workspaceArtifactId,
				collationId: id,
				artifactType: COLLATION_DOCUMENT_ARTIFACT_TYPE,
				payload,
				now,
				metadata: {
					verseIdentifier: segment.name,
					notes,
				},
			});
			if (collationId === id) {
				workspaceArtifactId = saved.artifactId;
				if (saved.versionStatus) {
					versionStatus = saved.versionStatus;
					versionStatusError = null;
				} else void refreshVersionStatus();
			}
			return true;
		} catch (err) {
			console.error('Failed to persist collation document:', err);
			saveStatus = 'error';
			return false;
		}
	}

	async function refreshVersionStatus(): Promise<void> {
		const id = collationId;
		if (!id) return;
		try {
			const next = await getCollationVersionStatus(id);
			if (collationId !== id) return;
			versionStatus = next;
			versionStatusError = null;
		} catch (err) {
			if (collationId !== id) return;
			versionStatusError =
				err instanceof Error ? err.message : 'Failed to load version status';
			console.error('Failed to load collation version status:', err);
		}
	}

	// Skips invalidations echoed by our own save, whose reply already carries the status.
	function handleCollationsInvalidated() {
		if (!inFlightSave) void refreshVersionStatus();
	}

	const editListeners = new Set<() => void>();

	function markUnsaved() {
		saveStatus = 'unsaved';
		scheduleSave();
		if (collationId) for (const listener of editListeners) listener();
	}

	function onEdit(listener: () => void): () => void {
		editListeners.add(listener);
		return () => editListeners.delete(listener);
	}

	let saveTimeout: ReturnType<typeof setTimeout> | null = null;
	let inFlightSave: Promise<boolean> | null = null;

	async function runPersist(): Promise<boolean> {
		if (!collationId) return false;
		if (inFlightSave) return inFlightSave;
		saveStatus = 'saving';
		const promise = persistDocument();
		inFlightSave = promise;
		try {
			const ok = await promise;
			if (saveStatus === 'saving') {
				saveStatus = ok ? 'saved' : 'error';
			}
			return ok;
		} finally {
			if (inFlightSave === promise) {
				inFlightSave = null;
			}
		}
	}

	function scheduleSave(delay = 800) {
		if (saveTimeout) clearTimeout(saveTimeout);
		saveTimeout = setTimeout(() => {
			saveTimeout = null;
			void flushPendingSave();
		}, delay);
	}

	async function flushPendingSave(): Promise<boolean> {
		if (!collationId) return false;
		if (saveTimeout) {
			clearTimeout(saveTimeout);
			saveTimeout = null;
		}
		if (inFlightSave) {
			await inFlightSave;
		}
		if (saveStatus === 'unsaved' || saveStatus === 'error') {
			return runPersist();
		}
		return true;
	}

	function pushCommand(cmd: PendingCommandEntry) {
		commandHistory = [...commandHistory.slice(0, commandIndex + 1), { ...cmd, phase }].slice(
			-100
		);
		commandIndex = commandHistory.length - 1;
		markUnsaved();
	}

	function undo() {
		if (commandIndex < 0) return;
		const command = commandHistory[commandIndex];
		phase = command.phase;
		command.undo();
		commandIndex--;
		markUnsaved();
	}

	function redo() {
		if (commandIndex >= commandHistory.length - 1) return;
		commandIndex++;
		const command = commandHistory[commandIndex];
		phase = command.phase;
		command.redo();
		markUnsaved();
	}

	function rememberView() {
		if (collationId)
			writeCollationViewState(collationId, { phase, alignmentDisplayMode, alignmentLayout });
	}

	function setPhase(p: CollationPhase) {
		phase = p;
		rememberView();
	}

	function canNavigateTo(targetPhase: CollationPhase): boolean {
		return targetPhase === 'setup' || alignmentColumns.length > 0;
	}

	function canAdvance(): boolean {
		if (phase === 'setup') {
			return (
				Boolean(segment?.name.trim()) &&
				Boolean(segment?.members.length) &&
				witnesses.some(w => !w.isExcluded)
			);
		}
		if (phase === 'alignment') return alignmentColumns.length > 0;
		if (phase === 'readings') return alignmentColumns.length > 0;
		if (phase === 'stemma') return alignmentColumns.length > 0;
		return false;
	}

	function nextPhase() {
		const idx = COLLATION_PHASES.indexOf(phase);
		if (idx < COLLATION_PHASES.length - 1 && canAdvance()) {
			setPhase(COLLATION_PHASES[idx + 1]);
		}
	}

	function resetSetupSelections() {
		segment = null;
		orphanedMembers = [];
		selectedVerse = null;
		witnesses = [];
		manualWitnessOverrides = [];
		importNotes = [];
		selectedBook = '';
		selectedChapter = '';
		selectedVerseNum = '';
	}

	function getExcludedHandsForTranscription(transcriptionId: string): string[] {
		return transcriptionWitnessExcludedHands.get(transcriptionId) ?? [];
	}

	function isWitnessIncludedByProjectSettings(source: {
		transcriptionId: string;
		handId?: string;
	}): boolean {
		const handId = source.handId ?? 'firsthand';
		return !getExcludedHandsForTranscription(source.transcriptionId).includes(handId);
	}

	function isManualSiglum(siglum: string): boolean {
		return getManualWitnessMembers().some(witness => witness.siglum === siglum);
	}

	function filterWitnessesByProjectSettings(configs: WitnessConfig[]): WitnessConfig[] {
		return configs.filter(config => isWitnessIncludedByProjectSettings(config));
	}

	function applyWitnessTreatmentSources(configs: WitnessConfig[]): WitnessConfig[] {
		return configs.map(config =>
			applyWitnessTreatmentSource(config, transcriptionWitnessTreatments)
		);
	}

	function invalidateProjectCache() {
		cachedProject = null;
	}

	async function hydrateProjectContext(
		nextProjectId: string | null,
		keepSettings = false,
		prefetchedProject?: Awaited<ReturnType<typeof getProject>>
	): Promise<void> {
		projectId = nextProjectId;
		projectName = null;
		rules = rules.filter(rule => rule.scope !== 'project');
		const previousIgnoreWordBreaks = ignoreWordBreaks;
		if (!keepSettings) {
			ignoreWordBreaks = false;
			lowercase = false;
			ignoreTokenWhitespace = true;
			ignorePunctuation = false;
			suppliedTextMode = 'clear';
			segmentation = true;
		}
		transcriptionWitnessTreatments = new Map();
		transcriptionWitnessExcludedHands = new Map();
		projectReadingTypes = [];
		projectReadingTags = [];
		projectManualWitnesses = [];
		if (!nextProjectId) {
			cachedProject = null;
			return;
		}

		const project =
			prefetchedProject !== undefined ? prefetchedProject : await getProject(nextProjectId);
		if (!project) {
			projectId = null;
			cachedProject = null;
			return;
		}
		cachedProject = project;

		projectName = project.name;
		const settings = parseProjectCollationSettings(project.collationSettings);
		if (!keepSettings) {
			ignoreWordBreaks = settings.ignoreWordBreaks ?? false;
			lowercase = settings.lowercase ?? false;
			ignoreTokenWhitespace = settings.ignoreTokenWhitespace ?? true;
			ignorePunctuation = settings.ignorePunctuation ?? false;
			suppliedTextMode = settings.suppliedTextMode ?? 'clear';
			segmentation = settings.segmentation ?? true;
		}
		transcriptionWitnessTreatments = new Map(
			Object.entries(settings.transcriptionWitnessTreatments ?? {})
		);
		transcriptionWitnessExcludedHands = new Map(
			Object.entries(settings.transcriptionWitnessExcludedHands ?? {}).map(
				([id, handIds]) => [id, [...handIds]]
			)
		);
		projectReadingTypes = settings.readingTypes ?? [];
		projectReadingTags = settings.readingTags ?? [];
		projectManualWitnesses = settings.manualWitnesses ?? [];
		rules = mergeProjectRules(rules, settings.regularizationRules ?? []);
		if (
			previousIgnoreWordBreaks !== ignoreWordBreaks &&
			segmentMember() &&
			witnesses.length > 0
		) {
			await refreshWitnessesFromTranscriptionSource();
			if (alignmentColumns.length > 0) realign();
			saveStatus = 'unsaved';
			scheduleSave();
		}
	}

	function clearSelectedVerse() {
		selectedVerse = null;
		selectedBook = '';
		selectedChapter = '';
		selectedVerseNum = '';
	}

	// Requests verse rows unfiltered so they need not wait for the project's transcription ids.
	async function refreshProjectIndexLinks(): Promise<void> {
		const expectedCollationId = collationId;
		const expectedProjectId = projectId;
		const expectedSegment = segment;
		if (!expectedProjectId || !expectedSegment?.members.length) {
			if (expectedSegment) clearSelectedVerse();
			orphanedMembers = [];
			return;
		}
		const members = [...new Set(expectedSegment.members)];
		const [transcriptionIds, rowsByMember] = await Promise.all([
			getProjectTranscriptionIds(expectedProjectId),
			Promise.all(members.map(member => getVerseIndexRowsForVerse(member))),
		]);
		if (
			collationId !== expectedCollationId ||
			projectId !== expectedProjectId ||
			segment !== expectedSegment
		) {
			return;
		}
		const inProject = new Set(transcriptionIds);
		const projectRows = rowsByMember.map(rows =>
			rows.filter(row => inProject.has(row.transcription_id))
		);
		const row = projectRows[0][0];
		if (row) {
			selectedVerse = {
				identifier: row.verse_identifier,
				book: row.book,
				chapter: row.chapter,
				verse: row.verse,
				count: projectRows[0].length,
			};
			selectedBook = row.book;
			selectedChapter = row.chapter;
			selectedVerseNum = row.verse;
		} else {
			clearSelectedVerse();
		}
		orphanedMembers = members.filter((_, index) => projectRows[index].length === 0);
	}

	async function refreshOrphanedMembersFromProjectIndex(): Promise<void> {
		const expectedCollationId = collationId;
		const expectedProjectId = projectId;
		const expectedSegment = segment;
		if (!expectedProjectId || !expectedSegment?.members.length) {
			orphanedMembers = [];
			return;
		}

		const transcriptionIds = await getProjectTranscriptionIds(expectedProjectId);
		const nextOrphanedMembers = await findOrphanedSegmentMembers(
			expectedSegment.members,
			transcriptionIds
		);
		if (
			collationId !== expectedCollationId ||
			projectId !== expectedProjectId ||
			segment !== expectedSegment
		) {
			return;
		}
		orphanedMembers = nextOrphanedMembers;
	}

	async function selectProject(nextProjectId: string): Promise<void> {
		resetSetupSelections();
		await hydrateProjectContext(nextProjectId);
		markUnsaved();
	}

	async function clearProjectSelection(): Promise<void> {
		resetSetupSelections();
		await hydrateProjectContext(null);
		markUnsaved();
	}

	async function createProject(name: string): Promise<string> {
		const now = new Date().toISOString();
		const id = await createLocalProject({
			id: crypto.randomUUID(),
			name,
			description: '',
			charter: '',
			collationSettings: createProjectCollationSettings([], {
				ignoreWordBreaks: false,
				lowercase: false,
				ignoreTokenWhitespace: true,
				ignorePunctuation: false,
				suppliedTextMode: 'clear',
				segmentation: true,
				transcriptionWitnessTreatments,
				transcriptionWitnessExcludedHands,
				readingTypes: projectReadingTypes,
				readingTags: projectReadingTags,
				manualWitnesses: projectManualWitnesses,
			}),
			createdAt: now,
			updatedAt: now,
		});
		await selectProject(id);
		return id;
	}

	function prepareWitnesses(configs: WitnessConfig[]): WitnessConfig[] {
		const present = new Set(witnesses.map(witness => witness.witnessId));
		return ensureBaseTextSelection(
			applyWitnessTreatmentSources(
				filterWitnessesByProjectSettings(configs).filter(
					config => present.has(config.witnessId) || !isManualSiglum(config.siglum)
				)
			)
		);
	}

	function setWitnesses(configs: WitnessConfig[], options?: { segmentChanged?: boolean }) {
		const previousWitnesses = witnesses;
		witnesses = prepareWitnesses(configs);
		handleWitnessSourceChange(previousWitnesses, options);
		markUnsaved();
	}

	function changesExistingTokens(previous: WitnessConfig[], next: WitnessConfig[]): boolean {
		return previous.some(
			old =>
				!old.isExcluded &&
				next.some(
					witness =>
						!witness.isExcluded &&
						witness.witnessId === old.witnessId &&
						JSON.stringify(witness.tokens) !== JSON.stringify(old.tokens)
				)
		);
	}

	function wouldRealign(configs: WitnessConfig[]): boolean {
		return (
			alignmentColumns.length > 0 &&
			changesExistingTokens(witnesses, prepareWitnesses(configs))
		);
	}

	function updateWitness(witnessId: string, updates: Partial<WitnessConfig>) {
		const previousWitnesses = witnesses;
		witnesses = applyWitnessTreatmentSources(
			witnesses.map(w => {
				if (w.witnessId !== witnessId) return w;
				const next = { ...w, ...updates };
				if (Object.prototype.hasOwnProperty.call(updates, 'treatment')) {
					next.overridesDefault = next.treatment !== 'inherit';
				}
				return next;
			})
		);
		if (Object.prototype.hasOwnProperty.call(updates, 'isExcluded')) {
			handleWitnessSourceChange(previousWitnesses);
		}
		markUnsaved();
	}

	function toggleWitnessExclusion(witnessId: string) {
		const w = witnesses.find(w => w.witnessId === witnessId);
		if (!w) return;
		const prev = w.isExcluded;
		updateWitness(witnessId, { isExcluded: !prev });
		pushCommand({
			type: 'toggle-witness',
			description: `${prev ? 'Include' : 'Exclude'} witness ${w.siglum}`,
			undo: () => updateWitness(witnessId, { isExcluded: prev }),
			redo: () => updateWitness(witnessId, { isExcluded: !prev }),
		});
	}

	function setBaseText(witnessId: string) {
		const prev = witnesses.find(w => w.isBaseText)?.witnessId;
		witnesses = witnesses.map(w => ({ ...w, isBaseText: w.witnessId === witnessId }));
		if (prev !== witnessId) {
			const ordered = getOrderedActiveWitnessIds();
			if (ordered.length > 0) {
				witnessOrder = ordered;
			}
		}
		markUnsaved();
	}

	async function persistRulesToProject(nextRules: RegularizationRule[]): Promise<void> {
		if (!projectId) return;
		cachedProject = null;
		try {
			await updateProjectMetadata({
				projectId,
				collationSettings: createProjectCollationSettings(nextRules, {
					ignoreWordBreaks,
					lowercase,
					ignoreTokenWhitespace,
					ignorePunctuation,
					suppliedTextMode,
					segmentation,
					transcriptionWitnessTreatments,
					transcriptionWitnessExcludedHands,
					readingTypes: projectReadingTypes,
					readingTags: projectReadingTags,
					manualWitnesses: projectManualWitnesses,
				}),
				updatedAt: new Date().toISOString(),
			});
		} catch (err) {
			console.error('Failed to persist project collation settings:', err);
		}
	}

	function setRules(nextRules: RegularizationRule[]) {
		rules = nextRules;
		void persistRulesToProject(nextRules);
		markUnsaved();
	}

	function getRuleValidationError(ruleId: string): string | null {
		const rule = rules.find(item => item.id === ruleId);
		return rule ? validateRegularizationRule(rule) : null;
	}

	function validateRegularizationPattern(pattern: string): string | null {
		return validateRegularizationRule({
			id: '__draft__',
			pattern,
			replacement: '',
			scope: 'verse',
			description: '',
			enabled: true,
			type: 'none',
		});
	}

	function getRuleEffects(ruleId?: string): RegularizationRuleEffect[] {
		return ruleId
			? collationInput.ruleEffects.filter(effect => effect.ruleId === ruleId)
			: collationInput.ruleEffects;
	}

	function addRule(rule: RegularizationRule) {
		setRules([...rules, rule]);
	}

	function removeRule(ruleId: string) {
		setRules(rules.filter(r => r.id !== ruleId));
	}

	function toggleRule(ruleId: string) {
		setRules(rules.map(r => (r.id === ruleId ? { ...r, enabled: !r.enabled } : r)));
	}

	function setRuleType(ruleId: string, type: RegularizationType) {
		setRules(rules.map(r => (r.id === ruleId ? { ...r, type } : r)));
	}

	function setLowercase(nextValue: boolean) {
		lowercase = nextValue;
		void persistRulesToProject(rules);
		markUnsaved();
	}

	async function setIgnoreWordBreaks(nextValue: boolean) {
		if (ignoreWordBreaks === nextValue) return;
		ignoreWordBreaks = nextValue;
		await persistRulesToProject(rules);
		await refreshWitnessesFromTranscriptionSource();
		if (alignmentColumns.length > 0) realign();
		markUnsaved();
	}

	function setIgnorePunctuation(nextValue: boolean) {
		ignorePunctuation = nextValue;
		void persistRulesToProject(rules);
		markUnsaved();
	}

	function setSuppliedTextMode(nextValue: SuppliedTextMode) {
		suppliedTextMode = nextValue;
		void persistRulesToProject(rules);
		markUnsaved();
	}

	function setSegmentation(nextValue: boolean) {
		segmentation = nextValue;
		void persistRulesToProject(rules);
		markUnsaved();
	}

	function setProjectTranscriptionTreatment(
		transcriptionId: string,
		treatment: WitnessTreatment
	) {
		const normalizedTreatment = treatment === 'full' ? 'full' : 'fragmentary';
		const nextMap = new Map(transcriptionWitnessTreatments);
		nextMap.set(transcriptionId, normalizedTreatment);
		transcriptionWitnessTreatments = nextMap;
		witnesses = applyWitnessTreatmentSources(witnesses);
		void persistRulesToProject(rules);
		markUnsaved();
	}

	function setAllProjectTranscriptionTreatments(
		transcriptionIds: string[],
		treatment: WitnessTreatment
	) {
		const normalizedTreatment = treatment === 'full' ? 'full' : 'fragmentary';
		const nextMap = new Map(transcriptionWitnessTreatments);
		for (const transcriptionId of transcriptionIds) {
			nextMap.set(transcriptionId, normalizedTreatment);
		}
		transcriptionWitnessTreatments = nextMap;
		witnesses = applyWitnessTreatmentSources(witnesses);
		void persistRulesToProject(rules);
		markUnsaved();
	}

	function isProjectTranscriptionHandIncluded(transcriptionId: string, handId: string): boolean {
		return isWitnessIncludedByProjectSettings({ transcriptionId, handId });
	}

	function setProjectTranscriptionHandIncluded(
		transcriptionId: string,
		handId: string,
		included: boolean
	) {
		const normalizedHandId = handId.trim();
		if (!normalizedHandId) return;
		const nextMap = new Map(transcriptionWitnessExcludedHands);
		const currentExcluded = new Set(getExcludedHandsForTranscription(transcriptionId));
		if (included) {
			currentExcluded.delete(normalizedHandId);
		} else {
			currentExcluded.add(normalizedHandId);
		}
		if (currentExcluded.size === 0) {
			nextMap.delete(transcriptionId);
		} else {
			nextMap.set(transcriptionId, [...currentExcluded].sort());
		}
		transcriptionWitnessExcludedHands = nextMap;
		void persistRulesToProject(rules);
		if (segmentMember()) {
			void refreshWitnessesFromSource([transcriptionId]);
		}
		markUnsaved();
	}

	function getProjectTranscriptionTreatment(transcriptionId: string): WitnessTreatment {
		return transcriptionWitnessTreatments.get(transcriptionId) ?? 'fragmentary';
	}

	function setAlignmentDisplayMode(mode: AlignmentDisplayMode) {
		alignmentDisplayMode = mode;
		rememberView();
	}

	function setAlignmentLayout(layout: AlignmentLayout) {
		alignmentLayout = layout;
		rememberView();
	}

	function buildAlignmentInputSignature(): string {
		const input = getDerivedCollationInput();
		return JSON.stringify({
			settings: {
				lowercase,
				ignoreTokenWhitespace,
				ignorePunctuation,
				suppliedTextMode,
				segmentation,
			},
			rules: rules.map(rule => ({
				id: rule.id,
				pattern: rule.pattern,
				replacement: rule.replacement,
				scope: rule.scope,
				enabled: rule.enabled,
				type: rule.type,
			})),
			witnessInputs: input.witnessInputs,
		});
	}

	function isAlignmentStale(): boolean {
		if (alignmentColumns.length === 0 || !lastAlignmentInputSignature) return false;
		return alignmentInputSignature !== lastAlignmentInputSignature;
	}

	function getDerivedCollationInput(): DerivedCollationInput {
		return collationInput;
	}

	function alignmentEditContext(): AlignmentEditContext {
		return {
			rules,
			witnessOrder,
			witnessIds: witnesses.map(witness => witness.witnessId),
			baseWitnessId: getBaseWitnessId(),
		};
	}

	function setColumnsWithUndo(next: AlignmentColumn[], type: string, description: string) {
		const previous = alignmentColumns;
		const previousDeclarations = declaredUnits;
		const nextDeclarations = validDeclaredUnits(next, declaredUnits);
		alignmentColumns = next;
		declaredUnits = nextDeclarations;
		pushCommand({
			type,
			description,
			undo: () => {
				alignmentColumns = previous;
				declaredUnits = previousDeclarations;
			},
			redo: () => {
				alignmentColumns = next;
				declaredUnits = nextDeclarations;
			},
		});
	}

	function hasCollapsedAlignmentRegression(): boolean {
		if (alignmentColumns.length !== 1) return false;
		const activeWitnesses = witnesses.filter(witness => !witness.isExcluded);
		if (activeWitnesses.length < 2) return false;
		if (!activeWitnesses.some(witness => witness.tokens.length > 1)) return false;
		const column = alignmentColumns[0];
		return activeWitnesses.every(witness => {
			const cell = column.cells.get(witness.witnessId);
			if (!cell || cell.isOmission || !cell.text) return false;
			return (
				cell.text.replace(/\s+/g, ' ').trim() ===
				witness.content.replace(/\s+/g, ' ').trim()
			);
		});
	}

	function realign() {
		const inputs = buildCollationWitnessInputs({ forceSourceWitnesses: true });
		const snapshot =
			inputs.length >= 2
				? collateToAlignmentSnapshot({ witnesses: inputs, options: { segmentation } })
						.snapshot
				: {
						witnessOrder: inputs.map(input => input.id),
						columns: serializeAlignmentColumns(
							inputs.length === 0
								? []
								: placeWitnessRow([], inputs[0], { witnessOrder: [] }).columns
						),
					};
		setAlignmentSnapshot(snapshot);
	}

	async function collate(): Promise<boolean> {
		const id = collationId;
		const snapshot = await runCollationAlignment({
			witnesses,
			rules,
			settings: {
				lowercase,
				ignoreTokenWhitespace,
				ignorePunctuation,
				suppliedTextMode,
				segmentation,
			},
			witnessOrder,
		});
		if (collationId !== id) return false;
		setAlignmentSnapshot(snapshot);
		return true;
	}

	async function refreshWitnessesFromTranscriptionSource(
		transcriptionIds?: string[],
		options?: { expectedCollationId?: string }
	): Promise<boolean> {
		const member = segmentMember();
		if (!member) return false;
		const scopedTranscriptionIds =
			transcriptionIds ??
			(projectId
				? await getProjectTranscriptionIds(projectId)
				: witnesses
						.map(witness => witness.transcriptionId)
						.filter((id): id is string => typeof id === 'string' && id.length > 0));
		if (scopedTranscriptionIds.length === 0 && transcriptionIds === undefined) return false;

		const gathered = await gatherWitnessesForSegment(
			{ members: [...segment!.members] },
			scopedTranscriptionIds,
			{ ignoreWordBreaks },
			projectId
		);
		if (options?.expectedCollationId && collationId !== options.expectedCollationId)
			return false;
		if (gathered.error) return false;
		const preparedWitnesses = gathered.witnesses;
		const scopedIds = new Set(scopedTranscriptionIds);
		const preparedByKey = new Map(
			preparedWitnesses.map(
				witness =>
					[
						buildWitnessSourceKey({
							transcriptionId: witness.transcriptionUid,
							kind: witness.kind,
							handId: witness.handId,
						}),
						witness,
					] as const
			)
		);
		let didChange = false;
		const nextWitnesses: WitnessConfig[] = [];
		const seenPreparedKeys = new Set<string>();
		for (const witness of witnesses) {
			if (!scopedIds.has(witness.transcriptionId)) {
				nextWitnesses.push(witness);
				continue;
			}
			if (!isWitnessIncludedByProjectSettings(witness)) {
				didChange = true;
				continue;
			}
			const sourceKey = buildWitnessSourceKey(witness);
			const prepared = preparedByKey.get(sourceKey);
			if (!prepared) {
				didChange = true;
				continue;
			}
			seenPreparedKeys.add(sourceKey);
			if (didPreparedWitnessChangeSource(witness, prepared)) {
				didChange = true;
			}
			nextWitnesses.push(
				applyWitnessTreatmentSource(
					{
						...witness,
						siglum: prepared.siglum,
						kind: prepared.kind,
						handId: prepared.handId,
						source: isSameWitnessSource(witness.source, prepared.source)
							? witness.source
							: prepared.source,
						fullContent: prepared.fullContent ?? prepared.content,
						fullTokens: cloneWitnessSourceTokens(
							prepared.fullTokens ?? prepared.tokens
						),
						fragmentaryContent: prepared.fragmentaryContent,
						fragmentaryTokens: cloneWitnessSourceTokens(
							prepared.fragmentaryTokens ?? []
						),
						content: prepared.content,
						tokens: cloneWitnessSourceTokens(prepared.tokens),
					},
					transcriptionWitnessTreatments
				)
			);
		}
		for (const prepared of preparedWitnesses) {
			if (
				!isWitnessIncludedByProjectSettings({
					transcriptionId: prepared.transcriptionUid,
					handId: prepared.handId,
				}) ||
				isManualSiglum(prepared.siglum)
			) {
				continue;
			}
			const sourceKey = buildWitnessSourceKey({
				transcriptionId: prepared.transcriptionUid,
				kind: prepared.kind,
				handId: prepared.handId,
			});
			if (seenPreparedKeys.has(sourceKey)) continue;
			didChange = true;
			const added = buildWitnessConfigFromPrepared(prepared, transcriptionWitnessTreatments);
			if (nextWitnesses.some(witness => witness.witnessId === added.witnessId)) {
				added.witnessId = crypto.randomUUID();
			}
			nextWitnesses.push(added);
		}
		witnesses = ensureBaseTextSelection(applyWitnessTreatmentSources(nextWitnesses));
		await refreshOrphanedMembersFromProjectIndex();
		return didChange;
	}

	async function refreshWitnessesFromSource(transcriptionIds?: string[]): Promise<boolean> {
		const previousWitnesses = witnesses;
		const didChange = await refreshWitnessesFromTranscriptionSource(transcriptionIds);
		if (!didChange) return false;
		handleWitnessSourceChange(previousWitnesses);
		saveStatus = 'unsaved';
		scheduleSave();
		return true;
	}

	async function prepareVersionWitnesses(
		transcriptionId: string,
		versionId: string,
		members: string[],
		fallbackSiglum: string
	): Promise<PreparedWitness[] | null> {
		const loaded = await loadCommittedTranscriptionCheckpointPayload(
			transcriptionId,
			versionId
		);
		const document = coerceTranscriptionDocument(loaded.payload.content_json);
		if (!document) return null;
		const preparedWitnesses: PreparedWitness[] = [];
		const memberByTranscription = new Map<string, string>();
		for (const member of new Set(members)) {
			const preparedForMember = prepareWitnessesFromDocument({
				document,
				verseIdentifier: member,
				transcriptionId,
				siglum: loaded.payload.siglum || fallbackSiglum,
				source: { kind: 'version', transcriptionId, versionId: loaded.id },
				options: { ignoreWordBreaks },
			});
			for (const prepared of preparedForMember) {
				const previousMember = memberByTranscription.get(prepared.transcriptionUid);
				if (previousMember !== undefined && previousMember !== member) return null;
				memberByTranscription.set(prepared.transcriptionUid, member);
				preparedWitnesses.push(prepared);
			}
		}
		return preparedWitnesses;
	}

	async function prepareCurrentWitnesses(
		transcriptionId: string,
		members: string[]
	): Promise<PreparedWitness[] | null> {
		const gathered = await gatherWitnessesForSegment(
			{ members },
			[transcriptionId],
			{ ignoreWordBreaks },
			projectId
		);
		return gathered.error ? null : gathered.witnesses;
	}

	async function applySourceToWitness(
		witnessId: string,
		versionId: string | null
	): Promise<boolean> {
		const expectedCollationId = collationId;
		const expectedSegmentId = segment?.id;
		const expectedMembers = segment ? [...segment.members] : [];
		if (!expectedCollationId || !expectedSegmentId || expectedMembers.length === 0)
			return false;
		const witness = witnesses.find(w => w.witnessId === witnessId);
		if (!witness || !witness.transcriptionId) return false;
		const expectedTranscriptionId = witness.transcriptionId;

		const preparedWitnesses = versionId
			? await prepareVersionWitnesses(
					expectedTranscriptionId,
					versionId,
					expectedMembers,
					witness.siglum
				)
			: await prepareCurrentWitnesses(expectedTranscriptionId, expectedMembers);
		const currentSegment = segment;
		if (
			collationId !== expectedCollationId ||
			!currentSegment ||
			currentSegment.id !== expectedSegmentId ||
			currentSegment.members.length !== expectedMembers.length ||
			currentSegment.members.some((member, index) => member !== expectedMembers[index])
		) {
			return false;
		}
		const currentWitness = witnesses.find(w => w.witnessId === witnessId);
		if (!currentWitness || currentWitness.transcriptionId !== expectedTranscriptionId) {
			return false;
		}
		if (!preparedWitnesses) return false;

		const witnessKind = currentWitness.kind ?? 'firsthand';
		const witnessHandId = currentWitness.handId ?? 'firsthand';
		const matching = preparedWitnesses.find(
			prepared =>
				prepared.transcriptionUid === expectedTranscriptionId &&
				(prepared.kind ?? 'firsthand') === witnessKind &&
				(prepared.handId ?? 'firsthand') === witnessHandId
		);
		if (!matching) return false;

		const updated = applyWitnessTreatmentSource(
			{
				...currentWitness,
				siglum: matching.siglum,
				source: matching.source,
				content: matching.content,
				tokens: cloneWitnessSourceTokens(matching.tokens),
				fullContent: matching.fullContent,
				fullTokens: cloneWitnessSourceTokens(matching.fullTokens ?? matching.tokens),
				fragmentaryContent: matching.fragmentaryContent,
				fragmentaryTokens: cloneWitnessSourceTokens(matching.fragmentaryTokens ?? []),
			},
			transcriptionWitnessTreatments
		);
		witnesses = applyWitnessTreatmentSources(
			witnesses.map(w => (w.witnessId === witnessId ? updated : w))
		);
		return true;
	}

	async function refreshWitnessSource(
		witnessId: string,
		versionId: string | null
	): Promise<boolean> {
		if (!collationId) return false;
		const previousWitnesses = witnesses;
		const didRefresh = await applySourceToWitness(witnessId, versionId);
		if (!didRefresh) return false;

		handleWitnessSourceChange(previousWitnesses);
		markUnsaved();
		return true;
	}

	async function refreshAllStaleWitnessSources(): Promise<number> {
		if (!collationId) return 0;
		const previousWitnesses = witnesses;
		const status = await getCollationVersionStatus(collationId);
		const staleWitnesses = status.witnesses.filter(
			witness => witness.versionState === 'source-changed' && witness.source
		);
		let refreshedCount = 0;
		for (const witness of staleWitnesses) {
			const versionId =
				witness.source?.kind === 'version'
					? ((await listTranscriptionVersions(witness.source.transcriptionId))[0]?.id ??
						null)
					: null;
			if (await applySourceToWitness(witness.witnessId, versionId)) {
				refreshedCount++;
			}
		}
		if (refreshedCount === 0) return 0;
		handleWitnessSourceChange(previousWitnesses);
		markUnsaved();
		return refreshedCount;
	}

	function frozenColumnIds(): Set<string> {
		return new Set([
			...alignmentColumns.filter(column => !hasTokens(column)).map(column => column.id),
			...declaredUnits.flatMap(unit => [unit.firstColumnId, unit.lastColumnId]),
		]);
	}

	function handleWitnessSourceChange(
		previousWitnesses: WitnessConfig[],
		options?: { segmentChanged?: boolean }
	) {
		if (alignmentColumns.length === 0 && lastAlignmentInputSignature === null) return;
		const previousActive = previousWitnesses.filter(witness => !witness.isExcluded);
		if (options?.segmentChanged && changesExistingTokens(previousWitnesses, witnesses)) {
			realign();
			return;
		}
		const activeIds = new Set(getOrderedActiveWitnessIds());
		const removedIds = new Set(
			previousActive.map(witness => witness.witnessId).filter(id => !activeIds.has(id))
		);
		if (removedIds.size > 0) {
			alignmentColumns = withoutEmptyColumns(
				alignmentColumns.map(column => ({
					...column,
					cells: new Map([...column.cells].filter(([id]) => !removedIds.has(id))),
				})),
				frozenColumnIds()
			);
			classifiedReadings = new Map(
				[...classifiedReadings].map(([key, readings]) => [
					key,
					readings
						.filter(
							reading =>
								reading.witnessIds.length === 0 ||
								reading.witnessIds.some(id => !removedIds.has(id)) ||
								manuallyAttestedReadingIds(key).has(reading.id)
						)
						.map(reading => ({
							...reading,
							witnessIds: reading.witnessIds.filter(id => !removedIds.has(id)),
						})),
				])
			);
			witnessOrder = witnessOrder.filter(id => !removedIds.has(id));
			unitDecisions = new Map(
				[...unitDecisions].map(([key, decisions]) => {
					const next = cloneUnitDecisions(decisions);
					if (next.unconfirmedWitnessIds)
						next.unconfirmedWitnessIds = next.unconfirmedWitnessIds.filter(
							id => !removedIds.has(id)
						);
					if (next.unresolvedAttestations)
						next.unresolvedAttestations = next.unresolvedAttestations.filter(
							attestation => !removedIds.has(attestation.witnessId)
						);
					return [key, next];
				})
			);
		}
		placeChangedWitnesses(previousActive);
		declaredUnits = validDeclaredUnits(alignmentColumns, declaredUnits);
		lastAlignmentInputSignature = alignmentInputSignature;
		selectedUnitId = normalizeVariationUnitId(selectedUnitId);
	}

	function regularizedAuthoredText(text: string | null): string | null {
		const content = text ?? '';
		const source: WitnessConfig = {
			witnessId: 'authored',
			siglum: '',
			transcriptionId: '',
			content,
			tokens: content
				.split(/\s+/)
				.filter(Boolean)
				.map(original => ({
					kind: 'text',
					original,
					segments: [
						{
							text: original,
							hasUnclear: false,
							isPunctuation: isPunctuationToken({ text: original }),
							isSupplied: false,
						},
					],
					gap: null,
				})),
			treatment: 'fragmentary',
			isBaseText: false,
			isExcluded: false,
			overridesDefault: false,
		};
		const input = deriveCollationInput(
			[source],
			{ lowercase, ignoreTokenWhitespace, ignorePunctuation, suppliedTextMode },
			rules
		).witnessInputs[0];
		return alignmentCellFromTokens(input.tokens ?? []).regularizedText;
	}

	function placeChangedWitnesses(previousWitnesses: WitnessConfig[]) {
		const previousById = new Map(
			previousWitnesses.map(witness => [witness.witnessId, witness])
		);
		const inputs = new Map(
			buildCollationWitnessInputs({ forceSourceWitnesses: true }).map(input => [
				input.id,
				input,
			])
		);
		const presentInputs = new Map(
			deriveCollationInput(
				previousWitnesses,
				{ lowercase, ignoreTokenWhitespace, ignorePunctuation, suppliedTextMode },
				rules
			).witnessInputs.map(input => [input.id, input])
		);
		const activeWitnesses = witnesses.filter(witness => !witness.isExcluded);
		const changed = activeWitnesses.filter(witness => {
			const previous = previousById.get(witness.witnessId);
			return previous && JSON.stringify(previous.tokens) !== JSON.stringify(witness.tokens);
		});
		const added = activeWitnesses.filter(witness => !previousById.has(witness.witnessId));
		const previousActiveIds = new Set(
			previousWitnesses
				.filter(witness => !witness.isExcluded)
				.map(witness => witness.witnessId)
		);
		const activeIds = new Set(
			getOrderedActiveWitnessIds().filter(id => previousActiveIds.has(id))
		);
		for (const witness of [...changed, ...added]) {
			const input = inputs.get(witness.witnessId);
			if (!input) continue;
			const witnessId = witness.witnessId;
			const previouslyOverlapped = new Set(
				getVariationUnitSpans()
					.filter(span =>
						peekUnitView(span.unitId).overlappedWitnessIds.includes(witnessId)
					)
					.map(span => span.unitId)
			);
			const twinSource = [...activeIds]
				.filter(id => id !== witnessId)
				.map(id => presentInputs.get(id))
				.find(
					source =>
						source?.tokens?.length === input.tokens?.length &&
						source?.tokens?.every((token, index) => token.n === input.tokens![index].n)
				);
			if (twinSource) {
				inheritTwin(witnessId, input, twinSource);
				markPlacedOverlapsUnconfirmed(witnessId, previouslyOverlapped);
				activeIds.add(witnessId);
				witnessOrder = [...activeIds];
				presentInputs.set(witnessId, input);
				continue;
			}
			const oldProposals = new Map(
				getVariationUnitSpans().map(span => [
					span.unitId,
					classifiedReadings.get(span.unitId) ??
						buildReadingProposal({
							columns: alignmentColumns.slice(span.startIndex, span.endIndex + 1),
							spanColumnIds: span.columnIds,
							sourceWitnessIds: [...activeIds],
							baseWitnessId: getBaseTextWitnessId(),
						}).readings,
				])
			);
			const oldUnits = new Map(
				[...oldProposals].map(([key, proposal]) => [
					key,
					viewUnitWithoutOverlaps(key, proposal).readings,
				])
			);
			const previousCells = new Map(
				getVariationUnitSpans().map(span => [
					span.unitId,
					witnessUnitCells(span, witnessId),
				])
			);
			const previousReadingIds = new Map(
				[...classifiedReadings].flatMap(([key, readings]) => {
					const reading = readings.find(reading =>
						reading.witnessIds.includes(witnessId)
					);
					return reading ? [[key, reading.id] as const] : [];
				})
			);
			if (previousById.has(witnessId)) {
				classifiedReadings = new Map(
					[...classifiedReadings].map(([key, readings]) => [
						key,
						readings.map(reading => ({
							...reading,
							witnessIds: reading.witnessIds.filter(id => id !== witnessId),
						})),
					])
				);
			}
			const placed = placeWitnessRow(alignmentColumns, input, {
				witnessOrder: [...activeIds],
			});
			alignmentColumns = withoutEmptyColumns(placed.columns, frozenColumnIds());
			presentInputs.set(witnessId, input);
			activeIds.add(witnessId);
			witnessOrder = [...activeIds];
			for (const span of getVariationUnitSpans()) {
				const key = span.unitId;
				const oldReadings = oldUnits.get(key);
				if (!oldReadings) continue;
				const proposal = buildReadingProposal({
					columns: alignmentColumns.slice(span.startIndex, span.endIndex + 1),
					spanColumnIds: span.columnIds,
					sourceWitnessIds: [...activeIds],
					baseWitnessId: getBaseTextWitnessId(),
				}).readings;
				const bucket = proposal.find(reading => reading.witnessIds.includes(witnessId));
				const oldProposal = oldProposals.get(key)!;
				if (!classifiedReadings.has(key) && lettersShift(oldProposal, proposal)) {
					classifiedReadings = new Map(classifiedReadings).set(
						key,
						oldProposal
							.filter(
								reading =>
									reading.witnessIds.some(id => id !== witnessId) ||
									manuallyAttestedReadingIds(key).has(reading.id)
							)
							.map(reading => ({
								...reading,
								witnessIds: reading.witnessIds.filter(id => id !== witnessId),
							}))
					);
				}
				const decisions = cloneUnitDecisions(unitDecisions.get(key));
				if (classifiedReadings.has(key)) decisions.preserveReadings = true;
				const wasUnconfirmed = decisions.unconfirmedWitnessIds?.includes(witnessId);
				decisions.unconfirmedWitnessIds = (decisions.unconfirmedWitnessIds ?? []).filter(
					id => id !== witnessId
				);
				decisions.unresolvedAttestations = (decisions.unresolvedAttestations ?? []).filter(
					attestation => attestation.witnessId !== witnessId
				);
				const previousReadingId = previousReadingIds.get(key);
				if (bucket) {
					const stored = classifiedReadings.get(key);
					const coWitnesses = bucket.witnessIds.filter(id => id !== witnessId);
					const authoredIds = new Set(
						(decisions.authoredReadings ?? []).map(reading => reading.id)
					);
					const matchesAuthored = (reading: ClassifiedReading) =>
						authoredIds.has(reading.id) &&
						reading.isOmission === bucket.isOmission &&
						regularizedAuthoredText(reading.text) ===
							(bucket.normalizedText ?? bucket.text);
					const kept =
						previousCells.get(key) === witnessUnitCells(span, witnessId)
							? stored?.find(reading => reading.id === previousReadingId)
							: undefined;
					let candidates = kept
						? [kept]
						: stored
							? [
									...stored.filter(reading =>
										reading.witnessIds.some(id => coWitnesses.includes(id))
									),
									...viewUnitWithoutOverlaps(key, stored).readings.filter(
										matchesAuthored
									),
								]
							: [];
					if (candidates.length === 0 && coWitnesses.length === 0) {
						candidates = viewUnitWithoutOverlaps(
							key,
							stored ?? oldReadings.filter(reading => !authoredIds.has(reading.id))
						).readings.filter(matchesAuthored);
					}
					let targetId = bucket.id;
					if (candidates.length > 1) {
						decisions.unresolvedAttestations.push({
							witnessId,
							candidateReadingIds: candidates.map(reading => reading.id),
						});
					} else {
						if (
							candidates.length === 1 &&
							decisions.authoredReadings?.some(
								reading => reading.id === candidates[0].id
							)
						) {
							const authored = candidates[0];
							targetId = authored.id;
							const { manualWitnessIds: _, ...reading } = authored;
							classifiedReadings = new Map(classifiedReadings).set(key, [
								...(stored ??
									oldReadings
										.filter(
											reading =>
												!decisions.authoredReadings?.some(
													authored => authored.id === reading.id
												)
										)
										.map(({ manualWitnessIds: _, ...reading }) => reading)),
								{
									...reading,
									witnessIds: [witnessId],
									witnessGroups: bucket.witnessGroups,
								},
							]);
							decisions.authoredReadings = decisions.authoredReadings.filter(
								reading => reading.id !== targetId
							);
							decisions.preserveReadings = true;
						} else if (stored) {
							if (candidates.length === 1) {
								targetId = candidates[0].id;
								classifiedReadings = new Map(classifiedReadings).set(
									key,
									stored.map(reading =>
										reading.id === targetId
											? {
													...reading,
													witnessIds: [...reading.witnessIds, witnessId],
												}
											: reading
									)
								);
							} else {
								targetId = stored.some(reading => reading.id === bucket.id)
									? crypto.randomUUID()
									: bucket.id;
								const reading = {
									...bucket,
									id: targetId,
									witnessIds: [witnessId],
									parentReadingId: null,
									isSubreading: false,
									autoGenerated: false,
									order:
										Math.max(
											-1,
											...stored.map(reading => reading.order),
											...(decisions.authoredReadings ?? []).map(
												reading => reading.order
											)
										) + 1,
								};
								classifiedReadings = new Map(classifiedReadings).set(key, [
									...stored,
									reading,
								]);
							}
						}
						const oldReading = oldReadings.find(reading =>
							reading.witnessIds.includes(witnessId)
						);
						if (
							wasUnconfirmed ||
							!previousById.has(witnessId) ||
							(previousReadingId ?? oldReading?.id) !== targetId
						)
							decisions.unconfirmedWitnessIds.push(witnessId);
					}
				}
				unitDecisions = new Map(unitDecisions).set(key, decisions);
			}
			classifiedReadings = new Map(
				[...classifiedReadings].map(([key, readings]) => [
					key,
					readings.filter(
						reading =>
							reading.witnessIds.length > 0 ||
							reading.id !== previousReadingIds.get(key) ||
							manuallyAttestedReadingIds(key).has(reading.id)
					),
				])
			);
			markPlacedOverlapsUnconfirmed(witnessId, previouslyOverlapped);
		}
	}

	function lettersShift(before: ClassifiedReading[], after: ClassifiedReading[]): boolean {
		const labels = new Map(before.map(reading => [reading.id, reading.label]));
		return after.some(
			reading => labels.has(reading.id) && labels.get(reading.id) !== reading.label
		);
	}

	function manuallyAttestedReadingIds(key: string): Set<string> {
		const testimony = unitDecisions.get(key)?.manualTestimony ?? {};
		return new Set(
			getManualWitnessMembers().flatMap(witness => {
				const entry = testimony[witness.id];
				return entry?.kind === 'reading' ? [entry.readingId] : [];
			})
		);
	}

	function witnessUnitCells(span: VariationUnitSpan, witnessId: string): string {
		return JSON.stringify(
			span.columnIds.map(id => {
				const cell = alignmentColumns
					.find(column => column.id === id)
					?.cells.get(witnessId);
				return [cell?.kind, cell?.text, cell?.alignmentValue];
			})
		);
	}

	function markPlacedOverlapsUnconfirmed(witnessId: string, previouslyOverlapped: Set<string>) {
		for (const span of getVariationUnitSpans()) {
			if (
				previouslyOverlapped.has(span.unitId) ||
				!peekUnitView(span.unitId).overlappedWitnessIds.includes(witnessId)
			)
				continue;
			const next = cloneUnitDecisions(unitDecisions.get(span.unitId));
			next.unconfirmedWitnessIds = [
				...new Set([...(next.unconfirmedWitnessIds ?? []), witnessId]),
			];
			unitDecisions = new Map(unitDecisions).set(span.unitId, next);
		}
	}

	function inheritTwin(
		witnessId: string,
		input: CollationWitnessInput,
		source: CollationWitnessInput
	) {
		const lazyProposals = new Map(
			getVariationUnitSpans()
				.filter(span => !classifiedReadings.has(span.unitId))
				.map(span => [span.unitId, buildReadingsForUnit(span.unitId)])
		);
		alignmentColumns = alignmentColumns.map(column => {
			const sourceCell = column.cells.get(source.id)!;
			const tokens = (input.tokens ?? []).filter((_, index) =>
				source.tokens![index].sourceTokenIds?.some(id =>
					sourceCell.sourceTokenIds.includes(id)
				)
			);
			const cell = alignmentCellFromTokens(tokens);
			if (sourceCell.kind !== 'text') {
				cell.kind = sourceCell.kind;
				cell.isOmission = sourceCell.isOmission;
				cell.isLacuna = sourceCell.isLacuna;
			}
			return { ...column, cells: new Map(column.cells).set(witnessId, cell) };
		});
		for (const [key, before] of lazyProposals) {
			if (lettersShift(before, buildReadingsForUnit(key)))
				classifiedReadings = new Map(classifiedReadings).set(key, before);
		}
		classifiedReadings = new Map(
			[...classifiedReadings].map(([key, readings]) => [
				key,
				readings
					.filter(
						reading =>
							reading.witnessIds.length === 0 ||
							reading.witnessIds.some(id => id !== witnessId) ||
							manuallyAttestedReadingIds(key).has(reading.id)
					)
					.map(reading => ({
						...reading,
						witnessIds: [
							...reading.witnessIds.filter(id => id !== witnessId),
							...(reading.witnessIds.includes(source.id) ? [witnessId] : []),
						],
					})),
			])
		);
		for (const span of getVariationUnitSpans()) {
			const key = span.unitId;
			const decisions = cloneUnitDecisions(unitDecisions.get(key));
			if (classifiedReadings.has(key)) decisions.preserveReadings = true;
			decisions.ambiguousAttestations = decisions.ambiguousAttestations
				?.map(attestation => ({
					...attestation,
					witnessIds: [
						...attestation.witnessIds.filter(id => id !== witnessId),
						...(attestation.witnessIds.includes(source.id) ? [witnessId] : []),
					],
				}))
				.filter(attestation => attestation.witnessIds.length > 0);
			decisions.unresolvedAttestations = decisions.unresolvedAttestations
				?.filter(attestation => attestation.witnessId !== witnessId)
				.flatMap(attestation =>
					attestation.witnessId === source.id
						? [
								attestation,
								{
									witnessId,
									candidateReadingIds: [...attestation.candidateReadingIds],
								},
							]
						: [attestation]
				);
			const sourceView = peekUnitView(span.unitId);
			const testifies =
				sourceView.readings.some(reading => reading.witnessIds.includes(source.id)) ||
				sourceView.ambiguousAttestations.some(attestation =>
					attestation.witnessIds.includes(source.id)
				);
			decisions.unconfirmedWitnessIds = [
				...(decisions.unconfirmedWitnessIds ?? []).filter(id => id !== witnessId),
				...(testifies ? [witnessId] : []),
			];
			unitDecisions = new Map(unitDecisions).set(key, decisions);
		}
	}

	function buildCollationWitnessInputs(options?: {
		forceSourceWitnesses?: boolean;
	}): CollationWitnessInput[] {
		const orderedIds = getOrderedActiveWitnessIds();
		if (
			!options?.forceSourceWitnesses &&
			alignmentColumns.length > 0 &&
			!hasCollapsedAlignmentRegression()
		) {
			return orderedIds.map(witnessId =>
				witnessInputFromAlignment(alignmentColumns, witnessId, ignorePunctuation)
			);
		}
		const inputByWitnessId = new Map(
			getDerivedCollationInput().witnessInputs.map(input => [input.id, input] as const)
		);
		return orderedIds
			.map(witnessId => inputByWitnessId.get(witnessId))
			.filter((input): input is CollationWitnessInput => Boolean(input));
	}

	function applyAlignmentSnapshot(snapshot: AlignmentSnapshot) {
		witnessOrder = [...snapshot.witnessOrder];
		selectedColumnIds = new Set();
		selectedCells = new Set();
		focusedColumn = -1;
		focusedRow = -1;
		alignmentColumns = deserializeAlignmentColumns(snapshot.columns);
	}

	function setAlignmentSnapshot(snapshot: AlignmentSnapshot) {
		const previousColumns = alignmentColumns;
		const previousIds = new Set(previousColumns.map(column => column.id));
		const previousWitnessIds = new Set(
			previousColumns.flatMap(column => [...column.cells.keys()])
		);
		const recognized = recognizeColumns(
			previousColumns,
			deserializeAlignmentColumns(snapshot.columns),
			snapshot.witnessOrder.filter(id => previousWitnessIds.has(id))
		);
		const proposals = new Map(
			[...classifiedReadings.keys()].map(key => [
				key,
				readingsSignature(buildReadingsForUnit(key)),
			])
		);
		applyAlignmentSnapshot(snapshot);
		alignmentColumns = alignmentColumns.map(column => ({
			...column,
			id:
				recognized.get(column.id) ??
				(previousIds.has(column.id) ? crypto.randomUUID() : column.id),
		}));
		declaredUnits = validDeclaredUnits(alignmentColumns, declaredUnits);
		const liveUnitIds = new Set(getVariationUnitSpans().map(span => span.unitId));
		classifiedReadings = new Map(
			[...classifiedReadings].filter(
				([key, readings]) =>
					liveUnitIds.has(key) || readingsSignature(readings) !== proposals.get(key)
			)
		);
		for (const key of classifiedReadings.keys()) {
			if (liveUnitIds.has(key) || unitDecisions.get(key)?.preserveReadings) continue;
			unitDecisions = new Map(unitDecisions).set(key, {
				...cloneUnitDecisions(unitDecisions.get(key)),
				preserveReadings: true,
			});
		}
		lastAlignmentInputSignature = alignmentInputSignature;
		selectedUnitId = normalizeVariationUnitId(selectedUnitId);
		markUnsaved();
	}

	function readingsSignature(readings: ClassifiedReading[]): string {
		return JSON.stringify(
			readings.map(reading => ({
				...reading,
				witnessGroups: reading.witnessGroups.map(group => group.witnessIds),
			}))
		);
	}

	function declareUnit(columnIds: string[]): boolean {
		if (columnIds.length === 0 || new Set(columnIds).size !== columnIds.length) return false;
		const indices = columnIds
			.map(id => alignmentColumns.findIndex(column => column.id === id))
			.sort((a, b) => a - b);
		if (indices[0] < 0 || indices.at(-1)! - indices[0] + 1 !== indices.length) return false;
		const firstColumnId = alignmentColumns[indices[0]].id;
		const lastColumnId = alignmentColumns[indices.at(-1)!].id;
		const current = validDeclaredUnits(alignmentColumns, declaredUnits);
		if (
			current.some(
				unit => unit.firstColumnId === firstColumnId && unit.lastColumnId === lastColumnId
			)
		)
			return true;
		setDeclaredUnitsWithUndo(
			[...current, { firstColumnId, lastColumnId }],
			'Declare variation unit'
		);
		return true;
	}

	function removeDeclaredUnit(unitId: string) {
		if (!getVariationUnitSpans().some(span => span.unitId === unitId)) return;
		const next = declaredUnits.filter(
			unit => variationUnitId(unit.firstColumnId, unit.lastColumnId) !== unitId
		);
		if (next.length !== declaredUnits.length)
			setDeclaredUnitsWithUndo(next, 'Remove unit declaration');
	}

	function setDeclaredUnitsWithUndo(next: DeclaredUnit[], description: string) {
		const previous = declaredUnits;
		declaredUnits = next;
		pushCommand({
			type: 'declare-unit',
			description,
			undo: () => {
				declaredUnits = previous;
			},
			redo: () => {
				declaredUnits = next;
			},
		});
	}

	function mergeColumns(columnIds: string[]) {
		if (columnIds.length < 2) return;
		const next = mergeColumnsIn(alignmentColumns, columnIds, alignmentEditContext());
		setColumnsWithUndo(next, 'merge-columns', `Merge ${columnIds.length} units`);
		selectedColumnIds = new Set();
	}

	function toggleCellSelection(columnId: string, witnessId: string) {
		const key = cellSelectionKey(witnessId, columnId);
		const next = new Set(selectedCells);
		if (next.has(key)) next.delete(key);
		else next.add(key);
		selectedCells = next;
	}

	function selectCellRange(witnessId: string, startColumnId: string, endColumnId: string) {
		const startIdx = alignmentColumns.findIndex(c => c.id === startColumnId);
		const endIdx = alignmentColumns.findIndex(c => c.id === endColumnId);
		if (startIdx < 0 || endIdx < 0) return;
		const [from, to] = startIdx < endIdx ? [startIdx, endIdx] : [endIdx, startIdx];
		const next = new Set(selectedCells);
		for (let i = from; i <= to; i++) {
			next.add(cellSelectionKey(witnessId, alignmentColumns[i].id));
		}
		selectedCells = next;
	}

	function clearCellSelection() {
		selectedCells = new Set();
	}

	function canMergeSelectedCells(): boolean {
		return canMergeCells(alignmentColumns, selectedCells);
	}

	function mergeSelectedCells() {
		const merged = mergeCellsIn(alignmentColumns, selectedCells, rules);
		if (!merged) return;
		setColumnsWithUndo(
			merged.columns,
			'merge-cells',
			`Merge ${merged.count} adjacent cells for ${merged.witnessId}`
		);
		selectedCells = new Set();
	}

	function splitColumn(columnId: string) {
		const next = splitColumnIn(alignmentColumns, columnId, alignmentEditContext());
		if (next) setColumnsWithUndo(next, 'split-column', 'Split alignment unit');
	}

	function canSplitColumn(columnId: string): boolean {
		return canSplitAlignmentColumn(alignmentColumns, columnId);
	}

	function getDisplayedColumnSlots(
		columns: AlignmentColumn[] = alignmentColumns
	): DisplayedColumnSlot[] {
		return buildDisplayedColumnSlots(columns, getBaseWitnessId());
	}

	function canShiftToken(
		columnId: string,
		witnessId: string,
		direction: 'left' | 'right'
	): boolean {
		return canShiftAlignmentToken(
			alignmentColumns,
			columnId,
			witnessId,
			direction,
			alignmentEditContext()
		);
	}

	function shiftToken(columnId: string, witnessId: string, direction: 'left' | 'right') {
		const next = shiftTokenIn(
			alignmentColumns,
			columnId,
			witnessId,
			direction,
			alignmentEditContext()
		);
		if (next) setColumnsWithUndo(next, 'shift-token', `Shift token ${direction}`);
	}

	function toggleColumnSelection(columnId: string) {
		const next = new Set(selectedColumnIds);
		if (next.has(columnId)) {
			next.delete(columnId);
		} else {
			next.add(columnId);
		}
		selectedColumnIds = next;
	}

	function clearColumnSelection() {
		selectedColumnIds = new Set();
	}

	function getBaseWitnessId(): string | null {
		const active = witnesses.filter(w => !w.isExcluded);
		if (active.length === 0) return null;
		return active.find(w => w.isBaseText)?.witnessId ?? active[0].witnessId;
	}

	/** Designated base text; never falls back. */
	function getBaseTextWitnessId(): string | null {
		return baseTextWitnessId;
	}

	function getOrderedActiveWitnessIds(): string[] {
		return orderedActiveWitnessIds;
	}

	function orderActiveWitnessIds(): string[] {
		const activeIds = new Set(witnesses.filter(w => !w.isExcluded).map(w => w.witnessId));
		const baseId = getBaseWitnessId();
		const ordered: string[] = [];

		if (baseId && activeIds.has(baseId)) {
			ordered.push(baseId);
			activeIds.delete(baseId);
		}

		for (const id of witnessOrder) {
			if (activeIds.has(id)) {
				ordered.push(id);
				activeIds.delete(id);
			}
		}

		for (const witness of witnesses) {
			if (activeIds.has(witness.witnessId)) {
				ordered.push(witness.witnessId);
				activeIds.delete(witness.witnessId);
			}
		}

		return ordered;
	}

	function getWitnessTokensFromAlignment(witnessId: string): string[] {
		const tokens: string[] = [];
		for (const col of alignmentColumns) {
			const cell = col.cells.get(witnessId);
			if (!cell || cell.isOmission || !cell.text) continue;
			const text = cell.text.trim();
			if (text.length > 0) tokens.push(text);
		}
		return tokens;
	}

	function getVariationUnitSpans() {
		return variationUnitSpans;
	}

	function getSegmentSequence(): Segment[] {
		return buildSegmentSequence({
			columns: alignmentColumns,
			spans: getVariationUnitSpans(),
			baseWitnessId: getBaseWitnessId(),
		});
	}

	function getVariationUnitSpan(unitId: string): VariationUnitSpan | null {
		if (variationUnitSpans.length > 0) return spanByUnitId.get(unitId) ?? null;
		const index = alignmentColumns.findIndex(column => variationUnitId(column.id) === unitId);
		if (index < 0) return null;
		return {
			unitId,
			startIndex: index,
			endIndex: index,
			columnIds: [alignmentColumns[index].id],
		};
	}

	function normalizeVariationUnitId(unitId: string | null): string | null {
		const spans = getVariationUnitSpans();
		if (unitId && spans.some(span => span.unitId === unitId)) return unitId;
		const columnIndex = alignmentColumns.findIndex(
			column => variationUnitId(column.id) === unitId
		);
		if (columnIndex < 0) return spans[0]?.unitId ?? null;
		return (
			spans.reduce<VariationUnitSpan | null>((nearest, span) => {
				const distance = (candidate: VariationUnitSpan) =>
					Math.max(
						candidate.startIndex - columnIndex,
						columnIndex - candidate.endIndex,
						0
					);
				return !nearest || distance(span) < distance(nearest) ? span : nearest;
			}, null)?.unitId ?? null
		);
	}

	function getColumnsForUnit(unitId: string): AlignmentColumn[] {
		const span = getVariationUnitSpan(unitId);
		if (!span) return [];
		return alignmentColumns.slice(span.startIndex, span.endIndex + 1);
	}

	function getCellsForUnit(unitId: string, witnessId: string): AlignmentCell[] {
		return getColumnsForUnit(unitId)
			.map(column => column.cells.get(witnessId))
			.filter((cell): cell is AlignmentCell => Boolean(cell));
	}

	function getReadingUnitKey(unitId: string): string | null {
		return getVariationUnitSpan(unitId)?.unitId ?? null;
	}

	function joinCellsText(cells: AlignmentCell[], mode: 'original' | 'normalized'): string | null {
		const value = joinTokenTexts(
			cells.map(cell => ({
				text: mode === 'normalized' ? (cell.regularizedText ?? cell.text) : cell.text,
				originalSegments: cell.originalSegments,
				isPunctuation:
					mode === 'normalized'
						? false
						: isPunctuationToken({
								text: cell.text ?? '',
								originalSegments: cell.originalSegments,
							}),
			}))
		);
		return value.length > 0 ? value : null;
	}

	function getBaseTextForVariationUnit(unitId: string): string {
		const baseWitnessId = getBaseWitnessId();
		if (!baseWitnessId) return '';
		return joinCellsText(getCellsForUnit(unitId, baseWitnessId), 'original') ?? '';
	}

	function getSourceWitnessIdsForColumns(columns: AlignmentColumn[]): string[] {
		const ordered = getOrderedActiveWitnessIds();
		if (ordered.length > 0) return ordered;
		const seen = new Set<string>();
		const collected: string[] = [];
		for (const column of columns) {
			for (const witnessId of column.cells.keys()) {
				if (seen.has(witnessId)) continue;
				seen.add(witnessId);
				collected.push(witnessId);
			}
		}
		return collected;
	}

	function buildProposalForUnit(unitId: string): ReadingProposal | null {
		const span = getVariationUnitSpan(unitId);
		if (!span) return null;
		const columns = alignmentColumns.slice(span.startIndex, span.endIndex + 1);
		return memoByDeps(
			proposalCache,
			span.unitId,
			[
				orderedActiveWitnessIds,
				baseTextWitnessId,
				rules,
				lowercase,
				ignoreTokenWhitespace,
				ignorePunctuation,
				suppliedTextMode,
				segmentation,
				...columns,
			],
			() =>
				buildReadingProposal({
					columns,
					spanColumnIds: span.columnIds,
					sourceWitnessIds: getSourceWitnessIdsForColumns(columns),
					baseWitnessId: baseTextWitnessId,
				})
		);
	}

	function buildReadingsForUnit(unitId: string): ClassifiedReading[] {
		return buildProposalForUnit(unitId)?.readings ?? [];
	}

	function getNonAttestationForUnit(unitId: string): NonAttestation {
		const key = getReadingUnitKey(unitId) ?? '';
		const proposal = buildProposalForUnit(unitId);
		const view = peekUnitView(unitId);
		return memoByDeps(nonAttestationCache, key, [proposal, view], () => {
			const nonAttestation = proposal?.nonAttestation ?? {
				witnessIds: [],
				untranscribedWitnessIds: [],
			};
			const overlaps = new Set(Object.keys(view.overlapTargets));
			return {
				witnessIds: [
					...nonAttestation.witnessIds.filter(id => !overlaps.has(id)),
					...view.nonAttestingManualWitnessIds,
				],
				untranscribedWitnessIds: nonAttestation.untranscribedWitnessIds.filter(
					id => !overlaps.has(id)
				),
			};
		});
	}

	const EMPTY_UNIT_VIEW: UnitView = {
		readings: [],
		overlappedWitnessIds: [],
		unresolvedOverlapWitnessIds: [],
		overlapTargets: {},
		uncitedManualWitnessIds: [],
		nonAttestingManualWitnessIds: [],
		unrecordedManualWitnessIds: [],
		ambiguousAttestations: [],
		unconfirmedWitnessIds: [],
		unresolvedAttestations: [],
		orphanedDecisions: [],
		lemmaReadingId: null,
		baseTextReadingId: null,
		needsLemmaDecision: false,
	};

	function viewUnitWithoutOverlaps(key: string, proposal: ClassifiedReading[]): UnitView {
		return applyDecisions(proposal, unitDecisions.get(key) ?? {}, decisionContext);
	}

	function storedOrProposedReadings(key: string): ClassifiedReading[] {
		return classifiedReadings.get(key) ?? buildReadingsForUnit(key);
	}

	function cachedViewWithoutOverlaps(key: string): UnitView {
		const decisions = unitDecisions.get(key);
		const readings = storedOrProposedReadings(key);
		return memoByDeps(baseViewCache, key, [decisions, readings, decisionContext], () =>
			viewUnitWithoutOverlaps(key, readings)
		);
	}

	function spanningSources() {
		return spanningSourceSpans.map(span => ({
			span,
			decisions: unitDecisions.get(span.unitId) ?? {},
			view: cachedViewWithoutOverlaps(span.unitId),
		}));
	}

	function viewUnit(key: string, proposal: ClassifiedReading[]): UnitView {
		const view = viewUnitWithoutOverlaps(key, proposal);
		const span = getVariationUnitSpan(key);
		if (!span) return view;
		return applyOverlapDecisions(view, unitDecisions.get(key) ?? {}, span, spanningSources());
	}

	/** Recomputes only when the unit's decisions, readings, span or an overlapping source changes. */
	function cachedUnitView(key: string): UnitView {
		const view = cachedViewWithoutOverlaps(key);
		const span = getVariationUnitSpan(key);
		if (!span) return view;
		const sources = spanningSources();
		return memoByDeps(
			unitViewCache,
			key,
			[
				view,
				span.startIndex,
				span.endIndex,
				...sources.flatMap(source => [
					source.span.unitId,
					source.span.startIndex,
					source.span.endIndex,
					source.decisions,
					source.view,
				]),
			],
			() => applyOverlapDecisions(view, unitDecisions.get(key) ?? {}, span, sources)
		);
	}

	function canMarkSpanning(unitId: string): boolean {
		const span = getVariationUnitSpan(unitId);
		return Boolean(
			span &&
			getVariationUnitSpans().some(
				other =>
					other.unitId !== unitId &&
					other.startIndex <= span.endIndex &&
					other.endIndex >= span.startIndex &&
					!(other.startIndex <= span.startIndex && other.endIndex >= span.endIndex)
			)
		);
	}

	function setReadingSpanning(unitId: string, readingId: string, spanning: boolean): boolean {
		if (
			!getVariationUnitSpan(unitId) ||
			!peekReadingsForUnit(unitId).some(reading => reading.id === readingId)
		)
			return false;
		if (spanning && !canMarkSpanning(unitId)) return false;
		const next = cloneUnitDecisions(unitDecisions.get(unitId));
		next.spanningReadingIds = [
			...new Set([
				...(next.spanningReadingIds ?? []).filter(id => id !== readingId),
				...(spanning ? [readingId] : []),
			]),
		];
		commitUnitDecisions(unitId, next, {
			type: 'set-spanning-reading',
			description: spanning ? 'Mark spanning reading' : 'Unmark spanning reading',
		});
		return true;
	}

	function resolveOverlap(
		unitId: string,
		witnessId: string,
		resolution: OverlapResolution
	): boolean {
		const view = peekUnitView(unitId);
		if (
			!view.overlapTargets[witnessId]?.length ||
			(resolution.kind === 'reading' &&
				!view.readings.some(reading => reading.id === resolution.readingId))
		)
			return false;
		const next = cloneUnitDecisions(unitDecisions.get(unitId));
		next.overlapResolutions = { ...next.overlapResolutions, [witnessId]: resolution };
		commitUnitDecisions(unitId, next, {
			type: 'resolve-overlap',
			description: 'Resolve overlapping testimony',
		});
		return true;
	}

	function ensureReadingsForUnit(unitId: string): ClassifiedReading[] {
		primeReadingsForUnit(unitId);
		return peekReadingsForUnit(unitId);
	}

	function peekUnitView(unitId: string): UnitView {
		const key = getReadingUnitKey(unitId);
		if (!key) return EMPTY_UNIT_VIEW;
		return cachedUnitView(key);
	}

	function peekReadingsForUnit(unitId: string): ClassifiedReading[] {
		return peekUnitView(unitId).readings;
	}

	function getOrphanedDecisionsForUnit(unitId: string): OrphanedDecision[] {
		const arcOrphans: OrphanedDecision[] = getLocalStemma(unitId).orphanedArcs.map(orphan => ({
			kind: 'sourceArc',
			readingId: orphan.arc.posteriorReadingId,
			priorReadingId: orphan.arc.priorReadingId,
			missingReadingIds: orphan.missingReadingIds,
		}));
		return [...peekUnitView(unitId).orphanedDecisions, ...arcOrphans];
	}

	function getOrphanedUnitDecisions() {
		const liveUnitIds = new Set(getVariationUnitSpans().map(span => span.unitId));
		return findOrphanedUnitDecisions(unitDecisions, liveUnitIds, readingArcs);
	}

	function getReadingFamiliesForUnit(unitId: string): ReadingFamilyView[] {
		// Already lemma-first; re-sorting would discard the lemma.
		const readings = peekReadingsForUnit(unitId);
		let families = familiesByReadings.get(readings);
		if (!families) {
			families = readingFamilies(readings);
			familiesByReadings.set(readings, families);
		}
		return families;
	}

	function readingFamilies(readings: ClassifiedReading[]): ReadingFamilyView[] {
		const mainReadingIdOf = makeMainReadingIdOf(readings);
		const primaries = readings.filter(reading => reading.parentReadingId === null);
		return primaries.map(parent => {
			const children = readings.filter(
				reading =>
					reading.parentReadingId !== null && mainReadingIdOf(reading.id) === parent.id
			);
			return {
				id: parent.id,
				familyKey: getReadingFamilyKey(parent),
				parent,
				children,
				members: [parent, ...children],
			};
		});
	}

	function getDisplayedWitnessIdsForReading(
		unitId: string,
		readingId: string,
		displayMode: AlignmentDisplayMode
	): string[] {
		const readings = peekReadingsForUnit(unitId);
		const reading = readings.find(entry => entry.id === readingId);
		if (!reading) return [];
		if (displayMode !== 'regularized' || reading.parentReadingId !== null) {
			return [...reading.witnessIds, ...(reading.manualWitnessIds ?? [])];
		}

		const family = getReadingFamiliesForUnit(unitId).find(
			entry => entry.parent.id === readingId
		);
		if (!family) return [...reading.witnessIds, ...(reading.manualWitnessIds ?? [])];

		const witnessIds: string[] = [];
		const seen = new Set<string>();
		for (const member of family.members) {
			for (const witnessId of [...member.witnessIds, ...(member.manualWitnessIds ?? [])]) {
				if (seen.has(witnessId)) continue;
				seen.add(witnessId);
				witnessIds.push(witnessId);
			}
		}
		return witnessIds;
	}

	function getReadingDisplayValuesForUnit(unitId: string): Map<string, ReadingDisplayValue> {
		const span = getVariationUnitSpan(unitId);
		if (!span) return new Map();
		const columns = getColumnsForUnit(span.unitId);
		const sourceWitnessIds = getSourceWitnessIdsForColumns(columns);
		const groups = buildReadingFamilyGroups({
			entries: sourceWitnessIds.map(witnessId => ({
				witnessId,
				cells: columns.map(column => column.cells.get(witnessId)),
			})),
			baseWitnessId: getBaseTextWitnessId(),
			columnId: span.columnIds.join('+'),
		});
		const displayValues = new Map<string, ReadingDisplayValue>();
		for (const group of groups) {
			for (const member of [group.parent, ...group.children]) {
				displayValues.set(member.id, {
					sourceOriginalText: member.originalText,
					sourceNormalizedText: member.normalizedText,
					originalDisplayText: readingText(member),
					regularizedDisplayText:
						member.isOmission || member.isLacuna
							? readingText(member)
							: (member.normalizedText ?? readingText(member)),
				});
			}
		}
		return displayValues;
	}

	function getReadingsForUnit(unitId: string): ClassifiedReading[] {
		return ensureReadingsForUnit(unitId);
	}

	function primeReadingsForUnit(unitId: string): void {
		const key = getReadingUnitKey(unitId);
		if (!key || classifiedReadings.has(key)) return;
		// Stores in place without notifying: views already show this proposal and only saves read it.
		classifiedReadings.set(key, buildReadingsForUnit(key));
	}

	function setReadingsForUnit(unitId: string, readings: ClassifiedReading[]) {
		const key = getReadingUnitKey(unitId);
		if (!key) return;
		const stored = classifiedReadings.get(key) ?? [];
		const proposalById = new Map(stored.map(reading => [reading.id, reading] as const));
		// Restore overlayable fields from proposal, or decided values survive undo.
		const decisions = cloneUnitDecisions(unitDecisions.get(key));
		if (decisions.authoredReadings) {
			decisions.authoredReadings = decisions.authoredReadings.flatMap(authored => {
				const edited = readings.find(reading => reading.id === authored.id);
				return edited && edited.witnessIds.length === 0
					? [
							{
								...authored,
								text: edited.text,
								isOmission: edited.isOmission,
								order: edited.order,
							},
						]
					: [];
			});
			unitDecisions = new Map(unitDecisions).set(key, decisions);
		}
		const attachments = decisions.subreadingOf ?? {};
		const readingTypes = decisions.readingType ?? {};
		const certainties = decisions.certainty ?? {};
		const storedView = viewUnit(key, stored);
		const overlapWitnessIds = new Set(Object.keys(storedView.overlapTargets));
		const ambiguousWitnessIds = new Set([
			...storedView.ambiguousAttestations.flatMap(attestation => attestation.witnessIds),
			...overlapWitnessIds,
		]);
		const visibleIds = new Set(storedView.readings.map(reading => reading.id));
		const editedIds = new Set(readings.map(reading => reading.id));
		const hiddenReadings = stored.filter(
			reading => !visibleIds.has(reading.id) && !editedIds.has(reading.id)
		);
		const authoredIds = new Set((decisions.authoredReadings ?? []).map(reading => reading.id));
		const proposal = [...readings, ...hiddenReadings]
			.filter(reading => !authoredIds.has(reading.id))
			.map(({ manualWitnessIds: _, ...projected }) => {
				const reading = {
					...projected,
					witnessIds: projected.witnessIds.filter(id => !overlapWitnessIds.has(id)),
				};
				const existing = proposalById.get(reading.id);
				if (!existing) return reading;
				const ambiguous = existing.witnessIds.filter(
					witnessId =>
						ambiguousWitnessIds.has(witnessId) &&
						!reading.witnessIds.includes(witnessId)
				);
				let restored =
					ambiguous.length > 0
						? { ...reading, witnessIds: [...reading.witnessIds, ...ambiguous] }
						: reading;
				if (Object.hasOwn(attachments, reading.id)) {
					restored = {
						...restored,
						parentReadingId: existing.parentReadingId,
						isSubreading: existing.isSubreading,
						autoGenerated: existing.autoGenerated,
					};
				}
				if (Object.hasOwn(readingTypes, reading.id)) {
					restored = { ...restored, readingType: existing.readingType };
				}
				if (Object.hasOwn(certainties, reading.id)) {
					restored = { ...restored, certainty: existing.certainty };
				}
				return restored;
			});
		classifiedReadings = new Map(classifiedReadings).set(
			key,
			relabelReadings(
				[...proposal, ...readings.filter(reading => authoredIds.has(reading.id))],
				getBaseTextWitnessId()
			).filter(reading => !authoredIds.has(reading.id))
		);
		markUnsaved();
	}

	function restoreUnitState(
		key: string,
		readings: ClassifiedReading[] | undefined,
		decisions: UnitDecisions | undefined
	) {
		const nextReadings = new Map(classifiedReadings);
		if (readings) nextReadings.set(key, readings);
		else nextReadings.delete(key);
		classifiedReadings = nextReadings;
		const nextDecisions = new Map(unitDecisions);
		if (decisions) nextDecisions.set(key, decisions);
		else nextDecisions.delete(key);
		unitDecisions = nextDecisions;
	}

	/** One gesture, one unit, one undo entry; merge carries its attachment. */
	function commitReadingsForUnit(
		unitId: string,
		readings: ClassifiedReading[],
		command: { type: string; description: string },
		decisions?: UnitDecisions
	) {
		const key = getReadingUnitKey(unitId);
		if (!key) return;
		const previousReadings = classifiedReadings.get(key);
		const previousDecisions = unitDecisions.get(key);
		if (decisions) unitDecisions = new Map(unitDecisions).set(key, decisions);
		setReadingsForUnit(unitId, readings);
		const updatedReadings = classifiedReadings.get(key);
		const updatedDecisions = unitDecisions.get(key);
		pushCommand({
			...command,
			undo: () => restoreUnitState(key, previousReadings, previousDecisions),
			redo: () => restoreUnitState(key, updatedReadings, updatedDecisions),
		});
	}

	function confirmUnitAttestations(unitId: string): void {
		const key = getReadingUnitKey(unitId);
		if (!key || !unitDecisions.get(key)?.unconfirmedWitnessIds?.length) return;
		const next = cloneUnitDecisions(unitDecisions.get(key));
		delete next.unconfirmedWitnessIds;
		commitUnitDecisions(unitId, next, {
			type: 'confirm-unit-attestations',
			description: 'Confirm attestations at a unit',
		});
	}

	function confirmAllUnitAttestations(): number {
		const previous = new Map(unitDecisions);
		const updated = new Map(unitDecisions);
		let confirmed = 0;
		for (const span of variationUnitSpans) {
			const existing = updated.get(span.unitId);
			if (!existing?.unconfirmedWitnessIds?.length) continue;
			const next = cloneUnitDecisions(existing);
			delete next.unconfirmedWitnessIds;
			if (Object.keys(next).length === 0) updated.delete(span.unitId);
			else updated.set(span.unitId, next);
			confirmed++;
		}
		if (confirmed === 0) return 0;
		unitDecisions = updated;
		pushCommand({
			type: 'confirm-all-unit-attestations',
			description: 'Confirm all unconfirmed attestations in verse',
			undo: () => {
				unitDecisions = new Map(previous);
			},
			redo: () => {
				unitDecisions = new Map(updated);
			},
		});
		return confirmed;
	}

	function resolveAttestation(
		unitId: string,
		witnessId: string,
		readingId: string
	): { ok: true } | { ok: false; error: 'attestation-not-found' | 'reading-not-found' } {
		const key = getReadingUnitKey(unitId);
		const decisions = key ? unitDecisions.get(key) : undefined;
		if (
			!key ||
			!decisions?.unresolvedAttestations?.some(entry => entry.witnessId === witnessId)
		) {
			return { ok: false, error: 'attestation-not-found' };
		}
		if (!peekReadingsForUnit(unitId).some(reading => reading.id === readingId)) {
			return { ok: false, error: 'reading-not-found' };
		}
		const readings = peekReadingsForUnit(unitId);
		const updated = readings.map(reading => ({
			...reading,
			witnessIds:
				reading.id === readingId
					? [...reading.witnessIds.filter(id => id !== witnessId), witnessId]
					: reading.witnessIds.filter(id => id !== witnessId),
		}));
		const next = cloneUnitDecisions(decisions);
		next.unresolvedAttestations = next.unresolvedAttestations!.filter(
			entry => entry.witnessId !== witnessId
		);
		if (next.unresolvedAttestations.length === 0) delete next.unresolvedAttestations;
		commitReadingsForUnit(
			unitId,
			updated,
			{
				type: 'resolve-attestation',
				description: 'Resolve witness attestation',
			},
			next
		);
		return { ok: true };
	}

	function moveWitnessesToReading(
		unitId: string,
		witnessIds: string[],
		targetReadingId: string
	): MoveWitnessesResult {
		const edit = moveWitnesses(ensureReadingsForUnit(unitId), witnessIds, targetReadingId);
		if (!edit.ok) return edit;
		if (edit.moving.length > 0) {
			commitReadingsForUnit(unitId, edit.readings, {
				type: 'move-witnesses-to-reading',
				description: `Move ${countLabel(edit.moving.length, 'witness')} to a reading`,
			});
		}
		return { ok: true, moved: edit.moving.length, movedWitnessIds: edit.moving };
	}

	function splitWitnessesIntoNewReading(
		unitId: string,
		witnessIds: string[],
		options?: { subreadingOf?: string }
	): SplitWitnessesResult {
		const edit = splitWitnesses(
			ensureReadingsForUnit(unitId),
			witnessIds,
			options?.subreadingOf ?? null
		);
		if (!edit.ok) return edit;
		commitReadingsForUnit(unitId, edit.readings, {
			type: 'split-witnesses-into-reading',
			description: `Split ${countLabel(edit.selected.length, 'witness')} into a new reading`,
		});
		return { ok: true, readingId: edit.readingId };
	}

	function mergeReadings(
		unitId: string,
		sourceReadingIds: string[],
		targetReadingId: string
	): MergeReadingsResult {
		const key = getReadingUnitKey(unitId);
		if (!key) return { ok: false, error: 'reading-not-found' };
		const edit = mergeReadingsInto(
			ensureReadingsForUnit(unitId),
			sourceReadingIds,
			targetReadingId
		);
		if (!edit.ok) return edit;
		commitReadingsForUnit(
			unitId,
			edit.readings,
			{
				type: 'merge-readings',
				description: `Merge ${edit.sourceIds.size + 1} readings`,
			},
			redirectSubreadingAttachments(unitDecisions.get(key), edit.sourceIds, targetReadingId)
		);
		return { ok: true };
	}

	function setReadingParent(
		unitId: string,
		readingId: string,
		parentReadingId: string | null,
		readingType?: ReadingTypeId
	): { ok: true } | { ok: false; error: 'reading-not-found' | 'self-attachment' | 'cycle' } {
		const key = getReadingUnitKey(unitId);
		if (!key) return { ok: false, error: 'reading-not-found' };
		const error = parentAttachmentError(
			ensureReadingsForUnit(unitId),
			readingId,
			parentReadingId
		);
		if (error) return { ok: false, error };

		const previous = new Map(unitDecisions);
		const next = cloneUnitDecisions(previous.get(key));
		next.subreadingOf = { ...next.subreadingOf, [readingId]: parentReadingId };
		if (readingType) next.readingType = { ...next.readingType, [readingId]: readingType };
		const updated = new Map(previous).set(key, next);
		unitDecisions = updated;
		pushCommand({
			type: 'set-subreading-attachment',
			description: parentReadingId ? 'Attach subreading' : 'Detach subreading',
			undo: () => {
				unitDecisions = new Map(previous);
			},
			redo: () => {
				unitDecisions = new Map(updated);
			},
		});
		return { ok: true };
	}

	type AmbiguousAttestationResult =
		| { ok: true; attestationId: string }
		| { ok: false; error: AmbiguousAttestationError | 'unit-not-found' };

	function recordAmbiguousAttestation(
		unitId: string,
		witnessIds: string[],
		targetReadingIds: string[]
	): AmbiguousAttestationResult {
		const key = getReadingUnitKey(unitId);
		if (!key) return { ok: false, error: 'unit-not-found' };
		ensureReadingsForUnit(unitId);
		const previous = new Map(unitDecisions);
		const edit = withAmbiguousAttestation(
			classifiedReadings.get(key) ?? [],
			previous.get(key) ?? {},
			{ witnessIds, targetReadingIds }
		);
		if (!edit.ok) return edit;
		const updated = new Map(previous).set(key, edit.decisions);
		unitDecisions = updated;
		pushCommand({
			type: 'record-ambiguous-attestation',
			description: 'Record ambiguous attestation',
			undo: () => {
				unitDecisions = new Map(previous);
			},
			redo: () => {
				unitDecisions = new Map(updated);
			},
		});
		return { ok: true, attestationId: edit.attestationId };
	}

	function removeAmbiguousAttestation(
		unitId: string,
		attestationId: string
	): { ok: true } | { ok: false; error: 'attestation-not-found' } {
		const key = getReadingUnitKey(unitId);
		const attestations = key ? (unitDecisions.get(key)?.ambiguousAttestations ?? []) : [];
		if (!key || !attestations.some(attestation => attestation.id === attestationId)) {
			return { ok: false, error: 'attestation-not-found' };
		}
		const previous = new Map(unitDecisions);
		const next = cloneUnitDecisions(previous.get(key));
		const remaining = attestations.filter(attestation => attestation.id !== attestationId);
		if (remaining.length > 0) next.ambiguousAttestations = remaining;
		else delete next.ambiguousAttestations;
		const updated = new Map(previous).set(key, next);
		unitDecisions = updated;
		pushCommand({
			type: 'remove-ambiguous-attestation',
			description: 'Remove ambiguous attestation',
			undo: () => {
				unitDecisions = new Map(previous);
			},
			redo: () => {
				unitDecisions = new Map(updated);
			},
		});
		return { ok: true };
	}

	function getLemmaReadingId(unitId: string): string | null {
		return peekUnitView(unitId).lemmaReadingId;
	}

	function unitNeedsLemmaDecision(unitId: string): boolean {
		return peekUnitView(unitId).needsLemmaDecision;
	}

	/** Labelling only; null restores the base-text lemma, stemma untouched. */
	function setLemmaReading(
		unitId: string,
		readingId: string | null
	): { ok: true } | { ok: false; error: 'reading-not-found' | 'not-a-main-reading' } {
		const key = getReadingUnitKey(unitId);
		if (!key) return { ok: false, error: 'reading-not-found' };
		const readings = ensureReadingsForUnit(unitId);
		if (readingId !== null) {
			const target = readings.find(reading => reading.id === readingId);
			if (!target) return { ok: false, error: 'reading-not-found' };
			if (target.parentReadingId !== null) return { ok: false, error: 'not-a-main-reading' };
		}

		const previous = new Map(unitDecisions);
		const next = cloneUnitDecisions(previous.get(key));
		if ((next.lemmaReadingId ?? null) === readingId) return { ok: true };
		next.lemmaReadingId = readingId;
		const updated = new Map(previous).set(key, next);
		unitDecisions = updated;
		pushCommand({
			type: 'set-lemma-reading',
			description: readingId ? 'Establish lemma reading' : 'Clear lemma reading',
			undo: () => {
				unitDecisions = new Map(previous);
			},
			redo: () => {
				unitDecisions = new Map(updated);
			},
		});
		return { ok: true };
	}

	function forEachUnitView<T>(map: (view: UnitView, span: VariationUnitSpan) => T | null): T[] {
		const results: T[] = [];
		for (const span of getVariationUnitSpans()) {
			const mapped = map(peekUnitView(span.unitId), span);
			if (mapped !== null) results.push(mapped);
		}
		return results;
	}

	function getUnitsNeedingLemmaDecision(): { unitId: string }[] {
		return forEachUnitView((view, span) =>
			view.needsLemmaDecision ? { unitId: span.unitId } : null
		);
	}

	function getLemmaDivergence(): {
		unitId: string;
		lemmaReadingId: string;
		baseTextReadingId: string;
	}[] {
		return forEachUnitView((view, span) =>
			view.lemmaReadingId &&
			view.baseTextReadingId &&
			view.lemmaReadingId !== view.baseTextReadingId
				? {
						unitId: span.unitId,
						lemmaReadingId: view.lemmaReadingId,
						baseTextReadingId: view.baseTextReadingId,
					}
				: null
		);
	}

	function promoteReadingAsFamilyParent(unitId: string, readingId: string) {
		const updated = promoteFamilyParent(ensureReadingsForUnit(unitId), readingId);
		if (!updated) return;
		commitReadingsForUnit(unitId, updated, {
			type: 'promote-reading-as-family-parent',
			description: 'Promote reading to main reading',
		});
	}

	function updateReadingText(unitId: string, readingId: string, text: string) {
		commitReadingsForUnit(
			unitId,
			withReadingText(ensureReadingsForUnit(unitId), readingId, text),
			{ type: 'update-reading-text', description: 'Edit reading text' }
		);
	}

	function updateReadingTextForDisplayMode(
		unitId: string,
		readingId: string,
		text: string,
		displayMode: AlignmentDisplayMode
	) {
		if (displayMode === 'original') {
			updateReadingText(unitId, readingId, text);
			return;
		}
		commitReadingsForUnit(
			unitId,
			withNormalizedReadingText(ensureReadingsForUnit(unitId), readingId, text),
			{ type: 'update-reading-text', description: 'Edit reading text' }
		);
	}

	/** Judgement only, never touches text; null means "no type". */
	function setReadingType(
		unitId: string,
		readingId: string,
		readingType: ReadingTypeId | null
	): { ok: true } | { ok: false; error: 'reading-not-found' } {
		return recordReadingDecision(unitId, readingId, 'readingType', readingType, {
			type: 'set-reading-type',
			description: readingType ? 'Set reading type' : 'Clear reading type',
		});
	}

	function setReadingCertainty(
		unitId: string,
		readingId: string,
		certainty: Certainty | null
	): { ok: true } | { ok: false; error: 'reading-not-found' } {
		return recordReadingDecision(unitId, readingId, 'certainty', certainty, {
			type: 'set-reading-certainty',
			description: certainty === null ? 'Clear reading certainty' : 'Set reading certainty',
		});
	}

	function recordReadingDecision<Field extends 'readingType' | 'certainty' | 'readingTags'>(
		unitId: string,
		readingId: string,
		field: Field,
		value: NonNullable<UnitDecisions[Field]>[string],
		command: { type: string; description: string }
	): { ok: true } | { ok: false; error: 'reading-not-found' } {
		const key = getReadingUnitKey(unitId);
		if (!key) return { ok: false, error: 'reading-not-found' };
		const readings = ensureReadingsForUnit(unitId);
		if (!readings.some(reading => reading.id === readingId)) {
			return { ok: false, error: 'reading-not-found' };
		}

		const previous = new Map(unitDecisions);
		const next = cloneUnitDecisions(previous.get(key));
		next[field] = { ...next[field], [readingId]: value };
		const updated = new Map(previous).set(key, next);
		unitDecisions = updated;
		pushCommand({
			...command,
			undo: () => {
				unitDecisions = new Map(previous);
			},
			redo: () => {
				unitDecisions = new Map(updated);
			},
		});
		return { ok: true };
	}

	function getReadingTypeVocabulary(): ReadingTypeDefinition[] {
		return readingTypeVocabulary;
	}

	function getManualWitnessMembers() {
		return manualMembers;
	}

	function getManualWitnessOverride(id: string): ManualWitnessOverride {
		return (
			manualWitnessOverrides.find(entry => entry.manualWitnessId === id) ?? {
				manualWitnessId: id,
				treatment: 'inherit',
				isExcluded: false,
			}
		);
	}

	function admitsManualWitness(id: string, overrides: ManualWitnessOverride[]): boolean {
		const witness = projectManualWitnesses.find(entry => entry.id === id);
		if (!witness || !witnesses.some(entry => entry.siglum === witness.siglum)) return true;
		const isMember = (candidate: ManualWitnessOverride[]) =>
			manualWitnessMembers([witness], candidate, unitDecisions.values()).length > 0;
		return !isMember(overrides) || isMember(manualWitnessOverrides);
	}

	function updateManualWitness(
		id: string,
		updates: Partial<Pick<ManualWitnessOverride, 'treatment' | 'isExcluded'>>
	) {
		const previous = manualWitnessOverrides;
		const next = [
			...previous.filter(entry => entry.manualWitnessId !== id),
			{ ...getManualWitnessOverride(id), ...updates },
		];
		if (!admitsManualWitness(id, next))
			return {
				ok: false as const,
				error: 'This siglum belongs to a transcribed witness in this collation. CBGM joins witnesses by siglum, so the manual witness stays out.',
			};
		manualWitnessOverrides = next;
		pushCommand({
			type: 'update-manual-witness',
			description: 'Update manual witness membership',
			undo: () => {
				if (admitsManualWitness(id, previous)) manualWitnessOverrides = previous;
			},
			redo: () => {
				if (admitsManualWitness(id, next)) manualWitnessOverrides = next;
			},
		});
		markUnsaved();
		return { ok: true as const };
	}

	function setManualWitnessTestimony(
		unitId: string,
		id: string,
		kind: 'uncited' | 'nonAttestation'
	) {
		const key = getReadingUnitKey(unitId);
		if (!key || !getManualWitnessMembers().some(witness => witness.id === id)) return;
		const next = cloneUnitDecisions(unitDecisions.get(key));
		const previous = next.manualTestimony?.[id];
		next.manualTestimony = { ...next.manualTestimony, [id]: { kind } };
		removeAmbiguousWitness(next, id);
		if (previous?.kind === 'reading') removeUnattestedAuthoredReading(next, previous.readingId);
		commitUnitDecisions(unitId, next, {
			type: 'edit-manual-testimony',
			description: 'Record manual witness testimony',
		});
	}

	function getManualWitnesses(): ManualWitnessDefinition[] {
		return projectManualWitnesses;
	}

	function getWitnessSiglum(witnessId: string): string {
		return (
			witnesses.find(witness => witness.witnessId === witnessId)?.siglum ??
			projectManualWitnesses.find(witness => witness.id === witnessId)?.siglum ??
			witnessId
		);
	}

	function setReadingNote(unitId: string, readingId: string, value: string) {
		const key = getReadingUnitKey(unitId);
		if (!key || !peekReadingsForUnit(unitId).some(reading => reading.id === readingId)) return;
		const next = cloneUnitDecisions(unitDecisions.get(key));
		const { [readingId]: previous, ...rest } = next.readingNotes ?? {};
		const note = value.trim();
		if ((previous ?? '') === note) return;
		next.readingNotes = note ? { ...rest, [readingId]: note } : rest;
		commitUnitDecisions(unitId, next, {
			type: 'set-reading-note',
			description: note ? 'Set reading note' : 'Clear reading note',
		});
	}

	function commitUnitDecisions(
		unitId: string,
		next: UnitDecisions,
		command: { type: string; description: string }
	) {
		const key = getReadingUnitKey(unitId);
		if (!key) return;
		const previous = new Map(unitDecisions);
		const updated = new Map(previous).set(key, next);
		unitDecisions = updated;
		pushCommand({
			...command,
			undo: () => {
				unitDecisions = new Map(previous);
			},
			redo: () => {
				unitDecisions = new Map(updated);
			},
		});
	}

	async function attachManualWitness(unitId: string, readingId: string, value: string) {
		const siglum = value.trim();
		if (!siglum) return { ok: false as const, error: 'Enter a siglum.' };
		if (witnesses.some(witness => witness.siglum === siglum))
			return {
				ok: false as const,
				error: 'This siglum belongs to a transcribed witness. CBGM joins witnesses by siglum; choose a different siglum.',
			};
		const key = getReadingUnitKey(unitId);
		if (!key || !peekReadingsForUnit(unitId).some(reading => reading.id === readingId))
			return { ok: false as const, error: 'Reading not found.' };
		let witness = projectManualWitnesses.find(witness => witness.siglum === siglum);
		const isNew = !witness;
		if (!witness) {
			witness = {
				id: crypto.randomUUID(),
				siglum,
				treatment: 'fragmentary',
				includeInCbgm: false,
			};
			projectManualWitnesses = [...projectManualWitnesses, witness];
		}
		if (getManualWitnessOverride(witness.id).isExcluded)
			return { ok: false as const, error: 'This manual witness is excluded in Setup.' };
		const next = cloneUnitDecisions(unitDecisions.get(key));
		removeAmbiguousWitness(next, witness.id);
		const previous = next.manualTestimony?.[witness.id];
		next.manualTestimony = {
			...next.manualTestimony,
			[witness.id]: { kind: 'reading', readingId },
		};
		if (previous?.kind === 'reading' && previous.readingId !== readingId)
			removeUnattestedAuthoredReading(next, previous.readingId);
		commitUnitDecisions(unitId, next, {
			type: 'edit-manual-testimony',
			description: 'Attach manual witness',
		});
		if (isNew) await persistRulesToProject(rules);
		return { ok: true as const, witnessId: witness.id };
	}

	function removeUnattestedAuthoredReading(decisions: UnitDecisions, readingId: string) {
		if (
			Object.values(decisions.manualTestimony ?? {}).some(
				testimony => testimony.kind === 'reading' && testimony.readingId === readingId
			)
		)
			return;
		decisions.authoredReadings = decisions.authoredReadings?.filter(
			reading => reading.id !== readingId
		);
	}

	function detachManualWitness(unitId: string, manualWitnessId: string) {
		const key = getReadingUnitKey(unitId);
		if (!key) return;
		const next = cloneUnitDecisions(unitDecisions.get(key));
		const testimony = next.manualTestimony?.[manualWitnessId];
		if (!testimony) return;
		delete next.manualTestimony![manualWitnessId];
		if (testimony.kind === 'reading')
			removeUnattestedAuthoredReading(next, testimony.readingId);
		commitUnitDecisions(unitId, next, {
			type: 'edit-manual-testimony',
			description: 'Detach manual witness',
		});
	}

	function addAuthoredReading(unitId: string, text: string, isOmission = false) {
		const key = getReadingUnitKey(unitId);
		if (!key || (!isOmission && !text.trim())) return null;
		const reading = emptyReading(ensureReadingsForUnit(unitId), null);
		const next = cloneUnitDecisions(unitDecisions.get(key));
		next.authoredReadings = [
			...(next.authoredReadings ?? []),
			{
				id: reading.id,
				text: isOmission ? null : text.trim(),
				isOmission,
				order: reading.order,
				parentReadingId: null,
				readingType: null,
			},
		];
		commitUnitDecisions(unitId, next, {
			type: 'add-authored-reading',
			description: 'Add authored reading',
		});
		return reading.id;
	}

	function getReadingTags(): Array<{ id: string; label: string }> {
		return projectReadingTags;
	}

	async function addReadingTag(unitId: string, readingId: string, value: string) {
		const label = value.trim();
		if (!label) return { ok: false as const };
		const reading = peekReadingsForUnit(unitId).find(reading => reading.id === readingId);
		if (!reading) return { ok: false as const };
		let tag = projectReadingTags.find(tag => tag.label.toLowerCase() === label.toLowerCase());
		const isNew = !tag;
		if (!tag) {
			tag = { id: crypto.randomUUID(), label };
			projectReadingTags = [...projectReadingTags, tag];
		}
		const tags = [...new Set([...(reading.readingTags ?? []), tag.id])];
		const result = recordReadingDecision(unitId, readingId, 'readingTags', tags, {
			type: 'add-reading-tag',
			description: 'Add reading tag',
		});
		if (isNew) await persistRulesToProject(rules);
		return result;
	}

	function removeReadingTag(unitId: string, readingId: string, tagId: string) {
		const reading = peekReadingsForUnit(unitId).find(reading => reading.id === readingId);
		if (!reading) return { ok: false as const };
		return recordReadingDecision(
			unitId,
			readingId,
			'readingTags',
			(reading.readingTags ?? []).filter(id => id !== tagId),
			{
				type: 'remove-reading-tag',
				description: 'Remove reading tag',
			}
		);
	}

	function getSubreadingsMissingReadingType(): {
		unitId: string;
		readingIds: string[];
	}[] {
		const vocabulary = getReadingTypeVocabulary();
		return forEachUnitView((view, span) => {
			const readingIds = view.readings
				.filter(reading => isUntypedSubreading(reading, vocabulary))
				.map(reading => reading.id);
			return readingIds.length > 0
				? {
						unitId: span.unitId,
						readingIds,
					}
				: null;
		});
	}

	function addReading(
		unitId: string,
		options?: { parentReadingId?: string | null; readingType?: ReadingTypeId }
	) {
		const readings = ensureReadingsForUnit(unitId);
		const reading = emptyReading(readings, options?.parentReadingId ?? null);
		const key = getReadingUnitKey(unitId);
		let decisions: UnitDecisions | undefined;
		if (key && options?.readingType) {
			decisions = cloneUnitDecisions(unitDecisions.get(key));
			decisions.readingType = { ...decisions.readingType, [reading.id]: options.readingType };
		}
		commitReadingsForUnit(
			unitId,
			[...readings, reading],
			{
				type: 'add-reading',
				description: reading.parentReadingId ? 'Add subreading' : 'Add reading',
			},
			decisions
		);
		return reading.id;
	}

	function getAttestingWitnessIdsForReading(unitId: string, readingId: string): string[] {
		return attestingWitnessIds(peekReadingsForUnit(unitId), readingId);
	}

	function deleteReading(unitId: string, readingId: string) {
		const updated = withoutReading(ensureReadingsForUnit(unitId), readingId);
		if (!updated) return;
		commitReadingsForUnit(unitId, updated, {
			type: 'delete-reading',
			description: 'Delete reading',
		});
	}

	function moveReadingByOffset(unitId: string, readingId: string, offset: number): ReorderResult {
		const edit = moveReadingByOffsetIn(ensureReadingsForUnit(unitId), readingId, offset);
		if (!edit.ok) return edit;
		commitReadingsForUnit(unitId, edit.readings, {
			type: 'reorder-reading',
			description: 'Reorder reading',
		});
		return { ok: true };
	}

	function moveReadingBefore(
		unitId: string,
		readingId: string,
		targetReadingId: string
	): ReorderResult {
		const edit = moveReadingBeforeIn(ensureReadingsForUnit(unitId), readingId, targetReadingId);
		if (!edit.ok) return edit;
		commitReadingsForUnit(unitId, edit.readings, {
			type: 'reorder-reading',
			description: 'Reorder reading',
		});
		return { ok: true };
	}

	function getLocalStemma(unitId: string): LocalStemma {
		const key = getReadingUnitKey(unitId);
		if (!key) return { nodes: [], violations: [], orphanedArcs: [] };
		const view = cachedUnitView(key);
		const arcs = readingArcs.get(key);
		const sourceDecision = unitDecisions.get(key)?.sourceDecision;
		return memoByDeps(localStemmaCache, key, [view, arcs, sourceDecision], () =>
			projectLocalStemma(view.readings, arcs ?? [], view.lemmaReadingId, sourceDecision ?? {})
		);
	}

	function getConnectivity(unitId: string): number | 'absolute' {
		const key = getReadingUnitKey(unitId);
		return key ? (unitDecisions.get(key)?.connectivity ?? 10) : 10;
	}

	type ConnectivityError = 'unit-not-found' | 'invalid-connectivity';

	function setConnectivity(
		unitId: string,
		connectivity: number | 'absolute'
	): { ok: true } | { ok: false; error: ConnectivityError } {
		if (connectivity !== 'absolute' && (!Number.isInteger(connectivity) || connectivity <= 0)) {
			return { ok: false, error: 'invalid-connectivity' };
		}
		const key = getReadingUnitKey(unitId);
		if (!key) return { ok: false, error: 'unit-not-found' };

		const previous = new Map(unitDecisions);
		if (previous.get(key)?.connectivity === connectivity) return { ok: true };
		const next = cloneUnitDecisions(previous.get(key));
		next.connectivity = connectivity;
		const updated = new Map(previous).set(key, next);
		unitDecisions = updated;
		pushCommand({
			type: 'set-connectivity',
			description: 'Set connectivity',
			undo: () => {
				unitDecisions = new Map(previous);
			},
			redo: () => {
				unitDecisions = new Map(updated);
			},
		});
		return { ok: true };
	}

	function getStemmaViolations(): {
		unitId: string;
		violations: StemmaViolation[];
	}[] {
		return getVariationUnitSpans().flatMap(span => {
			const violations = getLocalStemma(span.unitId).violations;
			return violations.length > 0 ? [{ unitId: span.unitId, violations }] : [];
		});
	}

	type SourceDecisionError = 'reading-not-found' | 'not-a-main-reading' | 'self-source' | 'cycle';

	/** One source per reading; storage may hold more. */
	function setReadingSource(
		unitId: string,
		readingId: string,
		decision: SourceDecision
	): { ok: true } | { ok: false; error: SourceDecisionError } {
		const key = getReadingUnitKey(unitId);
		if (!key) return { ok: false, error: 'reading-not-found' };
		const readings = ensureReadingsForUnit(unitId);
		const stemma = getLocalStemma(unitId);
		const nodeFor = (id: string) => stemma.nodes.find(node => node.readingId === id) ?? null;
		const reject = (id: string): { ok: false; error: SourceDecisionError } => ({
			ok: false,
			error: readings.some(reading => reading.id === id)
				? 'not-a-main-reading'
				: 'reading-not-found',
		});

		const node = nodeFor(readingId);
		if (!node) return reject(readingId);
		if (decision.kind === 'derived') {
			if (decision.from === readingId) return { ok: false, error: 'self-source' };
			if (!nodeFor(decision.from)) return reject(decision.from);
			if (wouldCreateCycle(stemma.nodes, readingId, decision.from)) {
				return { ok: false, error: 'cycle' };
			}
		}

		const previousArcs = new Map(readingArcs);
		const previousDecisions = new Map(unitDecisions);

		const posteriorIds = new Set([readingId, ...node.subreadingIds]);
		const keptArcs = (readingArcs.get(key) ?? []).filter(
			arc => !posteriorIds.has(arc.posteriorReadingId)
		);
		const nextArcs =
			decision.kind === 'derived'
				? [
						...keptArcs,
						{
							id: crypto.randomUUID(),
							priorReadingId: decision.from,
							posteriorReadingId: readingId,
						},
					]
				: keptArcs;

		const nextDecisions = cloneUnitDecisions(previousDecisions.get(key));
		const sourceDecisions = { ...nextDecisions.sourceDecision };
		if (decision.kind === 'unclear') sourceDecisions[readingId] = { kind: 'unclear' };
		else delete sourceDecisions[readingId];
		if (Object.keys(sourceDecisions).length > 0) nextDecisions.sourceDecision = sourceDecisions;
		else delete nextDecisions.sourceDecision;

		const currentArcs = readingArcs.get(key) ?? [];
		const currentSourceDecisions = unitDecisions.get(key)?.sourceDecision ?? {};
		const arcsUnchanged =
			nextArcs.length === currentArcs.length &&
			nextArcs.every(next =>
				currentArcs.some(
					current =>
						current.priorReadingId === next.priorReadingId &&
						current.posteriorReadingId === next.posteriorReadingId
				)
			);
		const overlayUnchanged =
			Object.keys(currentSourceDecisions).length === Object.keys(sourceDecisions).length &&
			Object.keys(sourceDecisions).every(
				id => currentSourceDecisions[id]?.kind === sourceDecisions[id].kind
			);
		if (arcsUnchanged && overlayUnchanged) return { ok: true };

		const updatedArcs = new Map(previousArcs).set(key, nextArcs);
		const updatedDecisions = new Map(previousDecisions).set(key, nextDecisions);
		readingArcs = updatedArcs;
		unitDecisions = updatedDecisions;
		pushCommand({
			type: 'set-reading-source',
			description:
				decision.kind === 'derived'
					? 'Set reading source'
					: decision.kind === 'unclear'
						? 'Record unclear source'
						: 'Clear source decision',
			undo: () => {
				readingArcs = new Map(previousArcs);
				unitDecisions = new Map(previousDecisions);
			},
			redo: () => {
				readingArcs = new Map(updatedArcs);
				unitDecisions = new Map(updatedDecisions);
			},
		});
		return { ok: true };
	}

	function rerootStemmaOnLemma(
		unitId: string
	): { ok: true; removed: number } | { ok: false; error: 'unit-not-found' | 'no-lemma' } {
		const key = getReadingUnitKey(unitId);
		if (!key) return { ok: false, error: 'unit-not-found' };
		const stemma = getLocalStemma(unitId);
		const lemma = stemma.nodes.find(node => node.isLemma);
		if (!lemma) return { ok: false, error: 'no-lemma' };

		const posteriorIds = new Set([lemma.readingId, ...lemma.subreadingIds]);
		const previous = new Map(readingArcs);
		const arcs = previous.get(key) ?? [];
		const nextArcs = arcs.filter(arc => !posteriorIds.has(arc.posteriorReadingId));
		const removed = arcs.length - nextArcs.length;
		if (removed === 0) return { ok: true, removed };
		const updated = new Map(previous).set(key, nextArcs);
		readingArcs = updated;
		pushCommand({
			type: 'reroot-stemma-on-lemma',
			description: 'Reroot stemma on lemma',
			undo: () => {
				readingArcs = new Map(previous);
			},
			redo: () => {
				readingArcs = new Map(updated);
			},
		});
		return { ok: true, removed };
	}

	function moveFocus(direction: 'up' | 'down' | 'left' | 'right') {
		if (phase === 'alignment' || phase === 'readings' || phase === 'stemma') {
			if (direction === 'left') focusedColumn = Math.max(0, focusedColumn - 1);
			if (direction === 'right')
				focusedColumn = Math.min(alignmentColumns.length - 1, focusedColumn + 1);
			if (direction === 'up') focusedRow = Math.max(0, focusedRow - 1);
			if (direction === 'down')
				focusedRow = Math.min(witnessOrder.length - 1, focusedRow + 1);

			if (phase === 'readings' || phase === 'stemma') {
				const spans = getVariationUnitSpans();
				if (spans.length === 0) {
					selectedUnitId = null;
					return;
				}
				const currentPosition = spans.findIndex(
					span => span.unitId === normalizeVariationUnitId(selectedUnitId)
				);
				if (direction === 'left' || direction === 'right') {
					const nextPosition =
						currentPosition === -1
							? 0
							: Math.max(
									0,
									Math.min(
										spans.length - 1,
										currentPosition + (direction === 'right' ? 1 : -1)
									)
								);
					selectedUnitId = spans[nextPosition]?.unitId ?? selectedUnitId;
				} else {
					selectedUnitId = normalizeVariationUnitId(selectedUnitId);
				}
			}
		}
	}

	function reset() {
		loadRunId++;
		cachedProject = null;
		phase = 'setup';
		saveStatus = 'saved';
		collationId = null;
		projectId = null;
		projectName = null;
		workspaceArtifactId = null;
		isLoading = false;
		versionStatus = null;
		versionStatusError = null;
		segment = null;
		selectedVerse = null;
		witnesses = [];
		manualWitnessOverrides = [];
		importNotes = [];
		notes = '';
		selectedBook = '';
		selectedChapter = '';
		selectedVerseNum = '';
		rules = [];
		lowercase = false;
		ignoreWordBreaks = false;
		ignoreTokenWhitespace = true;
		ignorePunctuation = false;
		suppliedTextMode = 'clear';
		segmentation = true;
		transcriptionWitnessTreatments = new Map();
		projectReadingTypes = [];
		projectReadingTags = [];
		projectManualWitnesses = [];
		alignmentColumns = [];
		declaredUnits = [];
		lastAlignmentInputSignature = null;
		witnessOrder = [];
		selectedColumnIds = new Set();
		selectedCells = new Set();
		focusedColumn = -1;
		focusedRow = -1;
		alignmentDisplayMode = 'regularized';
		alignmentLayout = 'grid';
		selectedUnitId = null;
		classifiedReadings = new Map();
		unitDecisions = new Map();
		readingArcs = new Map();
		orphanedMembers = [];
		commandHistory = [];
		commandIndex = -1;
		if (saveTimeout) {
			clearTimeout(saveTimeout);
			saveTimeout = null;
		}
	}

	function setSegmentName(name: string) {
		if (!segment) return;
		segment = { ...segment, name };
		markUnsaved();
	}

	function setOrphanedMembers(members: string[]) {
		orphanedMembers = [...new Set(members)];
	}

	function setSegmentMembers(members: string[]) {
		segment = {
			id: segment?.id ?? crypto.randomUUID(),
			name: segment?.name ?? '',
			members: [...new Set(members)],
		};
		orphanedMembers = [];
		markUnsaved();
	}

	function setSegmentMember(member: string) {
		setSegmentMembers([member]);
	}

	function clearSegment() {
		segment = null;
		orphanedMembers = [];
		markUnsaved();
	}

	async function createNewCollation(
		title: string,
		segmentName: string,
		memberIdentifier = segmentMember()
	): Promise<string> {
		if (!projectId) {
			throw new Error('A project must be selected before creating a collation.');
		}
		if (!segmentName.trim()) throw new Error('Collation segment name is required.');
		const memberIdentifiers = segment?.members.length
			? [...new Set(segment.members)]
			: memberIdentifier
				? [memberIdentifier]
				: [];
		if (memberIdentifiers.length === 0)
			throw new Error('Collation segment member is required.');
		const nextSegment: CollationSegment = {
			id: segment?.id ?? crypto.randomUUID(),
			name: segmentName,
			members: memberIdentifiers,
		};
		segment = nextSegment;
		const now = new Date().toISOString();
		const id = await createCollation({
			id: crypto.randomUUID(),
			projectId,
			title,
			verseIdentifier: segmentName,
			segment: nextSegment,
			now,
		});
		collationId = id;
		if (saveTimeout) clearTimeout(saveTimeout);
		saveTimeout = null;
		saveStatus = 'unsaved';
		return id;
	}

	async function loadCollationById(
		id: string,
		options: { preferredPhase?: CollationPhase } = {}
	): Promise<boolean> {
		const runId = ++loadRunId;
		if (collationId === id) {
			isLoading = false;
			return true;
		}
		isLoading = true;
		try {
			const loaded = await loadCollation(id);
			if (runId !== loadRunId) return false;
			if (!loaded) {
				isLoading = false;
				return false;
			}
			if (!loaded.row.projectId) {
				throw new Error('Collation is missing its required project association.');
			}
			if (!loaded.artifact?.payload) {
				throw new Error('Collation document artifact missing.');
			}

			const project =
				cachedProject?.id === loaded.row.projectId
					? cachedProject
					: await getProject(loaded.row.projectId);
			if (runId !== loadRunId) return false;

			// The outgoing collation stays editable until the swap, so recheck after every flush.
			while (
				collationId &&
				(saveStatus === 'unsaved' || saveStatus === 'error' || saveTimeout || inFlightSave)
			) {
				if (!(await flushPendingSave())) {
					throw new PendingSaveError(
						'The open collation could not be saved, so it is still open. Go back to retry.'
					);
				}
				if (runId !== loadRunId) return false;
			}

			collationId = id;
			workspaceArtifactId = loaded.artifact.id;
			notes = loaded.row.notes ?? '';
			versionStatus = null;
			versionStatusError = null;
			applyCollationDocumentPayload(loaded.artifact.payload, options.preferredPhase);
			await hydrateProjectContext(loaded.row.projectId, alignmentColumns.length > 0, project);
			if (runId !== loadRunId) return false;
			const repairedCollapsedAlignment = hasCollapsedAlignmentRegression();
			if (repairedCollapsedAlignment) {
				realign();
				saveStatus = 'unsaved';
				scheduleSave();
			}

			if (!repairedCollapsedAlignment) {
				saveStatus = 'saved';
			}
			void refreshProjectIndexLinks().catch(err =>
				console.error('Failed to load collation verse links:', err)
			);
			void refreshVersionStatus();
			isLoading = false;
			return true;
		} catch (err) {
			if (runId === loadRunId) isLoading = false;
			if (err instanceof PendingSaveError) throw err;
			console.error('Failed to load collation:', err);
			return false;
		}
	}

	async function reloadCollation(): Promise<boolean> {
		if (!collationId) return false;
		if (saveTimeout) {
			clearTimeout(saveTimeout);
			saveTimeout = null;
		}
		const loaded = await loadCollation(collationId);
		if (!loaded?.artifact?.payload) return false;
		workspaceArtifactId = loaded.artifact.id;
		notes = loaded.row.notes ?? '';
		applyCollationDocumentPayload(loaded.artifact.payload);
		await refreshProjectIndexLinks();
		saveStatus = 'saved';
		return true;
	}

	return {
		onEdit,
		get phase() {
			return phase;
		},
		get saveStatus() {
			return saveStatus;
		},
		get canUndo() {
			return commandIndex >= 0;
		},
		get canRedo() {
			return commandIndex < commandHistory.length - 1;
		},
		get collationId() {
			return collationId;
		},
		get projectId() {
			return projectId;
		},
		get projectName() {
			return projectName;
		},
		get isLoading() {
			return isLoading;
		},
		get versionStatus() {
			return versionStatus;
		},
		get versionStatusError() {
			return versionStatusError;
		},
		get segment() {
			return segment;
		},
		set segment(value) {
			segment = value ? { ...value, members: [...new Set(value.members)] } : null;
			orphanedMembers = [];
			markUnsaved();
		},
		get orphanedMembers() {
			return orphanedMembers;
		},
		get selectedVerse() {
			return selectedVerse;
		},
		set selectedVerse(v) {
			selectedVerse = v;
			markUnsaved();
		},
		get witnesses() {
			return witnesses;
		},
		get selectedBook() {
			return selectedBook;
		},
		set selectedBook(v) {
			selectedBook = v;
		},
		get selectedChapter() {
			return selectedChapter;
		},
		set selectedChapter(v) {
			selectedChapter = v;
		},
		get selectedVerseNum() {
			return selectedVerseNum;
		},
		set selectedVerseNum(v) {
			selectedVerseNum = v;
		},
		get rules() {
			return rules;
		},
		get regularizedTexts() {
			return collationInput.perWitnessTokens;
		},
		get regularizationRuleEffects() {
			return collationInput.ruleEffects;
		},
		get isAlignmentStale() {
			return isAlignmentStale();
		},
		get lowercase() {
			return lowercase;
		},
		get ignoreWordBreaks() {
			return ignoreWordBreaks;
		},
		get ignoreTokenWhitespace() {
			return ignoreTokenWhitespace;
		},
		get ignorePunctuation() {
			return ignorePunctuation;
		},
		get suppliedTextMode() {
			return suppliedTextMode;
		},
		get segmentation() {
			return segmentation;
		},
		get transcriptionWitnessTreatments() {
			return transcriptionWitnessTreatments;
		},
		get transcriptionWitnessExcludedHands() {
			return transcriptionWitnessExcludedHands;
		},
		get alignmentColumns() {
			return alignmentColumns;
		},
		get alignmentDisplayMode() {
			return alignmentDisplayMode;
		},
		get alignmentLayout() {
			return alignmentLayout;
		},
		get witnessOrder() {
			return witnessOrder;
		},
		get selectedColumnIds() {
			return selectedColumnIds;
		},
		get selectedCells() {
			return selectedCells;
		},
		get focusedColumn() {
			return focusedColumn;
		},
		set focusedColumn(v) {
			focusedColumn = v;
		},
		get focusedRow() {
			return focusedRow;
		},
		set focusedRow(v) {
			focusedRow = v;
		},
		get selectedUnitId() {
			return effectiveSelectedUnitId;
		},
		set selectedUnitId(v) {
			selectedUnitId = normalizeVariationUnitId(v);
		},
		get classifiedReadings() {
			return classifiedReadings;
		},
		get importNotes() {
			return importNotes;
		},
		get notes() {
			return notes;
		},
		setNotes(value: string) {
			if (value === notes) return;
			notes = value;
			markUnsaved();
		},
		dismissImportNote(id: string) {
			if (!importNotes.some(note => note.id === id)) return;
			importNotes = importNotes.filter(note => note.id !== id);
			markUnsaved();
		},
		get unitDecisions() {
			return unitDecisions;
		},
		get unconfirmedUnitCount() {
			return unconfirmedUnitCount;
		},
		get readingArcs() {
			return readingArcs;
		},
		canAdvance,
		canNavigateTo,
		setPhase,
		nextPhase,
		selectProject,
		clearProjectSelection,
		createProject,
		setWitnesses,
		wouldRealign,
		isManualSiglum,
		updateWitness,
		setProjectTranscriptionTreatment,
		setAllProjectTranscriptionTreatments,
		getProjectTranscriptionTreatment,
		isProjectTranscriptionHandIncluded,
		setProjectTranscriptionHandIncluded,
		toggleWitnessExclusion,
		setBaseText,
		addRule,
		removeRule,
		toggleRule,
		setRuleType,
		getRuleValidationError,
		validateRegularizationPattern,
		getRuleEffects,
		setLowercase,
		setIgnoreWordBreaks,
		setIgnorePunctuation,
		setSuppliedTextMode,
		setSegmentation,
		setSegmentName,
		setSegmentMembers,
		setSegmentMember,
		setOrphanedMembers,
		clearSegment,
		buildCollationWitnessInputs,
		collate,
		refreshWitnessesFromSource,
		refreshWitnessSource,
		refreshAllStaleWitnessSources,
		setAlignmentSnapshot,
		setAlignmentDisplayMode,
		setAlignmentLayout,
		mergeColumns,
		splitColumn,
		canSplitColumn,
		canShiftToken,
		shiftToken,
		toggleColumnSelection,
		clearColumnSelection,
		toggleCellSelection,
		selectCellRange,
		clearCellSelection,
		canMergeSelectedCells,
		mergeSelectedCells,
		getBaseWitnessId,
		getBaseTextWitnessId,
		getOrderedActiveWitnessIds,
		getWitnessTokensFromAlignment,
		getDisplayedColumnSlots,
		getSegmentSequence,
		peekUnitView,
		peekReadingsForUnit,
		getReadingFamiliesForUnit,
		getDisplayedWitnessIdsForReading,
		getAttestingWitnessIdsForReading,
		getReadingDisplayValuesForUnit,
		primeReadingsForUnit,
		getReadingsForUnit,
		getNonAttestationForUnit,
		getOrphanedDecisionsForUnit,
		getOrphanedUnitDecisions,
		get declaredUnits() {
			return validDeclaredUnits(alignmentColumns, declaredUnits);
		},
		declareUnit,
		removeDeclaredUnit,
		getVariationUnitSpans,
		getVariationUnitSpan,
		getBaseTextForVariationUnit,
		moveWitnessesToReading,
		splitWitnessesIntoNewReading,
		mergeReadings,
		setReadingParent,
		confirmUnitAttestations,
		confirmAllUnitAttestations,
		canMarkSpanning,
		setReadingSpanning,
		resolveOverlap,
		resolveAttestation,
		recordAmbiguousAttestation,
		removeAmbiguousAttestation,
		getLemmaReadingId,
		unitNeedsLemmaDecision,
		setLemmaReading,
		getUnitsNeedingLemmaDecision,
		getLemmaDivergence,
		promoteReadingAsFamilyParent,
		updateReadingText,
		updateReadingTextForDisplayMode,
		setReadingType,
		getReadingTags,
		getManualWitnesses,
		getManualWitnessMembers,
		getManualWitnessOverride,
		updateManualWitness,
		setManualWitnessTestimony,
		getWitnessSiglum,
		attachManualWitness,
		detachManualWitness,
		addAuthoredReading,
		addReadingTag,
		removeReadingTag,
		setReadingNote,
		setReadingCertainty,
		getReadingTypeVocabulary,
		getSubreadingsMissingReadingType,
		addReading,
		deleteReading,
		moveReadingByOffset,
		moveReadingBefore,
		getLocalStemma,
		getConnectivity,
		setConnectivity,
		getStemmaViolations,
		setReadingSource,
		rerootStemmaOnLemma,
		moveFocus,
		undo,
		redo,
		reset,
		createNewCollation,
		loadCollationById,
		reloadCollation,
		flushPendingSave,
		handleCollationsInvalidated,
		invalidateProjectCache,
		pushCommand,
	};
}

export const collationState = createCollationState();
