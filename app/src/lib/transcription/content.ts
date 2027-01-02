import {
	normalizeDocument,
	unmemoized,
	type Memo,
	type TranscriptionDocument,
	type TranscriptionPage,
} from '@apatosaurus/tei-transcription';
import { concatBytes } from '$lib/storage/content-hash';

export type StoredTranscriptionDocument = TranscriptionDocument;

export const TRANSCRIPTION_FORMAT = 'normalized_ast_v3';

export const EMPTY_TRANSCRIPTION_DOC: StoredTranscriptionDocument = {
	type: 'transcriptionDocument',
	pages: [],
};

function isTranscriptionDocument(value: unknown): value is StoredTranscriptionDocument {
	return (
		typeof value === 'object' &&
		value !== null &&
		'type' in value &&
		(value as { type?: unknown }).type === 'transcriptionDocument' &&
		Array.isArray((value as { pages?: unknown }).pages)
	);
}

export function coerceTranscriptionDocument(
	value: unknown,
	memo: Memo = unmemoized
): StoredTranscriptionDocument | null {
	if (isTranscriptionDocument(value)) {
		return normalizeDocumentFields(normalizeDocument(value, memo));
	}

	if (typeof value !== 'string') return null;

	try {
		const parsed = JSON.parse(value);
		return isTranscriptionDocument(parsed)
			? normalizeStoredTranscriptionDocument(parsed)
			: null;
	} catch {
		return null;
	}
}

export function serializeTranscriptionDocument(document: StoredTranscriptionDocument): string {
	return JSON.stringify(normalizeStoredTranscriptionDocument(document));
}

/** UTF-8 of `JSON.stringify(document)`, with each page encoded through `memo`. */
export function encodeTranscriptionDocument(
	document: StoredTranscriptionDocument,
	memo: Memo = unmemoized
): Uint8Array<ArrayBuffer> {
	const encoder = new TextEncoder();
	const parts: Uint8Array[] = [];
	let text = '{';
	for (const [key, value] of Object.entries(document)) {
		if (value === undefined) continue;
		if (text !== '{') text += ',';
		text += `${JSON.stringify(key)}:`;
		if (key !== 'pages') {
			text += JSON.stringify(value);
			continue;
		}
		text += '[';
		document.pages.forEach((page, index) => {
			parts.push(encoder.encode(index === 0 ? text : ','), memo(encodePage, page));
			text = '';
		});
		text += ']';
	}
	parts.push(encoder.encode(`${text}}`));
	return concatBytes(parts);
}

const encodePage = (page: TranscriptionPage) => new TextEncoder().encode(JSON.stringify(page));

const PAGES_PREFIX = '{"type":"transcriptionDocument","pages":[';

/** Equals `serializeTranscriptionDocument` for a document whose pages are already normalized and serialized as `pageJson`. */
export function serializeNormalizedPagesDocument(
	document: StoredTranscriptionDocument,
	pageJson: string[]
): string {
	const stored = normalizeDocumentFields(document);
	const head = JSON.stringify({ ...stored, pages: [] });
	if (!head.startsWith(`${PAGES_PREFIX}]`)) return JSON.stringify(stored);
	return `${PAGES_PREFIX}${pageJson.join(',')}${head.slice(PAGES_PREFIX.length)}`;
}

export function getReferenceEditionsUsed(document: StoredTranscriptionDocument): string[] {
	return [...(document.referenceEditionsUsed || [])];
}

export function getReferenceEditionAttributions(
	document: StoredTranscriptionDocument
): Record<string, string> {
	return { ...(document.referenceEditionAttributions || {}) };
}

export function addReferenceEditionUsed(
	document: StoredTranscriptionDocument,
	editionId: string,
	attribution?: string
): StoredTranscriptionDocument {
	const normalizedId = editionId.trim();
	if (!normalizedId) return document;
	const normalizedAttribution = attribution?.trim();
	return {
		...document,
		referenceEditionsUsed: [
			...new Set([...(document.referenceEditionsUsed || []), normalizedId]),
		],
		...(normalizedAttribution
			? {
					referenceEditionAttributions: {
						...(document.referenceEditionAttributions || {}),
						[normalizedId]: normalizedAttribution,
					},
				}
			: {}),
	};
}

function normalizeStoredTranscriptionDocument(
	document: StoredTranscriptionDocument
): StoredTranscriptionDocument {
	return normalizeDocumentFields(normalizeDocument(document));
}

function normalizeDocumentFields(
	normalized: StoredTranscriptionDocument
): StoredTranscriptionDocument {
	const referenceEditionsUsed = normalized.referenceEditionsUsed
		?.filter((editionId): editionId is string => typeof editionId === 'string')
		.map(editionId => editionId.trim())
		.filter(Boolean);
	const usedEditionIds = new Set(referenceEditionsUsed);
	const referenceEditionAttributions = Object.fromEntries(
		Object.entries(normalized.referenceEditionAttributions || {}).flatMap(
			([editionId, attribution]) => {
				const normalizedId = editionId.trim();
				const normalizedAttribution =
					typeof attribution === 'string' ? attribution.trim() : '';
				return normalizedId && normalizedAttribution && usedEditionIds.has(normalizedId)
					? [[normalizedId, normalizedAttribution]]
					: [];
			}
		)
	);

	return {
		...normalized,
		...(referenceEditionsUsed && referenceEditionsUsed.length > 0
			? { referenceEditionsUsed: [...new Set(referenceEditionsUsed)] }
			: {}),
		...(Object.keys(referenceEditionAttributions).length > 0
			? { referenceEditionAttributions }
			: {}),
	};
}

export function mergeWithCanonicalDocument(
	baseDocument: StoredTranscriptionDocument,
	editorDocument: StoredTranscriptionDocument
): StoredTranscriptionDocument {
	return {
		...editorDocument,
		metadata: baseDocument.metadata,
		header: baseDocument.header,
		teiAttrs: baseDocument.teiAttrs,
		textAttrs: baseDocument.textAttrs,
		bodyAttrs: baseDocument.bodyAttrs,
		teiHeader: baseDocument.teiHeader,
		front: baseDocument.front,
		back: baseDocument.back,
		textLeading: baseDocument.textLeading,
		textBetweenFrontBody: baseDocument.textBetweenFrontBody,
		textBetweenBodyBack: baseDocument.textBetweenBodyBack,
		textTrailing: baseDocument.textTrailing,
		resourceNodes: baseDocument.resourceNodes,
		nestedTei: baseDocument.nestedTei,
		facsimile: baseDocument.facsimile,
		standOff: baseDocument.standOff,
		sourceDoc: baseDocument.sourceDoc,
		referenceEditionsUsed: baseDocument.referenceEditionsUsed,
		referenceEditionAttributions: baseDocument.referenceEditionAttributions,
	};
}
