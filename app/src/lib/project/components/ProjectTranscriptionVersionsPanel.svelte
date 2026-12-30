<script lang="ts">
	import ArrowsClockwise from 'phosphor-svelte/lib/ArrowsClockwise';
	import ArrowsLeftRight from 'phosphor-svelte/lib/ArrowsLeftRight';
	import { resolve } from '$app/paths';
	import { formatSourceDate } from '$lib/shell/source-labels';
	import type { ProjectTranscriptionStatus } from '$lib/db/repositories/projects';

	interface Props {
		statuses: ProjectTranscriptionStatus[];
		isLoading: boolean;
		onRefreshTranscription: (status: ProjectTranscriptionStatus) => Promise<void> | void;
		onAddFromProject: () => Promise<void> | void;
	}

	let { statuses, isLoading, onRefreshTranscription, onAddFromProject }: Props = $props();

	const copies = $derived(statuses.filter(status => status.sourceState.kind !== 'no-source'));

	const stateLabel = {
		'no-source': '',
		'source-missing': 'The original is gone',
		'up-to-date': 'Same as the original',
		'source-changed': 'The original has changed',
	};

	function describeSource({ canonicalSource, immediateSource }: ProjectTranscriptionStatus) {
		const name =
			canonicalSource?.title ||
			canonicalSource?.siglum ||
			immediateSource?.sourceProjectName ||
			'another project';
		if (immediateSource?.sourceVersionLabel)
			return `${name}, version “${immediateSource.sourceVersionLabel}”`;
		if (immediateSource?.sourceCapturedAt)
			return `${name}, as of ${formatSourceDate(immediateSource.sourceCapturedAt)}`;
		return name;
	}
</script>

<section class="rounded-box border border-base-300 bg-base-100 p-4">
	<div class="flex flex-wrap items-center justify-between gap-3">
		<div>
			<h2 class="heading-section">Copies from other projects</h2>
			<p class="text-muted text-sm">
				A copy keeps its own text. Refresh it to take later changes from the original.
			</p>
		</div>
		<button
			type="button"
			class="btn btn-sm btn-outline"
			disabled={isLoading}
			onclick={() => onAddFromProject()}
		>
			<ArrowsLeftRight size={14} />
			Add from another project
		</button>
	</div>

	{#if isLoading}
		<p class="mt-4 flex items-center gap-2" role="status">
			<span class="loading loading-spinner loading-sm"></span>
			Loading copies…
		</p>
	{:else if copies.length}
		<ul class="mt-3 divide-y divide-base-300">
			{#each copies as status (status.projectTranscriptionId)}
				{@const changed = status.sourceState.kind === 'source-changed'}
				<li class="flex flex-wrap items-center justify-between gap-3 py-3">
					<div class="min-w-0">
						<a
							class="link font-semibold"
							href={resolve(`/transcription/${status.projectOwnedTranscriptionId}`)}
							>{status.siglum || status.title}</a
						>
						<p class="text-muted text-sm">Copied from {describeSource(status)}</p>
						<p class={['text-sm', changed && 'font-medium']}>
							{stateLabel[status.sourceState.kind]}
						</p>
					</div>
					{#if status.sourceState.kind !== 'source-missing'}
						<button
							type="button"
							class={['btn btn-sm', changed ? 'btn-secondary' : 'btn-ghost']}
							onclick={() => onRefreshTranscription(status)}
						>
							<ArrowsClockwise size={14} />
							Refresh from original
						</button>
					{/if}
				</li>
			{/each}
		</ul>
	{/if}
</section>
