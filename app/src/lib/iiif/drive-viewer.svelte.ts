import { providerLabel } from '$lib/backup/storage-account-auth';
import { syncService } from '$lib/backup/sync-service.svelte';
import {
	downloadDriveImage,
	imageProvider,
	preferredDriveAccount,
	rememberDriveAccount,
} from './drive-images';
import { replaceCanvasImages } from './syntheticManifest';
import type { ManifestSourceSummary } from './types';

async function thumbnail(file: Blob) {
	const bitmap = await createImageBitmap(file, { resizeWidth: 180 });
	const canvas = document.createElement('canvas');
	canvas.width = bitmap.width;
	canvas.height = bitmap.height;
	canvas.getContext('2d')?.drawImage(bitmap, 0, 0);
	bitmap.close();
	return canvas.toDataURL('image/jpeg', 0.8);
}

export function driveViewer(
	getSource: () => ManifestSourceSummary | null,
	getCanvasId: () => string | undefined
) {
	const source = $derived(getSource());
	const provider = $derived(source && imageProvider(source.manifestUrl));
	const manifestUrl = $derived(provider && source ? source.manifestUrl : null);
	const accounts = $derived(
		syncService.storage.accounts.filter(a => a.provider === provider && a.signedIn)
	);
	let revision = $state(0);
	const accountId = $derived.by(() => {
		void revision;
		return manifestUrl && preferredDriveAccount(manifestUrl, accounts);
	});
	const current = $derived(
		manifestUrl &&
			source?.syntheticCanvases.find(item => item.canvas_id === getCanvasId())?.image_url
	);
	let image = $state.raw<{ url: string; blob: string } | null>(null);
	let error = $state('');
	const thumbnails = $derived.by(() => {
		void accountId;
		void manifestUrl;
		return new Map<string, string>();
	});
	const previews = $derived.by(() => {
		const replacements: Record<string, string> = {};
		if (manifestUrl)
			for (const [i, item] of (source?.syntheticCanvases ?? []).entries()) {
				const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 150 200"><rect width="150" height="200" fill="#e5e7eb"/><text x="75" y="110" fill="#475569" font-size="30" text-anchor="middle">${i + 1}</text></svg>`;
				replacements[item.image_url] = 'data:image/svg+xml,' + encodeURIComponent(svg);
			}
		return replacements;
	});

	$effect(() => {
		const url = current;
		const manifest = manifestUrl;
		void revision;
		image = null;
		error = '';
		if (!url || !manifest || !accountId) return;
		const cache = thumbnails;
		const controller = new AbortController();
		let blob: string | undefined;
		downloadDriveImage(manifest, url, controller.signal)
			.then(file => {
				if (controller.signal.aborted) return;
				blob = URL.createObjectURL(file);
				image = { url, blob };
				if (!cache.has(url))
					void thumbnail(file)
						.then(preview => cache.set(url, preview))
						.catch(() => {});
			})
			.catch(cause => {
				if (!controller.signal.aborted)
					error = cause instanceof Error ? cause.message : 'Could not open this image.';
			});
		return () => {
			controller.abort();
			if (blob) URL.revokeObjectURL(blob);
		};
	});

	return {
		get provider() {
			return provider;
		},
		get label() {
			return provider && providerLabel(provider);
		},
		get accountLabel() {
			return provider === 'dropbox' ? 'Dropbox' : 'Google';
		},
		get accounts() {
			return accounts;
		},
		get accountId() {
			return accountId;
		},
		get error() {
			return error;
		},
		get loading() {
			return !!current && !!accountId && !error && !image;
		},
		useAccount(id: string) {
			if (manifestUrl && id) rememberDriveAccount(manifestUrl, id);
			revision++;
		},
		display(manifest: Record<string, any>) {
			if (!manifestUrl) return manifest;
			const replacements = { ...previews, ...Object.fromEntries(thumbnails) };
			if (image) replacements[image.url] = image.blob;
			return replaceCanvasImages(manifest, replacements);
		},
	};
}
