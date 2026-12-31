import type { TeiElementNode } from '@apatosaurus/tei-transcription';

import type { StoredTranscriptionDocument } from '$lib/transcription/content';

import type { Box, HtrLine, HtrPage, HtrReading, Polygon } from './service.svelte';

const FACSIMILE_ID = 'htr';

export type PageSurfaces = Map<string, TeiElementNode>;

export function lineZoneId(pageId: string, lineId: string): string {
	return `${surfaceId(pageId)}-${lineId}`;
}

/** Records where a read page's regions, lines and words are, in pixels of the image that was read. */
export function buildSurface(
	pageId: string,
	canvasId: string,
	reading: HtrReading,
	page: HtrPage
): TeiElementNode {
	const linesById = new Map(page.lines.map(line => [line.id, line]));
	const { width, height } = reading.image;
	return element(
		'surface',
		{
			'xml:id': surfaceId(pageId),
			corresp: `#${pageId}`,
			sameAs: canvasId,
			...corners([0, 0, width, height]),
		},
		[
			element('desc', { type: 'reader' }, [{ type: 'text', text: reading.model.reader }]),
			...page.regions.map(region =>
				element(
					'zone',
					{
						type: region.type,
						...(region.position && { subtype: region.position }),
						...outline(region.polygon, region.box, 2),
					},
					region.lines.flatMap(id => {
						const line = linesById.get(id);
						return line ? [lineZone(pageId, line)] : [];
					})
				)
			),
			...page.lines.filter(line => line.margin).map(line => lineZone(pageId, line)),
		]
	);
}

export function readSurfaces(document: StoredTranscriptionDocument): PageSurfaces {
	const facsimile = document.resourceNodes?.find(isReadFacsimile);
	return new Map(
		(facsimile?.children ?? []).flatMap(node =>
			node.type === 'element' && node.attrs?.corresp
				? [[node.attrs.corresp.slice(1), node] as const]
				: []
		)
	);
}

/** Keeps the positions of the pages a document still has. */
export function withSurfaces(
	document: StoredTranscriptionDocument,
	surfaces: PageSurfaces
): StoredTranscriptionDocument {
	if (!surfaces.size) return document;
	const kept = document.pages.flatMap(page => surfaces.get(page.pageId ?? '') ?? []);
	const others = document.resourceNodes?.filter(node => !isReadFacsimile(node)) ?? [];
	return {
		...document,
		resourceNodes: kept.length
			? [...others, element('facsimile', { 'xml:id': FACSIMILE_ID }, kept)]
			: others,
	};
}

function isReadFacsimile(node: TeiElementNode): boolean {
	return node.tag === 'facsimile' && node.attrs?.['xml:id'] === FACSIMILE_ID;
}

function surfaceId(pageId: string): string {
	return `${FACSIMILE_ID}-${pageId}`;
}

function lineZone(pageId: string, line: HtrLine): TeiElementNode {
	return element(
		'zone',
		{
			'xml:id': lineZoneId(pageId, line.id),
			type: 'line',
			...outline(line.polygon, line.box, line.box[3] * 0.03),
		},
		(line.words ?? []).map(word => element('zone', { type: 'word', ...corners(word.box) }))
	);
}

function corners([x, y, width, height]: Box): Record<string, string> {
	return {
		ulx: String(x),
		uly: String(y),
		lrx: String(x + width),
		lry: String(y + height),
	};
}

function outline(polygon: Polygon, box: Box, tolerance: number): Record<string, string> {
	const kept = polygon.length ? simplify(polygon, tolerance) : [];
	return kept.length < 3 ? corners(box) : { points: kept.map(String).join(' ') };
}

/** Drops points that lie within a tolerance of the outline without them (Douglas–Peucker). */
function simplify(polygon: Polygon, tolerance: number): Polygon {
	const [first, last] = [polygon[0], polygon.at(-1)!];
	const [dx, dy] = [last[0] - first[0], last[1] - first[1]];
	const length = Math.hypot(dx, dy);
	let farthest = 0;
	let distance = tolerance;
	for (let index = 1; index < polygon.length - 1; index += 1) {
		const [x, y] = [polygon[index][0] - first[0], polygon[index][1] - first[1]];
		const away = length ? Math.abs(dx * y - dy * x) / length : Math.hypot(x, y);
		if (away > distance) [farthest, distance] = [index, away];
	}
	if (!farthest) return polygon.length > 1 ? [first, last] : polygon;
	return [
		...simplify(polygon.slice(0, farthest + 1), tolerance).slice(0, -1),
		...simplify(polygon.slice(farthest), tolerance),
	];
}

function element(
	tag: string,
	attrs: Record<string, string>,
	children: TeiElementNode['children'] = []
): TeiElementNode {
	return { type: 'element', tag, attrs, children };
}
