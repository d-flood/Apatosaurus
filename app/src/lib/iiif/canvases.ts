import type { CanvasRef } from './types';

type Json = Record<string, any>;

const THUMBNAIL_WIDTH = 220;

/** Reads the images of a IIIF Presentation 2 or 3 manifest in their published order. */
export function listManifestCanvases(manifestJson: Json | null | undefined): CanvasRef[] {
	const manifestId = idOf(manifestJson) ?? '';
	return rawCanvases(manifestJson).flatMap((canvas: Json, index) => {
		const canvasId = idOf(canvas);
		if (!canvasId) return [];
		const resource = paintingResource(canvas);
		const imageServiceUrl = idOf(first(resource?.service));
		return [
			{
				manifestId,
				canvasId,
				canvasLabel: canvasLabel(canvas, index),
				canvasOrder: index + 1,
				imageServiceUrl,
				thumbnailUrl:
					idOf(first(canvas.thumbnail)) ??
					(imageServiceUrl
						? `${imageServiceUrl}/full/${THUMBNAIL_WIDTH},/0/default.jpg`
						: idOf(resource)),
			},
		];
	});
}

/** Lists where a full-size copy of an image may be found, best first. */
export function canvasImageUrls(manifestJson: Json, canvasId: string): string[] {
	const canvas = rawCanvases(manifestJson).find(candidate => idOf(candidate) === canvasId);
	const resource = canvas && paintingResource(canvas);
	const service = idOf(first(resource?.service))?.replace(/\/$/, '');
	return [
		service && `${service}/full/max/0/default.jpg`,
		service && `${service}/full/full/0/default.jpg`,
		idOf(resource),
	].filter(url => !!url) as string[];
}

/** Marks each image that has a page, so the viewer's own lists show it. */
export function labelPairedCanvases(
	manifestJson: Json,
	pageNamesByCanvas: Map<string, string>
): Json {
	const labelPaired = (canvas: Json, index: number): Json => {
		const pageName = pageNamesByCanvas.get(idOf(canvas) ?? '');
		if (pageName === undefined) return canvas;
		const label = canvasLabel(canvas, index);
		const text = pageName === label ? `✓ ${label}` : `✓ ${label} · ${pageName}`;
		return { ...canvas, label: manifestJson.items ? { none: [text] } : text };
	};
	if (manifestJson.items) return { ...manifestJson, items: manifestJson.items.map(labelPaired) };
	const [sequence, ...otherSequences] = manifestJson.sequences ?? [];
	if (!sequence?.canvases) return manifestJson;
	return {
		...manifestJson,
		sequences: [
			{ ...sequence, canvases: sequence.canvases.map(labelPaired) },
			...otherSequences,
		],
	};
}

export function manifestLabel(manifestJson: Json): string {
	return languageText(manifestJson.label);
}

function rawCanvases(manifestJson: Json | null | undefined): Json[] {
	const canvases = manifestJson?.items ?? manifestJson?.sequences?.[0]?.canvases;
	return Array.isArray(canvases) ? canvases : [];
}

function canvasLabel(canvas: Json, index: number): string {
	return languageText(canvas.label) || `Image ${index + 1}`;
}

function paintingResource(canvas: Json): Json | null {
	const body = canvas.items?.[0]?.items?.[0]?.body ?? canvas.images?.[0]?.resource;
	const resource = first(body);
	const type = resource?.type ?? resource?.['@type'];
	if (type === 'Choice' || type === 'oa:Choice')
		return first(resource.items ?? resource.item ?? resource.default);
	return resource;
}

function first(value: any): any {
	return (Array.isArray(value) ? value[0] : value) ?? null;
}

function idOf(value: any): string | null {
	const id = typeof value === 'string' ? value : (value?.id ?? value?.['@id']);
	return typeof id === 'string' && id ? id : null;
}

function languageText(value: any): string {
	if (typeof value === 'string') return value.trim();
	if (Array.isArray(value)) return languageText(value[0]);
	if (!value || typeof value !== 'object') return '';
	return languageText(value['@value'] ?? Object.values(value)[0]);
}
