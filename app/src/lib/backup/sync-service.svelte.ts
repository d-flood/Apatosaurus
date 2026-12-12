import { browser } from '$app/environment';
import {
	backupProject,
	deleteProject,
	emitLocalDbInvalidation,
	listProjects,
	moveProject,
	subscribeLocalDbInvalidations,
} from '$lib/db/client';
import {
	upgradeSyncTargetsToPlacements,
	isPlacedProject,
	type PlacedProject,
} from '$lib/storage/project-locations';
import type { ProjectOption } from '$lib/db/repositories/projects';
import { destinationIssue, indexStorage, locationLabel, readStorageIndex } from './storage-index';
import { networkStatus } from '$lib/shell/network-status.svelte';
import { deleteLocalFolderHandle } from './local-folder-handles';
import { placeDiscoveredProjects } from './location-connections';
import type { ProjectBackupResult } from './sync-manager';
import type { MetadataResolution } from './project-metadata-sync';
import { placementSyncContext } from './backup-status';
import { syncStatusFor, worstSyncStatus, type SyncStatus } from './sync-status';
import { OpenObjectSyncPoller } from '$lib/backup/sync-poller';

interface TargetPoller {
	target: PlacedProject;
	poller: OpenObjectSyncPoller;
	key: string;
}

export class SyncService {
	ready = $state(false);
	projects = $state.raw<ProjectOption[]>([]);
	storage = $state.raw(indexStorage());
	storageReady = $state(false);
	projectsReady = $state(false);
	loadError = $state<string | null>(null);
	projectResults = $state.raw<Record<string, ProjectBackupResult>>({});
	projectSyncedAt = $state.raw<Record<string, string>>({});
	private pending = $state.raw(new Map<string, number>());
	private revision = 0;
	private storageRun = 0;
	private projectsRun = 0;
	private uploadTimers = new Map<string, ReturnType<typeof setTimeout>>();
	reconnectLocationIds = $derived.by(() => {
		const ids = new Set(this.storage.deniedFolders);
		for (const result of Object.values(this.projectResults)) {
			if (
				result.providerError !== 'reauthorization-required' &&
				result.providerError !== 'permission-denied'
			)
				continue;
			const locationId = this.storage.byProject.get(result.projectId)?.locationId;
			if (locationId) ids.add(locationId);
		}
		return ids;
	});
	destinations = $derived(
		this.storage.locations.map(location => ({
			...location,
			label: locationLabel(location, this.storage),
			issue: destinationIssue(
				location,
				this.storage,
				networkStatus.online,
				this.reconnectLocationIds
			),
		}))
	);

	private pollers = new Map<string, TargetPoller>();
	private runningSyncs = new Map<string, Promise<ProjectBackupResult>>();
	private movingProjectIds = new Set<string>();
	private unsubscribeInvalidations: (() => void) | null = null;
	private discoveryTimer: ReturnType<typeof setInterval> | null = null;
	private runningDiscovery: Promise<void> | null = null;
	private eventsAttached = false;
	private markPageRendered!: () => void;
	private readonly pageRendered = new Promise<void>(resolve => {
		this.markPageRendered = resolve;
	});

	async initLocalDB(_dbName: string): Promise<void> {
		this.ready = true;
		if (!browser) return;
		this.attachEvents();
		this.attachInvalidations();
		try {
			if (await upgradeSyncTargetsToPlacements(deleteLocalFolderHandle))
				emitLocalDbInvalidation('sync-targets');
		} catch (error) {
			console.warn('[sync] sync target upgrade failed', error);
		}
		await this.refreshStorage();
		void this.discoverLocations();
		this.discoveryTimer ??= setInterval(
			() => void this.discoverLocations(),
			DISCOVERY_INTERVAL_MS
		);
	}

	async startSync(_dbName: string, _email: string): Promise<void> {
		await this.initLocalDB('local');
	}

	stopSync(): void {
		this.ready = false;
		this.storageRun++;
		this.projectsRun++;
		this.storageReady = this.projectsReady = false;
		this.projects = [];
		this.storage = indexStorage();
		this.projectResults = {};
		this.projectSyncedAt = {};
		this.pending = new Map();
		if (this.discoveryTimer) clearInterval(this.discoveryTimer);
		this.discoveryTimer = null;
		for (const timer of this.uploadTimers.values()) clearTimeout(timer);
		this.uploadTimers.clear();
		for (const entry of this.pollers.values()) entry.poller.stop();
		this.pollers.clear();
		this.runningSyncs.clear();
		this.unsubscribeInvalidations?.();
		this.unsubscribeInvalidations = null;
	}

	/** Lets pollers make their first sync once the first route has rendered. */
	notePageRendered(): void {
		this.markPageRendered();
	}

	isRunning(): boolean {
		return this.ready;
	}

	async refreshStorage(): Promise<void> {
		this.loadError = null;
		try {
			await Promise.all([this.reloadProjects(), this.reloadTargets()]);
		} catch (error) {
			this.loadError =
				error instanceof Error ? error.message : 'Storage could not be loaded.';
		}
	}

	projectLocation(projectId: string) {
		const id = this.storage.byProject.get(projectId)?.locationId;
		return id ? this.storage.byLocation.get(id) : undefined;
	}

	destinationLabel(projectId: string) {
		const location = this.projectLocation(projectId);
		if (location) return locationLabel(location, this.storage);
		return this.storage.byProject.get(projectId)?.locationId
			? 'Unknown folder'
			: 'This browser only';
	}

	projectStatus(projectId: string, online: boolean): SyncStatus {
		if (this.loadError) return { state: 'needs-attention', reason: 'unavailable' };
		if (!this.storageReady) return { state: 'saved-on-device', reason: 'checking' };
		const placement = this.storage.byProject.get(projectId);
		const location = this.projectLocation(projectId);
		const result = this.projectResults[projectId];
		return syncStatusFor({
			hasLocation: !!placement?.locationId,
			signedOut:
				!!location?.accountId && !this.storage.byAccount.get(location.accountId)?.signedIn,
			moved: !!(placement?.moved || result?.moved),
			deleted: !!(placement?.deleted || result?.deleted),
			online: online || location?.kind === 'device',
			uiState: result?.uiState,
			providerError:
				placement?.locationId && !location
					? 'not-found'
					: location && this.reconnectLocationIds.has(location.id)
						? 'permission-denied'
						: result?.providerError,
			hasConflictCopies: result?.hasConflictCopies,
			hasQuarantines: !!result?.quarantines.length,
			settingsConflict: !!result?.metadataConflict,
			pending: this.pending.has(projectId),
		});
	}

	overallStatus(online: boolean) {
		return worstSyncStatus(
			this.projects.map(project => this.projectStatus(project.id, online))
		);
	}

	async retryProject(projectId: string) {
		await this.pollers.get(projectId)?.poller.pollNow();
	}

	async resolveProjectSettings(projectId: string, resolution: MetadataResolution) {
		await this.runningSyncs.get(projectId);
		const entry = this.pollers.get(projectId);
		if (
			!entry ||
			this.projectResults[projectId]?.metadataConflict?.token !== resolution.token ||
			this.runningSyncs.has(projectId)
		)
			throw new Error(
				'Project settings or location changed. Retry sync before choosing again.'
			);
		await this.runTargetSync(entry.target, resolution);
	}

	canUseDestination(locationId: string) {
		return (
			this.storageReady &&
			!this.loadError &&
			this.destinations.some(item => item.id === locationId && !item.issue)
		);
	}

	async checkDestination(locationId: string) {
		const storage = await readStorageIndex();
		const location = storage.byLocation.get(locationId);
		if (!location) throw new Error('This folder is no longer available.');
		const issue = destinationIssue(
			location,
			storage,
			networkStatus.online,
			this.reconnectLocationIds
		);
		if (issue) throw new Error(issue);
	}

	async moveProject(projectId: string, locationId: string): Promise<void> {
		await this.checkDestination(locationId);
		this.movingProjectIds.add(projectId);
		this.pollers.get(projectId)?.poller.stop();
		this.pollers.delete(projectId);
		try {
			await this.runningSyncs.get(projectId);
			await moveProject(projectId, locationId);
		} finally {
			this.movingProjectIds.delete(projectId);
			await this.reloadTargets();
		}
	}

	async deleteProject(projectId: string): Promise<void> {
		this.movingProjectIds.add(projectId);
		this.pollers.get(projectId)?.poller.stop();
		this.pollers.delete(projectId);
		try {
			await this.runningSyncs.get(projectId);
			await deleteProject(projectId);
		} finally {
			this.movingProjectIds.delete(projectId);
			await this.reloadTargets();
		}
	}

	private attachEvents(): void {
		if (this.eventsAttached || typeof window === 'undefined') return;
		const refresh = () => {
			void this.syncAllNow();
			void this.discoverLocations();
		};
		window.addEventListener('focus', refresh);
		window.addEventListener('online', refresh);
		document.addEventListener('visibilitychange', () => {
			if (document.visibilityState === 'visible') refresh();
			else for (const id of this.uploadTimers.keys()) this.flushUpload(id);
		});
		this.eventsAttached = true;
	}

	private attachInvalidations(): void {
		if (this.unsubscribeInvalidations) return;
		this.unsubscribeInvalidations = subscribeLocalDbInvalidations(event => {
			if (event.domain === 'all') {
				void this.refreshStorage();
				if (event.projectId && event.origin !== 'sync')
					this.scheduleUpload(event.projectId);
			} else if (event.domain === 'sync-targets')
				void this.reloadTargets().catch(this.reportFailure);
			else if (
				['projects', 'transcriptions', 'collations', 'cbgm-analyses'].includes(event.domain)
			) {
				if (event.domain === 'projects')
					void this.reloadProjects().catch(this.reportFailure);
				if (event.origin === 'sync') return;
				if (event.projectId) this.scheduleUpload(event.projectId);
				else for (const id of this.pollers.keys()) this.scheduleUpload(id);
			}
		});
	}

	private reportFailure = (error: unknown) => {
		this.loadError = error instanceof Error ? error.message : 'Storage could not be loaded.';
	};

	private async reloadProjects(): Promise<void> {
		const run = ++this.projectsRun;
		const projects = await listProjects();
		if (run !== this.projectsRun) return;
		this.projects = projects;
		this.projectsReady = true;
	}

	private async reloadTargets(): Promise<void> {
		const run = ++this.storageRun;
		const storage = await readStorageIndex();
		if (run !== this.storageRun) return;
		this.storage = storage;
		this.storageReady = true;
		if (!this.ready || !browser) return;
		const targets = storage.placements.filter(isPlacedProject).filter(target => {
			const location = storage.byLocation.get(target.locationId);
			return (
				location &&
				(!location.accountId || storage.byAccount.get(location.accountId)?.signedIn) &&
				!storage.deniedFolders.has(target.locationId) &&
				!this.movingProjectIds.has(target.projectId)
			);
		});
		const active = new Map(targets.map(target => [target.projectId, targetKey(target)]));
		const retained = new Set<string>();
		for (const [projectId, entry] of this.pollers) {
			if (active.get(projectId) === entry.key) {
				retained.add(projectId);
				continue;
			}
			entry.poller.stop();
			this.pollers.delete(projectId);
			clearTimeout(this.uploadTimers.get(projectId));
			this.uploadTimers.delete(projectId);
		}
		this.projectResults = Object.fromEntries(
			Object.entries(this.projectResults).filter(([id]) => retained.has(id))
		);
		this.projectSyncedAt = Object.fromEntries(
			Object.entries(this.projectSyncedAt).filter(([id]) => retained.has(id))
		);
		this.pending = new Map([...this.pending].filter(([id]) => retained.has(id)));
		for (const target of targets) this.ensurePoller(target);
	}

	private discoverLocations(): Promise<void> {
		this.runningDiscovery ??= this.performDiscovery()
			.catch(this.reportFailure)
			.finally(() => {
				this.runningDiscovery = null;
			});
		return this.runningDiscovery;
	}

	private async performDiscovery(): Promise<void> {
		if (!this.ready || !browser || !this.storage.locations.length) return;
		for (const location of this.destinations) {
			if (location.issue) continue;
			try {
				await placeDiscoveredProjects(location.id);
			} catch (error) {
				console.warn('[sync] location discovery failed', error);
			}
		}
		await this.reloadTargets();
	}

	private ensurePoller(target: PlacedProject): void {
		const key = targetKey(target);
		const existing = this.pollers.get(target.projectId);
		if (existing?.key === key) {
			existing.target = target;
			existing.poller.resumeAfterReconnect();
			return;
		}

		existing?.poller.stop();
		const poller = new OpenObjectSyncPoller({
			poll: () => this.runTargetSync(target),
			firstPollAfter: () => this.pageRendered.then(idleMoment),
		});
		this.pollers.set(target.projectId, { target, poller, key });
		poller.start();
	}

	private scheduleUpload(projectId: string) {
		if (!this.pollers.has(projectId)) return;
		this.pending = new Map(this.pending).set(projectId, ++this.revision);
		clearTimeout(this.uploadTimers.get(projectId));
		this.uploadTimers.set(
			projectId,
			setTimeout(() => this.flushUpload(projectId), UPLOAD_IDLE_MS)
		);
	}

	private flushUpload(projectId: string) {
		clearTimeout(this.uploadTimers.get(projectId));
		this.uploadTimers.delete(projectId);
		if (this.pending.has(projectId)) void this.retryProject(projectId);
	}

	private async syncAllNow(): Promise<void> {
		if (!this.ready || !browser) return;
		if (this.pollers.size === 0) await this.reloadTargets();
		await Promise.all([...this.pollers.values()].map(entry => entry.poller.pollNow()));
	}

	private runTargetSync(
		target: PlacedProject,
		resolution?: MetadataResolution
	): Promise<ProjectBackupResult> {
		const existing = this.runningSyncs.get(target.projectId);
		if (existing) return existing;
		const run = this.performTargetSync(target, resolution).finally(() => {
			this.runningSyncs.delete(target.projectId);
		});
		this.runningSyncs.set(target.projectId, run);
		return run;
	}

	private async performTargetSync(
		target: PlacedProject,
		resolution?: MetadataResolution
	): Promise<ProjectBackupResult> {
		const id = target.projectId;
		const revision = this.pending.get(id);
		let result: ProjectBackupResult;
		try {
			const context = placementSyncContext(target);
			result = resolution
				? await backupProject(context, resolution)
				: await backupProject(context);
		} catch (error) {
			result = failureResult(target, error);
		}
		if (this.pollers.get(id)?.key !== targetKey(target)) return result;
		if (this.pending.get(id) !== revision) {
			if (!this.uploadTimers.has(id)) this.scheduleUpload(id);
			return result;
		}
		this.projectResults = { ...this.projectResults, [id]: result };
		if (result.uiState === 'synced' && !result.providerError && !result.quarantines.length) {
			this.projectSyncedAt = { ...this.projectSyncedAt, [id]: new Date().toISOString() };
			if (this.pending.has(id)) {
				const pending = new Map(this.pending);
				pending.delete(id);
				this.pending = pending;
			}
		}
		return result;
	}
}

export const syncService = new SyncService();

const DISCOVERY_INTERVAL_MS = 30_000;
const UPLOAD_IDLE_MS = 5_000;
const FIRST_POLL_IDLE_TIMEOUT_MS = 2_000;

function idleMoment(): Promise<void> {
	return new Promise(resolve => {
		if ('requestIdleCallback' in window)
			requestIdleCallback(() => resolve(), { timeout: FIRST_POLL_IDLE_TIMEOUT_MS });
		else setTimeout(resolve, 0);
	});
}

function targetKey(target: PlacedProject): string {
	return [target.projectId, target.locationId, target.folderName].join(':');
}

function failureResult(target: PlacedProject, error: unknown): ProjectBackupResult {
	const message = error instanceof Error ? error.message : String(error);
	return {
		uiState: 'sync pending',
		projectId: target.projectId,
		manifestUploaded: false,
		entityResults: [],
		providerError: isReconnectError(message)
			? 'reauthorization-required'
			: 'provider-unavailable',
		providerMessage: message,
		uploadedPaths: [],
		downloadedPaths: [],
		deletedPaths: [],
		quarantines: [],
	};
}

function isReconnectError(message: string): boolean {
	return /permission|reconnect|directory picker|location was not found/i.test(message);
}
