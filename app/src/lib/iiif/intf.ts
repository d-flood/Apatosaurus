import { gaNumberFromDocId } from '$lib/tei/witness-names';

import { fetchFromIntf } from './intf-session.svelte';
import { buildSyntheticManifest, syntheticManifestUrl } from './syntheticManifest';
import type { ImageSourceInput, IiifSyntheticCanvas } from './types';

const PADLOCK = 'https://ntvmr.uni-muenster.de/community/images/protected1.png';
const UNKNOWN_SIZE = { width: 1500, height: 2000 };

type Json = Record<string, any>;

export interface IntfManuscript {
	docId: string;
	gaNumber: string;
	manifestUrl: string;
	language: string;
	repository: string;
	settlement: string;
	shelfmark: string;
	pageCount: number;
	transcribedPageCount: number;
	images: IiifSyntheticCanvas[];
	/** Links this reader's INTF account opens, by the placeholder that `images` holds for them. */
	unlockedImages: Record<string, string>;
}

/** Reads a GA number as INTF writes it: `P46`, `01`, `1739`, `L60`. */
export function parseGaNumber(value: string): string | null {
	const match = value
		.trim()
		.replace(/^GA\s*/i, '')
		.replace(/^𝔓/u, 'P')
		.replace(/^ℓ/u, 'L')
		.match(/^([PL]?)\s*(\d{1,5})$/i);
	return match ? match[1].toUpperCase() + match[2] : null;
}

export async function fetchIntfManuscript(gaNumber: string): Promise<IntfManuscript> {
	const text = await fetchManuscriptRecord({ gaNum: gaNumber });
	if (!text.includes('"manuscript"'))
		throw new Error(`INTF has no manuscript with the GA number ${gaNumber}.`);
	return parseIntfManuscript(text);
}

export async function fetchUnlockedImages(docId: string): Promise<Record<string, string>> {
	return parseIntfManuscript(await fetchManuscriptRecord({ docID: docId })).unlockedImages;
}

export function fetchIntfTranscription(docId: string): Promise<string> {
	return fetchFromIntf('transcript/get/', { docID: docId, pageID: 'ALL', format: 'teiraw' });
}

function fetchManuscriptRecord(manuscript: Record<string, string>): Promise<string> {
	return fetchFromIntf('metadata/manuscript/get/', {
		...manuscript,
		detail: '10',
		format: 'json',
	});
}

/** Reads which INTF manuscript a restricted image belongs to; null for any other image. */
export function restrictedImageDocId(url: string): string | null {
	return url.startsWith(`${PADLOCK}#`) ? url.slice(PADLOCK.length + 1).split('/')[0] : null;
}

export function parseIntfManuscript(text: string): IntfManuscript {
	let manuscript: Json | undefined;
	try {
		manuscript = JSON.parse(text)?.data?.manuscript;
	} catch {
		throw new Error('This is not a complete INTF response. Copy the whole page and try again.');
	}
	if (!manuscript) throw new Error('INTF found no manuscript for this request.');
	const pages = list(manuscript.pages?.page).toSorted(
		(a, b) => Number(a.sortOrder ?? Infinity) - Number(b.sortOrder ?? Infinity)
	);
	const shelf = list(manuscript.shelfInstances?.shelfInstance)[0];
	// INTF gives both 01 and 1 the gaNum 1; only the docID tells them apart.
	const docId = textOf(manuscript.docID);
	const gaNumber = gaNumberFromDocId(docId) || textOf(manuscript.primaryName);
	const language = textOf(manuscript.lang);
	const unlockedImages: Record<string, string> = {};
	const images = pages.flatMap((page, index) => {
		const placeholder = `${PADLOCK}#${docId}/${textOf(page.pageID)}`;
		const image = pickImage(list(page.images?.image), placeholder);
		if (!image) return [];
		if (image.unlockedUrl) unlockedImages[placeholder] = image.unlockedUrl;
		const folio = textOf(page.folio) || textOf(page.shelfFolioNums);
		return [{ ...image, label: folio || `Image ${index + 1}` }];
	});
	const manifestUrl = syntheticManifestUrl(
		`intf:${encodeURIComponent(gaNumber)}`,
		images.map(image => image.url)
	);
	return {
		docId,
		gaNumber,
		manifestUrl,
		language: language === 'g' ? 'grc' : language,
		repository: textOf(shelf?.institution?.name),
		settlement: textOf(shelf?.institution?.place),
		shelfmark: textOf(shelf?.shelfNumber),
		pageCount: pages.length,
		transcribedPageCount: pages.filter(page => list(page.transcriptions?.transcription).length)
			.length,
		unlockedImages,
		images: images.map((image, index) => ({
			canvas_id: `${manifestUrl}/canvas/${index + 1}`,
			label: image.label,
			...UNKNOWN_SIZE,
			image_url: image.url,
			thumbnail_url: image.thumbnail,
			metadata: [],
		})),
	};
}

export function intfImageSource(manuscript: IntfManuscript): ImageSourceInput {
	const { gaNumber, manifestUrl, images, pageCount, unlockedImages } = manuscript;
	if (!images.length) throw new Error(`INTF has no page images for ${gaNumber}.`);
	const label = `${gaNumber} (INTF)`;
	const missing = pageCount - images.length;
	return {
		manifestUrl,
		label,
		manifestJson: buildSyntheticManifest({ manifestUrl, label, canvases: images }),
		notice: missing
			? `${missing} of ${pageCount} pages have no image at INTF and were left out.`
			: null,
		...(Object.keys(unlockedImages).length ? { unlockedImages } : {}),
	};
}

interface PickedImage {
	url: string;
	thumbnail: string | null;
	unlockedUrl: string | null;
}

// Projects are shared, so a restricted image is saved as a placeholder even for readers who can open it.
function pickImage(images: Json[], placeholder: string): PickedImage | null {
	const candidates = images.map(image => {
		const urls = [image.webFriendlyURL, image.uri].map(textOf);
		const thumbnail = textOf(image.thumbURL);
		return {
			url: urls.find(isOpenImage) ?? null,
			thumbnail: isOpenImage(thumbnail) ? thumbnail : null,
			restricted: Number(image.accessLevel) > 0 || urls.some(isPadlock),
		};
	});
	const open = preferIntfCopy(candidates.filter(image => !image.restricted));
	if (open?.url) return { url: open.url, thumbnail: open.thumbnail, unlockedUrl: null };
	const restricted = candidates.filter(image => image.restricted);
	if (!restricted.length) return null;
	return {
		url: placeholder,
		thumbnail: restricted.find(image => image.thumbnail)?.thumbnail ?? null,
		unlockedUrl: preferIntfCopy(restricted)?.url ?? null,
	};
}

function preferIntfCopy<T extends { url: string | null }>(images: T[]): T | undefined {
	const loadable = images.filter(image => image.url);
	return loadable.find(image => new URL(image.url!).hostname === 'ntmss.info') ?? loadable[0];
}

function isOpenImage(url: string): boolean {
	return /^https?:\/\//.test(url) && !isPadlock(url);
}

// INTF answers with a padlock picture where the viewer has no access to an image.
function isPadlock(url: string): boolean {
	return /\/protected\d*\.\w+$/.test(url);
}

function list(value: Json | Json[] | null | undefined): Json[] {
	return Array.isArray(value) ? value : value ? [value] : [];
}

function textOf(value: unknown): string {
	return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
}
