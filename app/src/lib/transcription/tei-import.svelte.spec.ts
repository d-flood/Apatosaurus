import { describe, expect, it } from 'vitest';

import { prepareTeiImport, readTeiFile, selectTeiFiles } from './tei-import';

function tei(header: string) {
	return `<TEI xmlns="http://www.tei-c.org/ns/1.0"><teiHeader><fileDesc>${header}</fileDesc></teiHeader><text><body><pb n="1r"/><cb n="1"/><lb n="1"/><w>λογος</w></body></text></TEI>`;
}

describe('prepareTeiImport', () => {
	it('names the witness from the TEI header', () => {
		const prepared = prepareTeiImport(
			tei(
				'<titleStmt><title type="document" n="01" key="20001">Romans in 01</title><respStmt><resp>Transcribed by</resp><name>INTF</name></respStmt></titleStmt><sourceDesc><msDesc><msIdentifier><settlement>London</settlement><repository>British Library</repository><idno>Add MS 43725</idno></msIdentifier></msDesc></sourceDesc>'
			),
			{ title: 'file', siglum: 'file' }
		);

		expect(prepared.metadata).toEqual({
			title: 'Romans in 01',
			siglum: '01',
			transcriber: 'INTF',
			repository: 'British Library',
			settlement: 'London',
		});
		expect(prepared.matchKeys).toEqual(['01|romans in 01', 'add ms 43725|romans in 01']);
	});

	it('names the witness after its file when the header is sparse', async () => {
		const prepared = await readTeiFile(new File([tei('<titleStmt/>')], 'Lavra B 64.xml'));

		expect(prepared.metadata).toEqual({ title: 'Lavra B 64', siglum: 'Lavra B 64' });
	});

	it('throws on malformed XML', () => {
		expect(() =>
			prepareTeiImport('<TEI><teiHeader>', { title: 'bad', siglum: 'bad' })
		).toThrow();
	});
});

describe('selectTeiFiles', () => {
	it('keeps XML files sorted by path', () => {
		const files = [
			new File([''], 'b.XML'),
			new File([''], 'notes.txt'),
			new File([''], 'a.xml'),
		];

		expect(selectTeiFiles(files).map(file => file.name)).toEqual(['a.xml', 'b.XML']);
	});
});
