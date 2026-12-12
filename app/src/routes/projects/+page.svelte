<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { createProjectRecord } from '$lib/project/projects';
	import { placeProjectInLocation } from '$lib/backup/location-connections';
	import ProjectStorageStatus from '$lib/backup/components/ProjectStorageStatus.svelte';
	import { syncService } from '$lib/backup/sync-service.svelte';
	import { signInCompletion } from '$lib/backup/sign-in-completion.svelte';
	import {
		readLastUsedLocationId,
		recordLastUsedLocation,
		resolveDefaultLocationId,
	} from '$lib/shell/last-used-location';
	import { groupProjectsByLocation } from '$lib/shell/project-location-groups';
	import ProjectDestination from '$lib/project/components/ProjectDestination.svelte';
	import ProjectZipImportPanel from '$lib/project/components/ProjectZipImportPanel.svelte';
	import WelcomeGate from '$lib/shell/components/WelcomeGate.svelte';

	const projects = $derived(syncService.projects);
	const storage = $derived(syncService.storage);
	const groups = $derived(
		groupProjectsByLocation(projects, storage.placements, storage.locations, storage.accounts)
	);
	const ready = $derived(
		syncService.storageReady &&
			syncService.projectsReady &&
			!syncService.loadError &&
			!signInCompletion.completing &&
			(!signInCompletion.lastCompleted ||
				storage.byLocation.has(signInCompletion.lastCompleted.location.id))
	);
	const draftKey = 'newProjectDraft';
	const restoring = $derived(page.url.hash === '#restore');
	let createName = $state('');
	let chosen = $state<string | null>(null);
	let approved = $state(false);
	let choosing = $state(false);
	let working = $state(false);
	let error = $state('');
	let failedMove = $state<{ projectId: string; locationId: string } | null>(null);
	const destination = $derived(
		chosen ??
			resolveDefaultLocationId(
				signInCompletion.lastCompleted?.location.id ?? readLastUsedLocationId(),
				syncService.destinations.filter(location => !location.issue)
			) ??
			''
	);
	const canCreate = $derived(
		ready &&
			!working &&
			!choosing &&
			!failedMove &&
			!!createName.trim() &&
			(!destination ||
				(syncService.canUseDestination(destination) &&
					(approved || storage.byLocation.get(destination)?.kind !== 'team')))
	);

	onMount(() => {
		try {
			const draft = JSON.parse(sessionStorage.getItem(draftKey) ?? 'null');
			if (typeof draft?.name === 'string') {
				createName = draft.name;
				if (typeof draft.location === 'string') chosen = draft.location;
			}
		} catch {
			return;
		}
	});

	function saveDraft(name: string) {
		try {
			if (name) sessionStorage.setItem(draftKey, JSON.stringify({ name, location: chosen }));
			else sessionStorage.removeItem(draftKey);
		} catch {
			return;
		}
	}

	async function createProject(event: SubmitEvent) {
		event.preventDefault();
		if (!canCreate) return;
		const locationId = destination;
		working = true;
		error = '';
		try {
			const projectId = await createProjectRecord({ name: createName.trim() });
			createName = '';
			saveDraft('');
			await openNewProject(projectId, locationId);
		} catch (cause) {
			error = cause instanceof Error ? cause.message : 'Failed to create project';
		} finally {
			working = false;
		}
	}

	async function openNewProject(projectId: string, locationId: string) {
		working = true;
		error = '';
		try {
			if (locationId) {
				await syncService.checkDestination(locationId);
				await placeProjectInLocation(projectId, locationId);
			}
			recordLastUsedLocation(locationId);
			failedMove = null;
		} catch (cause) {
			failedMove = { projectId, locationId };
			error =
				'This project was saved in this browser. ' +
				(cause instanceof Error ? cause.message : 'Could not connect the folder.');
			return;
		} finally {
			working = false;
		}
		await goto(resolve('/projects/[id]/transcriptions', { id: projectId }));
	}
</script>

<WelcomeGate>
	<main class="container mx-auto max-w-5xl p-4">
		<header class="mb-6 flex flex-wrap items-center justify-between gap-4">
			<h1 class="font-serif text-3xl font-bold tracking-tight">Projects</h1>
			<nav aria-label="Storage">
				<a href={resolve('/data')} class="link text-sm">Folders and accounts</a>
			</nav>
		</header>
		{#if page.url.searchParams.has('missing')}
			<div role="alert" class="alert alert-warning mb-4">
				The requested project is missing on this device. Choose another project below or <a
					class="link"
					href={resolve('/data')}>check storage</a
				>.
			</div>
		{/if}
		{#if syncService.loadError}
			<div role="alert" class="alert alert-error mb-4">
				{syncService.loadError}
				<button class="btn" onclick={() => syncService.refreshStorage()}>Retry</button>
			</div>
		{:else if !syncService.projectsReady || !syncService.storageReady}
			<p class="mb-4" role="status">Checking projects and storage…</p>
		{/if}
		<div
			class={projects.length
				? 'grid grid-cols-1 items-start gap-8 md:grid-cols-[minmax(0,1fr)_22rem]'
				: 'mx-auto max-w-md'}
		>
			{#if projects.length}
				<section class="space-y-6 max-md:order-last" aria-label="Project Library">
					{#each groups as group (group.id)}
						<section aria-label={group.label}>
							<div class="flex flex-wrap items-center gap-2">
								<h2 class="font-medium break-all">{group.label}</h2>
								{#if group.owner}<span class="text-sm break-all">{group.owner}</span
									>{/if}
								{#if group.location?.kind === 'team'}<span
										class="badge badge-warning">Shared</span
									>{/if}
							</div>
							<div
								class="mt-2 divide-y divide-base-300 rounded-box border border-base-300 bg-base-100"
							>
								{#each group.projects as project (project.id)}
									<article class="flex items-center gap-3 p-4">
										<div class="min-w-0 flex-1 wrap-anywhere">
											<h3
												class="font-serif text-lg font-semibold break-words"
											>
												{project.name}
											</h3>
											{#if project.description}<p
													class="mt-1 break-words text-sm text-base-content/80"
												>
													{project.description}
												</p>{/if}
											<div class="mt-1 text-sm">
												<ProjectStorageStatus
													projectId={project.id}
													browserOnly="manage"
													showDestination={false}
												/>
											</div>
										</div>
										<a
											href={resolve('/projects/[id]/transcriptions', {
												id: project.id,
											})}
											class="btn btn-sm">Open</a
										>
									</article>
								{/each}
							</div>
						</section>
					{/each}
				</section>
			{/if}
			<section class="min-w-0 space-y-3" aria-label="Project actions">
				<nav class="tabs tabs-box grid grid-cols-2" aria-label="Project actions">
					<a
						href="#create"
						class="tab text-base-content/85"
						class:tab-active={!restoring}
						aria-current={!restoring ? 'page' : undefined}>New project</a
					>
					<a
						href="#restore"
						class="tab text-base-content/85"
						class:tab-active={restoring}
						aria-current={restoring ? 'page' : undefined}>Restore a ZIP</a
					>
				</nav>
				{#if error}
					<div class="alert alert-warning my-4" role="alert">
						{error}
						{#if failedMove}
							{@const target = failedMove}
							<button
								class="btn"
								disabled={working}
								onclick={() => openNewProject(target.projectId, target.locationId)}
								>Retry connection</button
							>
							<a
								class="link"
								href={resolve('/projects/[id]/location', { id: target.projectId })}
								>Review project storage</a
							>
							<button
								class="btn"
								disabled={working}
								onclick={() => {
									failedMove = null;
									error = '';
								}}>Keep in browser</button
							>
						{/if}
					</div>
				{/if}
				<div hidden={restoring}>
					<form
						class="min-w-0 rounded-box border border-base-300 bg-base-100 p-5 space-y-3"
						onsubmit={createProject}
					>
						<h2 class="font-serif text-xl font-semibold">Create a project</h2>
						{#if !projects.length}<p class="text-sm text-muted">
								Keep related transcriptions, collations and analyses together.
							</p>{/if}
						<label class="grid gap-1 text-sm font-medium"
							>Project name
							<input
								type="text"
								class="input w-full"
								placeholder="New project name"
								bind:value={createName}
								oninput={event => {
									saveDraft(event.currentTarget.value);
								}}
								disabled={working ||
									!syncService.projectsReady ||
									!syncService.storageReady}
							/>
						</label>
						{#if ready}
							<ProjectDestination
								bind:value={
									() => destination,
									v => {
										chosen = v;
										saveDraft(createName);
									}
								}
								bind:approved
								bind:busy={choosing}
								disabled={working}
							/>
						{:else}
							<p class="text-sm">Checking locations…</p>
						{/if}
						<button type="submit" class="btn btn-primary" disabled={!canCreate}
							>Create</button
						>
					</form>
				</div>
				<section hidden={!restoring}>
					{#if syncService.projectsReady && syncService.storageReady}
						<ProjectZipImportPanel
							onImported={(id, mode, locationId) =>
								mode === 'replaced'
									? goto(resolve('/projects/[id]/transcriptions', { id }))
									: openNewProject(id, locationId)}
							disabled={!ready || working || !!failedMove}
						/>
					{:else}
						<p role="status">Checking restore locations…</p>
					{/if}
				</section>
			</section>
		</div>
	</main>
</WelcomeGate>
