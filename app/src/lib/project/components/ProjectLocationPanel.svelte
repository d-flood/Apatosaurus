<script lang="ts">
	import ProjectStorageStatus from '$lib/backup/components/ProjectStorageStatus.svelte';
	import ProjectDestination from './ProjectDestination.svelte';
	import ProjectMetadataConflict from './ProjectMetadataConflict.svelte';
	import { beginSignIn } from '$lib/backup/storage-account-auth';
	import { resolveDefaultLocationId } from '$lib/shell/last-used-location';
	import FolderOpen from 'phosphor-svelte/lib/FolderOpen';
	import WarningCircle from 'phosphor-svelte/lib/WarningCircle';
	import { exportProjectZip, forkProject } from '$lib/db/client';
	import { resolve } from '$app/paths';
	import {
		dismissPlacementNotice,
		reconnectDeviceLocation,
		removeProjectFromDevice,
	} from '$lib/backup/location-connections';
	import { downloadZipArchive } from '$lib/shell/download-blob';
	import { getProjectBackupMetadata, recordProjectZipExport } from '$lib/storage/backup-metadata';
	import { syncService } from '$lib/backup/sync-service.svelte';
	import { isBrowserOnly, syncStatusReason } from '$lib/backup/sync-status';
	import StorageSignInButtons from '$lib/backup/components/StorageSignInButtons.svelte';
	import { networkStatus } from '$lib/shell/network-status.svelte';

	interface Props {
		projectId: string;
		onForked?: (projectId: string) => void | Promise<void>;
		onRemoved?: () => void | Promise<void>;
	}

	let { projectId, onForked, onRemoved }: Props = $props();

	const placement = $derived(syncService.storage.byProject.get(projectId));
	const location = $derived(syncService.projectLocation(projectId));
	const account = $derived(
		location?.accountId ? syncService.storage.byAccount.get(location.accountId) : undefined
	);
	const syncStatus = $derived(syncService.projectStatus(projectId, networkStatus.online));
	const result = $derived(syncService.projectResults[projectId]);
	const lastSync = $derived(syncService.projectSyncedAt[projectId]);
	const destinations = $derived(
		syncService.destinations.filter(item => item.id !== location?.id)
	);
	let chosen = $state<string | null>(null);
	const chosenLocationId = $derived(
		chosen ??
			resolveDefaultLocationId(
				null,
				destinations.filter(item => !item.issue)
			) ??
			''
	);
	const destination = $derived(destinations.find(item => item.id === chosenLocationId));
	let approved = $state(false);
	const canMove = $derived(
		destination &&
			!destination.issue &&
			(destination.kind !== 'team' || approved) &&
			(!location || syncService.canUseDestination(location.id)) &&
			!placement?.moved &&
			!placement?.deleted
	);
	let retrying = $state(false);
	let isMoving = $state(false);
	let isExporting = $state(false);
	let isForking = $state(false);
	let isRemoving = $state(false);
	let isDeleting = $state(false);
	let deleteDialog = $state<HTMLDialogElement>();
	let lastExportedAt = $state<string | null>(null);
	let error = $state<string | null>(null);
	let loadRunId = 0;

	$effect(() => {
		const id = projectId;
		const run = ++loadRunId;
		lastExportedAt = null;
		void getProjectBackupMetadata(id)
			.then(metadata => {
				if (run === loadRunId) lastExportedAt = metadata.lastExportedAt;
			})
			.catch(() => {
				if (run === loadRunId) error = 'Could not read export history.';
			});
	});

	async function retry() {
		retrying = true;
		error = null;
		try {
			if (location?.kind === 'device' && syncService.reconnectLocationIds.has(location.id)) {
				await reconnectDeviceLocation(location.id);
				await syncService.refreshStorage();
			}
			await syncService.retryProject(projectId);
		} catch (cause) {
			if (!(cause instanceof DOMException && cause.name === 'AbortError'))
				error = cause instanceof Error ? cause.message : 'Could not reconnect.';
		} finally {
			retrying = false;
		}
	}

	async function moveProject() {
		if (!destination || !canMove || isMoving) return;
		if (
			location &&
			!confirm(
				`Move this project and all its versions to ${destination.label}? Its folder in ${location.displayPath} is replaced with a notice that it moved, and anyone still using it there stops syncing.`
			)
		)
			return;
		isMoving = true;
		error = null;
		try {
			await syncService.moveProject(projectId, destination.id);
			chosen = null;
			approved = false;
		} catch (err) {
			error = err instanceof Error ? err.message : 'Failed to move the project.';
		} finally {
			isMoving = false;
		}
	}

	async function dismissMoved() {
		await dismissPlacementNotice(projectId);
		await syncService.refreshStorage();
	}

	async function runForkProject() {
		if (!projectId || isForking) return;
		isForking = true;
		error = null;
		try {
			const result = await forkProject({ sourceProjectId: projectId });
			await onForked?.(result.projectId);
		} catch (err) {
			error = err instanceof Error ? err.message : 'Failed to fork project.';
		} finally {
			isForking = false;
		}
	}

	async function removeFromDevice() {
		if (!projectId || isRemoving) return;
		if (
			!confirm(
				`Remove this project from this device? The synced copy stays in ${location?.displayPath}. ${location?.kind === 'device' ? 'Add the same folder again in Data & Storage to restore its projects.' : 'Sign in again to restore this project.'}`
			)
		)
			return;
		await runRemoveFromDevice();
	}

	async function runRemoveFromDevice() {
		isRemoving = true;
		error = null;
		try {
			await removeProjectFromDevice(projectId);
			await onRemoved?.();
		} catch (err) {
			error = err instanceof Error ? err.message : 'Failed to remove the project.';
		} finally {
			isRemoving = false;
		}
	}

	async function deleteProject() {
		if (!projectId || isDeleting) return;
		isDeleting = true;
		error = null;
		try {
			await syncService.deleteProject(projectId);
			deleteDialog?.close();
			await onRemoved?.();
		} catch (err) {
			deleteDialog?.close();
			error = err instanceof Error ? err.message : 'Failed to delete the project.';
		} finally {
			isDeleting = false;
		}
	}

	async function removeFromDeviceInstead() {
		deleteDialog?.close();
		await runRemoveFromDevice();
	}

	async function runZipExport() {
		if (!projectId || isExporting) return;
		isExporting = true;
		error = null;
		try {
			const result = await exportProjectZip(projectId);
			downloadZipArchive(result.fileName, result.bytes);
			await recordProjectZipExport(projectId, result.exportedAt);
			lastExportedAt = result.exportedAt;
		} catch (err) {
			error = err instanceof Error ? err.message : 'Failed to export project zip.';
		} finally {
			isExporting = false;
		}
	}

	function formatDate(value: string | null | undefined): string {
		if (!value) return 'Never';
		return new Date(value).toLocaleString();
	}
</script>

<section class="rounded-box border border-base-300/50 bg-base-100 p-4 shadow-md">
	<div class="mb-3 flex items-center justify-between gap-3">
		<div>
			<h2 class="font-serif text-lg font-semibold">Location</h2>
			{#if !isBrowserOnly(placement)}<p class="text-sm text-base-content/80">
					The working copy lives in this browser.
				</p>{/if}
		</div>
		{#if !syncService.storageReady || isMoving}
			<span class="loading loading-spinner loading-sm text-base-content/40"></span>
		{:else}
			<FolderOpen size={22} class="text-base-content/40" />
		{/if}
	</div>

	{#if error || syncService.loadError}
		<div class="alert alert-error mb-3 text-sm" role="alert">
			{error || syncService.loadError}
		</div>
	{/if}
	{#if syncService.storageReady && !syncService.loadError}
		{#if placement?.moved}
			<div class="alert alert-warning mb-3 text-sm" data-testid="project-moved-notice">
				<WarningCircle size={18} />
				<div>
					<div class="font-medium">
						Moved by {placement.moved.movedBy} on {formatDate(placement.moved.movedAt)}
					</div>
					<div class="text-xs opacity-80">
						Now in {placement.moved.destinationLabel}. This copy no longer syncs.
					</div>
				</div>
				<button type="button" class="btn btn-ghost btn-sm" onclick={dismissMoved}>
					Dismiss
				</button>
			</div>
		{/if}

		{#if placement?.deleted}
			<div class="alert alert-warning mb-3 text-sm" data-testid="project-deleted-notice">
				<WarningCircle size={18} />
				<div>
					<div class="font-medium">
						Deleted by {placement.deleted.deletedBy} on {formatDate(
							placement.deleted.deletedAt
						)}
					</div>
					<div class="text-xs opacity-80">This copy no longer syncs.</div>
				</div>
				<button type="button" class="btn btn-ghost btn-sm" onclick={dismissMoved}>
					Dismiss
				</button>
			</div>
		{/if}

		{#if isBrowserOnly(placement)}
			<div data-testid="project-location" class="font-medium">This browser only</div>
			{#if syncStatus.state === 'needs-attention'}<ProjectStorageStatus
					{projectId}
					linked={false}
					showDestination={false}
				/>{/if}
			<p class="text-sm">
				Clearing site data deletes this working copy. Export a ZIP for recovery or choose a
				folder for sync.
			</p>
		{:else}
			<div class="grid gap-3 sm:grid-cols-2">
				<div class="min-w-0 rounded-box bg-base-200 p-3">
					<h3 class="text-sm">Sync folder</h3>
					<div class="mt-1 break-words font-medium" data-testid="project-location">
						{location?.displayPath ??
							(placement?.locationId ? 'Unknown folder' : 'This browser only')}
					</div>
					{#if account}<p class="break-all text-sm">
							{account.email} · {location?.kind === 'team' ? 'Shared' : 'Personal'}
						</p>
					{:else if location?.kind === 'device'}<p class="text-sm">
							Folder on this computer
						</p>{/if}
				</div>
				<div class="min-w-0 rounded-box bg-base-200 p-3 space-y-1">
					<h3 class="text-sm">Status</h3>
					<ProjectStorageStatus {projectId} linked={false} showDestination={false} />
					{#if syncStatus.state === 'synced'}<p class="text-sm">
							{syncStatusReason(syncStatus)}
						</p>
					{:else if lastSync}<p class="text-sm">
							Last verified {formatDate(lastSync)}
						</p>{/if}
					{#if account && (!account.signedIn || (location && syncService.reconnectLocationIds.has(location.id)))}
						<p class="text-sm">Changes stay here until you reconnect.</p>
						<button
							class="btn btn-sm"
							disabled={!networkStatus.online}
							onclick={() =>
								account &&
								beginSignIn(account.provider, { loginHint: account.email })}
							>Sign in again</button
						>
					{:else if location && syncStatus.state !== 'synced' && (location.kind === 'device' || networkStatus.online)}
						<button class="btn btn-sm" disabled={retrying} onclick={retry}
							>{syncService.reconnectLocationIds.has(location.id)
								? 'Reconnect folder'
								: 'Retry sync'}</button
						>
					{/if}
				</div>
			</div>
		{/if}
		{#if result?.providerMessage || result?.quarantines.length}
			<div role="alert" class="alert alert-warning mt-3 block break-words text-sm">
				{#if result.providerMessage}<p>{result.providerMessage}</p>{/if}
				{#each result.quarantines as issue}
					<p>{issue.path} · {issue.message}</p>
					{#if issue.path === 'project.json' && !result.metadataConflict}<a
							class="link"
							href={resolve('/projects/[id]/settings', { id: projectId })}
							>Review project settings</a
						>{/if}
				{/each}
			</div>
		{/if}
		{#if result?.metadataConflict}
			{#key result.metadataConflict.token}
				<ProjectMetadataConflict
					{projectId}
					conflict={result.metadataConflict}
					disabled={retrying ||
						isMoving ||
						isDeleting ||
						isRemoving ||
						!location ||
						!syncService.canUseDestination(location.id)}
				/>
			{/key}
		{/if}
		{#if syncStatus.state === 'needs-attention' && syncStatus.reason === 'conflict-copy'}
			<p class="mt-3 text-sm">
				Review conflict copies in <a
					class="link"
					href={resolve('/projects/[id]/transcriptions', { id: projectId })}
					>Transcriptions</a
				>
				or
				<a class="link" href={resolve('/projects/[id]/collations', { id: projectId })}
					>Collations</a
				>.
			</p>
		{/if}

		{#if isBrowserOnly(placement)}
			{#if !syncService.storage.accounts.some(account => account.signedIn)}
				<div class="mt-3 max-w-xl"><StorageSignInButtons /></div>
			{/if}
		{/if}

		{#if destinations.length && !placement?.moved && !placement?.deleted}
			<div class="mt-4 rounded-box border border-base-300 p-3 space-y-3">
				<ProjectDestination
					move
					label={isBrowserOnly(placement) ? 'Sync folder' : 'Move to'}
					excludeId={location?.id}
					bind:value={() => chosenLocationId, v => (chosen = v)}
					bind:approved
					disabled={isMoving}
				/>
				<p class="text-sm">
					{isBrowserOnly(placement)
						? 'Your browser keeps a working copy. All versions sync.'
						: 'Moves all versions.'} Edits and deletions sync both ways.
				</p>
				<button
					type="button"
					class="btn btn-primary"
					disabled={!canMove || isMoving}
					onclick={moveProject}
				>
					{#if isMoving}<span class="loading loading-spinner loading-xs"></span>{/if}
					{isBrowserOnly(placement) ? 'Start syncing' : 'Move'}
				</button>
			</div>
		{/if}
		<a href={resolve('/data')} class="link mt-3 inline-block text-sm"
			>Manage folders and accounts</a
		>

		<div class="mt-4 rounded-box border border-base-300/60 bg-base-200/40 p-3">
			<div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
				<div>
					<div class="text-sm font-medium">ZIP snapshot</div>
					<p class="text-sm">
						This snapshot excludes drafts and later edits. Keep it separately.
						<a class="link" href={resolve('/projects#restore')}>Restore a ZIP</a>. Named
						versions remain inside the project.
					</p>
					<div class="text-sm text-base-content/80">
						Last exported {formatDate(lastExportedAt)}
					</div>
				</div>
				<button
					type="button"
					class="btn btn-outline btn-sm"
					disabled={isExporting}
					onclick={runZipExport}
				>
					{#if isExporting}<span class="loading loading-spinner loading-xs"></span>{/if}
					Export project zip
				</button>
			</div>
		</div>

		<p class="mt-4 text-sm">Fork creates an independent project in this browser.</p>
		<div class="mt-2 flex flex-wrap gap-2 sm:items-center">
			<button
				type="button"
				class="btn btn-outline btn-sm"
				disabled={isForking}
				onclick={runForkProject}
			>
				{#if isForking}<span class="loading loading-spinner loading-xs"></span>{/if}
				Fork project
			</button>
			{#if location}
				<button
					type="button"
					class="btn btn-ghost btn-sm"
					disabled={isRemoving}
					onclick={removeFromDevice}
				>
					{#if isRemoving}<span class="loading loading-spinner loading-xs"></span>{/if}
					Remove from this device
				</button>
			{/if}
			<button
				type="button"
				class="btn btn-ghost btn-sm text-error sm:ml-auto"
				disabled={isDeleting}
				onclick={() => deleteDialog?.showModal()}
			>
				Delete project
			</button>
		</div>
	{/if}
</section>

<dialog
	bind:this={deleteDialog}
	class="modal modal-bottom sm:modal-middle"
	aria-label="Delete project"
	oncancel={event => isDeleting && event.preventDefault()}
>
	<div class="modal-box w-full max-w-md space-y-3">
		<h3 class="font-serif text-lg font-bold">Delete project</h3>
		<p class="text-sm text-base-content/70" data-testid="delete-project-message">
			{#if location?.kind === 'team'}
				This deletes the project for everyone in the team location {location.displayPath}.
				Teammates' copies stop syncing.
			{:else if location}
				This deletes the project from {location.displayPath} and from this device.
			{:else}
				This deletes the project from this browser. It can't be undone.
			{/if}
			{#if location?.accountId}
				Its files go to your storage provider's trash.
			{/if}
		</p>
		<div class="modal-action mt-2 flex-wrap">
			<button
				type="button"
				class="btn btn-sm btn-ghost"
				disabled={isDeleting}
				onclick={() => deleteDialog?.close()}
			>
				Cancel
			</button>
			{#if location}
				<button
					type="button"
					class="btn btn-sm btn-outline"
					disabled={isDeleting || isRemoving}
					onclick={removeFromDeviceInstead}
				>
					Remove from this device
				</button>
			{/if}
			<button
				type="button"
				class="btn btn-sm btn-error"
				disabled={isDeleting}
				onclick={deleteProject}
			>
				{#if isDeleting}<span class="loading loading-spinner loading-xs"></span>{/if}
				{location?.kind === 'team' ? 'Delete for everyone' : 'Delete project'}
			</button>
		</div>
	</div>
</dialog>
