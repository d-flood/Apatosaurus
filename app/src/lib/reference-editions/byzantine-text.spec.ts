import { readFile } from 'node:fs/promises';

import { beforeAll, describe, expect, it } from 'vitest';

import { serializeTranscriptionDocument } from '$lib/transcription/content';

import { NT_BOOKS, seedBooks } from './byzantine-text';
import { parseReferenceEditionXml } from './parse';
import { listUnits, type ParsedReferenceEdition } from './source';

let source: ParsedReferenceEdition;

beforeAll(async () => {
	const xml = await readFile(
		new URL('../../../static/robinson-pierpont/byz.xml', import.meta.url),
		'utf8'
	);
	source = parseReferenceEditionXml(xml).source;
}, 30_000);

function linesOf(first: string, last: string) {
	const document = seedBooks(source, NT_BOOKS.indexOf(first), NT_BOOKS.indexOf(last));
	return JSON.parse(serializeTranscriptionDocument(document)).pages[0].columns[0].lines;
}

function wordsOf(line: any): string {
	return line.items
		.map((item: any) =>
			item.type === 'text' ? item.text : item.type === 'boundary' ? ' ' : ''
		)
		.join('');
}

describe('seedBooks', () => {
	it('names every book in the edition', () => {
		expect(new Set(listUnits(source).map(unit => unit.label.book)).size).toBe(NT_BOOKS.length);
	});

	it('gives each chapter its own line of unconfirmed text', () => {
		const lines = linesOf('Romans', 'Romans');
		expect(lines).toHaveLength(16);
		expect(wordsOf(lines[0])).toMatch(/^\s*παυλος δουλος ιησου χριστου/);
		for (const line of lines)
			for (const item of line.items)
				if (item.type === 'text')
					expect(item.marks).toContainEqual({ type: 'unconfirmed' });
	});

	it('spans several books without separating single-chapter ones wrongly', () => {
		const lines = linesOf('2 John', 'Jude');
		expect(lines).toHaveLength(3);
		expect(wordsOf(lines[2])).toMatch(/^\s*ιουδας ιησου χριστου δουλος/);
	});
});
