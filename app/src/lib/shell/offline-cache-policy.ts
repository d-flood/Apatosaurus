import { isCorpusAsset } from './corpus-asset';

declare const __CORPUS_BYTES__: number;

export type CacheTier = 'shell' | 'routes' | 'corpus';

export interface PrecacheManifest {
	build: string[];
	files: string[];
	prerendered: string[];
	base: string;
	version: string;
	shellWorkers?: string[];
}

export type RequestDisposition = 'navigation' | 'asset' | 'image' | 'bypass';

type WarmState = 'idle' | 'warming' | 'ready' | 'partial' | 'skipped' | 'failed';

export interface WarmProgress {
	tier: CacheTier;
	state: WarmState;
	completed: number;
	total: number;
	bytesCached: number | null;
	reason?: 'save-data' | 'slow-network' | 'quota' | 'network-error';
}

export interface WarmConditions {
	saveData: boolean;
	effectiveType: string | null;
	estimate: { usage: number | null; quota: number | null };
	tier: CacheTier;
}

export const WARM_CACHE_MESSAGE = 'OFFLINE_CACHE_WARM';
export const WARM_PROGRESS_MESSAGE = 'OFFLINE_CACHE_PROGRESS';
export const CORPUS_APPROXIMATE_BYTES = __CORPUS_BYTES__;

export const IMAGE_CACHE_NAME = 'apato-images';

const RESTRICTED_IMAGE_HASH = '#restricted';
const IIIF_IMAGE_REQUEST =
	/\/(?:[^/]+\/[^/]+\/!?[\d.]+\/(?:default|native|colou?r|gr[ae]y|bitonal)\.\w+|info\.json)$/i;

const CACHE_PREFIX = 'apato';
const CACHE_TIERS: CacheTier[] = ['shell', 'routes', 'corpus'];

export function partitionPrecache(manifest: PrecacheManifest): Record<CacheTier, string[]> {
	const shellUrl = `${manifest.base}/`;
	const manifestUrl = `${manifest.base}/manifest.json`;
	const shellBuild = manifest.build.filter(isShellBuildEntry);
	const shell = unique([
		shellUrl,
		...(manifest.files.includes(manifestUrl) ? [manifestUrl] : []),
		...manifest.prerendered,
		...shellBuild,
		...(manifest.shellWorkers ?? []),
	]);
	const shellEntries = new Set(shell);

	return {
		shell,
		routes: unique(manifest.build.filter(entry => !shellEntries.has(entry))),
		corpus: unique(
			manifest.files.filter(
				entry =>
					!shellEntries.has(entry) && isCorpusAsset(entry.slice(manifest.base.length))
			)
		),
	};
}

export function classifyRequest(
	url: URL,
	origin: string,
	destination: string,
	manifest: PrecacheManifest
): RequestDisposition {
	if (url.origin !== origin) {
		const isImage = destination === 'image' || IIIF_IMAGE_REQUEST.test(url.pathname);
		return isImage && url.hash !== RESTRICTED_IMAGE_HASH ? 'image' : 'bypass';
	}

	if (
		url.pathname.startsWith('/@vite') ||
		url.pathname.startsWith('/@fs/') ||
		destination === 'serviceworker' ||
		destination === 'video' ||
		destination === 'audio'
	) {
		return 'bypass';
	}

	if (destination === 'document') {
		return 'navigation';
	}

	return cacheTierForUrl(url, manifest) === null ? 'bypass' : 'asset';
}

/** Marks an image that needs the reader's own access, so no copy outlives that access. */
export function restrictedImageUrl(url: string): string {
	return url.split('#')[0] + RESTRICTED_IMAGE_HASH;
}

export function shouldRevalidateAsset(url: URL, destination: string): boolean {
	return (
		!url.pathname.includes('/_app/immutable/') &&
		destination !== 'worker' &&
		destination !== 'sharedworker'
	);
}

const tierIndexes = new WeakMap<PrecacheManifest, Map<string, CacheTier>>();

export function cacheTierForUrl(url: URL, manifest: PrecacheManifest): CacheTier | null {
	let index = tierIndexes.get(manifest);
	if (!index) {
		index = new Map();
		const tiers = partitionPrecache(manifest);
		for (const tier of CACHE_TIERS) {
			for (const path of tiers[tier]) index.set(path, tier);
		}
		for (const path of manifest.files) {
			if (!index.has(path)) index.set(path, 'routes');
		}
		tierIndexes.set(manifest, index);
	}
	return index.get(url.pathname) ?? null;
}

export function cacheName(tier: CacheTier, version: string): string {
	return `${CACHE_PREFIX}-${tier}-${version}`;
}

export function cachesToRetain(existingCacheNames: string[], version: string): string[] {
	const currentNames = new Set([
		IMAGE_CACHE_NAME,
		...CACHE_TIERS.map(tier => cacheName(tier, version)),
	]);
	let previousVersion: string | null = null;

	for (const name of existingCacheNames) {
		const parsed = parseCacheName(name);
		if (parsed && parsed.tier !== 'corpus' && parsed.version !== version) {
			previousVersion = parsed.version;
		}
	}

	return existingCacheNames.filter(name => {
		if (currentNames.has(name)) return true;

		const parsed = parseCacheName(name);
		return (
			parsed?.tier === 'corpus' ||
			(parsed?.version === previousVersion &&
				(parsed.tier === 'shell' || parsed.tier === 'routes'))
		);
	});
}

export function shouldWarm(conditions: WarmConditions): boolean {
	if (conditions.tier === 'shell') return true;
	if (conditions.saveData) return false;
	if (conditions.effectiveType === 'slow-2g' || conditions.effectiveType === '2g') return false;
	if (conditions.tier === 'corpus' && !hasCorpusStorageHeadroom(conditions.estimate))
		return false;

	const { usage, quota } = conditions.estimate;
	return usage === null || quota === null || quota <= 0 || usage / quota < 0.8;
}

export function hasCorpusStorageHeadroom(estimate: {
	usage: number | null;
	quota: number | null;
}): boolean {
	if (estimate.usage === null || estimate.quota === null || estimate.quota <= 0) return true;
	return estimate.quota - estimate.usage >= CORPUS_APPROXIMATE_BYTES;
}

function parseCacheName(name: string): { tier: CacheTier; version: string } | null {
	for (const tier of CACHE_TIERS) {
		const prefix = `${CACHE_PREFIX}-${tier}-`;
		if (name.startsWith(prefix) && name.length > prefix.length) {
			return { tier, version: name.slice(prefix.length) };
		}
	}
	return null;
}

function isShellBuildEntry(entry: string): boolean {
	return (
		/_app\/immutable\/entry\/(?:start|app)\.[^/]+\.js$/.test(entry) ||
		/_app\/immutable\/nodes\/[01]\.[^/]+\.js$/.test(entry) ||
		/_app\/immutable\/assets\/0\.[^/]+\.css$/.test(entry)
	);
}

function unique(entries: string[]): string[] {
	return Array.from(new Set(entries));
}
