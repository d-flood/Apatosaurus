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
	let projectActionQuery = $derived(`?projectId=${encodeURIComponent(project.id)}`);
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
		<div class="rounded-box border border-base-300/50 bg-base-100 p-4 shadow-md">
			<div class="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
				<div>
					<div class="text-xs font-semibold uppercase tracking-wide text-muted">
						Open Project
					</div>
					<h1 class="font-serif text-xl font-semibold">{project.name}</h1>
					{#if project.description}
						<p class="mt-1 text-sm text-muted">{project.description}</p>
					{/if}
				</div>
				{#if !isActive('location')}<ProjectStorageStatus projectId={project.id} />{/if}
			</div>
			{#if isActive('transcriptions')}<div class="mt-4 flex flex-wrap gap-2">
					<a
						href={resolve(`/transcription/new${projectActionQuery}`)}
						class="btn btn-primary btn-sm"
					>
						New Transcription
					</a>
					<a
						href={resolve(`/transcription/igntp${projectActionQuery}`)}
						class="btn btn-outline btn-sm"
					>
						Import IGNTP
					</a>
					<a
						href={resolve(`/transcription/import${projectActionQuery}`)}
						class="btn btn-outline btn-sm"
					>
						Import TEI Folder
					</a>
					<a
						href={resolve(`/collation/new${projectActionQuery}`)}
						class="btn btn-outline btn-sm"
					>
						New Collation
					</a>
				</div>{/if}

			<nav aria-label="Project" class="tabs tabs-box mt-4 bg-base-200">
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
