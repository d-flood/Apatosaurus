<script lang="ts">
	import FilePicker from '$lib/shell/components/FilePicker.svelte';
	import { importProjectZip } from '$lib/db/client';
	import type {
		ProjectZipImportCollisionMode,
		ProjectZipImportResult,
	} from '$lib/backup/project-zip-import';
	import ProjectDestination from './ProjectDestination.svelte';
	import { syncService } from '$lib/backup/sync-service.svelte';
	import { networkStatus } from '$lib/shell/network-status.svelte';
	import { syncStatusLabel } from '$lib/backup/sync-status';

	let {
		onImported,
		disabled = false,
	}: {
		onImported?: (
			projectId: string,
			mode: ProjectZipImportResult['mode'],
			destination: string
		) => void | Promise<void>;
		disabled?: boolean;
	} = $props();

	let bytes = $state<Uint8Array | null>(null);
	let result = $state<ProjectZipImportResult | null>(null);
	let error = $state<string | null>(null);
	let importing = $state(false);
	let destination = $state('');
	let choosing = $state(false);
	let approved = $state(false);
	let replaceApprovedFor = $state<string | null>(null);
	const canImport = $derived(
		!choosing &&
			!disabled &&
			!importing &&
			(!destination ||
				(syncService.canUseDestination(destination) &&
					(approved || syncService.storage.byLocation.get(destination)?.kind !== 'team')))
	);

	async function selectFile(event: Event) {
		const file = (event.currentTarget as HTMLInputElement).files?.[0];
		if (!file || !canImport) return;
		replaceApprovedFor = null;
		result = null;
		error = null;
		await runImport(undefined, file);
	}

	async function runImport(collisionMode?: ProjectZipImportCollisionMode, file?: File) {
		if (disabled || importing || (collisionMode !== 'replace' && !canImport)) return;
		if (collisionMode === 'replace' && result?.collision) {
			const location = syncService.projectLocation(result.collision.projectId);
			if (location?.kind === 'team' && replaceApprovedFor !== location.id) return;
		}
		const locationId = destination;
		importing = true;
		error = null;
		try {
			if (file) bytes = new Uint8Array(await file.arrayBuffer());
			if (!bytes) return;
			result = await importProjectZip(bytes, collisionMode);
			if (result.ok) {
				bytes = null;
				await onImported?.(result.projectId, result.mode, locationId);
			}
		} catch (cause) {
			error = cause instanceof Error ? cause.message : 'Project import failed.';
		} finally {
			importing = false;
		}
	}

	function formatDate(value: string): string {
		return new Date(value).toLocaleString();
	}
</script>

<div class="rounded-box border border-base-300 bg-base-100 p-5">
	<h2 class="font-serif text-xl font-semibold">Import Project Backup</h2>
	<p class="mt-1 text-sm leading-relaxed text-base-content/80">
		Choose where to restore the project, then select a ZIP. Import starts after validation.
	</p>
	<div class="mt-3 space-y-3">
		<ProjectDestination
			label={result?.collision ? 'Location for a copy' : 'Import location'}
			bind:value={destination}
			bind:busy={choosing}
			bind:approved
			disabled={importing || disabled}
		/>
		<FilePicker
			label="Backup"
			accept=".zip,application/zip"
			disabled={!canImport}
			onchange={selectFile}
		/>
	</div>
	{#if error}
		<div role="alert" class="alert alert-error mt-3 py-2 text-sm">{error}</div>
	{/if}
	{#if result?.collision}
		{@const id = result.collision.projectId}
		{@const location = syncService.projectLocation(id)}
		{@const existing = syncService.projects.find(project => project.id === id)}
		<div class="alert alert-warning mt-3 block text-sm">
			<div class="font-semibold">This project already exists on this device.</div>
			<p class="my-1 break-words">{existing?.name} · {syncService.destinationLabel(id)}</p>
			<p>
				Replacing overwrites this project and its history in the current location.
				{#if location}Changes can reach everyone with access on the next sync. {syncStatusLabel(
						syncService.projectStatus(id, networkStatus.online)
					)}.{/if}
			</p>
			{#if location?.kind === 'team'}
				<label class="my-2 flex items-center gap-2"
					><input
						type="checkbox"
						class="checkbox"
						checked={replaceApprovedFor === location.id}
						onchange={event =>
							(replaceApprovedFor = event.currentTarget.checked ? location.id : null)}
					/> Replace the shared project for everyone</label
				>
			{/if}
			<div class="mt-1">Local updated: {formatDate(result.collision.localUpdatedAt)}</div>
			<div>Imported updated: {formatDate(result.collision.importedUpdatedAt)}</div>
			<div class="mt-3 grid gap-2 sm:grid-cols-2">
				<button
					class="btn btn-error btn-sm"
					type="button"
					disabled={importing ||
						disabled ||
						(location?.kind === 'team' && replaceApprovedFor !== location.id)}
					onclick={() => runImport('replace')}
				>
					Replace local project
				</button>
				<button
					class="btn btn-outline btn-sm"
					type="button"
					disabled={!canImport}
					onclick={() => runImport('copy')}
				>
					Import as copy
				</button>
			</div>
		</div>
	{:else if result?.ok}
		<div class="alert alert-success mt-3 py-2 text-sm" role="status">
			Imported {result.mode === 'copied' ? 'a project copy' : 'the project'} successfully.
		</div>
	{:else if result && result.quarantinedFiles.length > 0}
		<div class="mt-3 space-y-2" aria-label="Import validation report">
			<div class="text-xs font-semibold text-error">The backup was not imported.</div>
			{#each result.quarantinedFiles as issue}
				<div class="rounded border border-error/30 bg-error/5 p-2 text-xs">
					<div class="font-mono font-semibold">{issue.path || 'archive'}</div>
					<div class="text-base-content/60">{issue.code}: {issue.message}</div>
				</div>
			{/each}
		</div>
	{/if}
</div>
