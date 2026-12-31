import type { PickedImage } from '$lib/backup/google-picker';
import { responseError } from '$lib/backup/providers/google-drive-provider';
import { CloudProviderError } from '$lib/backup/providers/provider';
import { accountTokens } from '$lib/backup/storage-account-auth';
import { listStorageAccounts } from '$lib/storage/project-locations';
import { buildSyntheticManifest, syntheticManifestUrl } from './syntheticManifest';
import type { ImageSourceInput, IiifSyntheticCanvas } from './types';

const RATE_LIMIT_RETRIES = 4;
const DRIVE_FILE = /^https:\/\/drive\.google\.com\/file\/d\/([\w-]+)\/view$/;

export function isDriveSource(manifestUrl: string) {
	return manifestUrl.startsWith('urn:apatopwa:iiif:google-drive:');
}

export function rememberDriveAccount(manifestUrl: string, accountId: string) {
	localStorage.setItem(manifestUrl, accountId);
}

export function preferredDriveAccount(manifestUrl: string, accounts: { id: string }[]) {
	const saved = localStorage.getItem(manifestUrl);
	return (
		accounts.find(account => account.id === saved)?.id ??
		(accounts.length === 1 ? accounts[0].id : '')
	);
}

async function driveFile(accountId: string, id: string, query: string, signal?: AbortSignal) {
	if (!/^[\w-]+$/.test(id)) throw new Error('Invalid Google Drive file.');
	const tokens = accountTokens(accountId, 'google');
	const get = async (token: string) => {
		try {
			return await fetch(
				`https://www.googleapis.com/drive/v3/files/${id}?supportsAllDrives=true&${query}`,
				{
					headers: { Authorization: `Bearer ${token}` },
					signal: signal
						? AbortSignal.any([signal, AbortSignal.timeout(120_000)])
						: AbortSignal.timeout(120_000),
				}
			);
		} catch (cause) {
			throw new CloudProviderError(
				'provider-unavailable',
				'Google Drive is unreachable. Try again.',
				cause
			);
		}
	};
	let response = await get(await tokens.getAccessToken());
	if (response.status === 401) response = await get(await tokens.refreshAccessToken());
	for (let attempt = 0; !response.ok; attempt++) {
		const error = await responseError(response);
		if (error.code === 'permission-denied' || error.code === 'not-found')
			throw new CloudProviderError(
				error.code,
				'This image is missing or this account cannot open it. Check sharing and choose it again in Google Drive.',
				error.providerDetails
			);
		if (error.code !== 'rate-limited') throw error;
		if (attempt === RATE_LIMIT_RETRIES)
			throw new CloudProviderError(
				'rate-limited',
				'Google Drive is receiving too many requests. Try again in a minute.',
				error.providerDetails
			);
		const delay = 1000 * 2 ** attempt * (1 + Math.random());
		await new Promise(resolve => setTimeout(resolve, delay));
		signal?.throwIfAborted();
		response = await get(await tokens.getAccessToken());
	}
	return response;
}

export async function driveImageSource(
	accountId: string,
	files: PickedImage[]
): Promise<ImageSourceInput> {
	const urls = files.map(file => `https://drive.google.com/file/d/${file.id}/view`);
	const manifestUrl = syntheticManifestUrl('google-drive', urls);
	const canvases: IiifSyntheticCanvas[] = [];
	const queue = files.entries();
	const controller = new AbortController();
	try {
		await Promise.all(
			Array.from({ length: Math.min(6, files.length) }, async () => {
				for (const [index, file] of queue) {
					const response = await driveFile(
						accountId,
						file.id,
						'fields=imageMediaMetadata(width,height,rotation),capabilities(canDownload)',
						controller.signal
					);
					const { imageMediaMetadata: size, capabilities } = await response.json();
					if (capabilities?.canDownload === false)
						throw new Error(`The owner has disabled downloads for ${file.name}.`);
					const rotated = size?.rotation % 2 === 1;
					const width = rotated ? size.height : size?.width;
					const height = rotated ? size.width : size?.height;
					canvases[index] = {
						canvas_id: `${manifestUrl}/canvas/${file.id}`,
						image_url: urls[index],
						label: file.name.replace(/\.(jpe?g|png)$/i, ''),
						width: width || 1500,
						height: height || 2000,
						thumbnail_url: null,
						metadata: [],
					};
				}
			})
		);
	} finally {
		controller.abort();
	}
	const label = files.length === 1 ? files[0].name : `${files.length} images from Google Drive`;
	rememberDriveAccount(manifestUrl, accountId);
	return {
		manifestUrl,
		label,
		manifestJson: buildSyntheticManifest({ manifestUrl, label, canvases }),
		notice: null,
	};
}

export async function downloadDriveImage(manifestUrl: string, url: string, signal?: AbortSignal) {
	const id = DRIVE_FILE.exec(url)?.[1];
	if (!id || !isDriveSource(manifestUrl)) throw new Error('Invalid Drive image link.');
	const accounts = (await listStorageAccounts()).filter(
		account => account.provider === 'google' && account.signedIn
	);
	const accountId = preferredDriveAccount(manifestUrl, accounts);
	if (!accountId)
		throw new CloudProviderError(
			'reauthorization-required',
			'Choose a Google account to open these images.'
		);
	const response = await driveFile(accountId, id, 'alt=media', signal);
	const blob = await response.blob();
	if (!['image/jpeg', 'image/png'].includes(blob.type))
		throw new Error('Choose a JPEG or PNG in Google Drive.');
	return blob;
}
