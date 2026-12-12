<script lang="ts">
	import type { ImportSession } from '../import-session.svelte';

	let { session, folder = false }: { session: ImportSession; folder?: boolean } = $props();
	const created = $derived(session.results.filter(row => row.status === 'created').length);
	const replaced = $derived(session.results.filter(row => row.status === 'replaced').length);
	const duplicates = $derived(session.results.filter(row => row.status === 'duplicate').length);
	const failed = $derived(session.results.length - created - replaced - duplicates);
</script>

{#if session.error}
	<div role="alert" class="alert alert-error">
		{session.error}
		<button class="btn btn-sm" type="button" onclick={() => session.refresh()}>Retry</button>
	</div>
{/if}
{#if session.busy}
	<p role="status" class="break-all text-sm">{session.progress || 'Checking destination…'}</p>
{:else if session.results.length && session.resultProject}
	<div
		class="rounded-box border p-4 {failed
			? 'border-warning/50 bg-warning/10'
			: 'border-success/40 bg-success/10'}"
		data-testid={folder ? 'tei-folder-import-results' : undefined}
	>
		<p role="status" class="font-semibold">
			Imported {created}, {folder ? `replaced ${replaced}, ` : ''}skipped {duplicates}, failed {failed}.
		</p>
		{#if created + replaced > 0}
			<a
				class="link font-medium"
				href={`/projects/${session.resultProject.id}/transcriptions`}
				>Open {created + replaced}
				{created + replaced === 1 ? 'transcription' : 'transcriptions'} in {session
					.resultProject.name}</a
			>
		{/if}
		<ul class="mt-3 space-y-2 text-sm">
			{#each session.results as result}
				<li class="flex flex-wrap items-center gap-2">
					<span
						class="badge badge-sm {result.status === 'created'
							? 'badge-success'
							: result.status === 'replaced'
								? 'badge-info'
								: result.status === 'duplicate'
									? 'badge-neutral'
									: 'badge-warning'}">{result.status}</span
					>
					<span class="font-semibold break-all">{result.fileName}</span>
					<span>{result.message}</span>
				</li>
			{/each}
		</ul>
	</div>
{/if}
