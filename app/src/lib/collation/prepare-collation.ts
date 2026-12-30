import {
	deserializeAlignmentColumns,
	serializeAlignmentColumns,
	type AlignmentColumn,
	type AlignmentSnapshot,
} from './alignment-snapshot';
import { placeWitnessRow } from './alignment-placement';
import {
	buildCollationDocument,
	findBaseTextWitnessId,
	summarizeCollationDocument,
	type CollationDocument,
	type CollationDocumentSummary,
	type CollationSegment,
} from './collation-document';
import type { UnitDecisions } from './collation-decisions';
import { buildReadingProposal } from './collation-reading-proposal';
import type { PreparedWitness } from './collation-runner';
import { runCollationInWorker } from './collation-service';
import type {
	ProjectCollationSettings,
	RegularizationRule,
	SuppliedTextMode,
	WitnessConfig,
	WitnessTreatment,
} from './collation-types';
import { buildVariationUnitSpans } from './collation-variation-units';
import type {
	CollationRunPayload,
	CollationRunResult,
	CollationWitnessInput,
} from './collation-worker-types';
import { deriveCollationInput } from './regularization';
import { buildWitnessConfigFromPrepared, ensureBaseTextSelection } from './witness-config';

export type CollationAlignmentRunner = (
	payload: CollationRunPayload
) => Promise<CollationRunResult>;

export function orderActiveWitnessIdsFromConfigs(
	witnesses: readonly WitnessConfig[],
	witnessOrder: readonly string[] = []
): string[] {
	const activeIds = new Set(witnesses.filter(w => !w.isExcluded).map(w => w.witnessId));
	const baseId =
		witnesses.find(w => w.isBaseText && !w.isExcluded)?.witnessId ??
		witnesses.find(w => !w.isExcluded)?.witnessId ??
		null;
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

/** Converts gathered witnesses into active WitnessConfigs under project collation settings. */
export function buildWitnessConfigsForProject(
	preparedWitnesses: readonly PreparedWitness[],
	settings: ProjectCollationSettings,
	options: { preferredBaseTranscriptionId?: string | null } = {}
): WitnessConfig[] {
	const treatments = new Map<string, WitnessTreatment>(
		Object.entries(settings.transcriptionWitnessTreatments ?? {})
	);
	const excludedHands = settings.transcriptionWitnessExcludedHands ?? {};
	const manualSigla = new Set((settings.manualWitnesses ?? []).map(w => w.siglum));

	const filtered = preparedWitnesses.filter(prepared => {
		const handId = prepared.handId ?? 'firsthand';
		if ((excludedHands[prepared.transcriptionUid] ?? []).includes(handId)) return false;
		if (manualSigla.has(prepared.siglum)) return false;
		return true;
	});

	const preferredId = options.preferredBaseTranscriptionId ?? null;
	const preferredWitness = preferredId
		? (filtered.find(w => w.transcriptionUid === preferredId && w.kind === 'firsthand') ??
			filtered.find(w => w.transcriptionUid === preferredId))
		: undefined;

	const configs = filtered.map(prepared =>
		buildWitnessConfigFromPrepared(prepared, treatments, {
			isBaseText: preferredWitness ? prepared.id === preferredWitness.id : false,
		})
	);
	return ensureBaseTextSelection(configs);
}

/** Shared regularization + worker alignment step used by both interactive collation and bulk preparation. */
export async function runCollationAlignment(input: {
	witnesses: readonly WitnessConfig[];
	rules: RegularizationRule[];
	settings: Parameters<typeof deriveCollationInput>[1] & { segmentation: boolean };
	witnessOrder?: readonly string[];
	align?: CollationAlignmentRunner;
}): Promise<AlignmentSnapshot> {
	const derived = deriveCollationInput([...input.witnesses], input.settings, input.rules);
	const invalid = derived.diagnostics.find(diagnostic => diagnostic.code === 'invalid_regex');
	if (invalid) throw new Error(`Rule ${invalid.pattern} is invalid: ${invalid.message}`);

	const orderedIds = orderActiveWitnessIdsFromConfigs(input.witnesses, input.witnessOrder);
	const byId = new Map(derived.witnessInputs.map(entry => [entry.id, entry] as const));
	const witnessInputs = orderedIds
		.map(id => byId.get(id))
		.filter((entry): entry is CollationWitnessInput => Boolean(entry));

	if (witnessInputs.length === 0) {
		return { witnessOrder: [], columns: [] };
	}
	if (witnessInputs.length === 1) {
		return {
			witnessOrder: [witnessInputs[0].id],
			columns: serializeAlignmentColumns(
				placeWitnessRow([], witnessInputs[0], { witnessOrder: [] }).columns
			),
		};
	}

	const runner = input.align ?? runCollationInWorker;
	const result = await runner({
		witnesses: witnessInputs,
		options: { segmentation: input.settings.segmentation },
	});
	return result.snapshot;
}

export interface PreparedCollationDocumentResult {
	document: CollationDocument;
	summary: CollationDocumentSummary;
}

/** Builds an ordinary collation document from a prepared alignment, marking attestations unconfirmed only on units with >1 main reading (ADR 0010). */
export function buildPreparedCollationDocument(input: {
	collationId: string;
	projectId: string;
	projectName: string;
	segment: CollationSegment;
	witnesses: WitnessConfig[];
	settings: ProjectCollationSettings;
	alignmentSnapshot: AlignmentSnapshot;
	excludedTranscriptionIds?: string[];
	markUnconfirmed?: boolean;
}): PreparedCollationDocumentResult {
	const rules = input.settings.regularizationRules ?? [];
	const ignoreWordBreaks = input.settings.ignoreWordBreaks ?? false;
	const lowercase = input.settings.lowercase ?? false;
	const ignoreTokenWhitespace = input.settings.ignoreTokenWhitespace ?? true;
	const ignorePunctuation = input.settings.ignorePunctuation ?? false;
	const suppliedTextMode: SuppliedTextMode = input.settings.suppliedTextMode ?? 'clear';
	const segmentation = input.settings.segmentation ?? true;

	const alignmentColumns = deserializeAlignmentColumns(input.alignmentSnapshot.columns);
	const variationUnitSpans = buildVariationUnitSpans(alignmentColumns, []);
	const activeWitnessIds = input.witnesses.filter(w => !w.isExcluded).map(w => w.witnessId);
	const baseWitnessId = findBaseTextWitnessId(input.witnesses);
	const columnById = new Map(alignmentColumns.map(column => [column.id, column] as const));

	const unitDecisions = new Map<string, UnitDecisions>();
	for (const span of input.markUnconfirmed === false ? [] : variationUnitSpans) {
		const spanColumns = span.columnIds
			.map(id => columnById.get(id))
			.filter((column): column is AlignmentColumn => Boolean(column));
		const proposal = buildReadingProposal({
			columns: spanColumns,
			spanColumnIds: span.columnIds,
			sourceWitnessIds: activeWitnessIds,
			baseWitnessId,
		});
		const mainReadingCount = proposal.readings.filter(
			reading => reading.parentReadingId === null
		).length;
		if (mainReadingCount > 1) {
			const attestingIds = [
				...new Set(proposal.readings.flatMap(reading => reading.witnessIds)),
			];
			if (attestingIds.length > 0) {
				unitDecisions.set(span.unitId, { unconfirmedWitnessIds: attestingIds });
			}
		}
	}

	const document = buildCollationDocument({
		collationId: input.collationId,
		projectId: input.projectId,
		projectName: input.projectName,
		segment: input.segment,
		witnesses: input.witnesses,
		excludedTranscriptionIds: input.excludedTranscriptionIds,
		rules,
		ignoreWordBreaks,
		lowercase,
		ignoreTokenWhitespace,
		ignorePunctuation,
		suppliedTextMode,
		segmentation,
		alignmentColumns,
		declaredUnits: [],
		variationUnitSpans,
		witnessOrder: [...input.alignmentSnapshot.witnessOrder],
		classifiedReadings: new Map(),
		unitDecisions,
		readingArcs: new Map(),
	});

	return { document, summary: summarizeCollationDocument(document) };
}
