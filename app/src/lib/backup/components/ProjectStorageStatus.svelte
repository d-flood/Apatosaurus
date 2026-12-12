<script lang="ts">
	import { resolve } from '$app/paths';
	import { syncService } from '$lib/backup/sync-service.svelte';
	import { statusBadgeClass, syncStatusLabel } from '$lib/backup/sync-status';
	import { networkStatus } from '$lib/shell/network-status.svelte';

	let {
		projectId,
		showDestination = true,
		linked = true,
	}: {
		projectId: string;
		showDestination?: boolean;
		linked?: boolean;
	} = $props();
	const status = $derived(syncService.projectStatus(projectId, networkStatus.online));
	const syncedAt = $derived(syncService.projectSyncedAt[projectId]);
</script>

{#snippet facts()}
	{#if showDestination && syncService.storage.byProject.get(projectId)?.locationId}
		<span class="break-words">{syncService.destinationLabel(projectId)}</span>
	{/if}
	<span
		class={['badge h-auto min-h-6 max-w-full py-0.5 text-sm', statusBadgeClass[status.state]]}
	>
		{syncStatusLabel(status)}
		{#if status.state === 'synced' && syncedAt}
			<time datetime={syncedAt}
				>{new Date(syncedAt).toLocaleTimeString(undefined, {
					hour: 'numeric',
					minute: '2-digit',
				})}</time
			>
		{/if}
	</span>
{/snippet}

{#if linked}
	<a
		class="inline-flex max-w-full flex-wrap items-center gap-1.5 text-sm hover:underline"
		href={resolve('/projects/[id]/location', { id: projectId })}
	>
		{@render facts()}
	</a>
{:else}
	<span class="inline-flex max-w-full flex-wrap items-center gap-1.5 text-sm"
		>{@render facts()}</span
	>
{/if}
