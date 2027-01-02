import {
	createMemo,
	normalizeDocument,
	type Memo,
	type TranscriptionPage,
} from '@apatosaurus/tei-transcription';
import { coerceTranscriptionDocument, type StoredTranscriptionDocument } from './content';

/** Coerced content, and the memo that holds what earlier saves derived from its unchanged pages. */
export interface ReusableContent {
	document: StoredTranscriptionDocument;
	memo: Memo;
}

const PAGES_START = '{"type":"transcriptionDocument","pages":[';
const PAGE_START = '{"type":"page",';

/**
 * Coerces the content of one transcription after another, handing out the same page objects while
 * their JSON stays the same. Nothing may mutate the pages.
 */
export function createPageReuse() {
	let heldId: string | undefined;
	let memo = createMemo();
	let pagesByJson = new Map<string, TranscriptionPage[]>();

	return (transcriptionId: string, contentJson: string): ReusableContent | null => {
		if (heldId !== transcriptionId) {
			heldId = transcriptionId;
			memo = createMemo();
			pagesByJson = new Map();
		}
		const held = pagesByJson;
		pagesByJson = new Map();
		const document =
			coerceByPage(contentJson, json => {
				const pages = held.get(json) ?? coercePages(json);
				pagesByJson.set(json, pages);
				return pages;
			}) ?? coerceTranscriptionDocument(contentJson);
		return document && { document, memo };
	};
}

// Each part must parse as whole array elements on its own, so a marker nested inside a page fails.
function coerceByPage(
	contentJson: string,
	readPages: (pagesJson: string) => TranscriptionPage[]
): StoredTranscriptionDocument | null {
	if (!contentJson.startsWith(PAGES_START)) return null;
	const [first, ...others] = contentJson.slice(PAGES_START.length).split(`,${PAGE_START}`);
	const last = others.pop();
	if (last === undefined) return null;
	const end = coerceTranscriptionDocument(`${PAGES_START}${PAGE_START}${last}`);
	if (!end) return null;
	try {
		return {
			...end,
			pages: [
				...readPages(first),
				...others.flatMap(json => readPages(`${PAGE_START}${json}`)),
				...end.pages,
			],
		};
	} catch {
		return null;
	}
}

function coercePages(pagesJson: string): TranscriptionPage[] {
	return normalizeDocument({
		type: 'transcriptionDocument',
		pages: JSON.parse(`[${pagesJson}]`),
	}).pages;
}
