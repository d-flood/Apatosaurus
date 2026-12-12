import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { backupProject, subscribeLocalDbInvalidations } from '$lib/db/client';
import type { ProjectBackupResult } from './sync-manager';
import { SyncService } from './sync-service.svelte';

vi.mock('$lib/db/client', () => ({
	backupProject: vi.fn(),
	deleteProject: vi.fn(),
	moveProject: vi.fn(),
	emitLocalDbInvalidation: vi.fn(),
	listProjects: vi.fn(async () => [{ id: 'one' }, { id: 'two' }]),
	subscribeLocalDbInvalidations: vi.fn(() => vi.fn()),
}));

vi.mock('$lib/storage/project-locations', () => ({
	listProjectPlacements: async () =>
		['one', 'two'].map(projectId => ({
			projectId,
			locationId: 'drive',
			folderName: projectId,
			needsLocationChoice: false,
		})),
	listProjectLocations: async () => [
		{ id: 'drive', kind: 'personal', accountId: 'user', displayPath: 'Drive' },
	],
	listStorageAccounts: async () => [{ id: 'user', email: 'me@example.org', signedIn: true }],
	upgradeSyncTargetsToPlacements: async () => false,
	isPlacedProject: () => true,
}));

vi.mock('./location-connections', () => ({ placeDiscoveredProjects: async () => {} }));

function synced(projectId: string): ProjectBackupResult {
	return {
		projectId,
		uiState: 'synced',
		uploadedPaths: [],
		downloadedPaths: [],
		deletedPaths: [],
		quarantines: [],
		manifestUploaded: true,
		entityResults: [],
	};
}

describe('project sync scheduling', () => {
	let service: SyncService;
	let invalidate: Parameters<typeof subscribeLocalDbInvalidations>[0];

	beforeEach(async () => {
		vi.useFakeTimers();
		vi.mocked(backupProject).mockImplementation(async context => synced(context.projectId));
		service = new SyncService();
		await service.initLocalDB('local');
		invalidate = vi.mocked(subscribeLocalDbInvalidations).mock.lastCall![0];
		await service.retryProject('one');
		await service.retryProject('two');
		vi.mocked(backupProject).mockClear();
	});

	afterEach(() => {
		service.stopSync();
		vi.useRealTimers();
	});

	it('marks just the edited project pending, debounces edits and ignores sync writes', async () => {
		const edit = {
			type: 'db:invalidate',
			domain: 'transcriptions',
			origin: 'local',
			projectId: 'one',
		} as const;
		invalidate(edit);
		invalidate({ ...edit, projectId: 'two', origin: 'sync' });
		expect(service.projectStatus('one', true)).toMatchObject({ reason: 'pending' });
		expect(service.projectStatus('two', true)).toEqual({ state: 'synced' });
		await vi.advanceTimersByTimeAsync(3_000);
		invalidate(edit);
		await vi.advanceTimersByTimeAsync(3_000);
		expect(backupProject).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(2_000);
		expect(backupProject).toHaveBeenCalledExactlyOnceWith(
			expect.objectContaining({ projectId: 'one' })
		);
		expect(service.projectStatus('one', true)).toEqual({ state: 'synced' });
	});

	it('sends a reviewed snapshot only to its active project and only once', async () => {
		service.projectResults = {
			one: {
				...synced('one'),
				uiState: 'conflict requires resolution',
				metadataConflict: {
					token: 'reviewed',
					fields: [{ key: 'description', local: 'Local', remote: 'Shared' }],
				},
			},
		};
		const resolution = { token: 'reviewed', choices: { description: 'local' } } as const;
		await expect(service.resolveProjectSettings('two', resolution)).rejects.toThrow('changed');
		expect(backupProject).not.toHaveBeenCalled();
		await service.resolveProjectSettings('one', resolution);
		expect(backupProject).toHaveBeenCalledExactlyOnceWith(
			expect.objectContaining({ projectId: 'one' }),
			resolution
		);
		expect(service.projectStatus('one', true)).toEqual({ state: 'synced' });
		await service.retryProject('one');
		expect(backupProject).toHaveBeenLastCalledWith(
			expect.objectContaining({ projectId: 'one' })
		);
	});

	it('keeps edits made during a poll pending until verified again', async () => {
		let finish!: (result: ProjectBackupResult) => void;
		vi.mocked(backupProject).mockReturnValueOnce(
			new Promise(resolve => {
				finish = resolve;
			})
		);
		const polling = service.retryProject('one');
		invalidate({ type: 'db:invalidate', domain: 'cbgm-analyses', projectId: 'one' });
		await vi.advanceTimersByTimeAsync(5_000);
		finish(synced('one'));
		await polling;
		expect(service.projectStatus('one', true)).toMatchObject({ reason: 'pending' });
		await vi.advanceTimersByTimeAsync(5_000);
		expect(backupProject).toHaveBeenCalledTimes(2);
		expect(service.projectStatus('one', true)).toEqual({ state: 'synced' });
	});
});
