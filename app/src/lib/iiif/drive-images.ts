import { responseError } from '$lib/backup/providers/google-drive-provider';
import { CloudProviderError } from '$lib/backup/providers/provider';
import { accountTokens } from '$lib/backup/storage-account-auth';
import { listStorageAccounts, type StorageAccount } from '$lib/storage/project-locations';
import { downloadDropboxImage, dropboxImageSize, dropboxImageUrl } from './dropbox-images';
import { buildSyntheticManifest, syntheticManifestUrl } from './syntheticManifest';
import type { CloudImage, ImageSourceInput, IiifSyntheticCanvas } from './types';

const RATE_LIMIT_RETRIES = 4;
const DRIVE_FILE = /^https:\/\/drive\.google\.com\/file\/d\/([\w-]+)\/view$/;

export function imageProvider(manifestUrl: string): StorageAccount['provider'] | null {
	if (manifestUrl.startsWith('urn:apatopwa:iiif:google-drive:')) return 'google';
	if (manifestUrl.startsWith('urn:apatopwa:iiif:dropbox:')) return 'dropbox';
	return null;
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
	files: CloudImage[]
): Promise<ImageSourceInput> {
	return cloudImageSource(
		accountId,
		'google-drive',
		files,
		file => `https://drive.google.com/file/d/${file.id}/view`,
		async (file, signal) => {
			const response = await driveFile(
				accountId,
				file.id,
				'fields=imageMediaMetadata(width,height,rotation),capabilities(canDownload)',
				signal
			);
			const { imageMediaMetadata: size, capabilities } = await response.json();
			if (capabilities?.canDownload === false)
				throw new Error(`The owner has disabled downloads for ${file.name}.`);
			const rotated = size?.rotation % 2 === 1;
			const width = rotated ? size.height : size?.width;
			const height = rotated ? size.width : size?.height;
			return { width, height };
		}
	);
}

export function dropboxImageSource(account: StorageAccount, files: CloudImage[]) {
	return cloudImageSource(account.id, 'dropbox', files, dropboxImageUrl, (file, signal) =>
		dropboxImageSize(account, file, signal)
	);
}

async function cloudImageSource(
	accountId: string,
	kind: 'google-drive' | 'dropbox',
	files: CloudImage[],
	imageUrl: (file: CloudImage) => string,
	dimensions: (
		file: CloudImage,
		signal: AbortSignal
	) => Promise<{ width: number; height: number } | undefined>
): Promise<ImageSourceInput> {
	const urls = files.map(imageUrl);
	const manifestUrl = syntheticManifestUrl(kind, urls);
	const canvases: IiifSyntheticCanvas[] = [];
	const queue = files.entries();
	const controller = new AbortController();
	try {
		await Promise.all(
			Array.from({ length: Math.min(6, files.length) }, async () => {
				for (const [index, file] of queue) {
					const size = await dimensions(file, controller.signal);
					canvases[index] = {
						canvas_id: `${manifestUrl}/canvas/${file.id}`,
						image_url: urls[index],
						label: file.name.replace(/\.(jpe?g|png)$/i, ''),
						width: size?.width || 1500,
						height: size?.height || 2000,
						thumbnail_url: null,
						metadata: [],
					};
				}
			})
		);
	} finally {
		controller.abort();
	}
	const label =
		files.length === 1
			? files[0].name
			: `${files.length} images from ${kind === 'dropbox' ? 'Dropbox' : 'Google Drive'}`;
	rememberDriveAccount(manifestUrl, accountId);
	return {
		manifestUrl,
		label,
		manifestJson: buildSyntheticManifest({ manifestUrl, label, canvases }),
		notice: null,
	};
}

export async function downloadDriveImage(manifestUrl: string, url: string, signal?: AbortSignal) {
	const provider = imageProvider(manifestUrl);
	const id = DRIVE_FILE.exec(url)?.[1];
	if (!provider || (provider === 'google' && !id)) throw new Error('Invalid Drive image link.');
	const accounts = (await listStorageAccounts()).filter(
		account => account.provider === provider && account.signedIn
	);
	const accountId = preferredDriveAccount(manifestUrl, accounts);
	const account = accounts.find(a => a.id === accountId);
	if (!account)
		throw new CloudProviderError(
			'reauthorization-required',
			`Choose a ${provider === 'dropbox' ? 'Dropbox' : 'Google'} account to open these images.`
		);
	if (provider === 'dropbox') return downloadDropboxImage(account, url, signal);
	const response = await driveFile(account.id, id!, 'alt=media', signal);
	const blob = await response.blob();
	if (!['image/jpeg', 'image/png'].includes(blob.type))
		throw new Error('Choose a JPEG or PNG in Google Drive.');
	return blob;
}
