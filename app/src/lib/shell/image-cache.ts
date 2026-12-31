import { getStorageEstimate } from './capabilities';
import { IMAGE_CACHE_NAME } from './offline-cache-policy';

const DB_NAME = 'apatosaurus-image-cache';
const STORE_NAME = 'images';
const MEGABYTE = 1024 * 1024;
const MAX_BYTES = 500 * MEGABYTE;
const TRIM_EVERY_BYTES = 25 * MEGABYTE;

interface ImageRecord {
	url: string;
	bytes: number;
	usedAt: number;
}

// Browsers stop idle service workers, so each new one trims after its first image.
let bytesSinceTrim = Infinity;
const originsWithoutCors = new Set<string>();

export async function handleImageRequest(
	request: Request,
	waitUntil: (work: Promise<unknown>) => void
): Promise<Response> {
	const url = cacheKey(request.url);
	const isServiceInfo = url.endsWith('/info.json');
	const cached = isServiceInfo ? undefined : await matchImage(url);
	if (cached) {
		waitUntil(markUsed(url).catch(() => {}));
		return cached;
	}

	try {
		const response = await fetchReadable(request);
		if (isStorable(response, isServiceInfo))
			waitUntil(storeImage(url, response.clone()).catch(() => {}));
		return response;
	} catch (cause) {
		const fallback = isServiceInfo ? await matchImage(url) : undefined;
		if (fallback) return fallback;
		throw cause;
	}
}

function cacheKey(url: string): string {
	// CSNTM signs its image links again every hour.
	return url
		.split('#')[0]
		.replace(/^(https:\/\/collections\.csntm\.org\/image-service)\/t\/[^/]+/, '$1');
}

export async function getImageCacheSize(): Promise<number | null> {
	if (!('caches' in globalThis)) return null;
	return totalBytes(await listRecords());
}

export async function clearImageCache(): Promise<void> {
	await caches.delete(IMAGE_CACHE_NAME);
	await withRecords('readwrite', records => records.clear());
}

/**
 * Asks for an image with CORS even where the page did not. Browsers hide the size and status of
 * images loaded without it, and count each as several megabytes of storage.
 */
async function fetchReadable(request: Request): Promise<Response> {
	const { origin } = new URL(request.url);
	if (request.mode === 'cors' || originsWithoutCors.has(origin)) return fetch(request);
	const readable = await fetch(request.url, {
		credentials: 'omit',
		signal: request.signal,
	}).catch(() => null);
	if (readable?.ok) return readable;
	const response = await fetch(request);
	if (!readable) originsWithoutCors.add(origin);
	return response;
}

function isStorable(response: Response, isServiceInfo: boolean): boolean {
	return (
		response.status === 200 &&
		!/no-store/i.test(response.headers.get('cache-control') ?? '') &&
		(isServiceInfo || /^image\//i.test(response.headers.get('content-type') ?? ''))
	);
}

async function matchImage(url: string): Promise<Response | undefined> {
	return caches.match(url, { cacheName: IMAGE_CACHE_NAME }).catch(() => undefined);
}

async function storeImage(url: string, response: Response): Promise<void> {
	const image = await response.blob();
	// Recording first keeps an interrupted save from leaving an image that is never counted.
	await withRecords('readwrite', records =>
		records.put({ url, bytes: image.size, usedAt: Date.now() } satisfies ImageRecord)
	);
	const cache = await caches.open(IMAGE_CACHE_NAME);
	await cache.put(url, new Response(image));

	bytesSinceTrim += image.size;
	if (bytesSinceTrim < TRIM_EVERY_BYTES) return;
	bytesSinceTrim = 0;
	await trim();
}

async function trim(): Promise<void> {
	const { isNearQuota } = await getStorageEstimate();
	// Projects share this quota, so images give up their space first.
	const limit = isNearQuota ? 0 : MAX_BYTES;
	const newestFirst = (await listRecords()).sort((a, b) => b.usedAt - a.usedAt);
	const cache = await caches.open(IMAGE_CACHE_NAME);
	let kept = 0;
	for (const { url, bytes } of newestFirst) {
		kept += bytes;
		if (kept <= limit) continue;
		await cache.delete(url);
		await withRecords('readwrite', records => records.delete(url));
	}
}

async function markUsed(url: string): Promise<void> {
	await withRecords('readwrite', records => {
		const request: IDBRequest<ImageRecord | undefined> = records.get(url);
		request.onsuccess = () => {
			if (request.result) records.put({ ...request.result, usedAt: Date.now() });
		};
		return request;
	});
}

function listRecords(): Promise<ImageRecord[]> {
	return withRecords<ImageRecord[]>('readonly', records => records.getAll());
}

function totalBytes(records: ImageRecord[]): number {
	return records.reduce((total, { bytes }) => total + bytes, 0);
}

async function withRecords<T>(
	mode: IDBTransactionMode,
	run: (records: IDBObjectStore) => IDBRequest<T>
): Promise<T> {
	const db = await openDatabase();
	try {
		return await new Promise<T>((resolve, reject) => {
			const transaction = db.transaction(STORE_NAME, mode);
			const request = run(transaction.objectStore(STORE_NAME));
			transaction.oncomplete = () => resolve(request.result);
			transaction.onabort = () => reject(transaction.error);
		});
	} finally {
		db.close();
	}
}

function openDatabase(): Promise<IDBDatabase> {
	return new Promise((resolve, reject) => {
		const request = indexedDB.open(DB_NAME, 1);
		request.onupgradeneeded = () =>
			request.result.createObjectStore(STORE_NAME, { keyPath: 'url' });
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error);
	});
}
