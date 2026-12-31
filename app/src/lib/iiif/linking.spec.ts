import { describe, expect, it } from 'vitest';

import {
	isPaired,
	matchPagesToImages,
	newPageIndex,
	normalizeFolio,
	pairInOrder,
	suggestPageName,
} from './linking';
import type { CanvasRef, PageCanvasLink } from './types';

const canvas = (order: number, canvasLabel: string): CanvasRef => ({
	manifestId: 'm',
	canvasId: `c${order}`,
	canvasLabel,
	canvasOrder: order,
	imageServiceUrl: null,
	thumbnailUrl: null,
});
const page = (order: number, pageName: string) => ({
	pageId: `p${order}`,
	pageName,
	pageOrder: order,
	labels: [pageName],
});
const link = (pageId: string, canvasOrder: number) => ({ pageId, canvasOrder }) as PageCanvasLink;

describe('normalizeFolio', () => {
	it.each([
		['f. 012 recto', '12r'],
		['Folio 1v', '1v'],
		['fol. 7', '7'],
		['', null],
	])('reads %s as %s', (value, expected) => expect(normalizeFolio(value)).toBe(expected));
});

describe('isPaired', () => {
	it('ignores links to deleted pages, other images and other sources', () => {
		const image = { source: { id: 's', manifestUrl: 'm' }, canvas: canvas(1, '1r') };
		const saved = { pageId: 'p1', manifestSourceId: 's', canvasId: 'c1' } as PageCanvasLink;
		const pages = [page(1, '1r')];
		expect(isPaired(image, [saved], pages)).toBe(true);
		expect(isPaired(image, [saved], [page(2, '1v')])).toBe(false);
		expect(isPaired(image, [{ ...saved, canvasId: 'c2' }], pages)).toBe(false);
		expect(isPaired(image, [{ ...saved, manifestSourceId: 't' }], pages)).toBe(false);
	});
});

describe('matchPagesToImages', () => {
	it('reads CSNTM folios without their filename, access or scripture labels', () => {
		const labels = [
			'M_BI_GRC_CodexSinaiticus_1r',
			'🔒2️⃣ 016b w1 | Romans 12:10-13:1',
			'0021 | Acts 1:22-26',
		];
		const images = labels.map((label, index) => ({
			...canvas(index + 1, label),
			manifestId: 'https://collections.csntm.org/manifest/',
		}));
		const pages = [page(1, '1r'), page(2, '16v'), page(3, '21')];
		expect(matchPagesToImages(pages, images).map(pair => pair.canvas.canvasLabel)).toEqual(
			labels
		);
		expect(matchPagesToImages(pages, [canvas(1, labels[1])])).toEqual([]);
	});

	it('pairs equal folios and leaves repeated ones alone', () => {
		const pairs = matchPagesToImages(
			[page(1, '1r'), page(2, '1v'), page(3, '2r')],
			[canvas(1, 'f. 1r'), canvas(2, '1v'), canvas(3, '1v'), canvas(4, 'Folio 2 recto')]
		);
		expect(pairs.map(pair => [pair.page.pageId, pair.canvas.canvasId])).toEqual([
			['p1', 'c1'],
			['p3', 'c4'],
		]);
	});
});

describe('pairInOrder', () => {
	it('pairs onward from the chosen page and image until either runs out', () => {
		const pairs = pairInOrder(
			[page(1, 'a'), page(2, 'b'), page(3, 'c'), page(4, 'd')],
			[canvas(1, ''), canvas(2, ''), canvas(3, ''), canvas(4, '')],
			'p2',
			'c3'
		);
		expect(pairs.map(pair => [pair.page.pageId, pair.canvas.canvasId])).toEqual([
			['p2', 'c3'],
			['p3', 'c4'],
		]);
	});
});

describe('newPageIndex', () => {
	const pages = [page(1, '1r'), page(2, '1v'), page(3, '3r')];

	it('places a page after the nearest earlier image', () => {
		const links = [link('p1', 1), link('p2', 1), link('p3', 5)];
		expect(newPageIndex(pages, links, canvas(3, '2r'))).toBe(2);
		expect(newPageIndex(pages, links, canvas(9, '4r'))).toBe(3);
	});

	it('places a page before the first later image, or last without links', () => {
		expect(newPageIndex(pages, [link('p2', 4)], canvas(1, '1r'))).toBe(1);
		expect(newPageIndex(pages, [], canvas(1, '1r'))).toBe(3);
		expect(newPageIndex([], [], canvas(1, '1r'))).toBe(0);
	});
});

describe('suggestPageName', () => {
	it('uses the folio in the image label', () => {
		expect(suggestPageName(canvas(1, 'Folio 012 verso'), '11v', [])).toBe('12v');
	});

	it('uses only the folio of a CSNTM label', () => {
		const csntm = (label: string) => ({
			...canvas(1, label),
			manifestId: 'https://collections.csntm.org/manifest/',
		});
		expect(suggestPageName(csntm('🔒2️⃣ 016b w1 | Romans 12:10-13:1'), null, [])).toBe('16v');
		expect(suggestPageName(csntm('0021 | Acts 1:22-26'), null, [])).toBe('0021');
	});

	it('continues from the previous page when the label is taken or has no folio', () => {
		expect(suggestPageName(canvas(1, '11v'), '11v', ['11v'])).toBe('12r');
		expect(suggestPageName(canvas(7, 'Image 7'), '3r', ['3r'])).toBe('3v');
	});

	it('falls back to the image label', () => {
		expect(suggestPageName(canvas(7, 'Image 7'), null, [])).toBe('Image 7');
	});
});
