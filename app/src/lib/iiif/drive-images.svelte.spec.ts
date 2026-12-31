import { afterEach, expect, it, vi } from 'vitest';
import { listStorageAccounts } from '$lib/storage/project-locations';
import {
	downloadDriveImage,
	driveImageSource,
	preferredDriveAccount,
	dropboxImageSource,
} from './drive-images';
import { listDropboxFolder } from './dropbox-images';
import { buildSyntheticManifest, syntheticCanvasesFromManifest } from './syntheticManifest';

vi.mock('$lib/storage/project-locations', () => ({ listStorageAccounts: vi.fn() }));
vi.mock('$lib/backup/storage-account-auth', () => ({
	accountTokens: () => ({ getAccessToken: async () => 'private-token' }),
}));

const files = [{ id: 'abcd', name: '001r.png', mimeType: 'image/png' }];

const refuse = (reason: string) =>
	Response.json({ error: { message: reason, errors: [{ reason }] } }, { status: 403 });

afterEach(() => {
	vi.useRealTimers();
	localStorage.clear();
	vi.restoreAllMocks();
});

it('restores Drive links and rotated dimensions without syncing credentials or the chosen account', async () => {
	vi.spyOn(globalThis, 'fetch').mockResolvedValue(
		Response.json({
			imageMediaMetadata: { width: 1200, height: 900, rotation: 1 },
			capabilities: { canDownload: true },
		})
	);
	const source = await driveImageSource('personal-account', files);
	const canvases = syntheticCanvasesFromManifest(source.manifestJson);
	expect(canvases[0]).toMatchObject({
		label: '001r',
		width: 900,
		height: 1200,
		image_url: 'https://drive.google.com/file/d/abcd/view',
	});
	expect(buildSyntheticManifest({ ...source, canvases })).toEqual(source.manifestJson);
	expect(JSON.stringify(source)).not.toMatch(/private-token|personal-account|blob:/);
	const accounts = [{ id: 'work' }, { id: 'personal-account' }];
	expect(preferredDriveAccount(source.manifestUrl, accounts)).toBe('personal-account');
	localStorage.clear();
	expect(preferredDriveAccount(source.manifestUrl, accounts)).toBe('');
});

it('rejects files whose owner prohibits downloads', async () => {
	vi.spyOn(globalThis, 'fetch').mockResolvedValue(
		Response.json({ capabilities: { canDownload: false } })
	);
	await expect(driveImageSource('personal-account', files)).rejects.toThrow('disabled downloads');
});

it('does not send credentials to arbitrary manifest links or access files while signed out', async () => {
	const request = vi.spyOn(globalThis, 'fetch');
	vi.mocked(listStorageAccounts).mockResolvedValue([]);
	const manifest = 'urn:apatopwa:iiif:google-drive:abcd';
	await expect(
		downloadDriveImage(manifest, 'https://example.com/file/d/abcd/view')
	).rejects.toThrow('Invalid Drive image link');
	await expect(
		downloadDriveImage(manifest, 'https://drive.google.com/file/d/abcd/view')
	).rejects.toThrow('Choose a Google account');
	expect(request).not.toHaveBeenCalled();
});

it('waits and tries again when Drive limits requests, but not when it refuses a file', async () => {
	vi.useFakeTimers({ toFake: ['setTimeout'] });
	const request = vi
		.spyOn(globalThis, 'fetch')
		.mockResolvedValueOnce(refuse('userRateLimitExceeded'))
		.mockResolvedValueOnce(Response.json({}));
	const source = driveImageSource('personal-account', files);
	await vi.waitFor(() => expect(vi.getTimerCount()).toBe(1));
	await vi.runAllTimersAsync();
	await expect(source).resolves.toMatchObject({ label: '001r.png' });
	expect(request).toHaveBeenCalledTimes(2);

	request.mockClear().mockResolvedValueOnce(refuse('insufficientFilePermissions'));
	await expect(driveImageSource('personal-account', files)).rejects.toMatchObject({
		code: 'permission-denied',
	});
	expect(request).toHaveBeenCalledOnce();
});

const dropbox = {
	id: 'dropbox-private-account',
	displayName: 'Scholar',
	provider: 'dropbox' as const,
	email: 'scholar@example.com',
	signedIn: true,
	grantedScopes: [],
	rootNamespaceId: '123',
};

it('keeps only stable Dropbox links, image dimensions and labels in the transcription', async () => {
	const request = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
		Response.json({
			media_info: {
				'.tag': 'metadata',
				metadata: { dimensions: { width: 431, height: 790 } },
			},
		})
	);
	const source = await dropboxImageSource(dropbox, [{ name: '2v.JPEG', id: 'id:abc_-12' }]);
	expect(JSON.parse(String(request.mock.calls[0][1]?.body))).toEqual({
		path: 'id:abc_-12',
		include_media_info: true,
	});
	expect(syntheticCanvasesFromManifest(source.manifestJson)[0]).toMatchObject({
		label: '2v',
		width: 431,
		height: 790,
		image_url: 'urn:apatopwa:dropbox:id:abc_-12',
	});
	expect(JSON.stringify(source)).not.toMatch(
		/private-token|private-account|scholar@example|blob:/
	);
	vi.mocked(listStorageAccounts).mockResolvedValue([dropbox]);
	request.mockResolvedValueOnce(new Response(new Uint8Array([0xff, 0xd8, 0xff, 0xd9])));
	const image = await downloadDriveImage(source.manifestUrl, 'urn:apatopwa:dropbox:id:abc_-12');
	expect(image.type).toBe('image/jpeg');
});

it('only downloads Dropbox file IDs using a connected Dropbox account', async () => {
	const request = vi.spyOn(globalThis, 'fetch');
	const manifest = 'urn:apatopwa:iiif:dropbox:abcd';
	const url = 'urn:apatopwa:dropbox:id:abc';
	vi.mocked(listStorageAccounts).mockResolvedValue([
		{ ...dropbox, signedIn: false },
		{ ...dropbox, id: 'google', provider: 'google' },
	]);
	await expect(downloadDriveImage(manifest, url)).rejects.toThrow('Choose a Dropbox account');
	vi.mocked(listStorageAccounts).mockResolvedValue([dropbox]);
	for (const invalid of [
		'https://example.com/abc',
		'urn:apatopwa:dropbox:/notes.txt',
		'urn:apatopwa:dropbox:id:abc/path',
	]) {
		await expect(downloadDriveImage(manifest, invalid)).rejects.toThrow(
			'Invalid Dropbox image link'
		);
	}
	expect(request).not.toHaveBeenCalled();
	request.mockResolvedValueOnce(new Response('not an image'));
	await expect(downloadDriveImage(manifest, url)).rejects.toThrow('JPEG or PNG');
	request.mockResolvedValueOnce(
		Response.json({ error_summary: 'path/not_found/' }, { status: 409 })
	);
	await expect(downloadDriveImage(manifest, url)).rejects.toThrow('Check access');
});

it('waits and tries again when Dropbox limits metadata requests and downloads', async () => {
	vi.useFakeTimers({ toFake: ['setTimeout'] });
	vi.mocked(listStorageAccounts).mockResolvedValue([dropbox]);
	const limited = () => Response.json({ error_summary: 'too_many_requests/' }, { status: 429 });
	const request = vi
		.spyOn(globalThis, 'fetch')
		.mockResolvedValueOnce(limited())
		.mockResolvedValueOnce(Response.json({}))
		.mockResolvedValueOnce(limited())
		.mockResolvedValueOnce(new Response(new Uint8Array([0xff, 0xd8, 0xff, 0xd9])));

	const source = dropboxImageSource(dropbox, [{ name: '1r.jpg', id: 'id:abc' }]);
	await vi.waitFor(() => expect(vi.getTimerCount()).toBe(1));
	await vi.runAllTimersAsync();
	const { manifestUrl } = await source;

	const image = downloadDriveImage(manifestUrl, 'urn:apatopwa:dropbox:id:abc');
	await vi.waitFor(() => expect(vi.getTimerCount()).toBe(1));
	await vi.runAllTimersAsync();
	expect((await image).type).toBe('image/jpeg');
	expect(request).toHaveBeenCalledTimes(4);
});

it.each([
	['google-drive', 'https://drive.google.com/file/d/abc/view', 'google' as const],
	['dropbox', 'urn:apatopwa:dropbox:id:abc', 'dropbox' as const],
])('can resume a %s download that breaks partway', async (kind, url, provider) => {
	vi.mocked(listStorageAccounts).mockResolvedValue([{ ...dropbox, provider }]);
	const body = new ReadableStream({
		start: controller => controller.error(new TypeError('network error')),
	});
	vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(body));
	await expect(downloadDriveImage(`urn:apatopwa:iiif:${kind}:abc`, url)).rejects.toMatchObject({
		code: 'provider-unavailable',
	});
});

it.each(['path/restricted_content/', 'unsupported_file/'])(
	'treats Dropbox %s as a refused image',
	async error_summary => {
		vi.mocked(listStorageAccounts).mockResolvedValue([dropbox]);
		vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
			Response.json({ error_summary }, { status: 409 })
		);
		await expect(
			downloadDriveImage('urn:apatopwa:iiif:dropbox:abc', 'urn:apatopwa:dropbox:id:abc')
		).rejects.toMatchObject({ code: 'permission-denied' });
	}
);

it('lists a Dropbox folder once when it appears on two result pages', async () => {
	const entry = { '.tag': 'folder', id: 'id:f', name: 'Scans', path_display: '/Scans' };
	vi.spyOn(globalThis, 'fetch')
		.mockResolvedValueOnce(Response.json({ entries: [entry], cursor: 'next', has_more: true }))
		.mockResolvedValueOnce(Response.json({ entries: [entry], cursor: 'end', has_more: false }));
	const { folders } = await listDropboxFolder(dropbox, '', new AbortController().signal);
	expect(folders).toEqual([{ path: '/Scans', name: 'Scans' }]);
});
