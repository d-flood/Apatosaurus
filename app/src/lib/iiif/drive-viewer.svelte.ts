import { providerLabel } from '$lib/backup/storage-account-auth';
import { syncService } from '$lib/backup/sync-service.svelte';
import {
	downloadDriveImage,
	imageProvider,
	preferredDriveAccount,
	rememberDriveAccount,
} from './drive-images';
import { savesData } from './prefetch';
import { replaceCanvasImages } from './syntheticManifest';
import type { ManifestSourceSummary } from './types';

/** The shown image and the ones before and after it, so that turning the page does not wait. */
const KEPT_IMAGES = 3;

interface OpenedImage {
	controller: AbortController;
	ready: Promise<string>;
	blob?: string;
}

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
	const images = $derived(manifestUrl ? (source?.syntheticCanvases ?? []) : []);
	const position = $derived(images.findIndex(item => item.canvas_id === getCanvasId()));
	const current = $derived(images[position]?.image_url);
	const next = $derived(images[position + 1]?.image_url);
	let image = $state.raw<{ url: string; blob: string } | null>(null);
	let error = $state('');
	const thumbnails = $derived.by(() => {
		void accountId;
		void manifestUrl;
		return new Map<string, string>();
	});
	const previews = $derived.by(() => {
		const replacements: Record<string, string> = {};
		for (const [i, item] of images.entries()) {
			const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 150 200"><rect width="150" height="200" fill="#e5e7eb"/><text x="75" y="110" fill="#475569" font-size="30" text-anchor="middle">${i + 1}</text></svg>`;
			replacements[item.image_url] = 'data:image/svg+xml,' + encodeURIComponent(svg);
		}
		return replacements;
	});

	const opened = new Map<string, OpenedImage>();

	function close(url: string) {
		const { controller, blob } = opened.get(url)!;
		controller.abort();
		if (blob) URL.revokeObjectURL(blob);
		opened.delete(url);
	}

	function open(manifest: string, url: string): OpenedImage {
		const previews = thumbnails;
		const controller = new AbortController();
		const image: OpenedImage = opened.get(url) ?? {
			controller,
			ready: downloadDriveImage(manifest, url, controller.signal).then(
				file => {
					controller.signal.throwIfAborted();
					if (!previews.has(url))
						void thumbnail(file)
							.then(preview => previews.set(url, preview))
							.catch(() => {});
					return (image.blob = URL.createObjectURL(file));
				},
				cause => {
					if (opened.get(url) === image) opened.delete(url);
					throw cause;
				}
			),
		};
		opened.delete(url);
		opened.set(url, image);
		const oldest = opened.keys().next().value!;
		if (opened.size > KEPT_IMAGES) close(oldest);
		return image;
	}

	$effect(() => {
		void manifestUrl;
		void accountId;
		void revision;
		return () => [...opened.keys()].forEach(close);
	});

	$effect(() => {
		const url = current;
		const manifest = manifestUrl;
		void revision;
		error = '';
		image = null;
		if (!url || !manifest || !accountId) return;
		const following = next;
		for (const [other, { blob }] of opened) if (!blob && other !== url) close(other);
		const { blob, ready } = open(manifest, url);
		if (blob) image = { url, blob };
		let left = false;
		ready
			.then(blob => {
				if (left) return;
				image ??= { url, blob };
				if (following && !savesData()) open(manifest, following).ready.catch(() => {});
			})
			.catch(cause => {
				if (!left)
					error = cause instanceof Error ? cause.message : 'Could not open this image.';
			});
		return () => {
			left = true;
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
