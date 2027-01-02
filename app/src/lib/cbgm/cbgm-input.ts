import type { CoherenceSettings } from '@apatosaurus/open-cbgm-wasm';

import type { CollationDocument } from '$lib/collation/collation-document';
import type { ManualWitnessDefinition } from '$lib/collation/collation-types';
import { splitReadingGroups } from '$lib/collation/collation-reading-proposal';
import {
	buildApparatusTeiExportInput,
	escapeAttribute,
	escapeText,
	textContent,
	type ApparatusTeiExportInput,
	type ApparatusTeiUnit,
} from '$lib/collation/collation-tei';
import { variationUnitId } from '$lib/collation/collation-unit-id';
import {
	apparatusUnitPrefix,
	compactSiglum,
	readingTypeTokens,
} from '$lib/collation/collation-apparatus-tei';

export type CbgmInput = {
	tei: string | null;
	witnesses: string[];
	siglumConflicts: { siglum: string; transcriptionIds: string[] }[];
	blockingUnits: {
		collationId: string;
		unitId: string;
		label: string;
		kind: 'missing-lemma' | 'unrecorded-manual-witness' | 'unresolved-attestation';
	}[];
	undecidedReadings: { unit: string; reading: string }[];
	availableCorrectors: string[];
};

function claimUnitPrefix(segmentName: string, claimed: Set<string>): string {
	const base = apparatusUnitPrefix(segmentName);
	let prefix = base;
	for (let index = 2; claimed.has(prefix); index += 1) prefix = `${base}-${index}`;
	claimed.add(prefix);
	return prefix;
}

function serializeApp(
	id: string,
	label: string,
	unit: ApparatusTeiUnit,
	siglumOf: ReadonlyMap<string, string>
): string {
	const readingById = new Map(unit.view.readings.map(reading => [reading.id, reading] as const));
	const recordedReadingTypeIds = new Set(unit.recordedReadingTypeIds);
	const laterSplitMemberIds = new Set(
		splitReadingGroups(unit.view.readings).flatMap(group =>
			group.slice(1).map(reading => reading.id)
		)
	);
	const labelOf = new Map(unit.stemma.nodes.map(node => [node.readingId, node.label] as const));

	const readings = unit.stemma.nodes.map(node => {
		const reading = readingById.get(node.readingId)!;
		const types = readingTypeTokens(
			reading,
			recordedReadingTypeIds,
			laterSplitMemberIds.has(reading.id)
		);
		const sigla = [
			...new Set(node.witnessIds.flatMap(witnessId => siglumOf.get(witnessId) ?? [])),
		];
		const attributes = [
			`n="${escapeAttribute(node.label)}"`,
			...(types.length > 0 ? [`type="${escapeAttribute(types.join(' '))}"`] : []),
			...(sigla.length > 0 ? [`wit="${escapeAttribute(sigla.join(' '))}"`] : []),
		].join(' ');
		const content = textContent(node.text, node.isOmission);
		return content ? `<rdg ${attributes}>${content}</rdg>` : `<rdg ${attributes}/>`;
	});

	const nodes = unit.stemma.nodes
		.map(node => `<node n="${escapeAttribute(node.label)}"/>`)
		.join('');
	// open-cbgm keys stemma vertices by node/@n and reads arc ends verbatim, not as #xml:id refs.
	const arcs = unit.stemma.nodes
		.flatMap(node => {
			if (node.sourceDecision.kind !== 'derived') return [];
			const from = labelOf.get(node.sourceDecision.from);
			return from
				? [`<arc from="${escapeAttribute(from)}" to="${escapeAttribute(node.label)}"/>`]
				: [];
		})
		.join('');
	const connectivity =
		unit.connectivity === 'absolute'
			? ''
			: `<fs><f name="connectivity"><numeric value="${unit.connectivity}"/></f></fs>`;

	return `<app n="${escapeAttribute(id)}">${readings.join('')}<note><label>${escapeText(label)}</label>${connectivity}<graph type="directed">${nodes}${arcs}</graph></note></app>`;
}

export type CbgmCollationApparatus = {
	document: CollationDocument;
	apparatus: ApparatusTeiExportInput;
};

export function buildCbgmCollationApparatus(
	document: CollationDocument,
	manualWitnesses: readonly ManualWitnessDefinition[] = []
): CbgmCollationApparatus {
	return {
		document,
		apparatus: buildApparatusTeiExportInput(document, {
			manualWitnesses: [...manualWitnesses],
		}),
	};
}

export function buildCbgmInput(
	collations: CollationDocument[],
	settings: CoherenceSettings,
	manualWitnesses: readonly ManualWitnessDefinition[] = []
): CbgmInput {
	return assembleCbgmInput(
		collations.map(document => buildCbgmCollationApparatus(document, manualWitnesses)),
		settings,
		manualWitnesses
	);
}

export function assembleCbgmInput(
	collations: CbgmCollationApparatus[],
	settings: CoherenceSettings,
	manualWitnesses: readonly ManualWitnessDefinition[]
): CbgmInput {
	const includedCorrectors = new Set(settings.includedCorrectors.map(compactSiglum));
	const excludedWitnesses = new Set(settings.excludedWitnesses.map(compactSiglum));
	const transcriptionIdsBySiglum = new Map<string, string[]>();
	const availableCorrectors = new Set<string>();
	const blockingUnits: CbgmInput['blockingUnits'] = [];
	const undecidedReadings: CbgmInput['undecidedReadings'] = [];
	const claimedPrefixes = new Set<string>();
	const blocks: string[] = [];

	for (const { document, apparatus: input } of collations) {
		const siglumOf = new Map<string, string>();
		for (const witness of document.setup.witnesses) {
			if (witness.isExcluded) continue;
			const siglum = compactSiglum(witness.siglum);
			if (witness.kind === 'corrector') {
				availableCorrectors.add(siglum);
				if (!includedCorrectors.has(siglum)) continue;
			}
			siglumOf.set(witness.id, siglum);
			const transcriptionIds = transcriptionIdsBySiglum.get(siglum) ?? [];
			if (!transcriptionIds.includes(witness.transcriptionId)) {
				transcriptionIds.push(witness.transcriptionId);
			}
			transcriptionIdsBySiglum.set(siglum, transcriptionIds);
		}

		const segmentName = document.setup.segment.name;
		const prefix = claimUnitPrefix(segmentName, claimedPrefixes);
		for (const witness of input.witnesses) {
			if (witness.isExcluded || siglumOf.has(witness.witnessId)) continue;
			if (!manualWitnesses.some(manual => manual.id === witness.witnessId)) continue;
			const siglum = compactSiglum(witness.siglum);
			siglumOf.set(witness.witnessId, siglum);
			const identities = transcriptionIdsBySiglum.get(siglum) ?? [];
			const identity = `manual:${witness.witnessId}`;
			if (!identities.includes(identity)) identities.push(identity);
			transcriptionIdsBySiglum.set(siglum, identities);
		}
		const isIncluded = (witnessId: string) => {
			const siglum = siglumOf.get(witnessId);
			return siglum !== undefined && !excludedWitnesses.has(siglum);
		};
		const apps: string[] = [];
		for (const segment of input.segments) {
			if (segment.kind !== 'unit') continue;
			const unitId = segment.span.unitId;
			const unit = input.units.get(unitId);
			const isDeclared = document.alignment?.declaredUnits?.some(
				declaration =>
					variationUnitId(declaration.firstColumnId, declaration.lastColumnId) === unitId
			);
			if (
				!unit ||
				unit.stemma.nodes.length === 0 ||
				(unit.stemma.nodes.length < 2 && !isDeclared)
			)
				continue;
			const label = `${segmentName}/${segment.ordinal}`;
			if (unit.view.unrecordedManualWitnessIds.some(isIncluded)) {
				blockingUnits.push({
					collationId: document.meta.collationId ?? '',
					unitId,
					label,
					kind: 'unrecorded-manual-witness',
				});
			}
			if (
				[
					...unit.view.unresolvedAttestations.map(entry => entry.witnessId),
					...unit.view.unresolvedOverlapWitnessIds,
				].some(isIncluded)
			)
				blockingUnits.push({
					collationId: document.meta.collationId ?? '',
					unitId,
					label,
					kind: 'unresolved-attestation',
				});
			if (unit.view.lemmaReadingId === null) {
				blockingUnits.push({
					collationId: document.meta.collationId ?? '',
					unitId,
					label,
					kind: 'missing-lemma',
				});
				continue;
			}
			const id = `${prefix}U${segment.ordinal}`;
			apps.push(serializeApp(id, label, unit, siglumOf));
			for (const node of unit.stemma.nodes) {
				if (!node.isRoot && node.sourceDecision.kind === 'undecided') {
					undecidedReadings.push({ unit: id, reading: node.label });
				}
			}
		}
		blocks.push(`<ab n="${escapeAttribute(segmentName)}">${apps.join('')}</ab>`);
	}

	const witnesses = [...transcriptionIdsBySiglum.keys()];
	const witnessList = witnesses
		.map(siglum => `<witness n="${escapeAttribute(siglum)}"/>`)
		.join('');
	return {
		tei:
			blockingUnits.length > 0
				? null
				: `<?xml version="1.0" encoding="UTF-8"?>
<TEI xmlns="http://www.tei-c.org/ns/1.0"><teiHeader><fileDesc><titleStmt><title>CBGM input</title></titleStmt><publicationStmt><p>CBGM input generated by Apatosaurus.</p></publicationStmt><sourceDesc><listWit>${witnessList}</listWit></sourceDesc></fileDesc></teiHeader><text xml:lang="grc"><body>${blocks.join('')}</body></text></TEI>`,
		witnesses,
		siglumConflicts: [...transcriptionIdsBySiglum]
			.filter(([, transcriptionIds]) => transcriptionIds.length > 1)
			.map(([siglum, transcriptionIds]) => ({ siglum, transcriptionIds })),
		blockingUnits,
		undecidedReadings,
		availableCorrectors: [...availableCorrectors],
	};
}
