<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';

	import { onMount, type Snippet } from 'svelte';
	import type { ProjectRecord } from '$lib/db/repositories/projects';
	import type { DocumentFileProblemListing } from '$lib/db/repositories/document-refresh';
	import { listDocumentFileProblems, subscribeLocalDbInvalidations } from '$lib/db/client';

	import ProjectStorageStatus from '$lib/backup/components/ProjectStorageStatus.svelte';
	import DocumentFileProblemsReport from '$lib/project/components/DocumentFileProblemsReport.svelte';

	let { data, children } = $props<{
		data: { project: ProjectRecord };
		children: Snippet;
	}>();

	let project = $derived(data.project);

	let fileProblems = $state.raw<DocumentFileProblemListing[]>([]);
	let problemsRunId = 0;

	$effect(() => {
		void loadFileProblems(project.id);
	});

	onMount(() =>
		subscribeLocalDbInvalidations(event => {
			if (event.projectId && event.projectId !== project.id) return;
			if (['projects', 'transcriptions', 'all'].includes(event.domain))
				void loadFileProblems(project.id);
		})
	);

	async function loadFileProblems(projectId: string) {
		const runId = ++problemsRunId;
		const problems = await listDocumentFileProblems(projectId).catch(error => {
			console.error('[project] loading file problems failed', error);
			return [];
		});
		if (runId === problemsRunId) fileProblems = problems;
	}

	function isActive(section: string): boolean {
		return page.url.pathname.endsWith(`/${section}`);
	}
</script>

<div class="container mx-auto max-w-6xl p-4">
	<div class="space-y-6">
		<div class="min-w-0">
			<div class="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
				<div>
					<h1 class="font-serif text-2xl font-semibold wrap-anywhere">{project.name}</h1>
					{#if project.description}
						<p class="mt-1 text-sm text-muted wrap-anywhere">{project.description}</p>
					{/if}
				</div>
				{#if !isActive('location')}<ProjectStorageStatus
						browserOnly="hidden"
						projectId={project.id}
					/>{/if}
			</div>
			<nav
				aria-label="Project"
				class="tabs tabs-box mt-4 max-sm:tabs-sm max-sm:[&_.tab]:px-1.5 max-sm:[&_.tab]:text-xs max-sm:[&_.tab]:h-9 max-sm:justify-between [&_.tab]:text-base-content/85"
			>
				<a
					href={resolve('/projects/[id]/transcriptions', { id: project.id })}
					aria-current={isActive('transcriptions') ? 'page' : undefined}
					class={['tab', isActive('transcriptions') && 'tab-active']}
				>
					Transcriptions
				</a>
				<a
					href={resolve('/projects/[id]/collations', { id: project.id })}
					aria-current={isActive('collations') ? 'page' : undefined}
					class={['tab', isActive('collations') && 'tab-active']}
				>
					Collations
				</a>
				<a
					href={resolve('/projects/[id]/cbgm', { id: project.id })}
					aria-current={isActive('cbgm') ? 'page' : undefined}
					class={['tab', isActive('cbgm') && 'tab-active']}
				>
					CBGM
				</a>
				<a
					href={resolve('/projects/[id]/settings', { id: project.id })}
					aria-current={isActive('settings') ? 'page' : undefined}
					class={['tab', isActive('settings') && 'tab-active']}
				>
					Settings
				</a>
				<a
					href={resolve('/projects/[id]/location', { id: project.id })}
					aria-current={isActive('location') ? 'page' : undefined}
					class={['tab', isActive('location') && 'tab-active']}
				>
					Location
				</a>
			</nav>
		</div>

		<DocumentFileProblemsReport problems={fileProblems} />

		{@render children()}
	</div>
</div>
