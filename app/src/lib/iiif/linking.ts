import { CSNTM, csntmFolio } from './csntm';
import type {
	CanvasRef,
	ManifestSourceSummary,
	PageCanvasLink,
	PageImage,
	PageRef,
	SavePageCanvasLinkInput,
} from './types';

export interface PageImagePair {
	page: PageRef;
	canvas: CanvasRef;
}

export function isSameImage(a: PageImage | null | undefined, b: PageImage | null | undefined) {
	return a?.source.id === b?.source.id && a?.canvas.canvasId === b?.canvas.canvasId;
}

/** Links outlive their pages, so only those of the given pages count. */
export function isPaired({ source, canvas }: PageImage, links: PageCanvasLink[], pages: PageRef[]) {
	return links.some(
		link =>
			link.manifestSourceId === source.id &&
			link.canvasId === canvas.canvasId &&
			pages.some(page => page.pageId === link.pageId)
	);
}

export function pageCanvasLinkInput(
	transcriptionId: string,
	source: Pick<ManifestSourceSummary, 'id' | 'manifestUrl'>,
	{ page, canvas }: PageImagePair
): SavePageCanvasLinkInput {
	return {
		transcriptionId,
		pageId: page.pageId,
		pageNameSnapshot: page.pageName || page.pageId,
		pageOrder: page.pageOrder,
		manifestSourceId: source.id,
		manifestUrlSnapshot: source.manifestUrl,
		canvasId: canvas.canvasId,
		canvasOrder: canvas.canvasOrder,
		canvasLabel: canvas.canvasLabel,
		imageServiceUrl: canvas.imageServiceUrl,
		thumbnailUrl: canvas.thumbnailUrl,
	};
}

export function normalizeFolio(value: string | null | undefined): string | null {
	const normalized = (value ?? '')
		.toLowerCase()
		.replace(/\brecto\b/g, 'r')
		.replace(/\bverso\b/g, 'v')
		.replace(/\b(folio|fol\.|fol|f\.)\s*/g, '')
		.replace(/[\s._-]+/g, '')
		.replace(/^0+(?=\d)/, '');
	return normalized || null;
}

function folioLabel({ manifestId, canvasLabel }: Pick<CanvasRef, 'manifestId' | 'canvasLabel'>) {
	return manifestId.startsWith(`${CSNTM}/`) ? csntmFolio(canvasLabel) : canvasLabel;
}

/** Pairs pages with images whose folio is the same and not repeated on either side. */
export function matchPagesToImages(
	pages: Array<PageRef & { labels: string[] }>,
	canvases: CanvasRef[]
): PageImagePair[] {
	const canvasByFolio = uniqueByFolio(canvases, canvas => [
		canvas.canvasLabel,
		folioLabel(canvas),
	]);
	const pageByFolio = uniqueByFolio(pages, page => page.labels);
	const paired = new Set<PageRef>();
	const pairs: PageImagePair[] = [];
	for (const [folio, page] of pageByFolio) {
		const canvas = canvasByFolio.get(folio);
		if (!page || !canvas || paired.has(page)) continue;
		paired.add(page);
		pairs.push({ page, canvas });
	}
	return pairs;
}

/** Pairs a page and every later page with an image and the images after it. */
export function pairInOrder(
	pages: PageRef[],
	canvases: CanvasRef[],
	pageId: string,
	canvasId: string
): PageImagePair[] {
	const fromPage = pages.slice(pages.findIndex(page => page.pageId === pageId));
	const fromCanvas = canvases.slice(canvases.findIndex(canvas => canvas.canvasId === canvasId));
	return fromPage
		.slice(0, fromCanvas.length)
		.map((page, index) => ({ page, canvas: fromCanvas[index] }));
}

/** Finds where a new page for an image belongs among the existing pages. */
export function newPageIndex(
	pages: PageRef[],
	links: PageCanvasLink[],
	canvas: Pick<CanvasRef, 'canvasOrder'>
): number {
	const linked = links
		.map(link => ({
			canvasOrder: link.canvasOrder,
			index: pages.findIndex(page => page.pageId === link.pageId),
		}))
		.filter(link => link.index >= 0);
	const before = linked.filter(link => link.canvasOrder <= canvas.canvasOrder);
	if (before.length) {
		const nearest = Math.max(...before.map(link => link.canvasOrder));
		return (
			Math.max(
				...before.filter(link => link.canvasOrder === nearest).map(link => link.index)
			) + 1
		);
	}
	return linked.length ? Math.min(...linked.map(link => link.index)) : pages.length;
}

/** Suggests a page name from the image's folio, else the folio after the previous page. */
export function suggestPageName(
	canvas: Pick<CanvasRef, 'manifestId' | 'canvasLabel'>,
	previousPageName: string | null,
	takenNames: string[]
): string {
	const taken = new Set(takenNames.map(normalizeFolio));
	const label = folioLabel(canvas);
	const folio = normalizeFolio(label);
	const candidates = [
		...(/^(\d+[rv])+$/.test(folio ?? '') ? folio!.match(/\d+[rv]/g)! : []),
		nextFolio(previousPageName),
		label,
	];
	return candidates.find(name => name && !taken.has(normalizeFolio(name))) ?? '';
}

function nextFolio(pageName: string | null): string | null {
	const match = normalizeFolio(pageName)?.match(/^(\d+)([rv])$/);
	if (!match) return null;
	return match[2] === 'r' ? `${match[1]}v` : `${Number(match[1]) + 1}r`;
}

function uniqueByFolio<T>(items: T[], labelsOf: (item: T) => string[]): Map<string, T | null> {
	const byFolio = new Map<string, T | null>();
	for (const item of items) {
		for (const folio of new Set(labelsOf(item).map(normalizeFolio))) {
			if (folio) byFolio.set(folio, byFolio.has(folio) ? null : item);
		}
	}
	return byFolio;
}
