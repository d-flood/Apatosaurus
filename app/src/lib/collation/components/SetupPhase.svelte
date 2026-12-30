<script lang="ts">
	import SourceDialog from '$lib/shell/components/SourceDialog.svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { REALIGN_WARNING } from '$lib/collation/alignment-recognition';
	import { stripBreakMarkers } from '$lib/collation/token-text';
	import { gatherWitnessesForSegment } from '$lib/collation/collation-runner';
	import { buildWitnessSourceKey } from '$lib/collation/witness-config';
	import {
		collationState,
		type WitnessConfig,
		type WitnessTreatment,
	} from '$lib/collation/collation-state.svelte';
	import { gatherVerses, type AggregatedVerse } from '$lib/collation/gather-verses';
	import { listTranscriptions, type ProjectTranscriptionOption } from '$lib/project/projects';
	import type { TranscriptionSourceOptions } from '$lib/db/repositories/revisions';
	import SourceVersionPicker from '$lib/shell/components/SourceVersionPicker.svelte';
	import { formatWitnessSourceLabel } from '$lib/shell/source-labels';
	import {
		rebuildVerseIndexForTranscriptions,
		type VerseIndexRebuildProgress,
	} from '$lib/transcription/verse-index';
	import ProjectCollationSettingsEditor from '$lib/project/components/ProjectCollationSettingsEditor.svelte';
	import ProjectTranscriptionsEditor from '$lib/project/components/ProjectTranscriptionsEditor.svelte';
	import ArrowRight from 'phosphor-svelte/lib/ArrowRight';
	import ArrowsClockwise from 'phosphor-svelte/lib/ArrowsClockwise';
	import Warning from 'phosphor-svelte/lib/Warning';
	import X from 'phosphor-svelte/lib/X';
	import { onMount, type Snippet } from 'svelte';
	import { warmCollationWorker } from '$lib/collation/collation-service';
	import type {
		CollationWitnessSourceStatus,
		CollationWitnessVersionState,
	} from '$lib/db/repositories/collations';
	import { getProjectTranscriptionIds, getTranscriptionSourceOptions } from '$lib/db/client';

	interface Props {
		witnessStatuses?: CollationWitnessSourceStatus[] | null;
	}

	let { witnessStatuses = null }: Props = $props();

	let manualWitnesses = $derived(collationState.getManualWitnesses());
	let verses = $state<AggregatedVerse[]>([]);
	let allTranscriptions = $state<ProjectTranscriptionOption[]>([]);
	let selectedTranscriptionIds = $state<string[]>([]);
	let refusedTranscriptions = $derived(
		allTranscriptions.filter(
			transcription =>
				selectedTranscriptionIds.includes(transcription.id) &&
				collationState.isManualSiglum(transcription.siglum) &&
				!collationState.witnesses.some(
					witness => witness.transcriptionId === transcription.id
				)
		)
	);
	let isLoadingSetup = $state(true);
	let isLoadingWitnesses = $state(false);
	let isSavingTranscriptions = $state(false);
	let isRebuildingVerseIndex = $state(false);
	let error = $state<string | null>(null);
	let collateError = $state<string | null>(null);
	let isCollating = $state(false);
	let manualWitnessError = $state<string | null>(null);
	let statusMessage = $state<string | null>(null);
	let setupLoadToken = 0;
	let verseFilter = $state('');
	let rebuildProgress = $state<VerseIndexRebuildProgress | null>(null);
	let activeWitnessLoadKey: string | null = null;
	type WitnessLoadRequest = {
		verse: AggregatedVerse | null;
		members: string[];
		transcriptionIds: string[];
		ignoreWordBreaks: boolean;
		key: string;
	};

	let selectedMemberIdentifiers = $derived(collationState.segment?.members ?? []);
	const hasAlignment = $derived(collationState.alignmentColumns.length > 0);
	const otherMembers = $derived(Math.max(selectedMemberIdentifiers.length - 1, 0));
	let normalizedVerseFilter = $derived(verseFilter.trim().toLowerCase());
	let filteredVerses = $derived(
		normalizedVerseFilter.length === 0
			? verses
			: verses.filter(verse => {
					const haystacks = [
						verse.identifier,
						verse.book,
						`${verse.chapter}:${verse.verse}`,
						`${verse.book} ${verse.chapter}`,
						`${verse.book} ${verse.verse}`,
					];
					return haystacks.some(value =>
						value.toLowerCase().includes(normalizedVerseFilter)
					);
				})
	);

	let activeWitnessCount = $derived(
		collationState.witnesses.filter(witness => !witness.isExcluded).length
	);
	let cannotAlign = $derived(!hasAlignment && activeWitnessCount < 2);

	async function proceedToAlignment() {
		const id = collationState.collationId;
		if (isCollating || !id) return;
		isCollating = true;
		collateError = null;
		try {
			if (!collationState.alignmentColumns.length && !(await collationState.collate()))
				return;
			await Promise.all([
				goto(resolve('/collation/[id]/[phase]', { id, phase: 'alignment' }), {
					replaceState: true,
				}),
				collationState.flushPendingSave(),
			]);
		} catch (err) {
			collateError = err instanceof Error ? err.message : 'Collation failed';
			await collationState.flushPendingSave();
		} finally {
			isCollating = false;
		}
	}

	async function reloadVerses() {
		verses = await gatherVerses(selectedTranscriptionIds);
	}

	function buildWitnessLoadKey(
		members: string[],
		transcriptionIds: string[],
		ignoreWordBreaks: boolean
	) {
		return JSON.stringify({
			members,
			transcriptionIds,
			ignoreWordBreaks,
		});
	}

	function clearSetupProjectLoad() {
		setupLoadToken += 1;
		isLoadingSetup = false;
	}

	function isCurrentSetupLoad(projectId: string, loadToken: number) {
		return setupLoadToken === loadToken && collationState.projectId === projectId;
	}

	async function loadSetupForProject(projectId: string, loadToken: number) {
		isLoadingSetup = true;
		error = null;
		statusMessage = null;
		try {
			const nextAllTranscriptions = await listTranscriptions(projectId);
			if (!isCurrentSetupLoad(projectId, loadToken)) return;
			allTranscriptions = nextAllTranscriptions;

			const ids = await getProjectTranscriptionIds(projectId);
			const excluded = new Set(collationState.excludedTranscriptionIds);
			const nextSelectedTranscriptionIds = ids.filter(id => !excluded.has(id));
			if (!isCurrentSetupLoad(projectId, loadToken)) return;
			selectedTranscriptionIds = nextSelectedTranscriptionIds;

			const nextVerses = await gatherVerses(nextSelectedTranscriptionIds);
			if (!isCurrentSetupLoad(projectId, loadToken)) return;
			verses = nextVerses;
		} catch (err) {
			if (!isCurrentSetupLoad(projectId, loadToken)) return;
			error = err instanceof Error ? err.message : 'These settings did not load.';
		} finally {
			if (isCurrentSetupLoad(projectId, loadToken)) {
				isLoadingSetup = false;
			}
		}
	}

	function isCurrentWitnessLoad(request: WitnessLoadRequest) {
		return (
			activeWitnessLoadKey === request.key &&
			JSON.stringify(collationState.segment?.members ?? []) ===
				JSON.stringify(request.members) &&
			buildWitnessLoadKey(
				request.members,
				selectedTranscriptionIds,
				collationState.ignoreWordBreaks
			) === request.key
		);
	}

	function createWitnessLoadRequest(verse: AggregatedVerse | null): WitnessLoadRequest | null {
		const members = [...(collationState.segment?.members ?? [])];
		if (members.length === 0 || selectedTranscriptionIds.length === 0) return null;

		const transcriptionIds = [...selectedTranscriptionIds];
		const ignoreWordBreaks = collationState.ignoreWordBreaks;
		return {
			verse,
			members,
			transcriptionIds,
			ignoreWordBreaks,
			key: buildWitnessLoadKey(members, transcriptionIds, ignoreWordBreaks),
		};
	}

	async function loadWitnessesForRequest(
		request: WitnessLoadRequest,
		segmentChanged: boolean,
		revert: { members: string[]; orphanedMembers: string[] } | null = null
	) {
		activeWitnessLoadKey = request.key;
		isLoadingWitnesses = true;
		error = null;
		collationState.setOrphanedMembers([]);
		try {
			const result = await gatherWitnessesForSegment(
				{ members: request.members },
				request.transcriptionIds,
				{
					ignoreWordBreaks: request.ignoreWordBreaks,
				},
				collationState.projectId
			);
			if (!isCurrentWitnessLoad(request)) return;
			if (result.error) {
				if (collationState.alignmentColumns.length === 0) collationState.setWitnesses([]);
				collationState.selectedVerse = request.verse;
				collationState.setOrphanedMembers(result.orphanedMembers);
				error = result.error.message;
				return;
			}

			collationState.setOrphanedMembers(result.orphanedMembers);
			const usedIds = new Set(collationState.witnesses.map(witness => witness.witnessId));
			const configs: WitnessConfig[] = result.witnesses.map((witness, index) => {
				const previous = collationState.witnesses.find(
					config =>
						buildWitnessSourceKey(config) ===
						buildWitnessSourceKey({
							transcriptionId: witness.transcriptionUid,
							kind: witness.kind,
							handId: witness.handId,
						})
				);
				const witnessId =
					previous?.witnessId ??
					(usedIds.has(witness.id) ? crypto.randomUUID() : witness.id);
				usedIds.add(witnessId);
				return {
					witnessId,
					siglum: witness.siglum,
					transcriptionId: witness.transcriptionUid,
					kind: witness.kind,
					handId: witness.handId,
					source: witness.source,
					content: witness.content,
					tokens: witness.tokens,
					fullContent: witness.fullContent,
					fullTokens: witness.fullTokens,
					fragmentaryContent: witness.fragmentaryContent,
					fragmentaryTokens: witness.fragmentaryTokens,
					treatment:
						previous?.treatment ?? (witness.kind === 'corrector' ? 'inherit' : 'full'),
					isBaseText:
						previous?.isBaseText ??
						(collationState.witnesses.length === 0 && index === 0),
					isExcluded: previous?.isExcluded ?? false,
					overridesDefault: previous?.overridesDefault ?? false,
				};
			});
			if (
				revert &&
				collationState.wouldRealign(configs) &&
				!window.confirm(REALIGN_WARNING)
			) {
				selectSegmentMembers(revert.members);
				collationState.setOrphanedMembers(revert.orphanedMembers);
				return;
			}
			collationState.setWitnesses(configs, { segmentChanged });
			collationState.selectedVerse = request.verse;
		} catch (err) {
			console.error('Failed to load witnesses for segment', request.members, err);
			if (!isCurrentWitnessLoad(request)) return;
			collationState.setOrphanedMembers([]);
			error = err instanceof Error ? err.message : 'Failed to load witnesses';
		} finally {
			if (activeWitnessLoadKey === request.key) {
				activeWitnessLoadKey = null;
				isLoadingWitnesses = false;
			}
		}
	}

	onMount(() => {
		warmCollationWorker();
		const projectId = collationState.projectId;
		if (!projectId) {
			clearSetupProjectLoad();
			return;
		}
		const loadToken = ++setupLoadToken;
		void loadSetupForProject(projectId, loadToken);

		return () => {
			setupLoadToken += 1;
		};
	});

	async function selectSources(nextIds: string[]) {
		const projectId = collationState.projectId;
		if (!projectId) return;
		if (
			collationState.alignmentColumns.length &&
			!nextIds.length &&
			!window.confirm(REALIGN_WARNING)
		) {
			selectedTranscriptionIds = [...selectedTranscriptionIds];
			return;
		}
		const previous = selectedTranscriptionIds;
		isSavingTranscriptions = true;
		error = null;
		statusMessage = null;
		try {
			selectedTranscriptionIds = nextIds;
			await reloadVerses();
			if (collationState.projectId !== projectId) return;
			const request = createWitnessLoadRequest(collationState.selectedVerse);
			if (request) {
				await loadWitnessesForRequest(request, false);
			} else {
				collationState.setWitnesses([]);
			}
			if (collationState.projectId !== projectId) return;
			if (error) {
				selectedTranscriptionIds = previous;
				await reloadVerses();
				return;
			}
			const selected = new Set(nextIds);
			collationState.setExcludedTranscriptionIds(
				allTranscriptions.filter(t => !selected.has(t.id)).map(t => t.id)
			);
		} catch (err) {
			selectedTranscriptionIds = previous;
			error = err instanceof Error ? err.message : 'Could not load the selected sources';
		} finally {
			isSavingTranscriptions = false;
		}
	}

	async function rebuildCurrentProjectVerseIndex() {
		if (selectedTranscriptionIds.length === 0 || isRebuildingVerseIndex) return;

		isRebuildingVerseIndex = true;
		error = null;
		statusMessage = null;
		rebuildProgress = {
			completed: 0,
			total: selectedTranscriptionIds.length,
			currentLabel: '',
			currentTranscriptionId: '',
		};

		try {
			const result = await rebuildVerseIndexForTranscriptions(selectedTranscriptionIds, {
				onProgress: progress => {
					rebuildProgress = progress;
				},
				suppressReactiveNotifications: true,
				pauseUploads: true,
			});
			await reloadVerses();
			statusMessage =
				result.failed === 0
					? `Read the verses of ${result.succeeded} transcription${result.succeeded === 1 ? '' : 's'}.`
					: `Read ${result.succeeded} transcription${result.succeeded === 1 ? '' : 's'}; ${result.failed} failed.`;
			if (result.failed > 0) {
				const [firstFailure] = result.failures;
				error = firstFailure
					? `${firstFailure.label} could not be read: ${firstFailure.message}`
					: 'Some transcriptions could not be read.';
			}
		} catch (err) {
			error = err instanceof Error ? err.message : 'The verses could not be read.';
		} finally {
			isRebuildingVerseIndex = false;
		}
	}

	function isCorrectorWitness(witness: WitnessConfig): boolean {
		return witness.kind === 'corrector';
	}

	let refreshWitnessId = $state<string | null>(null);
	let refreshInFlight = $state(false);
	let refreshError = $state<string | null>(null);
	let refreshOptions = $state<TranscriptionSourceOptions | null>(null);
	let selectedRefreshVersionId = $state<string | null>(null);
	let refreshOptionsLoadToken = 0;

	const refreshWitness = $derived(
		refreshWitnessId
			? (collationState.witnesses.find(w => w.witnessId === refreshWitnessId) ?? null)
			: null
	);

	function witnessStatusFor(witnessId: string): CollationWitnessSourceStatus | null {
		if (!witnessStatuses) return null;
		return witnessStatuses.find(entry => entry.witnessId === witnessId) ?? null;
	}

	function witnessVersionStateLabel(state: CollationWitnessVersionState): string {
		switch (state) {
			case 'source-changed':
				return 'Source changed';
			case 'source-missing':
				return 'Source missing';
			default:
				return '';
		}
	}

	function witnessVersionStateBadgeClass(state: CollationWitnessVersionState): string {
		return state === 'source-changed' ? 'badge-info' : 'badge-ghost';
	}

	function canRefreshWitness(status: CollationWitnessSourceStatus | null): boolean {
		return status?.versionState === 'source-changed';
	}

	async function openRefreshDialog(witnessId: string) {
		const witness = collationState.witnesses.find(w => w.witnessId === witnessId);
		if (!witness?.transcriptionId) return;
		refreshWitnessId = witnessId;
		refreshError = null;
		refreshOptions = null;
		selectedRefreshVersionId = null;
		const loadToken = ++refreshOptionsLoadToken;
		try {
			const options = await getTranscriptionSourceOptions(witness.transcriptionId);
			if (loadToken !== refreshOptionsLoadToken || refreshWitnessId !== witnessId) return;
			refreshOptions = options;
			selectedRefreshVersionId =
				witness.source?.kind === 'version' ? (options.versions[0]?.id ?? null) : null;
		} catch (err) {
			if (loadToken !== refreshOptionsLoadToken || refreshWitnessId !== witnessId) return;
			refreshError = err instanceof Error ? err.message : 'Failed to load source versions.';
		}
	}

	function closeRefreshDialog() {
		if (refreshInFlight) return;
		refreshWitnessId = null;
		refreshError = null;
		refreshOptions = null;
		selectedRefreshVersionId = null;
		refreshOptionsLoadToken++;
	}

	async function handleRefreshWitness(event: SubmitEvent) {
		event.preventDefault();
		if (!refreshWitnessId || refreshInFlight || !refreshOptions) return;
		refreshInFlight = true;
		refreshError = null;
		try {
			const refreshed = await collationState.refreshWitnessSource(
				refreshWitnessId,
				selectedRefreshVersionId
			);
			if (!refreshed) {
				refreshError = 'Witness source could not be refreshed from the selected source.';
			} else {
				refreshWitnessId = null;
			}
		} catch (err) {
			refreshError = err instanceof Error ? err.message : 'Failed to refresh witness source.';
		} finally {
			refreshInFlight = false;
		}
	}

	function updateSegmentMembers(members: string[]) {
		error = null;
		const revert = {
			members: [...(collationState.segment?.members ?? [])],
			orphanedMembers: [...collationState.orphanedMembers],
		};
		const primaryVerse = selectSegmentMembers(members);
		const request = createWitnessLoadRequest(primaryVerse);
		if (request) {
			void loadWitnessesForRequest(request, true, revert);
		} else {
			collationState.setWitnesses([], { segmentChanged: true });
		}
	}

	function selectSegmentMembers(members: string[]): AggregatedVerse | null {
		collationState.setSegmentMembers(members);
		const primaryVerse = verses.find(verse => members.includes(verse.identifier)) ?? null;
		if (primaryVerse) {
			collationState.selectedBook = primaryVerse.book;
			collationState.selectedChapter = primaryVerse.chapter;
			collationState.selectedVerseNum = primaryVerse.verse;
		} else {
			collationState.selectedBook = '';
			collationState.selectedChapter = '';
			collationState.selectedVerseNum = '';
		}
		collationState.selectedVerse = primaryVerse;
		return primaryVerse;
	}

	function updateManualWitness(
		id: string,
		updates: Parameters<typeof collationState.updateManualWitness>[1]
	) {
		const result = collationState.updateManualWitness(id, updates);
		manualWitnessError = result.ok ? null : result.error;
		if (!result.ok) return;
		const request = createWitnessLoadRequest(collationState.selectedVerse);
		if (request) void loadWitnessesForRequest(request, false);
	}

	function selectVerse(verse: AggregatedVerse) {
		const currentMembers = collationState.segment?.members ?? [];
		const nextMembers = currentMembers.includes(verse.identifier)
			? currentMembers.filter(member => member !== verse.identifier)
			: [...currentMembers, verse.identifier];
		updateSegmentMembers(nextMembers);
	}

	function removeSegmentMember(member: string) {
		updateSegmentMembers(
			(collationState.segment?.members ?? []).filter(candidate => candidate !== member)
		);
	}
</script>

{#snippet section(title: string, summary: string, content: Snippet, open = false)}
	<details class="collapse-arrow collapse border border-base-300 bg-base-100" {open}>
		<summary class="collapse-title">
			<span class="font-medium">{title}</span>
			{#if summary}<span class="text-muted ml-2 text-sm">{summary}</span>{/if}
		</summary>
		<div class="collapse-content">{@render content()}</div>
	</details>
{/snippet}

<div class="h-full overflow-y-auto">
	<div class="mx-auto max-w-5xl space-y-6 pb-4">
		<div class="flex flex-wrap items-end justify-between gap-3">
			<div>
				<h2 class="heading-section">Witnesses</h2>
				{#if collationState.witnesses.length > 0}
					<p class="text-muted">
						{activeWitnessCount} of {collationState.witnesses.length} included
					</p>
				{/if}
			</div>
			<button
				type="button"
				class="btn btn-primary gap-2 max-sm:w-full"
				disabled={!collationState.canAdvance() || isCollating || cannotAlign}
				onclick={proceedToAlignment}
			>
				{#if isCollating}
					<span class="loading loading-spinner loading-sm"></span>
					Collating…
				{:else}
					{hasAlignment ? 'Go to alignment' : 'Collate'}
					<ArrowRight size={18} />
				{/if}
			</button>
		</div>

		{#if collateError}
			<p class="alert alert-error" role="alert">{collateError}</p>
		{:else if cannotAlign && collationState.witnesses.length > 0}
			<p class="alert alert-warning">Include at least two witnesses to collate.</p>
		{/if}
		{#if error}
			<div class="alert alert-error" role="alert">{error}</div>
		{/if}
		{#if statusMessage}
			<div class="alert alert-info" role="status">{statusMessage}</div>
		{/if}
		{#each refusedTranscriptions as transcription (transcription.id)}
			<p role="alert" class="alert alert-warning">
				Transcription {transcription.siglum} isn't collated: {transcription.siglum}
				is a manual witness here, and CBGM joins witnesses by siglum. Exclude the manual witness
				to collate the transcription instead.
			</p>
		{/each}

		{#if isLoadingWitnesses}
			<div class="flex items-center justify-center gap-2 rounded-box bg-base-200 p-6">
				<span class="loading loading-spinner loading-md"></span>
				Loading witnesses…
			</div>
		{:else if collationState.witnesses.length === 0}
			<p class="rounded-box bg-base-200 p-6">
				{#if !selectedMemberIdentifiers.length}
					Choose a verse below to load its witnesses.
				{:else}
					None of the chosen transcriptions contain {selectedMemberIdentifiers.join(
						' or '
					)}.
				{/if}
			</p>
		{:else}
			<div class="@container">
				<table class="table w-full @max-xl:block">
					<thead class="@max-xl:sr-only">
						<tr>
							<th class="w-10"><span class="sr-only">Include</span></th>
							<th>Witness</th>
							<th>Text</th>
							<th class="w-44">Version</th>
							<th class="w-16 text-center">Base</th>
						</tr>
					</thead>
					<tbody class="@max-xl:block">
						{#each collationState.witnesses as witness (witness.witnessId)}
							{@const witnessStatus = witnessStatusFor(witness.witnessId)}
							<tr
								class="@max-xl:grid @max-xl:grid-cols-[2.5rem_minmax(0,1fr)_auto] @max-xl:items-center @max-xl:py-2 @max-xl:wrap-anywhere"
							>
								<td>
									<input
										type="checkbox"
										class="checkbox checkbox-sm"
										aria-label={`Include ${witness.siglum}`}
										checked={!witness.isExcluded}
										onchange={() =>
											collationState.toggleWitnessExclusion(
												witness.witnessId
											)}
									/>
								</td>
								<td>
									<span
										class={[
											'font-semibold',
											witness.isExcluded && 'text-muted line-through',
										]}>{witness.siglum}</span
									>
									{#if isCorrectorWitness(witness)}
										<select
											class="select select-sm mt-1 block w-44"
											aria-label={`Text used for ${witness.siglum}`}
											value={witness.treatment}
											onchange={event =>
												collationState.updateWitness(witness.witnessId, {
													treatment: event.currentTarget
														.value as WitnessTreatment,
												})}
										>
											<option value="inherit">Project default</option>
											<option value="full">Full text</option>
											<option value="fragmentary">Corrections only</option>
										</select>
									{/if}
								</td>
								<td class="@max-xl:col-span-full">
									<span class="line-clamp-2 font-greek"
										>{stripBreakMarkers(witness.content)}</span
									>
								</td>
								<td class="@max-xl:col-span-full">
									<div class="flex flex-wrap items-center gap-2">
										<button
											type="button"
											class="link text-left text-sm"
											title="Choose which version of this transcription to use"
											disabled={refreshInFlight || !witness.transcriptionId}
											onclick={() =>
												void openRefreshDialog(witness.witnessId)}
										>
											{formatWitnessSourceLabel(
												witness.source,
												witnessStatus?.sourceVersionLabel ?? null
											)}
										</button>
										{#if witnessStatus && witnessVersionStateLabel(witnessStatus.versionState)}
											<span
												class={`badge badge-sm whitespace-nowrap ${witnessVersionStateBadgeClass(witnessStatus.versionState)}`}
											>
												{witnessVersionStateLabel(
													witnessStatus.versionState
												)}
											</span>
										{/if}
										{#if canRefreshWitness(witnessStatus)}
											<button
												type="button"
												class="btn btn-xs btn-outline gap-1"
												disabled={refreshInFlight}
												onclick={() =>
													void openRefreshDialog(witness.witnessId)}
											>
												<ArrowsClockwise size={12} />
												Refresh
											</button>
										{/if}
									</div>
								</td>
								<td class="text-center @max-xl:col-start-3 @max-xl:row-start-1">
									<label class="inline-flex cursor-pointer items-center gap-2">
										<span class="@xl:hidden">Base</span>
										<input
											type="radio"
											name="baseText"
											aria-label={'Base text for ' + witness.siglum}
											class="radio radio-primary radio-sm"
											checked={witness.isBaseText}
											disabled={witness.isExcluded}
											onchange={() =>
												collationState.setBaseText(witness.witnessId)}
										/>
									</label>
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		{/if}

		{#if manualWitnesses.length > 0}
			<section aria-label="Manual witnesses">
				<h3 class="heading-panel mb-2">Manual witnesses</h3>
				{#if manualWitnessError}
					<p role="alert" class="alert alert-warning mb-2">{manualWitnessError}</p>
				{/if}
				<ul class="divide-y divide-base-300">
					{#each manualWitnesses as witness (witness.id)}
						{@const override = collationState.getManualWitnessOverride(witness.id)}
						<li class="flex items-center gap-3 py-2">
							<label class="flex min-w-0 flex-1 cursor-pointer items-center gap-3">
								<input
									type="checkbox"
									class="checkbox checkbox-sm"
									aria-label={`Include manual witness ${witness.siglum}`}
									checked={!override.isExcluded}
									onchange={event => {
										const input = event.currentTarget;
										updateManualWitness(witness.id, {
											isExcluded: !input.checked,
										});
										input.checked = !collationState.getManualWitnessOverride(
											witness.id
										).isExcluded;
									}}
								/>
								<span class="min-w-0 font-semibold break-all">{witness.siglum}</span
								>
							</label>
							<select
								class="select select-sm w-auto max-w-full"
								aria-label={`Treatment for manual witness ${witness.siglum}`}
								value={override.treatment}
								onchange={event => {
									const select = event.currentTarget;
									updateManualWitness(witness.id, {
										treatment: select.value as WitnessTreatment,
									});
									select.value = collationState.getManualWitnessOverride(
										witness.id
									).treatment;
								}}
							>
								<option value="inherit"
									>Project default ({witness.treatment})</option
								>
								<option value="full">Full</option>
								<option value="fragmentary">Fragmentary</option>
							</select>
						</li>
					{/each}
				</ul>
			</section>
		{/if}

		<div class="space-y-2">
			{@render section(
				'Transcriptions and correctors',
				isLoadingSetup
					? ''
					: `${selectedTranscriptionIds.length} of ${allTranscriptions.length} transcriptions`,
				transcriptionOptions,
				!isLoadingSetup && selectedTranscriptionIds.length === 0
			)}
			{@render section(
				'Same verse under another number',
				otherMembers ? `${otherMembers} added` : '',
				verseOptions,
				selectedMemberIdentifiers.length === 0
			)}
			{@render section('How texts are compared', '', comparisonOptions)}
		</div>
	</div>
</div>

{#snippet transcriptionOptions()}
	{#if collationState.projectId && !isLoadingSetup && allTranscriptions.length === 0}
		<a
			class="btn btn-primary"
			href={resolve(
				`/transcription/import?projectId=${encodeURIComponent(collationState.projectId)}`
			)}>Add transcriptions</a
		>
	{:else}
		<ProjectTranscriptionsEditor
			{allTranscriptions}
			{selectedTranscriptionIds}
			isLoading={isLoadingSetup}
			isSaving={isSavingTranscriptions}
			getTreatment={collationState.getProjectTranscriptionTreatment}
			isHandIncluded={collationState.isProjectTranscriptionHandIncluded}
			setTreatment={collationState.setProjectTranscriptionTreatment}
			setHandIncluded={collationState.setProjectTranscriptionHandIncluded}
			setAllTreatments={collationState.setAllProjectTranscriptionTreatments}
			onSelectionChange={selectSources}
		/>
	{/if}
{/snippet}

{#snippet comparisonOptions()}
	<p class="text-muted mb-3 text-sm">
		These apply to every collation in {collationState.projectName || 'the project'}. Changing
		them can rebuild this alignment and its readings.
	</p>
	<ProjectCollationSettingsEditor
		rules={collationState.rules}
		lowercase={collationState.lowercase}
		ignoreWordBreaks={collationState.ignoreWordBreaks}
		ignorePunctuation={collationState.ignorePunctuation}
		suppliedTextMode={collationState.suppliedTextMode}
		segmentation={collationState.segmentation}
		onAddRule={rule => {
			collationState.addRule(rule);
		}}
		onRemoveRule={collationState.removeRule}
		onToggleRule={collationState.toggleRule}
		onSetRuleType={collationState.setRuleType}
		onSetLowercase={collationState.setLowercase}
		onSetIgnoreWordBreaks={value => {
			if (hasAlignment && !window.confirm(REALIGN_WARNING)) return;
			void collationState.setIgnoreWordBreaks(value);
		}}
		onSetIgnorePunctuation={collationState.setIgnorePunctuation}
		onSetSuppliedTextMode={collationState.setSuppliedTextMode}
		onSetSegmentation={collationState.setSegmentation}
	/>
{/snippet}

{#snippet verseOptions()}
	<div class="space-y-4">
		<p class="text-muted text-sm">
			Some editions number the same verse differently. Add those numbers here so their
			witnesses join this collation.
		</p>
		<label class="block space-y-1.5">
			<span class="font-medium">Collation name</span>
			<input
				type="text"
				class="input w-full"
				placeholder="Name this passage"
				value={collationState.segment?.name ?? ''}
				disabled={!collationState.segment}
				required
				aria-describedby="segment-name-hint"
				oninput={event => collationState.setSegmentName(event.currentTarget.value)}
			/>
			<span id="segment-name-hint" class="text-muted block text-sm">
				Shown as the reference in output.
			</span>
		</label>
		{#if selectedMemberIdentifiers.length > 0}
			<ul class="flex flex-wrap gap-2" aria-label="Verse numbers in this collation">
				{#each selectedMemberIdentifiers as member (member)}
					<li class="flex items-center gap-1 rounded-field bg-base-200 pl-3">
						{member}
						<button
							type="button"
							class="btn btn-ghost btn-sm btn-square"
							aria-label={`Remove ${member}`}
							onclick={() => removeSegmentMember(member)}><X size={14} /></button
						>
					</li>
				{/each}
			</ul>
		{/if}
		{#if isLoadingSetup}
			<p role="status">Loading verses…</p>
		{:else if verses.length === 0}
			<p>These transcriptions have no verse numbers.</p>
		{:else}
			<label class="block space-y-1.5">
				<span class="font-medium">Find a verse</span>
				<input
					type="search"
					class="input w-full"
					placeholder="Book, chapter or verse"
					bind:value={verseFilter}
				/>
			</label>
			<div class="grid max-h-72 gap-1 overflow-y-auto sm:grid-cols-2">
				{#each filteredVerses as verse (verse.identifier)}
					{@const chosen = selectedMemberIdentifiers.includes(verse.identifier)}
					<button
						type="button"
						class={[
							'flex items-center justify-between gap-3 rounded-field border px-3 py-2 text-left',
							chosen
								? 'border-primary bg-primary/10'
								: 'border-base-300 hover:bg-base-200',
						]}
						aria-pressed={chosen}
						onclick={() => selectVerse(verse)}
					>
						{verse.identifier}
						<span class="text-muted text-sm"
							>{verse.count} witness{verse.count === 1 ? '' : 'es'}</span
						>
					</button>
				{:else}
					<p>No verses match.</p>
				{/each}
			</div>
		{/if}
		<button
			type="button"
			class="btn btn-ghost btn-sm gap-2"
			disabled={isLoadingSetup ||
				isRebuildingVerseIndex ||
				selectedTranscriptionIds.length === 0}
			onclick={rebuildCurrentProjectVerseIndex}
		>
			{#if isRebuildingVerseIndex}
				<span class="loading loading-spinner loading-xs"></span>
				Reading {rebuildProgress?.completed ?? 0} of {rebuildProgress?.total ?? 0}
			{:else}
				<ArrowsClockwise size={14} />
				Read verse numbers again
			{/if}
		</button>
	</div>
{/snippet}

{#if refreshWitnessId && refreshWitness}
	<SourceDialog label="Choose witness source" busy={refreshInFlight} close={closeRefreshDialog}>
		<div class="flex items-start justify-between gap-3">
			<div class="flex items-start gap-3">
				<div class="rounded-box bg-secondary/10 p-2 text-secondary">
					<ArrowsClockwise size={20} />
				</div>
				<div>
					<h2 class="heading-section">Choose witness source</h2>
					<p class="text-xs text-muted">
						{refreshWitness.siglum} · now {formatWitnessSourceLabel(
							refreshWitness.source,
							witnessStatusFor(refreshWitness.witnessId)?.sourceVersionLabel ?? null
						)}
					</p>
				</div>
			</div>
			<button
				type="button"
				class="btn btn-sm btn-circle btn-ghost"
				aria-label="Close source dialog"
				disabled={refreshInFlight}
				onclick={closeRefreshDialog}
			>
				<X size={16} />
			</button>
		</div>

		<div class="mt-4 space-y-3 text-sm">
			<p class="text-base-content/80">
				Replaces the witness text with a version of the transcription.
			</p>
			{#if refreshOptions}
				<SourceVersionPicker
					currentEditedAt={refreshOptions.currentEditedAt}
					versions={refreshOptions.versions}
					bind:value={selectedRefreshVersionId}
					disabled={refreshInFlight}
				/>
			{:else if !refreshError}
				<div class="flex items-center gap-2 text-xs text-muted">
					<span class="loading loading-spinner loading-xs"></span>
					Loading versions...
				</div>
			{/if}
			<div
				class="flex items-start gap-2 rounded-box border border-warning/40 bg-warning/10 p-3 text-xs text-base-content/80"
			>
				<Warning size={16} class="mt-0.5 shrink-0 text-warning" />
				<span>
					Rebuilds alignment and readings. Clears classified readings and stemma.
				</span>
			</div>
			{#if refreshError}
				<p class="text-sm text-error" role="alert">{refreshError}</p>
			{/if}
		</div>

		<div class="mt-5 flex items-center justify-end gap-2">
			<button
				type="button"
				class="btn btn-sm btn-ghost"
				disabled={refreshInFlight}
				onclick={closeRefreshDialog}
			>
				Cancel
			</button>
			<form onsubmit={handleRefreshWitness}>
				<button
					type="submit"
					class="btn btn-sm btn-secondary gap-1"
					disabled={refreshInFlight || !refreshOptions}
				>
					{#if refreshInFlight}
						<span class="loading loading-spinner loading-xs"></span>
						Refreshing...
					{:else}
						<ArrowsClockwise size={14} />
						Use this source
					{/if}
				</button>
			</form>
		</div>
	</SourceDialog>
{/if}
