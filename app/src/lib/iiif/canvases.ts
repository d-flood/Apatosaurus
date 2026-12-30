import type { CanvasRef } from './types';

type Json = Record<string, any>;

const THUMBNAIL_WIDTH = 220;

/** Reads the images of a IIIF Presentation 2 or 3 manifest in their published order. */
export function listManifestCanvases(manifestJson: Json | null | undefined): CanvasRef[] {
	const canvases = manifestJson?.items ?? manifestJson?.sequences?.[0]?.canvases;
	if (!Array.isArray(canvases)) return [];
	const manifestId = idOf(manifestJson) ?? '';
	return canvases.flatMap((canvas: Json, index) => {
		const canvasId = idOf(canvas);
		if (!canvasId) return [];
		const resource = paintingResource(canvas);
		const imageServiceUrl = idOf(first(resource?.service));
		return [
			{
				manifestId,
				canvasId,
				canvasLabel: languageText(canvas.label) || `Image ${index + 1}`,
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

export function manifestLabel(manifestJson: Json): string {
	return languageText(manifestJson.label);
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
