import { afterEach, describe, expect, it, vi } from 'vitest';

import exampleIntf from './example_intf.json';
import { loadImageSource } from './image-sources';
import { listManifestCanvases } from './canvases';
import { parseGaNumber, parseIntfManuscript, restrictedImageDocId } from './intf';

afterEach(() => vi.unstubAllGlobals());

const intfResponse = (pages: object[], extra: object = {}) =>
	JSON.stringify({
		status: 'success',
		data: {
			manuscript: {
				docID: 20001,
				gaNum: 1,
				primaryName: 1,
				lang: 'g',
				shelfInstances: {
					shelfInstance: {
						shelfNumber: 'Add. 43725',
						institution: { name: 'British Library', place: 'London' },
					},
				},
				pages: { page: pages },
				...extra,
			},
		},
	});
const intfPage = (folio: string, sortOrder: string, ...images: object[]) => ({
	pageID: Number(sortOrder),
	folio,
	sortOrder,
	images: { image: images.length === 1 ? images[0] : images },
});
const open = (name: string) => ({
	webFriendlyURL: `https://ntmss.info/images/webfriendly/${name}.jpg`,
	thumbURL: `https://ntmss.info/images/thumbs/${name}.jpg`,
});
const locked = {
	accessLevel: 1,
	webFriendlyURL: 'https://ntvmr.uni-muenster.de/images/protected1.png',
};
const unlocked = (name: string) => ({ ...open(name), accessLevel: 1 });

function stubImages(...broken: string[]) {
	vi.stubGlobal(
		'Image',
		class {
			src = '';
			naturalWidth = 600;
			naturalHeight = 800;
			decode() {
				return broken.includes(this.src)
					? Promise.reject(new Error('broken'))
					: Promise.resolve();
			}
		}
	);
}

describe('parseGaNumber', () => {
	it.each([
		['P46', 'P46'],
		['p 46', 'P46'],
		['GA 01', '01'],
		['𝔓46', 'P46'],
		['L60', 'L60'],
		['Private 12', null],
		['https://ex.test/1', null],
	])('reads %s as %s', (value, expected) => expect(parseGaNumber(value)).toBe(expected));
});

describe('INTF manuscripts', () => {
	it('tells 01 from 1 and reads where the manuscript is kept', () => {
		const manuscript = parseIntfManuscript(
			intfResponse([intfPage('2r', '20', open('b')), intfPage('1r', '10', open('a'))])
		);
		expect(manuscript).toMatchObject({
			gaNumber: '01',
			language: 'grc',
			repository: 'British Library',
			settlement: 'London',
			shelfmark: 'Add. 43725',
		});
		expect(manuscript.images.map(image => image.label)).toEqual(['1r', '2r']);
	});

	it('uses one open image per page and reports pages without any', async () => {
		vi.stubGlobal('fetch', async () => ({
			ok: true,
			text: async () =>
				intfResponse([
					intfPage('1r', '1', locked, { uri: 'https://lib.test/1r.jpg' }, open('1r')),
					intfPage('1v', '2'),
				]),
		}));
		const source = await loadImageSource('01');
		expect(listManifestCanvases(source.manifestJson)).toMatchObject([
			{ canvasLabel: '1r', thumbnailUrl: 'https://ntmss.info/images/thumbs/1r.jpg' },
		]);
		expect(source.notice).toContain('1 of 2 pages');
	});

	it('saves the same images whether or not the reader may open the restricted ones', () => {
		const publicly = parseIntfManuscript(
			intfResponse([intfPage('1r', '1', open('1r')), intfPage('1v', '2', locked)])
		);
		const asExpert = parseIntfManuscript(
			intfResponse([intfPage('1r', '1', open('1r')), intfPage('1v', '2', unlocked('1v'))])
		);
		const saved = asExpert.images.map(image => image.image_url);
		expect(saved).toEqual(publicly.images.map(image => image.image_url));
		expect(asExpert.manifestUrl).toBe(publicly.manifestUrl);
		expect(saved.map(restrictedImageDocId)).toEqual([null, '20001']);
		expect(publicly.unlockedImages).toEqual({});
		expect(asExpert.unlockedImages).toEqual({ [saved[1]]: open('1v').webFriendlyURL });
	});

	it('prefers an open image to a restricted one of the same page', () => {
		const manuscript = parseIntfManuscript(
			intfResponse([intfPage('1r', '1', unlocked('better'), open('1r'))])
		);
		expect(manuscript.images[0].image_url).toBe(open('1r').webFriendlyURL);
		expect(manuscript.unlockedImages).toEqual({});
	});

	it('names an unknown GA number', async () => {
		vi.stubGlobal('fetch', async () => ({ ok: true, text: async () => '{"result":"error"}' }));
		await expect(loadImageSource('9999')).rejects.toThrow('GA number 9999');
	});
});

describe('links', () => {
	it('opens a IIIF manifest, also from a viewer link', async () => {
		const fetchMock = vi.fn(async () => ({
			ok: true,
			json: async () => ({
				type: 'Manifest',
				label: { en: ['Codex'] },
				items: [{ id: 'c1' }],
			}),
		}));
		vi.stubGlobal('fetch', fetchMock);
		const source = await loadImageSource(
			'https://viewer.test/?manifest=https%3A%2F%2Flib.test%2Fmanifest.json'
		);
		expect(fetchMock).toHaveBeenCalledWith('https://lib.test/manifest.json');
		expect(source).toMatchObject({
			manifestUrl: 'https://lib.test/manifest.json',
			label: 'Codex',
		});
	});

	it('refuses a collection', async () => {
		vi.stubGlobal('fetch', async () => ({
			ok: true,
			json: async () => ({ type: 'Collection', items: [] }),
		}));
		await expect(loadImageSource('https://lib.test/c.json')).rejects.toThrow('collection');
	});

	it('keeps the image links that load and names the others', async () => {
		stubImages('https://ex.test/2.jpg');
		const source = await loadImageSource('https://ex.test/1r.jpg\nhttps://ex.test/2.jpg');
		expect(listManifestCanvases(source.manifestJson).map(image => image.canvasLabel)).toEqual([
			'1r',
		]);
		expect(source.notice).toContain('https://ex.test/2.jpg');
	});

	it('rejects text that is neither a number nor a link', async () => {
		await expect(loadImageSource('Codex Sinaiticus')).rejects.toThrow('Enter a GA number');
	});
});

it('reads a full INTF response', () => {
	const manuscript = parseIntfManuscript(JSON.stringify(exampleIntf));

	expect(manuscript).toMatchObject({ gaNumber: 'P45', pageCount: 64, language: 'grc' });
	expect(manuscript.images.length).toBeGreaterThan(0);
});
