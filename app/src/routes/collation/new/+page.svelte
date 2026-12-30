<script lang="ts">
	import { page } from '$app/state';
	import NewCollation from '$lib/collation/components/NewCollation.svelte';
	import type { Destination } from '$lib/project/destination';
	import ProjectSelector from '$lib/shell/components/ProjectSelector.svelte';

	let project = $state.raw<Destination | null>(null);
</script>

<svelte:head><title>New collation</title></svelte:head>

<main class="container mx-auto max-w-4xl space-y-6 p-4 sm:py-8">
	<div>
		<h1 class="heading-page">What do you want to collate?</h1>
		<p class="mt-1">Pick one verse or many. Each verse becomes its own collation.</p>
	</div>
	<ProjectSelector
		requestedId={page.url.searchParams.get('projectId')}
		allowDefault
		onChoose={chosen => (project = chosen)}
	/>
	{#if project}
		{#key project.id}
			<NewCollation projectId={project.id} />
		{/key}
	{/if}
</main>
