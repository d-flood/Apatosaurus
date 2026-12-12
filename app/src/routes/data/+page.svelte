<script lang="ts">
	import { resolve } from '$app/paths';
	import { syncService } from '$lib/backup/sync-service.svelte';
	import OnboardingGuidance from '$lib/shell/components/OnboardingGuidance.svelte';
	import { onMount } from 'svelte';
	import ProjectStorageStatus from '$lib/backup/components/ProjectStorageStatus.svelte';
	import StorageConnections from './StorageConnections.svelte';
	import StorageExports from './StorageExports.svelte';
	import StorageMaintenance from './StorageMaintenance.svelte';
	const projects = $derived(syncService.projects);
	const isLoading = $derived(!syncService.projectsReady || !syncService.storageReady);
	let advancedOpen = $state(false);
	let advancedLoaded = $state(false);
	function openAdvancedFromHash() {
		if (window.location.hash === '#advanced') advancedOpen = true;
	}
	onMount(openAdvancedFromHash);
</script>

<svelte:head><title>Data & Storage</title></svelte:head>
<svelte:window onhashchange={openAdvancedFromHash} />

<main class="container mx-auto max-w-5xl p-4">
	<header class="mb-6 flex flex-wrap gap-2 items-center justify-between">
		<h1 class="font-serif text-3xl font-bold tracking-tight">Data & Storage</h1>
		<a class="link text-sm" href={resolve('/projects')}>Open projects</a>
	</header>

	{#if syncService.loadError}
		<div class="alert alert-error" role="alert">
			{syncService.loadError}
			<button class="btn" onclick={() => syncService.refreshStorage()}>Retry</button>
		</div>
	{/if}
	<OnboardingGuidance />
	<div class="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] lg:items-start">
		<div id="connections" class="min-w-0 space-y-6"><StorageConnections /></div>
		<div class="space-y-6">
			<section class="rounded-box border border-base-300/60 bg-base-100 p-5 shadow-sm">
				<h2 class="font-serif text-xl font-semibold">Project Sync Status</h2>
				<p class="mt-1 text-sm text-base-content/80">
					Select a project to change its location.
				</p>

				{#if isLoading}
					<div class="mt-4 flex items-center gap-2 text-sm text-base-content/80">
						<span class="loading loading-spinner loading-sm"></span>Loading status...
					</div>
				{:else if projects.length === 0}
					<p class="mt-4 text-sm text-base-content/80">No projects yet.</p>
				{:else}
					<ul class="mt-4 divide-y divide-base-300/60">
						{#each projects as project (project.id)}
							<li>
								<a
									href={resolve('/projects/[id]/location', { id: project.id })}
									class="flex flex-wrap items-center justify-between gap-2 py-3 hover:underline"
								>
									<span class="break-words font-medium">{project.name}</span>
									<ProjectStorageStatus projectId={project.id} linked={false} />
								</a>
							</li>
						{/each}
					</ul>
				{/if}
			</section>
			<StorageExports />
		</div>
	</div>

	<details
		id="advanced"
		class="collapse collapse-arrow mt-6 rounded-box border border-base-300/60"
		bind:open={advancedOpen}
		ontoggle={event => {
			if (event.currentTarget.open) advancedLoaded = true;
		}}
	>
		<summary class="collapse-title font-serif text-xl font-semibold">Advanced</summary>
		<div class="collapse-content grid gap-6 lg:grid-cols-2 lg:items-start">
			{#if advancedOpen || advancedLoaded}<StorageMaintenance />{/if}
		</div>
	</details>
</main>
