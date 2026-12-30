import { describe, expect, it } from 'vitest';

import { labelPairedCanvases, listManifestCanvases } from './canvases';

describe('listManifestCanvases', () => {
	it('reads Presentation 3 canvases', () => {
		const canvases = listManifestCanvases({
			id: 'm3',
			items: [
				{
					id: 'c1',
					label: { en: ['f. 1r'] },
					items: [
						{
							items: [
								{
									body: {
										id: 'https://ex.test/1.jpg',
										service: [{ id: 'https://ex.test/iiif/1' }],
									},
								},
							],
						},
					],
				},
				{ id: 'c2', thumbnail: [{ id: 'https://ex.test/2t.jpg' }] },
			],
		});
		expect(canvases).toEqual([
			{
				manifestId: 'm3',
				canvasId: 'c1',
				canvasLabel: 'f. 1r',
				canvasOrder: 1,
				imageServiceUrl: 'https://ex.test/iiif/1',
				thumbnailUrl: 'https://ex.test/iiif/1/full/220,/0/default.jpg',
			},
			{
				manifestId: 'm3',
				canvasId: 'c2',
				canvasLabel: 'Image 2',
				canvasOrder: 2,
				imageServiceUrl: null,
				thumbnailUrl: 'https://ex.test/2t.jpg',
			},
		]);
	});

	it('reads Presentation 2 canvases and choices', () => {
		const canvases = listManifestCanvases({
			'@id': 'm2',
			sequences: [
				{
					canvases: [
						{
							'@id': 'c1',
							label: '1r',
							images: [
								{
									resource: {
										'@type': 'oa:Choice',
										default: {
											'@id': 'https://ex.test/1.jpg',
											service: { '@id': 'https://ex.test/iiif/1' },
										},
									},
								},
							],
						},
					],
				},
			],
		});
		expect(canvases).toMatchObject([
			{ canvasId: 'c1', canvasLabel: '1r', imageServiceUrl: 'https://ex.test/iiif/1' },
		]);
	});

	it('returns nothing without a manifest', () => {
		expect(listManifestCanvases(null)).toEqual([]);
	});
});

describe('labelPairedCanvases', () => {
	const pageNames = new Map([
		['c1', '1r'],
		['c2', '12v'],
	]);

	it('marks paired Presentation 3 canvases and names a page that differs from its image', () => {
		const manifest = {
			id: 'm3',
			items: [
				{ id: 'c1', label: { en: ['1r'] } },
				{ id: 'c2' },
				{ id: 'c3', label: { en: ['2r'] } },
			],
		};
		const labelled = labelPairedCanvases(manifest, pageNames);
		expect(labelled.items).toEqual([
			{ id: 'c1', label: { none: ['✓ 1r'] } },
			{ id: 'c2', label: { none: ['✓ Image 2 · 12v'] } },
			manifest.items[2],
		]);
	});

	it('marks paired Presentation 2 canvases', () => {
		const labelled = labelPairedCanvases(
			{ '@id': 'm2', sequences: [{ canvases: [{ '@id': 'c1', label: '1r' }] }] },
			pageNames
		);
		expect(labelled.sequences[0].canvases).toEqual([{ '@id': 'c1', label: '✓ 1r' }]);
	});
});
