<script lang="ts">
	import { invalidate } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { onMount } from 'svelte';

	import {
		coherenceBadge,
		coherenceLabel,
		formatAnalysisTime,
		globalStemmaLabel,
		undecidedReadingsLabel,
	} from '$lib/cbgm/cbgm-analysis-labels';
	import {
		analysisCollationStatus,
		type CbgmAnalysisCollationStatus,
	} from '$lib/cbgm/cbgm-analysis-staleness';
	import CbgmComputationProgress from '$lib/cbgm/components/CbgmComputationProgress.svelte';
	import CbgmNativeActions from '$lib/cbgm/components/CbgmNativeActions.svelte';
	import CbgmQueryTools from '$lib/cbgm/components/CbgmQueryTools.svelte';
	import CbgmStalenessNote from '$lib/cbgm/components/CbgmStalenessNote.svelte';
	import { BUNDLED_READING_TYPES, findReadingTypeDefinition } from '$lib/collation/reading-types';
	import EditingNotice from '$lib/shell/components/EditingNotice.svelte';
	import { readCbgmCollationHashes, subscribeLocalDbInvalidations } from '$lib/db/client';
	import type { CbgmAnalysisMetadata } from '$lib/storage/formats';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	let collationStatus = $state.raw<{
		analysisId: string;
		status: CbgmAnalysisCollationStatus;
	} | null>(null);
	let statusRunId = 0;
	let destroyed = false;

	const analysis = $derived(data.analysis);
	const status = $derived(
		collationStatus?.analysisId === analysis.id ? collationStatus.status : null
	);
	const settings = $derived(analysis.settings);
	const settingsSummary = $derived([
		{
			label: 'Rules',
			value: settings.classic_rules ? 'Classic CBGM' : 'open-cbgm standard',
		},
		{
			label: 'Split readings',
			value: settings.merge_split_readings ? 'Count as agreeing' : 'Count separately',
		},
		{ label: 'Minimum extant units', value: settings.min_extant_units ?? 'None' },
		{ label: 'Minimum extant proportion', value: settings.min_extant_proportion ?? 'None' },
		{
			label: 'Correctors',
			value: settings.included_correctors.join(', ') || 'First hands only',
		},
		{ label: 'Excluded witnesses', value: settings.excluded_witnesses.join(', ') || 'None' },
		{
			label: 'Dropped reading types',
			value: readingTypeLabels(settings.dropped_reading_types),
		},
		{
			label: 'Trivial reading types',
			value: readingTypeLabels(settings.trivial_reading_types),
		},
		{
			label: 'Collations',
			value: analysis.collations.map(collation => collation.segment_name).join(', '),
		},
		{ label: 'Witnesses', value: analysis.witnesses.length },
	]);

	$effect(() => {
		void loadStatus(analysis);
	});

	function readingTypeLabels(ids: string[]): string {
		return (
			ids
				.map(id => findReadingTypeDefinition(BUNDLED_READING_TYPES, id)?.label ?? id)
				.join(', ') || 'None'
		);
	}

	onMount(() => {
		const unsubscribe = subscribeLocalDbInvalidations(({ domain }) => {
			if (domain === 'cbgm-analyses' || domain === 'projects' || domain === 'all') {
				void invalidate('app:cbgm-analysis');
			}
			if (domain === 'collations') void loadStatus(analysis);
		});
		return () => {
			destroyed = true;
			unsubscribe();
		};
	});

	async function loadStatus(target: CbgmAnalysisMetadata) {
		const runId = ++statusRunId;
		const collationIds = target.collations.map(collation => collation.collation_id);
		const next = await readCbgmCollationHashes(target.project_id, collationIds)
			.then(hashes => analysisCollationStatus(target, hashes))
			.catch(() => ({ changed: [], deleted: [], unavailable: collationIds }));
		if (destroyed || runId !== statusRunId) return;
		collationStatus = { analysisId: target.id, status: next };
	}
	import { showDocumentOwner } from '$lib/shell/document-owner.svelte';
	$effect(() => showDocumentOwner(analysis?.project_id));
</script>

<div class="container mx-auto max-w-6xl space-y-6 p-4">
	<header class="space-y-3 rounded-box border border-base-300/50 bg-base-100 p-4 shadow-md">
		<div>
			<a
				href={resolve('/projects/[id]/cbgm', { id: analysis.project_id })}
				class="link link-hover text-xs text-base-content/55"
			>
				CBGM analyses
			</a>
			<h1 class="break-words font-serif text-xl font-semibold">{analysis.name}</h1>
		</div>

		<div class="flex flex-wrap items-center gap-1.5">
			<span class="badge badge-sm {coherenceBadge(analysis.coherence)}">
				{coherenceLabel(analysis.coherence)}
			</span>
			<span class="badge badge-sm badge-ghost"
				>{globalStemmaLabel(analysis.global_stemma)}</span
			>
			{#if analysis.computing_device}
				<span class="text-xs text-base-content/60">
					by {analysis.computing_device.author_name}
				</span>
			{/if}
		</div>

		{#key analysis.id}
			<EditingNotice projectId={analysis.project_id} documentId={analysis.id} />
		{/key}

		<CbgmComputationProgress analysisId={analysis.id} />

		<dl class="grid grid-cols-1 gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
			<div class="flex flex-wrap gap-x-2">
				<dt class="text-base-content/55">Frozen</dt>
				<dd>{formatAnalysisTime(analysis.inputs_frozen_at)}</dd>
			</div>
			<div class="flex flex-wrap gap-x-2">
				<dt class="text-base-content/55">Completed</dt>
				<dd>{formatAnalysisTime(analysis.completed_at)}</dd>
			</div>
		</dl>

		{#if status}
			<CbgmStalenessNote {analysis} {status} />
		{/if}

		<p class="text-sm">{undecidedReadingsLabel(analysis.undecided_readings.length)}</p>

		{#if analysis.failure}
			<div class="alert alert-error text-sm" role="alert">{analysis.failure}</div>
		{/if}

		<dl
			class="grid grid-cols-1 gap-x-6 gap-y-1 border-t border-base-300/60 pt-3 text-xs sm:grid-cols-2"
		>
			{#each settingsSummary as item (item.label)}
				<div class="flex min-w-0 flex-wrap gap-x-2">
					<dt class="text-base-content/55">{item.label}</dt>
					<dd class="min-w-0 break-words">{item.value}</dd>
				</div>
			{/each}
		</dl>
	</header>

	<section
		class="rounded-box border border-base-300/50 bg-base-100 p-4 shadow-md"
		aria-labelledby="cbgm-tools-heading"
	>
		<h2 id="cbgm-tools-heading" class="mb-3 font-serif text-lg font-semibold">Tools</h2>
		{#if analysis.coherence === 'awaiting-import'}
			<p class="text-sm text-base-content/55">Tools open once native results are imported.</p>
		{:else if analysis.coherence !== 'ready'}
			<p class="text-sm text-base-content/55">Tools open once coherence is ready.</p>
		{:else}
			{#key analysis.id}
				<CbgmQueryTools {analysis} />
			{/key}
		{/if}
	</section>

	<section
		class="rounded-box border border-base-300/50 bg-base-100 p-4 shadow-md"
		aria-labelledby="cbgm-native-heading"
	>
		<h2 id="cbgm-native-heading" class="mb-3 font-serif text-lg font-semibold">
			Native open-cbgm
		</h2>
		{#key analysis.id}
			<CbgmNativeActions {analysis} />
		{/key}
	</section>
</div>
