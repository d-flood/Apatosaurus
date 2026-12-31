import {
	addReferenceEditionUsed,
	type StoredTranscriptionDocument,
} from '$lib/transcription/content';

import { listReferenceEditions } from './catalog';
import { loadReferenceEdition } from './reference-edition-worker';
import { extractRange, listUnits, type ParsedReferenceEdition } from './source';
import { markReferenceEditionItems } from './unconfirmed';

/** Follows the order of the books in the edition. */
// prettier-ignore
export const NT_BOOKS = [
	'Matthew', 'Mark', 'Luke', 'John', 'Acts', 'Romans', '1 Corinthians', '2 Corinthians',
	'Galatians', 'Ephesians', 'Philippians', 'Colossians', '1 Thessalonians', '2 Thessalonians',
	'1 Timothy', '2 Timothy', 'Titus', 'Philemon', 'Hebrews', 'James', '1 Peter', '2 Peter',
	'1 John', '2 John', '3 John', 'Jude', 'Revelation',
];

/** Builds unconfirmed text from a range of `NT_BOOKS` indexes. */
export async function readByzantineText(
	firstBook: number,
	lastBook: number
): Promise<StoredTranscriptionDocument> {
	const entry = listReferenceEditions().find(({ id }) => id === 'robinson-pierpont')!;
	const document = seedBooks(await loadReferenceEdition(entry), firstBook, lastBook);
	return addReferenceEditionUsed(document, entry.id, entry.attribution);
}

export function seedBooks(
	source: ParsedReferenceEdition,
	firstBook: number,
	lastBook: number
): StoredTranscriptionDocument {
	const units = listUnits(source);
	const books = new Set(
		[...new Set(units.map(unit => unit.label.book))].slice(firstBook, lastBook + 1)
	);
	const chapters = Map.groupBy(
		units.filter(unit => books.has(unit.label.book)),
		unit => unit.label.chapter
	);
	return {
		type: 'transcriptionDocument',
		pages: [
			{
				type: 'page',
				id: '',
				pageId: `page-${crypto.randomUUID()}`,
				columns: [
					{
						type: 'column',
						number: 1,
						// Editing slows down noticeably when one line holds a whole book.
						lines: [...chapters.values()].map((chapter, index) => ({
							type: 'line',
							number: index + 1,
							items: markReferenceEditionItems(
								extractRange(source, chapter[0].position, chapter.at(-1)!.position)
							),
						})),
					},
				],
			},
		],
	};
}
