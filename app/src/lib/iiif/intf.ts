import { gaNumberFromDocId } from '$lib/tei/witness-names';

import { buildSyntheticManifest, syntheticManifestUrl } from './syntheticManifest';
import type { ImageSourceInput, IiifSyntheticCanvas } from './types';

const API = 'https://ntvmr.uni-muenster.de/community/vmr/api/metadata/manuscript/get/';
const UNKNOWN_SIZE = { width: 1500, height: 2000 };

type Json = Record<string, any>;

export interface IntfManuscript {
	gaNumber: string;
	manifestUrl: string;
	language: string;
	repository: string;
	settlement: string;
	shelfmark: string;
	pageCount: number;
	images: IiifSyntheticCanvas[];
}

export function intfManuscriptUrl(gaNumber: string): string {
	return `${API}?${new URLSearchParams({ gaNum: gaNumber, detail: '10', format: 'json' })}`;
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
	const response = await fetch(intfManuscriptUrl(gaNumber), {
		signal: AbortSignal.timeout(30_000),
	}).catch(() => {
		throw new Error('INTF could not be reached. Check your connection and try again.');
	});
	if (!response.ok) throw new Error(`INTF did not answer (${response.status}). Try again later.`);
	const text = await response.text();
	if (!text.includes('"manuscript"'))
		throw new Error(`INTF has no manuscript with the GA number ${gaNumber}.`);
	return parseIntfManuscript(text);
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
	const gaNumber = gaNumberFromDocId(textOf(manuscript.docID)) || textOf(manuscript.primaryName);
	const language = textOf(manuscript.lang);
	const images = pages.flatMap((page, index) => {
		const image = pickImage(list(page.images?.image));
		if (!image) return [];
		const folio = textOf(page.folio) || textOf(page.shelfFolioNums);
		return [{ ...image, label: folio || `Image ${index + 1}` }];
	});
	const manifestUrl = syntheticManifestUrl(
		`intf:${encodeURIComponent(gaNumber)}`,
		images.map(image => image.url)
	);
	return {
		gaNumber,
		manifestUrl,
		language: language === 'g' ? 'grc' : language,
		repository: textOf(shelf?.institution?.name),
		settlement: textOf(shelf?.institution?.place),
		shelfmark: textOf(shelf?.shelfNumber),
		pageCount: pages.length,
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
	const { gaNumber, manifestUrl, images, pageCount } = manuscript;
	if (!images.length) {
		throw new Error(
			pageCount
				? `INTF lists ${pageCount} pages for ${gaNumber}, but their images are only open to signed-in users.`
				: `INTF has no page images for ${gaNumber}.`
		);
	}
	const label = `${gaNumber} (INTF)`;
	const missing = pageCount - images.length;
	return {
		manifestUrl,
		label,
		manifestJson: buildSyntheticManifest({ manifestUrl, label, canvases: images }),
		notice: missing
			? `${missing} of ${pageCount} pages have no open image at INTF and were left out.`
			: null,
	};
}

function pickImage(images: Json[]): { url: string; thumbnail: string | null } | null {
	const open = images.flatMap(image => {
		const url = [image.webFriendlyURL, image.uri].map(textOf).find(isOpenImage);
		const thumbnail = textOf(image.thumbURL);
		return url ? [{ url, thumbnail: isOpenImage(thumbnail) ? thumbnail : null }] : [];
	});
	return open.find(image => new URL(image.url).hostname === 'ntmss.info') ?? open[0] ?? null;
}

// INTF answers with a padlock picture where the viewer has no access to an image.
function isOpenImage(url: string): boolean {
	return /^https?:\/\//.test(url) && !/\/protected\d*\.\w+$/.test(url);
}

function list(value: Json | Json[] | null | undefined): Json[] {
	return Array.isArray(value) ? value : value ? [value] : [];
}

function textOf(value: unknown): string {
	return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
}
