const API = 'https://htr.apatosaurus.io/v1/';
const STORAGE_KEY = 'htrToken';
export const MAX_BYTES = 50 * 1024 * 1024;

export type Box = [x: number, y: number, width: number, height: number];
export type Polygon = [x: number, y: number][];

export interface HtrLine {
	id: string;
	column: number;
	/** Outside every region, such as a title or a folio number. */
	margin: boolean;
	text: string;
	box: Box;
	polygon: Polygon;
	words?: Array<{ text: string; box: Box }>;
}

export interface HtrRegion {
	id: string;
	type: 'lemma' | 'commentary';
	position?: 'top' | 'side' | 'bottom';
	box: Box;
	polygon: Polygon;
	lines: string[];
}

export interface HtrPage {
	regions: HtrRegion[];
	lines: HtrLine[];
}

export interface HtrReading {
	/** The version that read the image, such as 3.1.7. */
	gramma: string;
	image: { width: number; height: number };
	pages: HtrPage[];
}

export class HtrError extends Error {
	constructor(
		readonly code: string,
		message: string
	) {
		super(message);
	}
}

export interface HtrJob {
	id: string;
	status: 'queued' | 'reading' | 'done' | 'failed';
	query: string;
	error?: { code: string };
	result?: HtrReading;
}

let token = $state(readSavedToken());

/** The scholar's own access token, kept only in this browser. */
export const htrAccess = {
	get token() {
		return token;
	},
};

if (typeof window !== 'undefined')
	window.addEventListener('storage', event => {
		if (event.key === STORAGE_KEY || event.key === null) token = readSavedToken();
	});

export async function saveHtrToken(value: string): Promise<void> {
	await request('me', {}, value);
	saveToken(value);
}

export function forgetHtrToken(): void {
	saveToken(null);
}

export async function countPagesLeft(): Promise<number> {
	const account = await request<{ pages: { remaining: number } }>('me');
	return account.pages.remaining;
}

/** Sends an image to be read. The service keeps `ref`, so `findJob` can recover a lost id. */
export async function sendImage(image: Blob, ref: string): Promise<string> {
	const job = await request<{ id: string }>(`transcriptions?detail=words&ref=${ref}`, {
		method: 'POST',
		headers: { 'content-type': image.type },
		body: image,
	});
	return job.id;
}

export async function findJob(ref: string): Promise<string | null> {
	const { transcriptions } = await request<{ transcriptions: HtrJob[] }>('transcriptions');
	return (
		transcriptions.find(job => new URLSearchParams(job.query).get('ref') === ref)?.id ?? null
	);
}

/** Returns the reading, or null while the service is still working on it. */
export async function fetchReading(id: string): Promise<HtrReading | null> {
	const job = await request<HtrJob>(`transcriptions/${id}`);
	if (job.status === 'failed') {
		const code = job.error?.code ?? 'reader_failed';
		throw new HtrError(code, failureText(code));
	}
	return job.result ?? null;
}

/** Downloads the first of an image's links that answers. */
export async function downloadImage(urls: string[]): Promise<Blob> {
	for (const url of urls) {
		const response = await fetch(url, {
			credentials: 'omit',
			signal: AbortSignal.timeout(120_000),
		}).catch(() => null);
		if (!response?.ok) continue;
		const bytes = await response.arrayBuffer().catch(() => null);
		if (!bytes) continue;
		if (bytes.byteLength > MAX_BYTES)
			throw new Error('This image is larger than 50 MB, too large to read.');
		const type = imageType(new Uint8Array(bytes, 0, Math.min(4, bytes.byteLength)));
		if (type) return new Blob([bytes], { type });
	}
	throw new Error(
		'This image did not download as a JPEG or PNG. Its library may only allow viewing it.'
	);
}

function imageType(start: Uint8Array): string | null {
	if (start[0] === 0xff && start[1] === 0xd8) return 'image/jpeg';
	if (start[0] === 0x89 && start[1] === 0x50) return 'image/png';
	return null;
}

async function request<T>(
	path: string,
	init: RequestInit = {},
	bearer = readSavedToken()
): Promise<T> {
	if (!bearer) throw new HtrError('unauthorized', 'Enter your access token first.');
	let response: Response;
	let body: T & { error?: { code: string } };
	try {
		response = await fetch(API + path, {
			...init,
			headers: { ...init.headers, authorization: `Bearer ${bearer}` },
			signal: AbortSignal.timeout(300_000),
		});
		body = await response.json();
	} catch {
		throw new HtrError('unreachable', failureText('unreachable'));
	}
	if (response.ok) return body;
	if (response.status === 401 && bearer === token) saveToken(null);
	const code = body.error?.code ?? 'unreachable';
	throw new HtrError(code, failureText(code, response.headers.get('x-pages-reset')));
}

function failureText(code: string, resets: string | null = null): string {
	switch (code) {
		case 'unreachable':
			return 'The reading service could not be reached. Try again later.';
		case 'unauthorized':
			return 'The reading service did not accept this access token.';
		case 'quota_exceeded':
			return `Your access token has too few pages left.${resets ? ` More are added on ${resets}.` : ''}`;
		case 'busy':
			return 'The reading service is busy. Try again in a minute.';
		case 'no_text':
			return 'No text was found in this image.';
		case 'bad_image':
			return 'The reading service could not open this image.';
		case 'too_many_pages':
			return 'This image shows two pages, and your access token has only one left.';
		case 'expired':
			return 'The reading service did not get to this image within a day. Read it again.';
		case 'not_found':
			return 'The reading service no longer has this text. It keeps text for 7 days.';
		default:
			return 'The reading service failed on this image.';
	}
}

function readSavedToken(): string | null {
	return typeof window === 'undefined' ? null : window.localStorage.getItem(STORAGE_KEY);
}

function saveToken(value: string | null) {
	token = value;
	if (value) window.localStorage.setItem(STORAGE_KEY, value);
	else window.localStorage.removeItem(STORAGE_KEY);
}
