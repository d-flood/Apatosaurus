<script lang="ts">
	import { resolve } from '$app/paths';
	import DocumentActions from '$lib/project/components/DocumentActions.svelte';
	import DocumentList from '$lib/project/components/DocumentList.svelte';

	import {
		deleteTranscription,
		listConflictCopies,
		subscribeLocalDbInvalidations,
		listProjectTranscriptionStatuses,
		listDocumentFileProblems,
	} from '$lib/db/client';
	import { onMount } from 'svelte';
	import type { ProjectRecord, ProjectTranscriptionStatus } from '$lib/db/repositories/projects';

	let { data } = $props<{ data: { project: ProjectRecord } }>();

	let rows = $state.raw<ProjectTranscriptionStatus[]>([]);
	let conflictCopyIds = $state.raw(new Set<string>());
	let fileProblems = $state.raw(new Map<string, string>());
	let isLoading = $state(true);
	let deletingId = $state<string | null>(null);
	let error = $state<string | null>(null);
	let loadRunId = 0;

	$effect(() => {
		void loadRows(data.project.id);
	});

	onMount(() =>
		subscribeLocalDbInvalidations(event => {
			if (event.projectId && event.projectId !== data.project.id) return;
			if (
				event.domain === 'projects' ||
				event.domain === 'transcriptions' ||
				event.domain === 'all'
			) {
				void loadRows(data.project.id);
			}
		})
	);

	async function loadRows(projectId: string) {
		const runId = ++loadRunId;
		isLoading = true;
		try {
			const [statuses, copies, problems] = await Promise.all([
				listProjectTranscriptionStatuses(projectId),
				listConflictCopies(projectId),
				listDocumentFileProblems(projectId),
			]);
			if (runId !== loadRunId || data.project?.id !== projectId) return;
			rows = statuses;
			conflictCopyIds = new Set(copies.map(copy => copy.copyId));
			fileProblems = new Map(
				problems
					.filter(problem => problem.entityType === 'transcription')
					.map(problem => [problem.projectTranscriptionId, problem.message])
			);
			error = null;
		} catch (err) {
			if (runId !== loadRunId) return;
			error = err instanceof Error ? err.message : 'Failed to load project transcriptions';
			console.error('[projects-route] loadProjectTranscriptionLibrary failed', {
				projectId,
				error,
			});
		} finally {
			if (runId === loadRunId) isLoading = false;
		}
	}

	async function handleDelete(row: ProjectTranscriptionStatus) {
		deletingId = row.projectOwnedTranscriptionId;
		error = null;
		try {
			await deleteTranscription(row.projectOwnedTranscriptionId);
			await loadRows(data.project.id);
		} catch (err) {
			error = err instanceof Error ? err.message : 'Failed to delete transcription';
		} finally {
			deletingId = null;
		}
	}

	function formatDate(iso: string): string {
		return iso ? new Date(iso).toLocaleDateString() : 'Unknown';
	}
	const projectActionQuery = $derived(`?projectId=${encodeURIComponent(data.project.id)}`);
</script>

<div class="rounded-box border border-base-300 bg-base-100 p-4 sm:p-5">
	<div class="mb-4 flex flex-wrap items-center justify-between gap-3">
		<h2 class="font-serif text-lg font-semibold">Project Transcriptions</h2>
		<div class="grid grid-cols-2 gap-2 max-sm:w-full sm:flex sm:flex-wrap">
			<a
				href={resolve(`/transcription/new${projectActionQuery}`)}
				class="btn btn-primary btn-sm"
				class:col-span-2={!rows.length}
			>
				New Transcription
			</a>
			<a
				href={resolve(`/transcription/igntp${projectActionQuery}`)}
				class="btn btn-ghost btn-sm px-2"
			>
				Import IGNTP
			</a>
			<a
				href={resolve(`/transcription/import${projectActionQuery}`)}
				class="btn btn-ghost btn-sm px-2"
			>
				Import TEI Folder
			</a>
			{#if rows.length}<a
					href={resolve(`/collation/new${projectActionQuery}`)}
					class="btn btn-ghost btn-sm px-2"
				>
					New Collation
				</a>{/if}
		</div>
	</div>

	<DocumentList kind="transcriptions" loading={isLoading} {error} empty={rows.length === 0}>
		<ul class="list rounded-box bg-base-100" aria-label="Transcriptions">
			{#each rows as row (row.projectTranscriptionId)}
				<li class="list-row flex! items-center gap-2! px-0! sm:px-3! wrap-anywhere">
					<div class="min-w-0 flex-1">
						<div class="font-serif font-medium">{row.title}</div>
						<div class="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-muted">
							<span class="font-mono">{row.siglum}</span>
							<span class="text-base-content/20">|</span>
							<span>Updated {formatDate(row.updatedAt)}</span>
							{#if fileProblems.has(row.projectTranscriptionId)}
								<span class="badge badge-sm badge-error">File doesn't parse</span>
							{/if}
						</div>
						{#if fileProblems.has(row.projectTranscriptionId)}
							<p class="mt-1 break-words text-xs text-error">
								Saving is blocked until the file parses again: {fileProblems.get(
									row.projectTranscriptionId
								)}
							</p>
						{/if}
					</div>
					<DocumentActions
						project={data.project}
						kind="transcription"
						id={row.projectOwnedTranscriptionId}
						title={row.title}
						conflict={conflictCopyIds.has(row.projectOwnedTranscriptionId)}
						deleting={deletingId === row.projectOwnedTranscriptionId}
						remove={() => handleDelete(row)}
					/>
				</li>
			{/each}
		</ul>
	</DocumentList>
</div>
