<script lang="ts">
	import { resolve } from '$app/paths';
	import { navigating, page } from '$app/state';
	import { invalidate } from '$app/navigation';

	import { onMount, type Snippet } from 'svelte';
	import type { ProjectRecord } from '$lib/db/repositories/projects';
	import type { DocumentFileProblemListing } from '$lib/db/repositories/document-refresh';
	import { listDocumentFileProblems, subscribeLocalDbInvalidations } from '$lib/db/client';
	import { startDatabase } from '$lib/shell/database-start';
	import { maintainProject } from '$lib/project/project-maintenance';

	import ProjectStorageStatus from '$lib/backup/components/ProjectStorageStatus.svelte';
	import DocumentFileProblemsReport from '$lib/project/components/DocumentFileProblemsReport.svelte';

	let { data, children } = $props<{
		data: { project: ProjectRecord | null };
		children: Snippet;
	}>();

	let project = $derived(data.project);

	let fileProblems = $state.raw<DocumentFileProblemListing[]>([]);
	let problemsRunId = 0;

	$effect(() => {
		if (project) void loadFileProblems(project.id);
		else void loadAfterDatabaseStart();
	});

	// Child effects run first, so the open page's reads queue ahead of this work.
	$effect(() => {
		if (project) maintainProject(project.id);
	});

	onMount(() =>
		subscribeLocalDbInvalidations(event => {
			if (!project || (event.projectId && event.projectId !== project.id)) return;
			if (['projects', 'transcriptions', 'all'].includes(event.domain))
				void loadFileProblems(project.id);
		})
	);

	async function loadAfterDatabaseStart() {
		await startDatabase();
		// Invalidating cancels a navigation already in progress.
		await navigating.complete?.catch(() => {});
		await invalidate('app:database-start');
	}

	async function loadFileProblems(projectId: string) {
		const runId = ++problemsRunId;
		const problems = await listDocumentFileProblems(projectId).catch(error => {
			console.error('[project] loading file problems failed', error);
			return [];
		});
		if (runId === problemsRunId) fileProblems = problems;
	}

	const sections = (projectId: string) => [
		{
			id: 'transcriptions',
			label: 'Transcriptions',
			href: resolve('/projects/[id]/transcriptions', { id: projectId }),
			primary: true,
		},
		{
			id: 'collations',
			label: 'Collations',
			href: resolve('/projects/[id]/collations', { id: projectId }),
			primary: true,
		},
		{
			id: 'cbgm',
			label: 'CBGM',
			href: resolve('/projects/[id]/cbgm', { id: projectId }),
			primary: true,
		},
		{
			id: 'settings',
			label: 'Settings',
			href: resolve('/projects/[id]/settings', { id: projectId }),
		},
		{
			id: 'location',
			label: 'Location',
			href: resolve('/projects/[id]/location', { id: projectId }),
		},
	];

	function isActive(section: string): boolean {
		return page.url.pathname.endsWith(`/${section}`);
	}
</script>

{#if project}
	<div class="container mx-auto max-w-6xl p-4">
		<div class="space-y-6">
			<div class="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
				<div class="min-w-0">
					<h1 class="heading-page wrap-anywhere">{project.name}</h1>
					{#if project.description}
						<p class="text-muted mt-1 text-sm wrap-anywhere">{project.description}</p>
					{/if}
				</div>
				<div class="flex flex-wrap items-center gap-2">
					{#if !isActive('location')}<ProjectStorageStatus
							browserOnly="hidden"
							projectId={project.id}
						/>{/if}
					<nav aria-label="Project" class="flex flex-wrap gap-1">
						{#each sections(project.id) as section (section.id)}
							<a
								href={section.href}
								aria-current={isActive(section.id) ? 'page' : undefined}
								class={[
									'btn btn-sm max-sm:px-2',
									isActive(section.id) ? 'btn-neutral' : 'btn-ghost',
									section.primary && 'lg:hidden',
								]}>{section.label}</a
							>
						{/each}
					</nav>
				</div>
			</div>

			<DocumentFileProblemsReport problems={fileProblems} />

			{@render children()}
		</div>
	</div>
{/if}
