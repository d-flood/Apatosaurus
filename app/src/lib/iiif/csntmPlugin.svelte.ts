import { definePlugin, svgIcon } from '@triiiceratops/plugin-sdk';
import { untrack } from 'svelte';
import { SvelteSet } from 'svelte/reactivity';
import type { ImageFetch } from 'triiiceratops';

import { csntmSession, isCsntmUrl } from './csntm-session.svelte';

const refused = new SvelteSet<string>();

/** Where to renew each image's signed links, and the newest ones, by its unsigned address. */
const signedImages = new Map<string, { infoUrl: string; address: string }>();

export function isRefusedByCsntm(service: string): boolean {
	return refused.has(infoUrlOf(service));
}

/** Finds the signed address of the whole image. CSNTM refuses the unsigned one that manifests give. */
export async function csntmFullImageUrl(service: string): Promise<string> {
	const response = await createCsntmFetch(csntmSession.token)(infoUrlOf(service));
	if (!response.ok) throw new Error('CSNTM did not open this image.');
	const { id } = await response.json();
	return `${id}/full/max/0/default.jpg`;
}

/** Opens restricted CSNTM images with the scholar's sign-in, and renews links that expire. */
export const csntmPlugin = definePlugin({
	name: 'apatopwa-csntm',
	title: 'CSNTM',
	uiId: 'csntm',
	version: '1.0.0',
	coreRange: '^1.8.0',
	pluginApiRange: '^1.7.0',
	icon: svgIcon('<svg viewBox="0 0 256 256"></svg>'),
	target: 'flyout',
	view: {
		mount(_container, { surface, viewerState }) {
			surface.setAvailable(false);
			const stop = $effect.root(() => {
				$effect.pre(() => {
					const { token } = csntmSession;
					untrack(() => refused.clear());
					// The viewer retries refused images when it receives a new function.
					viewerState.setImageFetch(createCsntmFetch(token));
				});
			});
			return () => {
				stop();
				viewerState.setImageFetch(null);
			};
		},
	},
});

export function createCsntmFetch(token: string | null): ImageFetch {
	const renewals = new Map<string, Promise<unknown>>();

	async function fetchInfo(url: string, init?: RequestInit): Promise<Response> {
		const response = await fetch(url, {
			...init,
			credentials: 'omit',
			headers: token ? { Authorization: `Bearer ${token}` } : undefined,
		});
		if (response.status === 401) refused.add(url);
		if (response.ok) {
			refused.delete(url);
			const { id } = await response.clone().json();
			if (id) signedImages.set(withoutSignature(id), { infoUrl: url, address: id });
		}
		return response;
	}

	function renew(infoUrl: string): Promise<unknown> {
		const pending = renewals.get(infoUrl);
		if (pending) return pending;
		const renewal = fetchInfo(infoUrl)
			.catch(() => {})
			.finally(() => renewals.delete(infoUrl));
		renewals.set(infoUrl, renewal);
		return renewal;
	}

	return async (url, init) => {
		if (!isCsntmUrl(url)) return fetch(url, init);
		if (url.endsWith('/info.json')) return fetchInfo(url, init);

		const fetchTile = (tile: string) => fetch(tile, { ...init, credentials: 'omit' });
		const sent = withNewestSignature(url);
		const response = await fetchTile(sent);
		if (response.status !== 401 && response.status !== 410) return response;

		const image = signedImages.get(imageAddress(url));
		if (image && !refused.has(image.infoUrl) && withNewestSignature(url) === sent)
			await renew(image.infoUrl);
		const renewed = withNewestSignature(url);
		return renewed === sent ? response : fetchTile(renewed);
	};
}

function infoUrlOf(service: string): string {
	return `${service.replace(/\/$/, '')}/info.json`;
}

function withNewestSignature(tile: string): string {
	const address = imageAddress(tile);
	const image = signedImages.get(address);
	return image ? image.address + withoutSignature(tile).slice(address.length) : tile;
}

/** Drops the region, size, rotation and quality that end a tile's URL. */
function imageAddress(tile: string): string {
	return withoutSignature(tile).split('/').slice(0, -4).join('/');
}

function withoutSignature(url: string): string {
	return url.replace(/(\/image-service)\/t\/[^/]+/, '$1');
}
