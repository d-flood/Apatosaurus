<script lang="ts">
	import {
		checkStoragePersistence,
		formatStorageBytes,
		getStorageEstimate,
		isLocalFolderProviderSupported,
		isOpfsSupported,
		requestPersistentStorageForMeaningfulWrite,
		shouldShowDurabilityWarning,
		type StorageEstimateReport,
		type StoragePersistenceReport,
	} from '$lib/shell/capabilities';
	import { rebuildLocalIndex, restoreOrphanPrimary } from '$lib/db/client';
	import { syncService } from '$lib/backup/sync-service.svelte';
	import { isBrowserOnly } from '$lib/backup/sync-status';
	import { networkStatus } from '$lib/shell/network-status.svelte';
	import { readAppSettings, saveAppSettings } from '$lib/storage/app-settings';
	import { readDeviceIdentity, saveDeviceName } from '$lib/storage/device-identity';
	import {
		CORPUS_APPROXIMATE_BYTES,
		hasCorpusStorageHeadroom,
		type WarmProgress,
	} from '$lib/shell/offline-cache-policy';
	import {
		getCorpusCacheEntryCount,
		getOfflineCacheSize,
		onCacheWarmProgress,
		releaseCorpusCache,
		requestCacheWarmNow,
	} from '$lib/shell/sw-registration';
	import { clearImageCache, getImageCacheSize } from '$lib/shell/image-cache';
	import IndexRepairReport from '$lib/project/components/IndexRepairReport.svelte';
	import type { IndexRebuildReport } from '$lib/db/repositories/index-rebuild';
	import { onMount } from 'svelte';
	let authorName = $state('');
	let authorNameMessage = $state<string | null>(null);
	let deviceName = $state('');
	let deviceNameMessage = $state<string | null>(null);
	let persistenceReport = $state<StoragePersistenceReport | null>(null);
	let storageEstimateReport = $state<StorageEstimateReport | null>(null);
	let isRequestingPersistence = $state(false);
	let persistenceRequestMessage = $state<string | null>(null);
	let persistenceRequestFailed = $state(false);
	let hasRequestedPersistence = $state(false);
	let isRepairingIndex = $state(false);
	let indexRepairError = $state<string | null>(null);
	let indexRepairReport = $state<IndexRebuildReport | null>(null);
	let restoringOrphanPath = $state<string | null>(null);
	let dismissedDurabilityMilestone = $state<string | null>(readDismissedDurabilityMilestone());
	let routesWarmProgress = $state<WarmProgress>({
		tier: 'routes',
		state: 'idle',
		completed: 0,
		total: 0,
		bytesCached: null,
	});
	let offlineCacheBytes = $state<number | null>(null);
	let corpusCacheEntryCount = $state(0);
	let corpusWarmProgress = $state<WarmProgress>({
		tier: 'corpus',
		state: 'idle',
		completed: 0,
		total: 0,
		bytesCached: null,
	});
	let corpusMessage = $state<string | null>(null);
	let isReleasingCorpus = $state(false);
	let imageCacheBytes = $state<number | null>(null);
	let isClearingImages = $state(false);

	const projects = $derived(syncService.projects);
	const storageOverview = $derived.by(() => {
		const statuses = projects.map(project =>
			syncService.projectStatus(project.id, networkStatus.online)
		);
		return {
			linkedCount: projects.filter(project => syncService.projectLocation(project.id)).length,
			syncedCount: statuses.filter(status => status.state === 'synced').length,
			attentionCount: statuses.filter(status => status.state === 'needs-attention').length,
		};
	});
	let currentDurabilityMilestone = $derived(`projects:${projects.length}`);
	let showDurabilityWarning = $derived(
		shouldShowDurabilityWarning({
			hasUserData: projects.some(project =>
				isBrowserOnly(syncService.storage.byProject.get(project.id))
			),
			persistenceStatus: persistenceReport?.status ?? 'unsupported',
			dismissedMilestone: dismissedDurabilityMilestone,
			currentMilestone: currentDurabilityMilestone,
		})
	);
	let storageUsageLabel = $derived(formatStorageBytes(storageEstimateReport?.usage ?? null));
	let storageQuotaLabel = $derived(formatStorageBytes(storageEstimateReport?.quota ?? null));
	let storageUsagePercentLabel = $derived(
		storageEstimateReport?.usageRatio == null
			? 'Unavailable'
			: `${Math.round(storageEstimateReport.usageRatio * 100)}%`
	);
	let offlineCacheSizeLabel = $derived(formatStorageBytes(offlineCacheBytes));
	let corpusApproximateSizeLabel = $derived(formatStorageBytes(CORPUS_APPROXIMATE_BYTES));
	let corpusCached = $derived(corpusCacheEntryCount > 0);

	async function refreshStorageCapabilities() {
		[persistenceReport, storageEstimateReport] = await Promise.all([
			checkStoragePersistence(),
			getStorageEstimate(),
		]);
	}

	async function refreshOfflineCacheSize() {
		offlineCacheBytes = await getOfflineCacheSize();
	}

	async function refreshCorpusCacheState() {
		corpusCacheEntryCount = await getCorpusCacheEntryCount();
	}

	async function refreshImageCacheSize() {
		imageCacheBytes = await getImageCacheSize();
	}

	async function clearImages() {
		isClearingImages = true;
		try {
			await clearImageCache();
			await refreshImageCacheSize();
		} finally {
			isClearingImages = false;
		}
	}

	async function prepareForOffline() {
		await requestCacheWarmNow('routes');
	}

	async function prepareCorpusForOffline() {
		corpusMessage = null;
		const estimate = await getStorageEstimate();
		if (!hasCorpusStorageHeadroom(estimate)) {
			corpusMessage = `Not enough browser storage for the ${corpusApproximateSizeLabel} download.`;
			return;
		}
		await requestCacheWarmNow('corpus');
	}

	async function releaseReferenceEditions() {
		isReleasingCorpus = true;
		try {
			await releaseCorpusCache();
			corpusWarmProgress = {
				tier: 'corpus',
				state: 'idle',
				completed: 0,
				total: 0,
				bytesCached: null,
			};
			corpusMessage = null;
			await Promise.all([refreshCorpusCacheState(), refreshOfflineCacheSize()]);
		} finally {
			isReleasingCorpus = false;
		}
	}

	function corpusWarmStatus(): string {
		if (corpusWarmProgress.state === 'warming') {
			return `Downloading: ${corpusWarmProgress.completed} of ${corpusWarmProgress.total}`;
		}
		if (corpusWarmProgress.state === 'ready') return 'Available offline';
		if (corpusWarmProgress.state === 'partial') {
			return `Download incomplete: ${corpusWarmProgress.completed} of ${corpusWarmProgress.total}`;
		}
		if (corpusWarmProgress.state === 'failed') return 'Download failed';
		if (corpusWarmProgress.state === 'skipped')
			return warmSkipReason(corpusWarmProgress.reason);
		return corpusCached ? 'Cached for offline use' : 'Not downloaded';
	}

	function routeWarmStatus(progress: WarmProgress): string {
		if (progress.state === 'warming') {
			return `Warming now: ${progress.completed} of ${progress.total}`;
		}
		if (progress.state === 'ready') return 'Fully warmed';
		if (progress.state === 'partial') {
			return `Offline preparation incomplete: ${progress.completed} of ${progress.total}`;
		}
		if (progress.state === 'failed') return 'Offline preparation failed';
		if (progress.state === 'skipped') return `Shell only; ${warmSkipReason(progress.reason)}`;
		return 'Shell only';
	}

	function warmSkipReason(reason: WarmProgress['reason']): string {
		if (reason === 'save-data') return 'skipped on a metered connection';
		if (reason === 'slow-network') return 'skipped on a slow connection';
		if (reason === 'quota') return 'skipped because browser storage is nearly full';
		return 'background preparation was skipped';
	}

	async function requestPersistentStorage() {
		isRequestingPersistence = true;
		persistenceRequestMessage = null;
		persistenceRequestFailed = false;
		try {
			persistenceReport = await requestPersistentStorageForMeaningfulWrite();
			hasRequestedPersistence = true;
			persistenceRequestMessage =
				persistenceReport.status === 'granted'
					? 'Persistent storage granted.'
					: 'This browser did not grant persistent storage. Keep backups; installing the app may help.';
		} catch (cause) {
			persistenceRequestFailed = true;
			persistenceRequestMessage =
				cause instanceof Error
					? `Persistent storage could not be requested: ${cause.message}`
					: 'Persistent storage could not be requested.';
		} finally {
			isRequestingPersistence = false;
		}
	}

	async function loadAuthorName() {
		authorName = (await readAppSettings()).authorName ?? '';
	}

	async function saveAuthorName(event: SubmitEvent) {
		event.preventDefault();
		await saveAppSettings({ authorName });
		authorNameMessage = 'Saved';
	}

	async function loadDeviceName() {
		deviceName = (await readDeviceIdentity()).deviceName;
	}

	async function submitDeviceName(event: SubmitEvent) {
		event.preventDefault();
		deviceName = (await saveDeviceName(deviceName)).deviceName;
		deviceNameMessage = 'Saved';
	}

	async function repairLocalIndex() {
		if (isRepairingIndex) return;
		isRepairingIndex = true;
		indexRepairError = null;
		try {
			indexRepairReport = await rebuildLocalIndex();
			await syncService.refreshStorage();
		} catch (cause) {
			indexRepairError = cause instanceof Error ? cause.message : 'Failed to repair database';
		} finally {
			isRepairingIndex = false;
		}
	}

	async function restoreIndexOrphan(path: string) {
		if (restoringOrphanPath) return;
		restoringOrphanPath = path;
		indexRepairError = null;
		try {
			indexRepairReport = await restoreOrphanPrimary(path);
			await syncService.refreshStorage();
		} catch (cause) {
			indexRepairError =
				cause instanceof Error ? cause.message : 'Failed to restore orphaned file';
		} finally {
			restoringOrphanPath = null;
		}
	}

	function dismissDurabilityWarning() {
		dismissedDurabilityMilestone = currentDurabilityMilestone;
		try {
			localStorage.setItem(
				'apatosaurus:durability-warning-dismissed-milestone',
				currentDurabilityMilestone
			);
		} catch {}
	}

	function readDismissedDurabilityMilestone(): string | null {
		try {
			return (
				globalThis.localStorage?.getItem(
					'apatosaurus:durability-warning-dismissed-milestone'
				) ?? null
			);
		} catch {
			return null;
		}
	}

	function persistenceStatusLabel(report: StoragePersistenceReport | null): string {
		if (!report) return 'Checking';
		if (report.status === 'granted') return 'Granted';
		if (report.status === 'denied')
			return report.canRequest ? 'Not yet granted' : 'Not granted';
		return 'Unsupported by this browser';
	}

	onMount(() => {
		void refreshStorageCapabilities();
		void loadAuthorName();
		void loadDeviceName();
		void refreshOfflineCacheSize();
		void refreshCorpusCacheState();
		void refreshImageCacheSize();
		const refreshCacheState = () => {
			void refreshCorpusCacheState();
			void refreshImageCacheSize();
			void refreshOfflineCacheSize();
		};
		window.addEventListener('focus', refreshCacheState);
		const unsubscribeWarmProgress = onCacheWarmProgress(progress => {
			if (progress.tier === 'routes') routesWarmProgress = progress;
			if (progress.tier === 'corpus') {
				corpusWarmProgress = progress;
				corpusCacheEntryCount = progress.completed;
			}
			if (progress.state !== 'warming') void refreshOfflineCacheSize();
		});
		return () => {
			window.removeEventListener('focus', refreshCacheState);
			unsubscribeWarmProgress();
		};
	});
</script>

<section class="rounded-box border border-base-300/60 bg-base-100 p-5 shadow-sm">
	<h2 class="heading-section">Offline Readiness</h2>
	<p class="mt-2 text-sm">
		Cached pages and texts support offline reading. They do not preserve project files.
	</p>
	<div class="mt-4 grid gap-3 text-sm sm:grid-cols-2">
		<div class="rounded-box bg-base-200/60 p-3">
			<div class="text-base-content/80">App shell</div>
			<div class="mt-1 font-medium">
				{typeof navigator !== 'undefined' && navigator.serviceWorker?.controller
					? 'Service worker active'
					: 'Offline startup unverified'}
			</div>
		</div>
		<div class="rounded-box bg-base-200/60 p-3" aria-live="polite">
			<div class="text-base-content/80">All app pages</div>
			<div
				class="mt-1 font-medium"
				class:text-error={routesWarmProgress.state === 'failed'}
				class:text-warning={routesWarmProgress.state === 'partial' ||
					routesWarmProgress.reason === 'quota'}
				class:text-success={routesWarmProgress.state === 'ready'}
			>
				{routeWarmStatus(routesWarmProgress)}
			</div>
		</div>
	</div>
	<div class="mt-3 flex items-center justify-between gap-3 text-sm">
		<span class="text-base-content/80">Offline cache size</span>
		<span class="font-medium">{offlineCacheSizeLabel}</span>
	</div>
	{#if imageCacheBytes}
		<div class="mt-3 flex items-center justify-between gap-3 text-sm">
			<span class="text-base-content/80">Saved images</span>
			<span class="flex items-center gap-2 font-medium">
				{formatStorageBytes(imageCacheBytes)}
				<button
					type="button"
					class="btn btn-ghost btn-xs"
					aria-label="Clear saved images"
					disabled={isClearingImages}
					onclick={clearImages}>Clear</button
				>
			</span>
		</div>
	{/if}
	<button
		type="button"
		class="btn btn-outline btn-sm mt-4 w-full"
		disabled={routesWarmProgress.state === 'warming'}
		onclick={prepareForOffline}
	>
		{routesWarmProgress.state === 'warming'
			? 'Preparing for offline...'
			: 'Prepare for offline now'}
	</button>

	<div class="divider my-4"></div>
	<div class="rounded-box bg-base-200/60 p-4 text-sm" aria-live="polite">
		<div class="flex items-start justify-between gap-4">
			<div>
				<h3 class="heading-panel">Reference editions</h3>
				<p class="mt-1 text-base-content/80">
					IGNTP transcriptions and the Robinson–Pierpont edition. Approximately {corpusApproximateSizeLabel}.
				</p>
			</div>
			<span class="badge badge-ghost shrink-0">Optional</span>
		</div>
		<div
			class="mt-3 font-medium"
			class:text-success={corpusWarmProgress.state === 'ready'}
			class:text-warning={corpusWarmProgress.state === 'partial' ||
				corpusWarmProgress.reason === 'quota'}
			class:text-error={corpusWarmProgress.state === 'failed'}
		>
			{corpusWarmStatus()}
		</div>
		{#if corpusWarmProgress.total > 0 && corpusWarmProgress.state === 'warming'}
			<progress
				class="progress progress-primary mt-2 w-full"
				value={corpusWarmProgress.completed}
				max={corpusWarmProgress.total}
			></progress>
		{/if}
		{#if corpusMessage}
			<div class="alert alert-warning mt-3 py-2 text-sm" role="status">
				{corpusMessage}
			</div>
		{/if}
		<div class="mt-3 flex flex-wrap gap-2">
			{#if !corpusCached || corpusWarmProgress.state === 'partial' || corpusWarmProgress.state === 'failed'}
				<button
					type="button"
					class="btn btn-primary btn-sm"
					disabled={corpusWarmProgress.state === 'warming'}
					onclick={prepareCorpusForOffline}
				>
					{corpusWarmProgress.state === 'partial' || corpusWarmProgress.state === 'failed'
						? 'Retry reference edition download'
						: corpusWarmProgress.state === 'warming'
							? 'Downloading reference editions...'
							: 'Download reference editions'}
				</button>
			{/if}
			{#if corpusCached}
				<button
					type="button"
					class="btn btn-ghost btn-sm"
					disabled={isReleasingCorpus || corpusWarmProgress.state === 'warming'}
					onclick={releaseReferenceEditions}
				>
					{isReleasingCorpus ? 'Releasing...' : 'Release reference editions'}
				</button>
			{/if}
		</div>
	</div>
</section>

<section class="rounded-box border border-base-300/60 bg-base-100 p-5 shadow-sm">
	<h2 class="heading-section">Storage Durability</h2>
	{#if showDurabilityWarning}
		<div class="alert alert-warning mt-4 items-start text-sm">
			<div>
				<div class="font-semibold">Storage isn't persistent</div>
				<div>The browser may delete local files when space runs low.</div>
			</div>
			<button type="button" class="btn btn-ghost btn-xs" onclick={dismissDurabilityWarning}
				>Dismiss</button
			>
		</div>
	{/if}
	<div class="mt-4 grid gap-3 text-sm sm:grid-cols-2">
		<div class="rounded-box bg-base-200/60 p-3">
			<div class="text-base-content/80">Persistent storage</div>
			<div class="mt-1 font-medium">
				{persistenceStatusLabel(persistenceReport)}
			</div>
		</div>
		<div class="rounded-box bg-base-200/60 p-3">
			<div class="text-base-content/80">Origin private file system</div>
			<div class="mt-1 font-medium">
				{isOpfsSupported() ? 'Supported' : 'Unsupported'}
			</div>
		</div>
		<div class="rounded-box bg-base-200/60 p-3">
			<div class="text-base-content/80">Folder sync capability</div>
			<div class="mt-1 font-medium">
				{isLocalFolderProviderSupported() ? 'Supported' : 'Unavailable'}
			</div>
		</div>
		<div class="rounded-box bg-base-200/60 p-3">
			<div class="text-base-content/80">Storage used</div>
			<div class="mt-1 font-medium">
				{storageUsageLabel} of {storageQuotaLabel} ({storageUsagePercentLabel})
			</div>
		</div>
	</div>
	{#if persistenceReport?.status === 'denied' && persistenceReport.canRequest && !hasRequestedPersistence}
		<button
			type="button"
			class="btn btn-outline btn-sm mt-4"
			disabled={isRequestingPersistence}
			onclick={requestPersistentStorage}
		>
			{isRequestingPersistence ? 'Requesting...' : 'Request persistent storage'}
		</button>
	{/if}
	{#if persistenceRequestMessage}
		<div
			class="alert mt-4 text-sm {persistenceRequestFailed ||
			persistenceReport?.status !== 'granted'
				? 'alert-warning'
				: 'alert-success'}"
			role="status"
		>
			{persistenceRequestMessage}
		</div>
	{/if}
	{#if storageEstimateReport?.isNearQuota}
		<div class="alert alert-warning mt-4 text-sm">
			Storage on this device is nearly full. Export a backup before adding large batches.
		</div>
	{/if}
</section>

<section class="rounded-box border border-base-300/60 bg-base-100 p-5 shadow-sm">
	<h2 class="heading-section">Local Storage</h2>
	<div class="mt-4 grid grid-cols-2 gap-3 text-sm">
		<div class="rounded-box bg-base-200/60 p-3">
			<div class="text-2xl font-semibold">{projects.length}</div>
			<div class="text-xs text-base-content/80">Local projects</div>
		</div>
		<div class="rounded-box bg-base-200/60 p-3">
			<div class="text-2xl font-semibold">{storageOverview.linkedCount}</div>
			<div class="text-xs text-base-content/80">In a location</div>
		</div>
		<div class="rounded-box bg-base-200/60 p-3">
			<div class="text-2xl font-semibold text-success">
				{storageOverview.syncedCount}
			</div>
			<div class="text-xs text-base-content/80">Synced</div>
		</div>
		<div class="rounded-box bg-base-200/60 p-3">
			<div
				class="text-2xl font-semibold"
				class:text-warning={storageOverview.attentionCount > 0}
			>
				{storageOverview.attentionCount}
			</div>
			<div class="text-xs text-base-content/80">Need attention</div>
		</div>
	</div>
</section>

<section class="rounded-box border border-base-300/60 bg-base-100 p-5 shadow-sm">
	<h2 class="heading-section">This device</h2>
	<form class="mt-3 space-y-2" onsubmit={submitDeviceName}>
		<label class="block text-sm font-medium" for="device-name">Device name</label>
		<p id="device-name-hint" class="text-sm">
			Shown in editing notices when you edit on more than one device.
		</p>
		<div class="flex gap-2">
			<input
				id="device-name"
				aria-describedby="device-name-hint"
				class="input input-sm min-w-0 flex-1"
				bind:value={deviceName}
				oninput={() => (deviceNameMessage = null)}
			/>
			<button type="submit" class="btn btn-sm">Save</button>
		</div>
		{#if deviceNameMessage}
			<p class="text-xs text-success" role="status">{deviceNameMessage}</p>
		{/if}
	</form>
</section>

<section class="rounded-box border border-base-300/60 bg-base-100 p-5 shadow-sm">
	<h2 class="heading-section">Your name</h2>
	<form class="mt-3 space-y-2" onsubmit={saveAuthorName}>
		<label class="block text-sm font-medium" for="author-name">Name on versions</label>
		<p id="author-name-hint" class="text-sm">
			Storage accounts use their own display name instead.
		</p>
		<div class="flex gap-2">
			<input
				id="author-name"
				aria-describedby="author-name-hint"
				class="input input-sm min-w-0 flex-1"
				bind:value={authorName}
				oninput={() => (authorNameMessage = null)}
				autocomplete="name"
			/>
			<button type="submit" class="btn btn-sm">Save</button>
		</div>
		{#if authorNameMessage}
			<p class="text-xs text-success" role="status">{authorNameMessage}</p>
		{/if}
	</form>
</section>

<section class="rounded-box border border-base-300/60 bg-base-100 p-5 shadow-sm">
	<h2 class="heading-section">Repair Database</h2>
	<p class="mt-1 text-sm text-base-content/80">
		Rebuilds the app's index from your project files. Nothing is deleted.
	</p>
	<button
		type="button"
		class="btn btn-outline btn-sm mt-4 w-full"
		disabled={isRepairingIndex}
		onclick={repairLocalIndex}>{isRepairingIndex ? 'Repairing...' : 'Repair database'}</button
	>
	{#if indexRepairError}<div class="alert alert-error mt-3 py-2 text-xs">
			{indexRepairError}
		</div>{/if}
	{#if indexRepairReport}
		<div class="mt-4">
			<IndexRepairReport
				report={indexRepairReport}
				restoringPath={restoringOrphanPath}
				onRestore={restoreIndexOrphan}
			/>
		</div>
	{/if}
</section>
