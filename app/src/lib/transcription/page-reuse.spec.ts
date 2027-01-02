import type { TranscriptionPage } from '@apatosaurus/tei-transcription';
import { describe, expect, it } from 'vitest';

import {
	coerceTranscriptionDocument,
	encodeTranscriptionDocument,
	type StoredTranscriptionDocument,
} from './content';
import { createPageReuse } from './page-reuse';

function page(id: string, text: string): TranscriptionPage {
	return {
		type: 'page',
		id,
		pageId: id,
		columns: [
			{
				type: 'column',
				number: 1,
				lines: [{ type: 'line', number: 1, items: [{ type: 'text', text, marks: [] }] }],
			},
		],
	};
}

const contentJson = (pages: TranscriptionPage[], fields: object = {}) =>
	JSON.stringify({ type: 'transcriptionDocument', pages, ...fields });

describe('createPageReuse', () => {
	it('hands out the same page while its JSON stays the same', () => {
		const reuse = createPageReuse();
		const first = reuse('t', contentJson([page('a', 'x'), page('b', 'y'), page('c', 'z')]))!;
		const edited = contentJson([
			page('n', 'new'),
			page('a', 'x'),
			page('b', 'yy'),
			page('c', 'z'),
		]);
		const second = reuse('t', edited)!;

		expect(second.document).toEqual(coerceTranscriptionDocument(edited));
		expect(second.memo).toBe(first.memo);
		expect(second.document.pages[1]).toBe(first.document.pages[0]);
		expect(second.document.pages[2]).not.toBe(first.document.pages[1]);
	});

	it('shares nothing between transcriptions', () => {
		const reuse = createPageReuse();
		const json = contentJson([page('a', 'x'), page('b', 'y')]);

		const first = reuse('t', json)!;
		const second = reuse('u', json)!;

		expect(second.memo).not.toBe(first.memo);
		expect(second.document.pages[0]).not.toBe(first.document.pages[0]);
	});

	it.each([
		['one page', contentJson([page('a', 'x')])],
		['no pages', contentJson([])],
		['page-like text', contentJson([page('a', '},{"type":"page",'), page('b', 'y')])],
		[
			'a page nested inside a page',
			contentJson([
				{ ...page('a', 'x'), nested: [1, page('n', 'n')] } as TranscriptionPage,
				page('b', 'y'),
			]),
		],
		[
			'a page list after the pages',
			contentJson([page('a', 'x'), page('b', 'y')], { extra: [1, page('e', 'e')] }),
		],
		[
			'pages that do not start with their type',
			contentJson([
				page('a', 'x'),
				Object.assign({ id: 'b' }, page('b', 'y')),
				page('c', 'z'),
			]),
		],
		['whitespace', JSON.stringify(JSON.parse(contentJson([page('a', 'x')])), null, 2)],
	])('reads content with %s as a full parse does', (_name, json) => {
		const reuse = createPageReuse();

		for (let save = 0; save < 2; save += 1)
			expect(JSON.stringify(reuse('t', json)?.document)).toBe(
				JSON.stringify(coerceTranscriptionDocument(json))
			);
	});

	it('rejects invalid content and recovers', () => {
		const reuse = createPageReuse();
		const json = contentJson([page('a', 'x'), page('b', 'y')]);

		expect(reuse('t', json.slice(0, -4))).toBeNull();
		expect(reuse('t', '{"type":"other"}')).toBeNull();
		expect(reuse('t', json)?.document).toEqual(coerceTranscriptionDocument(json));
	});
});

describe('encodeTranscriptionDocument', () => {
	it.each<[string, StoredTranscriptionDocument]>([
		['no pages', { type: 'transcriptionDocument', pages: [] }],
		[
			'pages between other fields',
			{
				referenceEditionsUsed: ['NA28'],
				type: 'transcriptionDocument',
				teiHeader: undefined,
				pages: [page('a', 'λόγος "\u0000\ud800'), page('b', '𐀀')],
				textAttrs: { 'xml:lang': 'grc' },
			},
		],
	])('equals the encoded JSON with %s', (_name, document) => {
		expect(new TextDecoder().decode(encodeTranscriptionDocument(document))).toBe(
			JSON.stringify(document)
		);
	});
});
