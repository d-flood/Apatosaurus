<script lang="ts">
	import { resolve } from '$app/paths';
	import {
		getProjectTranscriptionIds,
		listProjectCollationNavItems,
		listProjectTranscriptionOptions,
	} from '$lib/db/client';
	import type { ProjectTranscriptionOption } from '$lib/db/repositories/projects';
	import { gatherVerses, type AggregatedVerse } from '../gather-verses';
	import {
		prepareCollationGroup,
		type PrepareCollationGroupProgress,
		type PrepareCollationGroupResult,
	} from '../prepare-collation-group';
	import { onMount } from 'svelte';

	let {
		projectId,
		onclose,
		onprepared,
	}: { projectId: string; onclose: () => void; onprepared: () => void } = $props();

	let loading = $state(true);
	let loadError = $state('');
	let verses = $state.raw<AggregatedVerse[]>([]);
	let transcriptions = $state.raw<ProjectTranscriptionOption[]>([]);
	let existingVerses = $state.raw(new Set<string>());

	let selectedBook = $state('');
	let selectedChapter = $state('');
	let groupName = $state('');
	let groupNameEdited = $state(false);
	let preferredBaseTranscriptionId = $state('');
	let selectedVerseIds = $state(new Set<string>());
	let segmentNames = $state<Record<string, string>>({});

	let running = $state(false);
	let progress = $state<PrepareCollationGroupProgress | null>(null);
	let result = $state<PrepareCollationGroupResult | null>(null);
	let runError = $state('');
	let abortController: AbortController | null = null;

	const books = $derived([...new Set(verses.map(v => v.book))]);
	const chapters = $derived(
		[...new Set(verses.filter(v => v.book === selectedBook).map(v => v.chapter))].sort(
			(a, b) => Number(a) - Number(b) || a.localeCompare(b)
		)
	);
	const chapterVerses = $derived(
		verses.filter(v => v.book === selectedBook && v.chapter === selectedChapter)
	);
	const selectableVerses = $derived(
		chapterVerses.filter(v => !existingVerses.has(v.identifier.trim()))
	);
	const selectedEntries = $derived(
		selectableVerses
			.filter(v => selectedVerseIds.has(v.identifier))
			.map(v => ({
				verseIdentifier: v.identifier,
				segmentName: (segmentNames[v.identifier] ?? v.identifier).trim() || v.identifier,
			}))
	);
	const allSelectableChecked = $derived(
		selectableVerses.length > 0 &&
			selectableVerses.every(v => selectedVerseIds.has(v.identifier))
	);
	const canSubmit = $derived(
		!loading && !running && selectedEntries.length > 0 && Boolean(groupName.trim())
	);

	function defaultGroupLabel(book: string, chapter: string): string {
		return [book, chapter].filter(Boolean).join(' ').trim();
	}

	function syncSelectionForChapter(book: string, chapter: string) {
		const inChapter = verses.filter(v => v.book === book && v.chapter === chapter);
		const nextSelected = new Set<string>();
		const nextNames = { ...segmentNames };
		for (const verse of inChapter) {
			if (!nextNames[verse.identifier]) nextNames[verse.identifier] = verse.identifier;
			if (!existingVerses.has(verse.identifier.trim())) nextSelected.add(verse.identifier);
		}
		selectedVerseIds = nextSelected;
		segmentNames = nextNames;
		if (!groupNameEdited) {
			groupName = defaultGroupLabel(book, chapter);
		}
	}

	onMount(async () => {
		try {
			const [transcriptionIds, options, existing] = await Promise.all([
				getProjectTranscriptionIds(projectId),
				listProjectTranscriptionOptions(projectId),
				listProjectCollationNavItems(projectId),
			]);
			const gathered = await gatherVerses(transcriptionIds);
			verses = gathered;
			transcriptions = options;
			existingVerses = new Set(existing.map(item => item.verseIdentifier.trim()));

			if (gathered.length > 0) {
				selectedBook = gathered[0].book;
				const firstChapter =
					gathered.find(v => v.book === selectedBook)?.chapter ?? '';
				selectedChapter = firstChapter;
				syncSelectionForChapter(selectedBook, firstChapter);
			}
		} catch (err) {
			loadError = err instanceof Error ? err.message : 'Failed to load project verses.';
		} finally {
			loading = false;
		}
	});

	function handleBookChange(book: string) {
		selectedBook = book;
		const nextChapters = [
			...new Set(verses.filter(v => v.book === book).map(v => v.chapter)),
		].sort((a, b) => Number(a) - Number(b) || a.localeCompare(b));
		selectedChapter = nextChapters[0] ?? '';
		syncSelectionForChapter(selectedBook, selectedChapter);
	}

	function handleChapterChange(chapter: string) {
		selectedChapter = chapter;
		syncSelectionForChapter(selectedBook, selectedChapter);
	}

	function toggleVerse(identifier: string) {
		const next = new Set(selectedVerseIds);
		if (next.has(identifier)) next.delete(identifier);
		else next.add(identifier);
		selectedVerseIds = next;
	}

	function toggleAllSelectable() {
		if (allSelectableChecked) {
			selectedVerseIds = new Set();
		} else {
			selectedVerseIds = new Set(selectableVerses.map(v => v.identifier));
		}
	}

	function updateSegmentName(identifier: string, value: string) {
		segmentNames = { ...segmentNames, [identifier]: value };
	}

	async function startPrepare(event: SubmitEvent) {
		event.preventDefault();
		if (!canSubmit) return;
		running = true;
		runError = '';
		result = null;
		progress = {
			completed: 0,
			total: selectedEntries.length,
			created: 0,
			skipped: 0,
			failed: 0,
			currentVerse: selectedEntries[0]?.segmentName ?? null,
		};
		abortController = new AbortController();
		try {
			result = await prepareCollationGroup({
				projectId,
				groupName: groupName.trim(),
				verses: selectedEntries,
				preferredBaseTranscriptionId: preferredBaseTranscriptionId || null,
				signal: abortController.signal,
				onProgress: next => {
					progress = next;
				},
			});
		} catch (err) {
			runError = err instanceof Error ? err.message : 'Preparation failed.';
		} finally {
			running = false;
			abortController = null;
		}
	}

	function cancelRun() {
		abortController?.abort();
	}

	function handleClose() {
		if (running) return;
		if (result && result.createdIds.length > 0) onprepared();
		else onclose();
	}
</script>

<dialog
	{@attach node => node.showModal()}
	class="modal"
	aria-labelledby="prepare-group-title"
	onclose={handleClose}
	oncancel={event => running && event.preventDefault()}
>
	<div class="modal-box flex w-[calc(100%-2rem)] max-w-2xl max-h-[90dvh] flex-col" tabindex="-1">
		<h2 id="prepare-group-title" class="font-serif text-xl font-semibold">
			Prepare collation group
		</h2>
		<p class="mt-1 text-xs text-base-content/60">
			Create and align one collation per verse across a chapter or verse range.
		</p>

		{#if loading}
			<div class="flex items-center gap-2 py-8 text-sm text-base-content/60">
				<span class="loading loading-spinner loading-sm"></span>
				Loading project verses...
			</div>
		{:else if loadError}
			<div class="alert alert-error mt-4 text-sm">{loadError}</div>
			<div class="modal-action">
				<button type="button" class="btn btn-ghost btn-sm" onclick={handleClose}
					>Close</button
				>
			</div>
		{:else if verses.length === 0}
			<div class="mt-4 rounded-box border border-dashed border-base-300 p-4 text-sm text-base-content/65">
				No indexed verses found in this project's transcriptions yet.
			</div>
			<div class="modal-action">
				<button type="button" class="btn btn-ghost btn-sm" onclick={handleClose}
					>Close</button
				>
			</div>
		{:else if result}
			<div class="mt-4 space-y-3 overflow-y-auto">
				<div
					class={[
						'alert text-sm',
						result.failures.length > 0
							? 'alert-warning'
							: result.cancelled
								? 'alert-info'
								: 'alert-success',
					]}
				>
					<div>
						<div class="font-semibold">
							{result.cancelled ? 'Preparation cancelled' : 'Preparation complete'}
						</div>
						<p class="mt-0.5">
							{result.createdIds.length} prepared
							{#if result.skippedVerses.length > 0}
								· {result.skippedVerses.length} skipped
							{/if}
							{#if result.failures.length > 0}
								· {result.failures.length} failed
							{/if}
						</p>
					</div>
				</div>

				{#if result.failures.length > 0}
					<div class="rounded-box border border-error/30 bg-error/5 p-3 text-xs">
						<div class="font-semibold text-error">Failed verses</div>
						<ul class="mt-1 space-y-1">
							{#each result.failures as failure (failure.verseIdentifier)}
								<li>
									<span class="font-mono">{failure.verseIdentifier}</span>: {failure.message}
								</li>
							{/each}
						</ul>
					</div>
				{/if}
			</div>

			<div class="modal-action">
				<button type="button" class="btn btn-ghost btn-sm" onclick={handleClose}
					>Done</button
				>
				{#if result.createdIds.length > 0}
					<a
						href={resolve('/collation/[id]/[phase]', {
							id: result.createdIds[0],
							phase: 'readings',
						})}
						class="btn btn-primary btn-sm"
					>
						Start reviewing
					</a>
				{/if}
			</div>
		{:else if running && progress}
			<div class="mt-4 space-y-3">
				<div class="flex items-center justify-between text-sm">
					<span class="truncate font-mono text-xs text-base-content/75">
						{progress.currentVerse ? `Aligning ${progress.currentVerse}...` : 'Preparing...'}
					</span>
					<span class="tabular-nums text-xs text-base-content/60">
						{progress.completed} / {progress.total}
					</span>
				</div>
				<progress
					class="progress progress-primary w-full"
					value={progress.completed}
					max={progress.total}
				></progress>
				<p class="text-xs text-base-content/55">
					{progress.created} prepared · {progress.skipped} skipped
					{#if progress.failed > 0}· {progress.failed} failed{/if}
				</p>
			</div>

			<div class="modal-action">
				<button type="button" class="btn btn-outline btn-sm" onclick={cancelRun}>
					Cancel remaining
				</button>
			</div>
		{:else}
			<form class="mt-4 flex min-h-0 flex-1 flex-col gap-4" onsubmit={startPrepare}>
				{#if runError}
					<div class="alert alert-error text-sm">{runError}</div>
				{/if}

				<div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
					<label class="form-control w-full">
						<span class="label-text text-xs font-medium">Book</span>
						<select
							class="select select-bordered select-sm mt-1 w-full"
							aria-label="Book"
							value={selectedBook}
							onchange={e => handleBookChange(e.currentTarget.value)}
						>
							{#each books as book (book)}
								<option value={book}>{book || '(No book)'}</option>
							{/each}
						</select>
					</label>

					<label class="form-control w-full">
						<span class="label-text text-xs font-medium">Chapter</span>
						<select
							class="select select-bordered select-sm mt-1 w-full"
							aria-label="Chapter"
							value={selectedChapter}
							onchange={e => handleChapterChange(e.currentTarget.value)}
						>
							{#each chapters as chapter (chapter)}
								<option value={chapter}>{chapter || '(No chapter)'}</option>
							{/each}
						</select>
					</label>
				</div>

				<div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
					<label class="form-control w-full">
						<span class="label-text text-xs font-medium">Collation group name</span>
						<input
							type="text"
							class="input input-bordered input-sm mt-1 w-full"
							aria-label="Collation group name"
							required
							value={groupName}
							oninput={e => {
								groupName = e.currentTarget.value;
								groupNameEdited = true;
							}}
						/>
					</label>

					<label class="form-control w-full">
						<span class="label-text text-xs font-medium">Base text (optional)</span>
						<select
							class="select select-bordered select-sm mt-1 w-full"
							aria-label="Base text"
							bind:value={preferredBaseTranscriptionId}
						>
							<option value="">First available witness</option>
							{#each transcriptions as option (option.id)}
								<option value={option.id}>
									{option.siglum || option.title}
									{#if option.siglum && option.title && option.title !== option.siglum}
										— {option.title}
									{/if}
								</option>
							{/each}
						</select>
					</label>
				</div>

				<div class="flex min-h-0 flex-1 flex-col rounded-box border border-base-300/70">
					<div
						class="flex items-center justify-between border-b border-base-300/60 bg-base-200/40 px-3 py-2 text-xs"
					>
						<label class="flex cursor-pointer items-center gap-2 font-medium">
							<input
								type="checkbox"
								class="checkbox checkbox-xs"
								checked={allSelectableChecked}
								disabled={selectableVerses.length === 0}
								onchange={toggleAllSelectable}
							/>
							<span>
								{selectedEntries.length} of {selectableVerses.length} new verses selected
							</span>
						</label>
						{#if chapterVerses.length > selectableVerses.length}
							<span class="text-base-content/55">
								{chapterVerses.length - selectableVerses.length} already collated
							</span>
						{/if}
					</div>

					<ul class="max-h-64 divide-y divide-base-200 overflow-y-auto px-2 py-1">
						{#each chapterVerses as verse (verse.identifier)}
							{@const exists = existingVerses.has(verse.identifier.trim())}
							{@const checked = selectedVerseIds.has(verse.identifier)}
							<li class="flex flex-wrap items-center gap-2 py-1.5 px-1">
								<input
									type="checkbox"
									class="checkbox checkbox-xs shrink-0"
									aria-label={`Select ${verse.identifier}`}
									disabled={exists}
									checked={!exists && checked}
									onchange={() => toggleVerse(verse.identifier)}
								/>
								<span class="w-24 shrink-0 font-mono text-xs text-base-content/75">
									{verse.identifier}
								</span>
								<span class="badge badge-ghost badge-xs shrink-0 tabular-nums">
									{verse.count} {verse.count === 1 ? 'witness' : 'witnesses'}
								</span>
								{#if exists}
									<span class="badge badge-neutral badge-xs ml-auto">
										Existing
									</span>
								{:else}
									<input
										type="text"
										class="input input-bordered input-xs min-w-[8rem] flex-1 font-mono"
										aria-label={`Segment name for ${verse.identifier}`}
										disabled={!checked}
										value={segmentNames[verse.identifier] ?? verse.identifier}
										oninput={e =>
											updateSegmentName(verse.identifier, e.currentTarget.value)}
									/>
								{/if}
							</li>
						{/each}
					</ul>
				</div>

				<div class="modal-action mt-0">
					<button type="button" class="btn btn-ghost btn-sm" onclick={handleClose}>
						Cancel
					</button>
					<button type="submit" class="btn btn-primary btn-sm" disabled={!canSubmit}>
						Prepare {selectedEntries.length}
						{selectedEntries.length === 1 ? 'verse' : 'verses'}
					</button>
				</div>
			</form>
		{/if}
	</div>
	<form method="dialog" class="modal-backdrop">
		<button type="submit" disabled={running}>close</button>
	</form>
</dialog>
