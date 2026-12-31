import { DropboxClient } from '$lib/backup/providers/dropbox-provider';
import { CloudProviderError, isCloudProviderError } from '$lib/backup/providers/provider';
import { accountTokens } from '$lib/backup/storage-account-auth';
import type { StorageAccount } from '$lib/storage/project-locations';
import { imageType } from './image-type';
import { retryRateLimited } from './rate-limit';
import type { CloudImage } from './types';

export interface DropboxFolder {
	folders: { path: string; name: string }[];
	images: CloudImage[];
}

function client(account: StorageAccount) {
	if (account.provider !== 'dropbox' || !account.signedIn)
		throw new CloudProviderError(
			'reauthorization-required',
			'Sign in to Dropbox to open these images.'
		);
	return new DropboxClient({
		tokens: accountTokens(account.id, 'dropbox'),
		rootNamespaceId: account.rootNamespaceId,
	});
}

function withTimeout(signal?: AbortSignal) {
	const timeout = AbortSignal.timeout(120_000);
	return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

export async function listDropboxFolder(
	account: StorageAccount,
	path: string,
	signal: AbortSignal
): Promise<DropboxFolder> {
	const api = client(account);
	const folders = new Map<string, DropboxFolder['folders'][number]>();
	const images = new Map<string, CloudImage>();
	let cursor: string | undefined;
	do {
		const page = await api.listFolder(path, { cursor, signal: withTimeout(signal) });
		for (const entry of page.entries) {
			if (entry['.tag'] === 'folder') {
				folders.set(entry.path_display, { path: entry.path_display, name: entry.name });
			} else if (
				entry['.tag'] === 'file' &&
				entry.is_downloadable !== false &&
				/\.(?:jpe?g|png)$/i.test(entry.name)
			) {
				images.set(entry.id, { id: entry.id, name: entry.name });
			}
		}
		cursor = page.has_more ? page.cursor : undefined;
	} while (cursor);
	const byName = (a: { name: string }, b: { name: string }) =>
		a.name.localeCompare(b.name, 'en', { numeric: true });
	return {
		folders: [...folders.values()].sort(byName),
		images: [...images.values()].sort(byName),
	};
}

export function dropboxImageUrl(file: CloudImage) {
	if (!/^id:[\w-]+$/.test(file.id)) throw new Error('Invalid Dropbox image ID.');
	return `urn:apatopwa:dropbox:${file.id}`;
}

export async function dropboxImageSize(
	account: StorageAccount,
	file: CloudImage,
	signal: AbortSignal
) {
	const metadata = await retryRateLimited(
		'Dropbox',
		() => client(account).imageMetadata(file.id, withTimeout(signal)),
		signal
	);
	if (metadata.is_downloadable === false)
		throw new Error(`Dropbox does not allow downloads for ${file.name}.`);
	return metadata.media_info?.metadata?.dimensions;
}

export async function downloadDropboxImage(
	account: StorageAccount,
	url: string,
	signal?: AbortSignal
) {
	const id = /^urn:apatopwa:dropbox:(id:[\w-]+)$/.exec(url)?.[1];
	if (!id) throw new Error('Invalid Dropbox image link.');
	try {
		const response = await retryRateLimited(
			'Dropbox',
			() => client(account).download(id, withTimeout(signal)),
			signal
		);
		const blob = await response.blob().catch(cause => {
			throw new CloudProviderError(
				'provider-unavailable',
				'The Dropbox download was interrupted. Try again.',
				cause
			);
		});
		const type = imageType(new Uint8Array(await blob.slice(0, 4).arrayBuffer()));
		if (!type) throw new Error('This Dropbox file is not a JPEG or PNG image.');
		return blob.slice(0, blob.size, type);
	} catch (cause) {
		if (
			isCloudProviderError(cause, 'not-found') ||
			isCloudProviderError(cause, 'permission-denied') ||
			(isCloudProviderError(cause, 'unknown') &&
				/restricted_content|unsupported_/.test(cause.message))
		)
			throw new CloudProviderError(
				cause.code === 'not-found' ? 'not-found' : 'permission-denied',
				'This image is missing or this Dropbox account cannot open it. Check access to the original file.',
				cause
			);
		throw cause;
	}
}
