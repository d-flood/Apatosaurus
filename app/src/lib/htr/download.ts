import { cacheManifest, listManifestSources, listPageCanvasLinks } from '$lib/db/client';
import { canvasImageUrls } from '$lib/iiif/canvases';
import { isCsntmUrl } from '$lib/iiif/csntm-session.svelte';
import { csntmFullImageUrl, isRefusedByCsntm } from '$lib/iiif/csntmPlugin.svelte';
import { downloadDriveImage, imageProvider } from '$lib/iiif/drive-images';
import { fetchManifest } from '$lib/iiif/image-sources';
import { restrictedImageDocId } from '$lib/iiif/intf';
import { isPaired } from '$lib/iiif/linking';
import { restoreCachedManifest } from '$lib/iiif/manifestCache';
import type { PageImage, PageRef } from '$lib/iiif/types';
import { downloadImage, HtrError, MAX_BYTES } from './service.svelte';

/** Resolves to null when the image was removed or already has one of the given pages. */
export async function downloadForReading(
	transcriptionId: string,
	image: PageImage,
	getPages: () => PageRef[]
) {
	const { source, canvas } = image;
	const [sources, links] = await Promise.all([
		listManifestSources(transcriptionId),
		listPageCanvasLinks(transcriptionId),
	]);
	const saved = sources.find(
		item => item.id === source.id && item.manifestUrl === source.manifestUrl
	);
	if (!saved || isPaired(image, links, getPages())) return null;
	const manifest = await restoreCachedManifest(saved, {
		fetchManifestJson: fetchManifest,
		cacheManifest,
	});
	const urls = canvasImageUrls(manifest, canvas.canvasId);
	if (imageProvider(saved.manifestUrl)) {
		const file = await downloadDriveImage(saved.manifestUrl, urls[0]);
		if (file.size > MAX_BYTES)
			throw new Error('This image is larger than 50 MB, too large to read.');
		return file;
	}
	const service = canvas.imageServiceUrl;
	if (service && isCsntmUrl(service)) {
		const url = await csntmFullImageUrl(service).catch(cause => {
			if (!isRefusedByCsntm(service)) throw cause;
			throw new HtrError(
				'library_refused',
				'CSNTM did not open this image. Sign in to CSNTM, then resume HTR.'
			);
		});
		return downloadImage([url]);
	}
	const unlocked = saved.metadata.unlockedImages as Record<string, string> | undefined;
	const available = urls
		.map(url => unlocked?.[url] ?? url)
		.filter(url => !restrictedImageDocId(url));
	if (!available.length) throw new Error('Open this image and sign in to its library first.');
	return downloadImage(available);
}
