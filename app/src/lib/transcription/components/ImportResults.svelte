<script lang="ts">
	import { resolve } from '$app/paths';
	import type { ImportResult, ImportSession } from '../import-session.svelte';

	let { session }: { session: ImportSession } = $props();

	const count = (status: ImportResult['status']) =>
		session.results.filter(result => result.status === status).length;
	const created = $derived(count('created'));
	const replaced = $derived(count('replaced'));
	const duplicates = $derived(count('duplicate'));
	const failed = $derived(count('failed'));
	const summary = $derived(
		[
			(created || !(replaced || duplicates || failed)) && `${created} added`,
			replaced && `${replaced} replaced`,
			duplicates && `${duplicates} already here`,
			failed && `${failed} not added`,
		]
			.filter(Boolean)
			.join(', ')
	);
	const usable = $derived(session.results.filter(result => result.id && result.verses).length);
	const projectId = $derived(session.project?.id ?? '');

	const outcome: Record<ImportResult['status'], { label: string; tone: string }> = {
		created: { label: 'Added', tone: 'text-success' },
		replaced: { label: 'Replaced', tone: 'text-success' },
		duplicate: { label: 'Already here', tone: 'text-muted' },
		repeated: { label: 'Same as another file', tone: 'text-muted' },
		failed: { label: 'Not added', tone: 'text-error' },
	};
</script>

{#if session.error}
	<div role="alert" class="alert alert-error">
		{session.error}
		<button class="btn btn-sm" type="button" onclick={() => session.refresh()}>Retry</button>
	</div>
{/if}
{#if session.busy}
	{@const { done, total } = session.progress}
	<div class="space-y-2">
		<p role="status">Adding {Math.min(done + 1, total)} of {total}…</p>
		<progress class="progress progress-primary w-full" value={done} max={total}></progress>
	</div>
{:else if session.results.length}
	<section class="space-y-4" aria-label="Import results" data-testid="import-results">
		<div class="flex flex-wrap items-center justify-between gap-3">
			<div role="status"><h2 class="heading-section">{summary}</h2></div>
			<div class="flex flex-wrap gap-2">
				<a
					class={['btn', usable ? 'btn-ghost' : 'btn-primary']}
					href={resolve('/projects/[id]/transcriptions', { id: projectId })}
					>See all transcriptions</a
				>
				{#if usable}
					<a
						class="btn btn-primary"
						href={resolve(`/collation/new?projectId=${encodeURIComponent(projectId)}`)}
						>Collate witnesses</a
					>
				{/if}
			</div>
		</div>
		{#if duplicates}
			<div
				class="flex flex-wrap items-center justify-between gap-3 rounded-box bg-base-200 p-4"
			>
				<p>
					{duplicates === 1
						? 'One of these witnesses was already in this project and was left as it is.'
						: `${duplicates} of these witnesses were already in this project and were left as they are.`}
				</p>
				<button
					type="button"
					class="btn btn-sm btn-outline"
					disabled={!session.ready}
					onclick={() => session.replaceDuplicates()}
					>Replace {duplicates === 1 ? 'it' : 'them'} with the new text</button
				>
			</div>
		{/if}
		<div class="overflow-x-auto rounded-box border border-base-300">
			<table class="table">
				<thead>
					<tr>
						<th>Witness</th>
						<th>Contents</th>
						<th>Result</th>
					</tr>
				</thead>
				<tbody>
					{#each session.results as result (result.source)}
						<tr>
							<th scope="row" class="align-top">
								{#if result.id}
									<a
										class="link"
										href={resolve('/transcription/[id]', { id: result.id })}
										>{result.siglum ?? result.source.fileName}</a
									>
								{:else}
									<span class="break-all"
										>{result.siglum ?? result.source.fileName}</span
									>
								{/if}
							</th>
							<td class="align-top">
								{#if result.error}
									{result.error}
								{:else}
									{#if result.title && result.title !== result.siglum}
										<div>{result.title}</div>
									{/if}
									{#if result.verses}
										<div class="text-muted">{result.verses}</div>
									{:else if result.siglum}
										<div class="text-muted">
											No verse numbers yet, so it cannot be collated.
										</div>
									{/if}
								{/if}
							</td>
							<td class={['align-top font-medium', outcome[result.status].tone]}>
								{outcome[result.status].label}
							</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
	</section>
{/if}
