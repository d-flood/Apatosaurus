import { describe, expect, it } from 'vitest';

import { hashContent } from './content-hash';
import { teiContentHash, teiHashes } from './tei-content';

describe('teiHashes', () => {
	it.each([
		['no header', '<TEI><text>λόγος</text></TEI>'],
		['a plain header', '<TEI><teiHeader><p>α</p></teiHeader><text>λόγος</text></TEI>'],
		[
			'fields that are not content',
			'<TEI><teiHeader>\n<idno type="apatosaurus-based-on">ά</idno>' +
				'\n<bibl type="apatosaurus-origin"/>' +
				'\n<revisionDesc><change>ὁ</change></revisionDesc></teiHeader>' +
				'<text><revisionDesc>λόγος</revisionDesc></text></TEI>',
		],
	])('equals hashing the file and its content apart with %s', async (_name, xml) => {
		expect(await teiHashes(xml)).toEqual({
			fileHash: await hashContent(xml),
			contentHash: await teiContentHash(xml),
		});
	});
});
