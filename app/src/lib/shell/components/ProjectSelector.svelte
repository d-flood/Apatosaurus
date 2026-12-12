<script module lang="ts">
	export interface Destination {
		id: string;
		name: string;
	}
</script>

<script lang="ts">
	import { untrack } from 'svelte';
	import { showDocumentOwner } from '$lib/shell/document-owner.svelte';
	import { listProjects } from '$lib/db/client';
	import { ensureLocalDbRuntime } from '$lib/db/runtime';
	import { resolveCreationTargetProjectId } from '$lib/shell/last-opened-project';

	let {
		requestedId,
		label = 'Project*',
		disabled = false,
		allowDefault = false,
		hideRequested = false,
		onChoose,
	}: {
		requestedId?: string | null;
		label?: string;
		disabled?: boolean;
		allowDefault?: boolean;
		hideRequested?: boolean;
		onChoose: (project: Destination | null) => void;
	} = $props();

	let projects = $state.raw<Destination[]>([]);
	let selected = $state<Destination | null>(null);
	let loading = $state(true);
	$effect(() => showDocumentOwner(selected?.id));
	let error = $state('');

	function optionId(project: Destination) {
		return project.id || 'new-default';
	}

	function choose(project: Destination | null) {
		selected = project;
		onChoose(project);
	}

	$effect(() => {
		const requested = requestedId;
		let cancelled = false;
		loading = true;
		error = '';
		projects = [];
		untrack(() => choose(null));
		void ensureLocalDbRuntime()
			.then(() => listProjects())
			.then(options => {
				if (cancelled) return;
				const id = resolveCreationTargetProjectId(requested, options);
				if (requested == null && allowDefault && !options.length) {
					projects = [{ id: '', name: 'Default' }];
					choose(projects[0]);
				} else {
					projects = options;
					choose(options.find(p => p.id === id) ?? null);
				}
				loading = false;
			})
			.catch(() => {
				if (cancelled) return;
				error = 'Could not load projects. Reload to try again.';
				loading = false;
			});
		return () => {
			cancelled = true;
		};
	});
</script>

{#if !hideRequested || !requestedId || selected?.id !== requestedId}
	<label class="select w-full">
		<span class="font-bold label">{label}</span>
		<select
			value={selected ? optionId(selected) : ''}
			disabled={loading || disabled || !projects.length}
			required
			onchange={event =>
				choose(projects.find(p => optionId(p) === event.currentTarget.value) ?? null)}
		>
			{#if !selected}
				<option value="" disabled
					>{loading ? 'Loading projects…' : 'Choose a project'}</option
				>
			{/if}
			{#each projects as project (project.id)}
				<option value={optionId(project)}>{project.name}</option>
			{/each}
		</select>
	</label>
	{#if error}
		<p role="alert" class="text-sm text-error">{error}</p>
	{:else if !loading && !selected}
		<p role="alert" class="text-sm">
			{requestedId != null ? 'That project is unavailable.' : 'Create a project to continue.'}
			<a class="link" href="/projects">Open projects</a>
		</p>
	{:else if selected?.id === ''}
		<p class="text-sm">Creating this transcription will also create the Default project.</p>
	{/if}
{/if}
