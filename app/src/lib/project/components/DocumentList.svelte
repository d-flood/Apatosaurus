<script lang="ts">
	import type { Snippet } from 'svelte';
	let {
		kind,
		loading,
		error,
		empty,
		children,
	}: {
		kind: 'collations' | 'transcriptions';
		loading: boolean;
		error: string | null;
		empty: boolean;
		children: Snippet;
	} = $props();
</script>

{#if error}<div class="alert alert-error mb-3 text-sm" role="alert">{error}</div>{/if}
{#if loading}
	<div
		class="flex items-center gap-2 rounded-box bg-base-200/70 p-4 text-sm text-muted"
		role="status"
	>
		<span class="loading loading-spinner loading-sm"></span>Loading {kind}...
	</div>
{:else if empty && !error}
	<div class="rounded-box border border-dashed border-base-300/80 p-4 text-sm text-muted">
		No {kind} in this project yet.
	</div>
{:else}
	{@render children()}
{/if}
