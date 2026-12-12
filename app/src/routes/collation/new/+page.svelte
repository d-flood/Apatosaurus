<script lang="ts">
	import { page } from '$app/state';
	import { collationState } from '$lib/collation/collation-state.svelte';
	import CollationWorkspace from '$lib/collation/components/CollationWorkspace.svelte';
	import ProjectSelector, {
		type Destination,
	} from '$lib/shell/components/ProjectSelector.svelte';

	let selecting = $state(false);
	let ready = $state(false);
	let error = $state('');
	let selection = 0;

	async function chooseProject(project: Destination | null) {
		const token = ++selection;
		ready = false;
		error = '';
		selecting = !!project;
		collationState.reset();
		if (!project) return;
		try {
			await collationState.selectProject(project.id);
			if (token === selection) ready = true;
		} catch (err) {
			if (token === selection)
				error = err instanceof Error ? err.message : 'Could not open this project.';
		} finally {
			if (token === selection) selecting = false;
		}
	}
</script>

<div class="container mx-auto max-w-6xl px-4 pt-4 empty:hidden">
	<ProjectSelector
		requestedId={page.url.searchParams.get('projectId')}
		disabled={selecting}
		hideRequested
		onChoose={chooseProject}
	/>
	{#if error}<p role="alert" class="text-error">{error}</p>{/if}
</div>
{#if ready}<CollationWorkspace />{/if}
