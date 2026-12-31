import { afterEach, expect, it, vi } from 'vitest';
import { listStorageAccounts } from '$lib/storage/project-locations';
import { downloadDriveImage, driveImageSource, preferredDriveAccount } from './drive-images';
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
