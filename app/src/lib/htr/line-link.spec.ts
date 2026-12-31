import { describe, expect, it } from 'vitest';

import { lineLinkAtPoint } from './line-link';
import { matchWords } from './match-words';
import { linesOnImage, buildSurface } from './zones';
import type { HtrPage } from './service.svelte';

describe('pairing words with their boxes', () => {
	const words = 'εν αρχη ην ο λογος και ο λογος ην προς τον θεον'.split(' ');
	const widths = words.map((word, index) => word.length * 20 + ((index * 7) % 11) - 5);
	const match = (text: string) =>
		matchWords(
			text.split(' ').map(word => word.length),
			widths
		);

	it('pairs them in order while there are as many of each', () => {
		expect(matchWords([9, 1], [10, 90])).toEqual([[0], [1]]);
	});

	it('gives a joined word both boxes and leaves the others alone', () => {
		const matches = match('εν αρχη ην ο λογος και ολογος ην προς τον θεον');
		expect(matches).toEqual([[0], [1], [2], [3], [4], [5], [6, 7], [8], [9], [10], [11]]);
	});

	it('gives both halves of a split word its box', () => {
		const matches = match('εν αρ χη ην ο λογος και ο λογος ην προς τον θεον');
		expect(matches.slice(0, 4)).toEqual([[0], [1], [1], [2]]);
		expect(matches.at(-1)).toEqual([11]);
	});

	it('finds nothing for a line without words or boxes', () => {
		expect(matchWords([], [10])).toEqual([]);
		expect(matchWords([3], [])).toEqual([[]]);
	});
});

describe('finding a line on an image', () => {
	const page: HtrPage = {
		regions: [
			{
				id: 'r1',
				type: 'lemma',
				box: [0, 0, 1000, 200],
				polygon: [],
				lines: ['slanted'],
			},
		],
		lines: [
			{
				id: 'slanted',
				column: 1,
				margin: false,
				text: 'εν αρχη',
				box: [100, 100, 800, 100],
				polygon: [
					[100, 100],
					[900, 150],
					[900, 200],
					[100, 150],
				],
				words: [
					{ text: 'εν', box: [100, 100, 200, 60] },
					{ text: 'αρχη', box: [400, 120, 500, 80] },
				],
			},
			{
				id: 'title',
				column: 1,
				margin: true,
				text: 'τιτλος',
				box: [100, 0, 300, 40],
				polygon: [],
			},
		],
	};
	const surface = buildSurface(
		'page-a',
		'canvas-1',
		{ gramma: '3.1.7', image: { width: 1000, height: 400 }, pages: [page] },
		page
	);
	const surfaces = new Map([['page-a', surface]]);
	const lines = linesOnImage(surfaces, 'canvas-1', ['page-a']);

	it('reads back lines in regions and in the margin', () => {
		expect(lines.map(line => line.id)).toEqual(['htr-page-a-slanted', 'htr-page-a-title']);
		expect(linesOnImage(surfaces, 'canvas-2', ['page-a'])).toEqual([]);
		expect(linesOnImage(surfaces, 'canvas-1', [])).toEqual([]);
	});

	it('follows the outline of the line, not its box', () => {
		const pageId = 'page-a';
		const lineId = 'htr-page-a-slanted';
		expect(lineLinkAtPoint(lines, 0.2, 0.32)).toEqual({ pageId, lineId, words: [0] });
		expect(lineLinkAtPoint(lines, 0.35, 0.35)).toEqual({ pageId, lineId, words: [] });
		expect(lineLinkAtPoint(lines, 0.8, 0.26)).toBeNull();
		expect(lineLinkAtPoint(lines, 0.2, 0.05)?.lineId).toBe('htr-page-a-title');
	});
});
