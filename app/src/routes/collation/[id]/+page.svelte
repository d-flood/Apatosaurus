<script lang="ts">
	import { goto } from '$app/navigation';
	import { collationState } from '$lib/collation/collation-state.svelte';
	import { untrack } from 'svelte';

	let { params } = $props();

	$effect(() => {
		const id = params.id;
		if (collationState.isLoading || collationState.collationId !== id) return;
		untrack(() => {
			void goto(`/collation/${id}/${collationState.phase}`, { replaceState: true });
		});
	});
</script>
