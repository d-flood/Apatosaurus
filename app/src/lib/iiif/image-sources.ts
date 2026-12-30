import { listManifestCanvases, manifestLabel } from './canvases';
import { fetchIntfManuscript, intfImageSource, parseGaNumber, parseIntfManuscript } from './intf';
import { buildSyntheticManifest, syntheticManifestUrl } from './syntheticManifest';
import type { ImageSourceInput } from './types';

const IMAGE_FILE = /\.(jpe?g|png|gif|webp|avif|svg)$/i;
const PARALLEL_LOADS = 6;

/** Turns whatever the scholar pasted into images: a GA number, IIIF link, image links or INTF JSON. */
export async function loadImageSource(input: string): Promise<ImageSourceInput> {
	const text = input.trim();
	if (text.startsWith('{')) return intfImageSource(parseIntfManuscript(text));

	const gaNumber = parseGaNumber(text);
	if (gaNumber) return intfImageSource(await fetchIntfManuscript(gaNumber));

	const urls = [...new Set(text.split(/\s+/).filter(Boolean))];
	const invalid = urls.find(url => !isWebUrl(url));
	if (!urls.length || invalid)
		throw new Error(
			'Enter a GA number such as P46 or 1739, or a link that starts with https://.'
		);
	if (urls.length === 1 && !IMAGE_FILE.test(new URL(urls[0]).pathname))
		return loadSingleLink(manifestLinkIn(urls[0]));
	return loadImageLinks(urls);
}

export async function fetchManifest(url: string): Promise<Record<string, any>> {
	const response = await fetch(url);
	if (!response.ok) throw new Error(`The image list did not load (${response.status}).`);
	return response.json();
}

async function loadSingleLink(url: string): Promise<ImageSourceInput> {
	let manifestJson: Record<string, any>;
	try {
		manifestJson = await fetchManifest(url);
	} catch {
		return loadImageLinks([url]).catch(() => {
			throw new Error(
				'This link did not open as a IIIF manifest or an image. Check the link, or that its library allows other sites to use it.'
			);
		});
	}
	if (/collection$/i.test(manifestJson.type ?? manifestJson['@type'] ?? ''))
		throw new Error(
			'This link is a collection of manuscripts. Open it and copy the link to one manuscript’s manifest.'
		);
	if (!listManifestCanvases(manifestJson).length)
		throw new Error('This link opened, but it is not a IIIF manifest with images.');
	return {
		manifestUrl: url,
		label: manifestLabel(manifestJson) || new URL(url).hostname,
		manifestJson,
		notice: null,
	};
}

async function loadImageLinks(urls: string[]): Promise<ImageSourceInput> {
	const sizes = await mapInParallel(urls, url => readImageSize(url).catch(() => null));
	const images = urls.flatMap((url, index) => {
		const size = sizes[index];
		return size ? [{ url, label: imageLabel(url, index), ...size }] : [];
	});
	const failed = urls.filter((_, index) => !sizes[index]);
	if (!images.length)
		throw new Error(
			urls.length === 1
				? `No image loaded from ${urls[0]}.`
				: 'None of these links loaded as an image.'
		);

	const manifestUrl = syntheticManifestUrl(
		'external-images',
		images.map(image => image.url)
	);
	const label = images.length === 1 ? images[0].label : `${images.length} image links`;
	return {
		manifestUrl,
		label,
		manifestJson: buildSyntheticManifest({
			manifestUrl,
			label,
			canvases: images.map((image, index) => ({
				canvas_id: `${manifestUrl}/canvas/${index + 1}`,
				label: image.label,
				width: image.width,
				height: image.height,
				image_url: image.url,
				thumbnail_url: null,
				metadata: [],
			})),
		}),
		notice: failed.length
			? `${failed.length} of ${urls.length} links did not load and were left out: ${failed.join(', ')}`
			: null,
	};
}

/** Finds the manifest inside a link to a IIIF viewer page such as Mirador. */
function manifestLinkIn(url: string): string {
	const { searchParams } = new URL(url);
	const manifest = searchParams.get('manifest') ?? searchParams.get('iiif-content');
	return manifest && isWebUrl(manifest) ? manifest : url;
}

function isWebUrl(value: string): boolean {
	return /^https?:\/\//i.test(value) && URL.canParse(value);
}

function imageLabel(url: string, index: number): string {
	const file = new URL(url).pathname.split('/').filter(Boolean).pop() ?? '';
	const name = file.replace(/\.[a-z0-9]+$/i, '');
	try {
		return decodeURIComponent(name) || `Image ${index + 1}`;
	} catch {
		return name;
	}
}

function readImageSize(url: string): Promise<{ width: number; height: number }> {
	const image = new Image();
	image.src = url;
	return image.decode().then(() => ({ width: image.naturalWidth, height: image.naturalHeight }));
}

async function mapInParallel<T, R>(items: T[], run: (item: T) => Promise<R>): Promise<R[]> {
	const results: R[] = new Array(items.length);
	const queue = items.entries();
	await Promise.all(
		Array.from({ length: PARALLEL_LOADS }, async () => {
			for (const [index, item] of queue) results[index] = await run(item);
		})
	);
	return results;
}
