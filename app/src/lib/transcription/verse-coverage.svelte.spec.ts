import { describe, expect, it } from 'vitest';
import { importTEIDocument } from '$lib/tei/tei-importer';
import { describeVerseCoverage } from './verse-coverage';

function coverage(body: string) {
	return describeVerseCoverage(
		importTEIDocument(
			`<TEI xmlns="http://www.tei-c.org/ns/1.0"><teiHeader><fileDesc><titleStmt/></fileDesc></teiHeader><text><body><pb n="1r"/><cb n="1"/><lb n="1"/>${body}</body></text></TEI>`
		)
	);
}

function book(name: string, verses: string[]) {
	const chapters = Map.groupBy(verses, verse => verse.split('.')[0]);
	const text = [...chapters].map(
		([chapter, ids]) =>
			`<div type="chapter" n="${name}.${chapter}">${ids.map(id => `<ab n="${name}.${id}"><w>λογος</w></ab>`).join('')}</div>`
	);
	return `<div type="book" n="${name}">${text.join('')}</div>`;
}

describe('describeVerseCoverage', () => {
	it('groups consecutive chapters by book', () => {
		const text = book('Rom', ['1.1', '2.4', '2.5', '16.1']) + book('1Cor', ['2.1']);
		expect(coverage(text)).toBe('Rom 1–2, 16; 1Cor 2');
	});

	it('is empty when the text has no verse numbers', () => {
		expect(coverage('<w>λογος</w>')).toBe('');
	});
});
