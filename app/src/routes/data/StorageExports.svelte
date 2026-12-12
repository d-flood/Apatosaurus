<script lang="ts">
	import FilePicker from '$lib/shell/components/FilePicker.svelte';
	import { resolve } from '$app/paths';
	import { exportAllProjectsZip, restoreReferenceEditionsArchive } from '$lib/db/client';
	import { ensureLocalDbRuntime } from '$lib/db/runtime';
	import { downloadZipArchive } from '$lib/shell/download-blob';
	import { inspectUserReferenceEditions } from '$lib/reference-editions/user-reference-editions';
	import { recordProjectZipExport } from '$lib/storage/backup-metadata';
	import { syncService } from '$lib/backup/sync-service.svelte';
	import { onMount } from 'svelte';
	const projects = $derived(syncService.projects);
	let userReferenceEditionCount = $state(0);
	let initialDataError = $state<string | null>(null);
	let isExportingAllProjects = $state(false);
	let exportAllError = $state<string | null>(null);
	let isRestoringReferenceEditions = $state(false);
	let restoreReferenceEditionsMessage = $state<string | null>(null);
	let restoreReferenceEditionsError = $state<string | null>(null);
	let lastAllProjectsExportedAt = $state<string | null>(null);
	async function bootstrap() {
		initialDataError = null;
		try {
			await ensureLocalDbRuntime();
			const inspection = await inspectUserReferenceEditions();
			userReferenceEditionCount = inspection.editions.length;
			if (inspection.invalidPaths.length > 0) {
				initialDataError = `${inspection.invalidPaths.length} stored reference edition${inspection.invalidPaths.length === 1 ? ' is' : 's are'} corrupt. Restore from a backup.`;
			}
		} catch (cause) {
			initialDataError =
				cause instanceof Error
					? cause.message
					: 'Local storage status could not be loaded.';
		}
	}
	async function exportAllProjectArchives() {
		if (isExportingAllProjects) return;
		isExportingAllProjects = true;
		exportAllError = null;
		try {
			const result = await exportAllProjectsZip();
			for (const archive of result.archives)
				downloadZipArchive(archive.fileName, archive.bytes);
			if (result.referenceEditionsArchive) {
				downloadZipArchive(
					result.referenceEditionsArchive.fileName,
					result.referenceEditionsArchive.bytes
				);
			}
			await Promise.all(
				projects
					.filter(project =>
						result.archives.some(archive => archive.storageSlug === project.storageSlug)
					)
					.map(project => recordProjectZipExport(project.id, result.exportedAt))
			);
			lastAllProjectsExportedAt = result.exportedAt;
			if (result.invalidProjects.length > 0) {
				exportAllError = result.invalidProjects
					.map(project => `${project.storageSlug}: ${project.message}`)
					.join(' ');
			}
		} catch (cause) {
			exportAllError =
				cause instanceof Error ? cause.message : 'Failed to export all projects.';
		} finally {
			isExportingAllProjects = false;
		}
	}

	async function restoreReferenceEditions(event: Event) {
		const input = event.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		if (!file || isRestoringReferenceEditions) return;
		isRestoringReferenceEditions = true;
		restoreReferenceEditionsMessage = null;
		restoreReferenceEditionsError = null;
		try {
			const result = await restoreReferenceEditionsArchive(
				new Uint8Array(await file.arrayBuffer())
			);
			userReferenceEditionCount = (await inspectUserReferenceEditions()).editions.length;
			restoreReferenceEditionsMessage = `Restored ${result.restored} reference edition${result.restored === 1 ? '' : 's'}; skipped ${result.skipped} already present. ${userReferenceEditionCount} available in the catalog.`;
		} catch (cause) {
			restoreReferenceEditionsError =
				cause instanceof Error ? cause.message : 'Failed to restore reference editions.';
		} finally {
			isRestoringReferenceEditions = false;
			input.value = '';
		}
	}

	function formatDate(value: string): string {
		return new Date(value).toLocaleString();
	}

	onMount(() => {
		void bootstrap();
	});
</script>

<section class="rounded-box border border-base-300/60 bg-base-100 p-5 shadow-sm">
	<h2 class="font-serif text-xl font-semibold">ZIP snapshots</h2>

	{#if initialDataError}<div role="alert" class="alert alert-error">{initialDataError}</div>{/if}
	<p class="mt-1 text-sm text-base-content/80">
		Download a separate ZIP for each project and one for your reference editions.
	</p>
	<p class="mt-1 text-sm">
		Drafts are excluded. <a class="link" href={resolve('/projects#restore')}
			>Restore a project ZIP</a
		> or choose an editions archive below.
	</p>
	<button
		type="button"
		class="btn btn-outline btn-sm mt-4 w-full"
		disabled={isExportingAllProjects ||
			(projects.length === 0 && userReferenceEditionCount === 0)}
		onclick={exportAllProjectArchives}
	>
		{isExportingAllProjects ? 'Exporting...' : 'Export all projects'}
	</button>
	<div class="mt-2">
		<FilePicker
			label="Restore editions"
			accept=".zip,application/zip"
			disabled={isRestoringReferenceEditions}
			onchange={restoreReferenceEditions}
		/>
	</div>
	{#if exportAllError}<div role="alert" class="alert alert-error mt-3 py-2 text-xs">
			{exportAllError}
		</div>{/if}
	{#if lastAllProjectsExportedAt}<p class="mt-2 text-xs text-base-content/80">
			Last exported {formatDate(lastAllProjectsExportedAt)}
		</p>{/if}
	{#if restoreReferenceEditionsError}<div
			role="alert"
			class="alert alert-error mt-3 py-2 text-xs"
		>
			{restoreReferenceEditionsError}
		</div>{/if}
	{#if restoreReferenceEditionsMessage}<p class="mt-2 text-xs text-success" role="status">
			{restoreReferenceEditionsMessage}
		</p>{/if}
</section>
