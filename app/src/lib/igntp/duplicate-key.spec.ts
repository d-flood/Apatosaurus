import { describe, expect, it } from 'vitest';

import { buildTranscriptionMatchKeys } from './duplicate-key';

describe('buildTranscriptionMatchKeys', () => {
	it('separates books and supplements of one manuscript', () => {
		expect(buildTranscriptionMatchKeys({ siglum: ' P46 ', title: 'Romans in P46' })).toEqual([
			'p46|romans in p46',
		]);
		expect(buildTranscriptionMatchKeys({ siglum: 'P46', title: 'Galatians in P46' })).toEqual([
			'p46|galatians in p46',
		]);
	});

	it('also matches a copy whose siglum is still the shelfmark', () => {
		const imported = buildTranscriptionMatchKeys({ siglum: 'MS 43725', title: 'Romans in 01' });
		expect(
			buildTranscriptionMatchKeys({
				siglum: '01',
				shelfmark: 'MS 43725',
				title: 'Romans in 01',
			})
		).toContain(imported[0]);
	});

	it('falls back to the title and returns nothing without one', () => {
		expect(buildTranscriptionMatchKeys({ siglum: ' ', title: ' Codex Bezae ' })).toEqual([
			'codex bezae',
		]);
		expect(buildTranscriptionMatchKeys({ siglum: '', title: '' })).toEqual([]);
	});
});
