import { describe, expect, it } from 'vitest';
import {
	createMemo,
	independentPageRuns,
	serializeProseMirrorToTei,
	serializeTei,
	toProseMirror,
	type LineItem,
	type TextMark,
	type TranscriptionDocument,
	type TranscriptionLine,
	type TranscriptionPage,
} from '../src/index';

const correction: TextMark = {
	type: 'correction',
	attrs: {
		corrections: [
			{
				hand: 'corrector',
				content: [{ type: 'text', text: 'alfa', marks: [] }],
				readingAttrs: { type: 'corr' },
			},
		],
	},
};
const text = (value: string, ...marks: TextMark[]): LineItem => ({
	type: 'text',
	text: value,
	marks,
});
const corrected = text('alpha', correction);
const gap: LineItem = { type: 'gap', attrs: { reason: 'lacuna' } };
const milestone = (kind: 'book' | 'chapter' | 'verse', attrs: Record<string, string>): LineItem =>
	({ type: 'milestone', kind, attrs }) as LineItem;

type Line = LineItem[] | { wrapped: true; items: LineItem[] };
const wrapped = (...items: LineItem[]): Line => ({ wrapped: true, items });

function page(id: string, ...lines: Line[]): TranscriptionPage {
	return {
		type: 'page',
		id,
		pageId: id,
		columns: [
			{
				type: 'column',
				number: 1,
				lines: lines.map((line, index): TranscriptionLine => ({
					type: 'line',
					number: index + 1,
					...(Array.isArray(line) ? { items: line } : line),
				})),
			},
		],
	};
}

const pagesOf = (...pages: TranscriptionPage[]): TranscriptionDocument => ({
	type: 'transcriptionDocument',
	pages,
});

const layouts: [string, number[], TranscriptionPage[]][] = [
	['separate pages', [1, 1], [page('a', [text('x')]), page('b', [text('y')])]],
	['a word broken across pages', [2], [page('a', [text('x')]), page('b', wrapped(text('y')))]],
	[
		'a correction spanning pages',
		[2, 1],
		[page('a', [corrected]), page('b', [corrected], [text('y')]), page('c', [corrected])],
	],
	[
		'a corrected word that wraps before the page break',
		[2],
		[page('a', [corrected], wrapped()), page('b', [corrected])],
	],
	[
		'a gap that a corrected word on the next page continues',
		[3],
		[page('a', [corrected]), page('b', [gap]), page('c', wrapped(corrected))],
	],
	['a page without lines', [3], [page('a', [text('x')]), page('b'), page('c', [text('y')])]],
	[
		'verses and divisions open across pages',
		[1, 1, 1],
		[
			page('a', [
				milestone('book', { book: 'Romans' }),
				milestone('chapter', { book: 'Romans', chapter: '1' }),
				milestone('verse', { book: 'Romans', chapter: '1', verse: '1' }),
				text('x'),
			]),
			page('b', [text('y'), milestone('chapter', { book: 'Romans', chapter: '2' })]),
			page('c', [milestone('verse', { book: 'Romans', chapter: '2', verse: '1' }), text('z')]),
		],
	],
];

describe('page by page serialization', () => {
	it.each(layouts)('splits %s into runs', (_name, lengths, pages) => {
		const runs = independentPageRuns(pages);

		expect(runs.map(run => run.length)).toEqual(lengths);
		expect(runs.flat()).toEqual(pages);
	});

	it.each(layouts)('writes %s as the whole document does', (_name, _lengths, pages) => {
		const document = pagesOf(...pages);

		expect(serializeTei(document)).toBe(
			serializeProseMirrorToTei(toProseMirror(document), undefined, document)
		);
	});

	it('writes unchanged pages again when the pages before them change what is open', () => {
		const memo = createMemo();
		const pages = layouts.at(-1)![2];
		for (const shown of [pages, pages.slice(1), [pages[0], pages[2]], pages.toReversed(), pages])
			expect(serializeTei(pagesOf(...shown), undefined, memo)).toBe(
				serializeTei(pagesOf(...shown))
			);
	});

	it('computes a page once until its arguments change', () => {
		const memo = createMemo();
		const calls: string[] = [];
		const compute = (key: TranscriptionPage, suffix: string) => {
			calls.push(key.id + suffix);
			return calls.length;
		};
		const a = page('a');

		expect(memo(compute, a, '1')).toBe(1);
		expect(memo(compute, a, '1')).toBe(1);
		expect(memo(compute, a, '2')).toBe(2);
		expect(memo(compute, page('a'), '2')).toBe(3);
		expect(calls).toEqual(['a1', 'a2', 'a2']);
	});
});
