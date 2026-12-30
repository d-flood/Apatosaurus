import type { TeiHeaderInfo, TranscriptionDocument } from '@apatosaurus/tei-transcription';

import type { TranscriptionRecord } from '$lib/transcription/model';

import { findSiglum } from './witness-names';

type MetadataPatchKeys =
	'title' | 'transcriber' | 'repository' | 'settlement' | 'siglum' | 'language';

export type TranscriptionRecordMetadataPatch = Partial<
	Pick<TranscriptionRecord, MetadataPatchKeys>
>;

export function extractTranscriptionRecordMetadataPatch(
	document: Pick<TranscriptionDocument, 'metadata' | 'header' | 'teiHeader'>
): TranscriptionRecordMetadataPatch {
	const metadata = document.metadata;
	const header = document.header;
	const title = firstNonEmpty(metadata?.title, findPreferredTitle(header)) || undefined;
	const transcriber =
		firstNonEmpty(metadata?.transcriber, findTranscriberName(header)) || undefined;
	const repository =
		firstNonEmpty(metadata?.repository, header?.msIdentifier?.repository) || undefined;
	const settlement =
		firstNonEmpty(metadata?.settlement, header?.msIdentifier?.settlement) || undefined;
	const siglum =
		firstNonEmpty(findSiglum(document.teiHeader), metadata?.idno, header?.msIdentifier?.idno) ||
		undefined;
	const language = firstNonEmpty(metadata?.language, header?.language) || undefined;

	return compactPatch({
		title,
		transcriber,
		repository,
		settlement,
		siglum,
		language,
	});
}

function findPreferredTitle(header: TeiHeaderInfo | undefined): string | undefined {
	if (!header?.titles?.length) return undefined;
	return (
		header.titles.find(title => title.type === 'document')?.text ||
		header.titles.find(title => title.type === 'short')?.text ||
		header.titles[0]?.text
	);
}

function findTranscriberName(header: TeiHeaderInfo | undefined): string | undefined {
	return header?.responsibilities?.find(resp => /transcrib/i.test(resp.resp))?.name;
}

function firstNonEmpty(...values: Array<string | null | undefined>): string | undefined {
	for (const value of values) {
		const trimmed = value?.trim();
		if (trimmed) return trimmed;
	}
	return undefined;
}

function compactPatch<T extends Record<string, string | undefined>>(patch: T): Partial<T> {
	return Object.fromEntries(
		Object.entries(patch).filter(([, value]) => typeof value === 'string' && value.length > 0)
	) as Partial<T>;
}
