import { listManifestCanvases, manifestLabel } from './canvases';
import type { ImageSourceInput } from './types';

export const CSNTM = 'https://collections.csntm.org';

export interface CsntmImageSource extends ImageSourceInput {
	imageCount: number;
}

export async function fetchCsntmImages(
	gaNumber: string,
	signal: AbortSignal
): Promise<CsntmImageSource[]> {
	const { default: catalog } = await import('./csntm-catalog.generated.json');
	const ids = (catalog as Record<string, string[]>)[gaNumber] ?? [];
	const results = await Promise.allSettled(
		ids.map(async id => {
			const manifestUrl = `${CSNTM}/image-service/iiif/artifacts/${id}/default/manifest/`;
			const response = await fetch(manifestUrl, { signal, credentials: 'omit' });
			if (!response.ok) return null;
			const manifestJson = await response.json();
			if (manifestJson.type !== 'Manifest') return null;
			const imageCount = listManifestCanvases(manifestJson).filter(
				canvas => canvas.imageServiceUrl || canvas.thumbnailUrl
			).length;
			if (!imageCount) return null;
			return {
				manifestUrl,
				manifestJson,
				imageCount,
				label: `${manifestLabel(manifestJson) || gaNumber} (CSNTM)`,
				notice: null,
			};
		})
	);
	return results.flatMap(result =>
		result.status === 'fulfilled' && result.value ? [result.value] : []
	);
}

export function csntmFolio(label: string): string {
	const name = label
		.split('|', 1)[0]
		.trim()
		.replace(/^🔒?(?:\d️⃣ |🔟\+? )?/u, '');
	const folio = name.match(/(?:^|_)(\d+)(?:-\d+)?([abrv])(?: w\d*)?$/i);
	if (!folio) return name;
	const side = folio[2].toLowerCase();
	return folio[1] + (side === 'a' ? 'r' : side === 'b' ? 'v' : side);
}
