import { flushSync } from 'svelte';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { downloadDriveImage } from './drive-images';
import { driveViewer } from './drive-viewer.svelte';
import { buildSyntheticManifest } from './syntheticManifest';
import type { ManifestSourceSummary } from './types';

vi.mock('$lib/backup/sync-service.svelte', () => ({
	syncService: { storage: { accounts: [{ id: 'mine', provider: 'google', signedIn: true }] } },
}));
vi.mock('$lib/backup/storage-account-auth', () => ({ providerLabel: () => 'Google Drive' }));
vi.mock('./drive-images', () => ({
	downloadDriveImage: vi.fn(),
	imageProvider: () => 'google',
	preferredDriveAccount: () => 'mine',
	rememberDriveAccount: vi.fn(),
}));

const manifestUrl = 'urn:apatopwa:iiif:google-drive:abcd';
const canvases = [1, 2, 3, 4, 5].map(n => ({
	canvas_id: `canvas-${n}`,
	label: `${n}`,
	width: 1,
	height: 1,
	image_url: `image-${n}`,
	thumbnail_url: null,
	metadata: [],
}));
const source = { manifestUrl, syntheticCanvases: canvases } as unknown as ManifestSourceSummary;
const manifest = buildSyntheticManifest({ manifestUrl, label: 'Scans', canvases });

let downloads: Map<string, PromiseWithResolvers<Blob> & { signal?: AbortSignal }>;
let canvasId = $state('canvas-1');
let viewer: ReturnType<typeof driveViewer>;
let stop: () => void;

beforeEach(() => {
	downloads = new Map();
	vi.mocked(downloadDriveImage).mockReset();
	vi.mocked(downloadDriveImage).mockImplementation((_, url, signal) => {
		const download = Object.assign(Promise.withResolvers<Blob>(), { signal });
		downloads.set(url, download);
		return download.promise;
	});
	vi.spyOn(URL, 'revokeObjectURL');
	canvasId = 'canvas-1';
	stop = $effect.root(() => {
		viewer = driveViewer(
			() => source,
			() => canvasId
		);
	});
	flushSync();
});

afterEach(() => {
	stop();
	vi.restoreAllMocks();
});

const requested = () => vi.mocked(downloadDriveImage).mock.calls.map(([, url]) => url);
const shown = () =>
	viewer
		.display(manifest)
		.items.map((canvas: Record<string, any>) => canvas.items[0].items[0].body.id)
		.findIndex((id: string) => id.startsWith('blob:')) + 1;

async function arrive(n: number) {
	await vi.waitFor(() => expect(requested()).toContain(`image-${n}`));
	downloads.get(`image-${n}`)!.resolve(new Blob(['image']));
	await new Promise(resolve => setTimeout(resolve));
	flushSync();
}

function turnTo(n: number) {
	canvasId = `canvas-${n}`;
	flushSync();
}

it('downloads the next image after the shown one, and keeps the one before', async () => {
	expect(requested()).toEqual(['image-1']);
	expect(viewer.loading).toBe(true);
	await arrive(1);
	expect(shown()).toBe(1);
	await arrive(2);

	turnTo(2);
	expect(viewer.loading).toBe(false);
	expect(shown()).toBe(2);
	await arrive(3);
	turnTo(1);
	expect(shown()).toBe(1);
	expect(requested()).toEqual(['image-1', 'image-2', 'image-3']);
});

it('releases images that are no longer near, and all of them at the end', async () => {
	for (const n of [1, 2, 3, 4]) {
		turnTo(n);
		await arrive(n);
	}
	expect(URL.revokeObjectURL).toHaveBeenCalledTimes(2);
	await arrive(5);
	stop();
	expect(URL.revokeObjectURL).toHaveBeenCalledTimes(5);
});

it('stops downloads that the reader skipped', async () => {
	await arrive(1);
	turnTo(4);
	expect(downloads.get('image-2')!.signal!.aborted).toBe(true);
	expect(downloads.get('image-4')!.signal!.aborted).toBe(false);
});

it('tries a failed next image again when the reader gets to it', async () => {
	await arrive(1);
	downloads.get('image-2')!.reject(new Error('Too many requests.'));
	await new Promise(resolve => setTimeout(resolve));
	flushSync();
	expect(viewer.error).toBe('');

	turnTo(2);
	expect(requested()).toEqual(['image-1', 'image-2', 'image-2']);
	downloads.get('image-2')!.reject(new Error('Too many requests.'));
	await vi.waitFor(() => expect(viewer.error).toBe('Too many requests.'));
});

it('starts again with another account', async () => {
	await arrive(1);
	viewer.useAccount('mine');
	flushSync();
	expect(requested()).toEqual(['image-1', 'image-2', 'image-1']);
	expect(downloads.get('image-2')!.signal!.aborted).toBe(true);
});
