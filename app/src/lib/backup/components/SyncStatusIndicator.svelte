<script lang="ts">
	import { networkStatus } from '$lib/shell/network-status.svelte';
	import { syncService } from '$lib/backup/sync-service.svelte';
	import HardDrives from 'phosphor-svelte/lib/HardDrives';
	import WifiSlash from 'phosphor-svelte/lib/WifiSlash';

	const status = $derived(syncService.overallStatus(networkStatus.online));
	const label = $derived(
		status?.state === 'needs-attention' ? 'Data & Storage · Review projects' : 'Data & Storage'
	);
</script>

<span
	class="inline-flex items-center gap-1 text-sm"
	class:font-semibold={status?.state === 'needs-attention'}
>
	{#if !networkStatus.online}
		<WifiSlash size={22} weight="fill" aria-hidden="true" />
	{:else}
		<HardDrives size={22} weight="fill" aria-hidden="true" />
	{/if}
	<span class="sr-only xl:not-sr-only">{label}</span>
</span>
