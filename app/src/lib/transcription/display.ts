import type { WitnessKind } from '$lib/collation/collation-types';
import { findGaNumber, findIntfDocId, findShelfmark } from '$lib/tei/witness-names';
import type { StoredTranscriptionDocument } from '$lib/transcription/content';

export function getPreferredTranscriptionLabel(input: {
	document?: Pick<StoredTranscriptionDocument, 'teiHeader'> | null;
	siglum?: string | null;
	fallbackId?: string | null;
}): string {
	const siglum = input.siglum?.trim();
	return (
		findOutdatedLabel(input.document?.teiHeader, siglum) ||
		siglum ||
		findShelfmark(input.document?.teiHeader) ||
		input.fallbackId?.slice(0, 8) ||
		'Untitled'
	);
}

export function formatWitnessSiglum(baseSiglum: string, handId: string, kind: WitnessKind): string {
	return kind === 'corrector' ? `${baseSiglum} ${handId}` : baseSiglum;
}

// Collations made while the siglum still held the shelfmark cite the INTF document number,
// so new ones must match them until the scholar updates the project's sigla.
function findOutdatedLabel(
	teiHeader: StoredTranscriptionDocument['teiHeader'],
	siglum: string | undefined
): string | undefined {
	if (siglum !== findShelfmark(teiHeader) || siglum === findGaNumber(teiHeader)) return undefined;
	return findIntfDocId(teiHeader);
}
