<script lang="ts">
	import { resolve } from '$app/paths';
	let {
		id,
		title,
		kind,
		conflict,
	}: {
		id: string;
		title: string;
		kind: 'collation' | 'transcription';
		conflict: boolean;
	} = $props();
</script>

<div class="font-serif font-medium">
	{#if conflict}
		{title}
	{:else}
		<!-- The ::after overlay stretches the link across the nearest positioned ancestor, the list row. -->
		<a
			href={kind === 'collation'
				? resolve('/collation/[id]', { id })
				: resolve('/transcription/[id]', { id })}
			class="outline-none after:absolute after:inset-0 after:rounded-box hover:after:bg-base-content/5 focus-visible:after:outline-2 focus-visible:after:outline-primary"
			>{title}</a
		>
	{/if}
</div>
