<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { listProjectSegmentMembers, listProjectTranscriptionOptions } from '$lib/db/client';
	import type { ProjectTranscriptionOption } from '$lib/db/repositories/projects';
	import { rebuildVerseIndexForTranscriptions } from '$lib/transcription/verse-index';
	import { gatherVerses, type AggregatedVerse } from '../gather-verses';
	import {
		prepareCollations,
		type PrepareCollationsProgress,
		type PrepareCollationsResult,
	} from '../prepare-collations';
	import Check from 'phosphor-svelte/lib/Check';
	import { onDestroy, onMount } from 'svelte';
	import { SvelteSet } from 'svelte/reactivity';

	let { projectId }: { projectId: string } = $props();

	let loading = $state(true);
	let error = $state('');
	let transcriptions = $state.raw<ProjectTranscriptionOption[]>([]);
	let verses = $state.raw<AggregatedVerse[]>([]);
	let collated = $state.raw(new Set<string>());
	const excluded = new SvelteSet<string>();
	const selected = new SvelteSet<string>();
	let baseTranscriptionId = $state('');
	let chosenBook = $state('');
	let showSingles = $state(false);
	let lastClicked: string | null = null;

	let run = $state.raw<AbortController | null>(null);
	let progress = $state.raw<PrepareCollationsProgress | null>(null);
	let result = $state.raw<PrepareCollationsResult | null>(null);

	const included = $derived(transcriptions.filter(option => !excluded.has(option.id)));
	// A verse in one transcription can still have two witnesses when a corrector changed it.
	const hasCorrectors = $derived(included.some(option => option.hands.length > 1));
	const singles = $derived(verses.filter(verse => !isShared(verse)).length);
	const listed = $derived(showSingles ? verses : verses.filter(isShared));
	const books = $derived([...new Set(listed.map(verse => verse.book))]);
	const book = $derived(books.includes(chosenBook) ? chosenBook : (books[0] ?? ''));
	const chapters = $derived([
		...Map.groupBy(
			listed.filter(verse => verse.book === book),
			verse => verse.chapter
		),
	]);
	const chosen = $derived(verses.filter(verse => selected.has(verse.identifier)));
	const query = $derived(`?projectId=${encodeURIComponent(projectId)}`);

	function isShared(verse: AggregatedVerse) {
		return verse.count > 1;
	}

	function canCollate(verse: AggregatedVerse) {
		return isShared(verse) || hasCorrectors;
	}

	function groupPath(verse: AggregatedVerse) {
		return [verse.book, verse.chapter].filter(Boolean).join(' ');
	}

	async function load() {
		try {
			const [options, members] = await Promise.all([
				listProjectTranscriptionOptions(projectId),
				listProjectSegmentMembers(projectId),
			]);
			transcriptions = options;
			collated = new Set(members);
			await countVerses();
		} catch (cause) {
			error = cause instanceof Error ? cause.message : 'These transcriptions did not load.';
		} finally {
			loading = false;
		}
	}

	async function countVerses() {
		verses = await gatherVerses(included.map(option => option.id));
		const available = new Set(verses.filter(canCollate).map(verse => verse.identifier));
		for (const identifier of selected)
			if (!available.has(identifier)) selected.delete(identifier);
	}

	async function readVersesAgain() {
		loading = true;
		try {
			const outcome = await rebuildVerseIndexForTranscriptions(
				transcriptions.map(option => option.id)
			);
			await countVerses();
			error = outcome.failures[0]?.message ?? '';
		} catch (cause) {
			error = cause instanceof Error ? cause.message : 'The verses could not be read.';
		} finally {
			loading = false;
		}
	}

	function toggleTranscription(id: string) {
		if (!excluded.delete(id)) excluded.add(id);
		if (excluded.has(baseTranscriptionId)) baseTranscriptionId = '';
		void countVerses();
	}

	function toggleVerse(verse: AggregatedVerse, range: boolean) {
		const on = !selected.has(verse.identifier);
		const order = listed.map(candidate => candidate.identifier);
		const from = range && lastClicked ? order.indexOf(lastClicked) : -1;
		const to = order.indexOf(verse.identifier);
		const touched =
			from < 0 ? [verse] : listed.slice(Math.min(from, to), Math.max(from, to) + 1);
		setSelected(from < 0 ? touched : touched.filter(isShared), on);
		lastClicked = verse.identifier;
	}

	function setSelected(touched: AggregatedVerse[], on: boolean) {
		for (const { identifier } of touched) {
			if (on) selected.add(identifier);
			else selected.delete(identifier);
		}
	}

	async function collate() {
		if (run || !chosen.length) return;
		run = new AbortController();
		result = null;
		error = '';
		try {
			const outcome = await prepareCollations({
				projectId,
				verses: chosen.map(verse => ({
					verseIdentifier: verse.identifier,
					groupPath: groupPath(verse),
				})),
				excludedTranscriptionIds: [...excluded],
				baseTranscriptionId: baseTranscriptionId || null,
				signal: run.signal,
				onProgress: next => (progress = next),
			});
			if (outcome.failures.length || !outcome.createdIds.length) {
				result = outcome;
				collated = new Set(await listProjectSegmentMembers(projectId));
				selected.clear();
			} else if (chosen.length === 1) {
				await goto(
					resolve('/collation/[id]/[phase]', {
						id: outcome.createdIds[0],
						phase: 'alignment',
					})
				);
			} else {
				await goto(resolve('/projects/[id]/collations', { id: projectId }));
			}
		} catch (cause) {
			error = cause instanceof Error ? cause.message : 'These verses did not collate.';
		} finally {
			run = null;
			progress = null;
		}
	}

	onMount(load);
	onDestroy(() => run?.abort());
</script>

{#snippet empty(title: string, text: string)}
	<div class="rounded-box bg-base-200 px-6 py-10 text-center">
		<h2 class="heading-section">{title}</h2>
		<p class="mx-auto mt-1 max-w-lg">{text}</p>
		<div class="mt-5 flex flex-wrap justify-center gap-2">
			<a class="btn btn-primary" href={resolve(`/transcription/import${query}`)}
				>Add transcriptions</a
			>
			<a class="btn btn-outline" href={resolve(`/transcription/new${query}`)}
				>Transcribe a manuscript</a
			>
		</div>
	</div>
{/snippet}

{#if error}
	<div class="alert alert-error" role="alert">{error}</div>
{/if}

{#if result}
	<div class="rounded-box border border-warning bg-warning/10 p-4" role="status">
		<p class="font-semibold">
			{result.createdIds.length} collated, {result.failures.length} not collated.
			{#if result.createdIds.length}
				<a class="link" href={resolve('/projects/[id]/collations', { id: projectId })}
					>See collations</a
				>
			{/if}
		</p>
		<ul class="mt-2 list-disc pl-5">
			{#each result.failures as failure (failure.verseIdentifier)}
				<li>{failure.verseIdentifier}: {failure.message}</li>
			{/each}
		</ul>
	</div>
{/if}

{#if loading}
	<p role="status" class="flex items-center gap-2">
		<span class="loading loading-spinner loading-sm"></span>Reading verses…
	</p>
{:else if run && progress}
	<div class="space-y-3" role="status">
		<p class="heading-section">Collating {progress.currentVerse}…</p>
		<progress
			class="progress progress-primary w-full"
			value={progress.completed}
			max={progress.total}
		></progress>
		<div class="flex items-center justify-between">
			<span>{progress.completed} of {progress.total} verses done</span>
			<button type="button" class="btn btn-outline" onclick={() => run?.abort()}
				>Stop here</button
			>
		</div>
	</div>
{:else if transcriptions.length === 0}
	{@render empty(
		'First, add the witnesses',
		'Collating compares the same verse in two or more transcriptions.'
	)}
{:else if transcriptions.length === 1 && !hasCorrectors}
	{@render empty(
		'Add one more witness',
		`You have ${transcriptions[0].displayLabel}. Collating needs a second transcription to compare it with.`
	)}
{:else}
	{#if transcriptions.length}
		<details class="collapse-arrow collapse border border-base-300">
			<summary class="collapse-title">
				<span class="font-medium">Witnesses:</span>
				{excluded.size
					? `${included.length} of ${transcriptions.length}`
					: `all ${transcriptions.length}`}
			</summary>
			<div class="collapse-content space-y-4">
				<ul class="grid max-h-72 gap-x-6 overflow-y-auto sm:grid-cols-2">
					{#each transcriptions as option (option.id)}
						<li>
							<label class="flex cursor-pointer items-center gap-3 py-1.5">
								<input
									type="checkbox"
									class="checkbox checkbox-sm"
									checked={!excluded.has(option.id)}
									onchange={() => toggleTranscription(option.id)}
								/>
								<span class="min-w-0 truncate">
									<span class="font-semibold">{option.displayLabel}</span>
									{#if option.title && option.title !== option.displayLabel}
										<span class="text-muted">{option.title}</span>
									{/if}
								</span>
							</label>
						</li>
					{/each}
				</ul>
				<label class="block space-y-1.5">
					<span class="block font-medium">Base text</span>
					<select class="select w-full sm:w-80" bind:value={baseTranscriptionId}>
						<option value="">The first witness of each verse</option>
						{#each included as option (option.id)}
							<option value={option.id}>{option.displayLabel}</option>
						{/each}
					</select>
				</label>
				<p class="text-muted text-sm">
					Correctors, punctuation and spelling rules follow the
					<a class="link" href={resolve('/projects/[id]/settings', { id: projectId })}
						>project settings</a
					>. You can change them in each collation too.
				</p>
			</div>
		</details>
	{/if}

	{#if verses.length === 0}
		<div class="rounded-box bg-base-200 px-6 py-10 text-center">
			<h2 class="heading-section">No verses found</h2>
			<p class="mx-auto mt-1 max-w-lg">
				{included.length
					? 'These transcriptions have no verse numbers yet. Add them in the editor with Insert verse.'
					: 'Choose at least two witnesses above.'}
			</p>
			{#if included.length}
				<button type="button" class="btn btn-outline mt-5" onclick={readVersesAgain}
					>Look again</button
				>
			{/if}
		</div>
	{:else}
		{#if books.length > 1}
			<label class="flex items-center gap-3">
				<span class="font-medium">Book</span>
				<select
					class="select w-48"
					value={book}
					onchange={event => (chosenBook = event.currentTarget.value)}
				>
					{#each books as name (name)}
						<option value={name}>{name || 'No book'}</option>
					{/each}
				</select>
			</label>
		{/if}
		{#if singles}
			<label class="flex cursor-pointer items-center gap-3">
				<input type="checkbox" class="checkbox checkbox-sm" bind:checked={showSingles} />
				Also show {singles}
				{singles === 1 ? 'verse' : 'verses'} found in only one transcription
			</label>
		{/if}
		{#if listed.length === 0}
			<div class="rounded-box bg-base-200 px-6 py-10 text-center">
				<h2 class="heading-section">No verses in common</h2>
				<p class="mx-auto mt-1 max-w-lg">
					These transcriptions do not share a verse yet. Add another witness of the same
					passage to compare them.
				</p>
				<a class="btn btn-primary mt-5" href={resolve(`/transcription/import${query}`)}
					>Add transcriptions</a
				>
			</div>
		{:else}
			<p class="text-muted text-sm">
				Shift-click picks a range. A tick marks verses you have already collated.
				{#if showSingles && hasCorrectors}
					Grey verses only compare a scribe with their correctors.
				{/if}
			</p>
		{/if}
		<div class="space-y-6">
			{#each chapters as [chapter, inChapter] (chapter)}
				{@const fresh = inChapter.filter(
					verse => isShared(verse) && !collated.has(verse.identifier)
				)}
				{@const allSelected =
					fresh.length > 0 && fresh.every(verse => selected.has(verse.identifier))}
				<section aria-labelledby={`chapter-${chapter}`}>
					<div class="mb-2 flex items-center gap-3">
						<h2 id={`chapter-${chapter}`} class="heading-section">
							{groupPath(inChapter[0]) || 'No chapter'}
						</h2>
						{#if fresh.length}
							<button
								type="button"
								class="btn btn-sm btn-ghost"
								onclick={() => setSelected(fresh, !allSelected)}
								>{allSelected ? 'Clear' : `Select all ${fresh.length}`}</button
							>
						{/if}
					</div>
					<div class="flex flex-wrap gap-1.5">
						{#each inChapter as verse (verse.identifier)}
							{@const on = selected.has(verse.identifier)}
							{@const done = collated.has(verse.identifier)}
							{@const witnesses = `${verse.count} ${verse.count === 1 ? 'transcription' : 'transcriptions'}`}
							<button
								type="button"
								class={[
									'relative h-11 min-w-11 rounded-field border px-2 tabular-nums focus-visible:outline-2 focus-visible:outline-offset-2',
									on
										? 'border-primary bg-primary font-semibold text-primary-content'
										: isShared(verse)
											? 'border-base-content/40 bg-base-100 hover:bg-base-200'
											: 'text-muted border-transparent bg-base-200',
									canCollate(verse) && 'cursor-pointer',
								]}
								aria-pressed={on}
								aria-label={`${verse.identifier}, ${witnesses}${done ? ', already collated' : ''}`}
								title={witnesses}
								disabled={!canCollate(verse)}
								onclick={event => toggleVerse(verse, event.shiftKey)}
							>
								{verse.verse || '–'}
								{#if done}
									<Check
										size={12}
										weight="bold"
										class="absolute top-0.5 right-0.5"
										aria-hidden="true"
									/>
								{/if}
							</button>
						{/each}
					</div>
				</section>
			{/each}
		</div>

		<div
			class="sticky bottom-0 flex flex-wrap items-center justify-end gap-3 border-t border-base-300 bg-base-100 py-3"
		>
			{#if chosen.length}
				<button type="button" class="btn btn-ghost" onclick={() => selected.clear()}
					>Clear selection</button
				>
			{/if}
			<button
				type="button"
				class="btn btn-primary"
				disabled={!chosen.length}
				onclick={collate}
			>
				{chosen.length
					? `Collate ${chosen.length} ${chosen.length === 1 ? 'verse' : 'verses'}`
					: 'Pick verses to collate'}
			</button>
		</div>
	{/if}
{/if}
