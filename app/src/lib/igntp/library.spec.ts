import { describe, expect, it } from 'vitest';

import { igntpCatalog } from './catalog';
import { findIgntpBooks } from './library';

function bookNames(gaNumber: string) {
	return findIgntpBooks(igntpCatalog, gaNumber).map(book => book.name);
}

describe('findIgntpBooks', () => {
	it('lists each book of a manuscript', () => {
		expect(bookNames('P46')).toEqual(['Ephesians', 'Galatians', 'Romans']);
	});

	it('tells majuscule 01 from minuscule 1', () => {
		expect(bookNames('01')).toContain('2 Thessalonians');
		expect(findIgntpBooks(igntpCatalog, '1').every(book => book.entry.siglum === '1')).toBe(
			true
		);
	});

	it('does not offer an Old Latin manuscript that shares the number', () => {
		const latin = igntpCatalog.groups.find(
			group => group.name === 'Romans_Latin_transcriptions'
		);
		expect(latin?.entries.some(entry => entry.siglum === '51')).toBe(true);
		for (const { entry } of findIgntpBooks(igntpCatalog, '51'))
			expect(entry.directory).toMatch(/_Greek_/);
	});

	it('leaves out files the editor cannot open', () => {
		const unsupported = igntpCatalog.groups
			.filter(group => group.name === 'John_Greek_transcriptions')
			.flatMap(group => group.entries)
			.find(entry => !entry.isSupported)!;
		expect(bookNames(unsupported.siglum)).not.toContain('John');
	});
});
