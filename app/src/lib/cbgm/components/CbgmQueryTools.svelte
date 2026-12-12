<script lang="ts">
	import { untrack } from 'svelte';

	import { openCbgmQueries, type CbgmQueries } from '$lib/cbgm/cbgm-queries';
	import { readCbgmAnalysisCache } from '$lib/db/client';
	import type { CbgmAnalysisMetadata } from '$lib/storage/formats';
	import CbgmCompareWitnesses from './CbgmCompareWitnesses.svelte';
	import CbgmFindRelatives from './CbgmFindRelatives.svelte';
	import CbgmGlobalStemma from './CbgmGlobalStemma.svelte';
	import CbgmOptimizeSubstemmata from './CbgmOptimizeSubstemmata.svelte';
	import CbgmTextualFlow from './CbgmTextualFlow.svelte';

	let { analysis }: { analysis: CbgmAnalysisMetadata } = $props();

	const tools = [
		{ id: 'compare', label: 'Compare witnesses' },
		{ id: 'relatives', label: 'Find relatives' },
		{ id: 'substemmata', label: 'Optimize substemmata' },
		{ id: 'flow', label: 'Textual flow' },
		{ id: 'global-stemma', label: 'Global stemma' },
	] as const;

	let tool = $state<(typeof tools)[number]['id']>('compare');
	const prefix = $props.id();
	const visited = $state<Partial<Record<(typeof tools)[number]['id'], boolean>>>({
		compare: true,
	});
	function choose(id: (typeof tools)[number]['id']) {
		tool = id;
		visited[id] = true;
	}
	function navigate(event: KeyboardEvent, index: number) {
		const count = tools.length;
		let next: number;
		switch (event.key) {
			case 'ArrowLeft':
				next = (index + count - 1) % count;
				break;
			case 'ArrowRight':
				next = (index + 1) % count;
				break;
			case 'Home':
				next = 0;
				break;
			case 'End':
				next = count - 1;
				break;
			default:
				return;
		}
		event.preventDefault();
		choose(tools[next].id);
		document.getElementById(`${prefix}-tab-${tool}`)?.focus();
	}
	let session = $state.raw<{
		cacheHash: string | null;
		queries: CbgmQueries | null;
		error: string | null;
	} | null>(null);

	const cacheHash = $derived(analysis.cache_hash);
	const opened = $derived(session?.cacheHash === cacheHash ? session : null);
	const queries = $derived(opened?.queries ?? null);

	$effect(() => {
		const hash = cacheHash;
		const target = untrack(() => analysis);
		let closed = false;
		let result: CbgmQueries | null = null;
		void (async () => {
			try {
				const cache = await readCbgmAnalysisCache(target.id);
				if (!cache) throw new Error('This analysis has no coherence results yet.');
				result = await openCbgmQueries(target, cache);
				if (closed) result.close();
				else session = { cacheHash: hash, queries: result, error: null };
			} catch (err) {
				if (!closed) {
					const error =
						err instanceof Error ? err.message : 'The analysis could not be opened.';
					session = { cacheHash: hash, queries: null, error };
				}
			}
		})();
		return () => {
			closed = true;
			result?.close();
		};
	});
</script>

{#if opened?.error}
	<div class="alert alert-error text-sm" role="alert">{opened.error}</div>
{:else if !queries}
	<p class="flex items-center gap-2 text-sm text-base-content/60">
		<span class="loading loading-spinner loading-sm"></span>
		Opening the analysis...
	</p>
{:else}
	<div class="space-y-4">
		<div role="tablist" aria-label="Analysis tools" class="tabs tabs-box bg-base-200">
			{#each tools as item, index (item.id)}
				<button
					type="button"
					role="tab"
					class={['tab', tool === item.id && 'tab-active']}
					aria-selected={tool === item.id}
					id={`${prefix}-tab-${item.id}`}
					aria-controls={`${prefix}-panel-${item.id}`}
					tabindex={tool === item.id ? 0 : -1}
					onclick={() => choose(item.id)}
					onkeydown={event => navigate(event, index)}
				>
					{item.label}
				</button>
			{/each}
		</div>
		{#each tools as item (item.id)}
			<div
				role="tabpanel"
				id={`${prefix}-panel-${item.id}`}
				aria-labelledby={`${prefix}-tab-${item.id}`}
				hidden={tool !== item.id}
			>
				{#if visited[item.id]}
					{#if item.id === 'compare'}
						<CbgmCompareWitnesses analysisName={analysis.name} {queries} />
					{:else if item.id === 'relatives'}
						<CbgmFindRelatives analysisName={analysis.name} {queries} />
					{:else if item.id === 'substemmata'}
						<CbgmOptimizeSubstemmata analysisName={analysis.name} {queries} />
					{:else if item.id === 'flow'}
						<CbgmTextualFlow analysisName={analysis.name} {queries} />
					{:else}
						<CbgmGlobalStemma {analysis} {queries} />
					{/if}
				{/if}
			</div>
		{/each}
	</div>
{/if}
