import { cacheManifest, listManifestSources, listPageCanvasLinks } from '$lib/db/client';
import { canvasImageUrls } from '$lib/iiif/canvases';
import { isCsntmUrl } from '$lib/iiif/csntm-session.svelte';
import { csntmFullImageUrl } from '$lib/iiif/csntmPlugin.svelte';
import { downloadDriveImage, isDriveSource } from '$lib/iiif/drive-images';
import { fetchManifest } from '$lib/iiif/image-sources';
import { restrictedImageDocId } from '$lib/iiif/intf';
import { restoreCachedManifest } from '$lib/iiif/manifestCache';
import type { PageImage } from '$lib/iiif/types';
import { downloadImage, MAX_BYTES } from './service.svelte';

export async function downloadForReading(transcriptionId: string, { source, canvas }: PageImage) {
	const [sources, links] = await Promise.all([
		listManifestSources(transcriptionId),
		listPageCanvasLinks(transcriptionId),
	]);
	const saved = sources.find(
		item => item.id === source.id && item.manifestUrl === source.manifestUrl
	);
	if (
		!saved ||
		links.some(link => link.manifestSourceId === source.id && link.canvasId === canvas.canvasId)
	)
		return null;
	const manifest = await restoreCachedManifest(saved, {
		fetchManifestJson: fetchManifest,
		cacheManifest,
	});
	const urls = canvasImageUrls(manifest, canvas.canvasId);
	if (isDriveSource(saved.manifestUrl)) {
		const file = await downloadDriveImage(saved.manifestUrl, urls[0]);
		if (file.size > MAX_BYTES)
			throw new Error('This image is larger than 50 MB, too large to read.');
		return file;
	}
	const service = canvas.imageServiceUrl;
	if (service && isCsntmUrl(service)) return downloadImage([await csntmFullImageUrl(service)]);
	const unlocked = saved.metadata.unlockedImages as Record<string, string> | undefined;
	const available = urls
		.map(url => unlocked?.[url] ?? url)
		.filter(url => !restrictedImageDocId(url));
	if (!available.length) throw new Error('Open this image and sign in to its library first.');
	return downloadImage(available);
}
