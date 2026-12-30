<script lang="ts">
	import type { ProjectTranscriptionOption } from '$lib/project/projects';
	import type { WitnessTreatment } from '$lib/collation/collation-types';

	interface Props {
		allTranscriptions: ProjectTranscriptionOption[];
		selectedTranscriptionIds: string[];
		isLoading?: boolean;
		isSaving?: boolean;
		getTreatment: (transcriptionId: string) => WitnessTreatment;
		isHandIncluded: (transcriptionId: string, handId: string) => boolean;
		setTreatment: (transcriptionId: string, treatment: WitnessTreatment) => void;
		setHandIncluded: (
			transcriptionId: string,
			handId: string,
			included: boolean
		) => Promise<void> | void;
		setAllTreatments: (transcriptionIds: string[], treatment: WitnessTreatment) => void;
		onSelectionChange?: (ids: string[]) => Promise<void> | void;
	}

	let {
		allTranscriptions,
		selectedTranscriptionIds,
		isLoading = false,
		isSaving = false,
		getTreatment,
		isHandIncluded,
		setTreatment,
		setHandIncluded,
		setAllTreatments,
		onSelectionChange,
	}: Props = $props();

	const selected = $derived(new Set(selectedTranscriptionIds));
	const allSelected = $derived(
		allTranscriptions.length > 0 && selected.size === allTranscriptions.length
	);
	const withCorrectors = $derived(
		allTranscriptions.filter(transcription => transcription.hands.length > 1)
	);
	const listed = $derived(onSelectionChange ? allTranscriptions : withCorrectors);
	const sharedTreatment = $derived.by(() => {
		const treatments = new Set(selectedTranscriptionIds.map(correctorTreatment));
		return treatments.size === 1 ? [...treatments][0] : '';
	});

	function correctorTreatment(transcriptionId: string): 'full' | 'fragmentary' {
		return getTreatment(transcriptionId) === 'full' ? 'full' : 'fragmentary';
	}

	function toggle(id: string) {
		void onSelectionChange?.(
			selected.has(id)
				? selectedTranscriptionIds.filter(candidate => candidate !== id)
				: [...selectedTranscriptionIds, id]
		);
	}
</script>

{#if isLoading}
	<p class="flex items-center gap-2" role="status">
		<span class="loading loading-spinner loading-sm"></span>
		Loading transcriptions…
	</p>
{:else if allTranscriptions.length === 0}
	<p>No transcriptions yet.</p>
{:else}
	<label class="flex flex-wrap items-center justify-between gap-3">
		<span>
			<span class="block font-medium">Text used for correctors</span>
			<span class="text-muted block text-sm">
				“Corrections only” leaves a corrector out wherever they changed nothing.
			</span>
		</span>
		<select
			class="select w-48"
			value={sharedTreatment}
			disabled={isSaving || selectedTranscriptionIds.length === 0}
			onchange={event =>
				setAllTreatments(
					selectedTranscriptionIds,
					event.currentTarget.value as WitnessTreatment
				)}
		>
			{#if !sharedTreatment}<option value="" disabled>Varies</option>{/if}
			<option value="fragmentary">Corrections only</option>
			<option value="full">Full text</option>
		</select>
	</label>

	{#if onSelectionChange}
		<label class="mt-4 flex cursor-pointer items-center gap-3 py-1">
			<input
				type="checkbox"
				class="checkbox checkbox-sm"
				checked={allSelected}
				disabled={isSaving}
				indeterminate={!allSelected && selected.size > 0}
				onchange={event =>
					onSelectionChange(
						event.currentTarget.checked
							? allTranscriptions.map(transcription => transcription.id)
							: []
					)}
			/>
			Select all {allTranscriptions.length}
		</label>
	{/if}
	{#if listed.length}
		<ul class="mt-2 max-h-96 divide-y divide-base-300 overflow-y-auto">
			{#each listed as transcription (transcription.id)}
				<li class="py-2">
					<div class="flex flex-wrap items-center gap-3">
						{#if onSelectionChange}
							<input
								type="checkbox"
								class="checkbox checkbox-sm"
								checked={selected.has(transcription.id)}
								disabled={isSaving}
								aria-label={[transcription.displayLabel, transcription.title]
									.filter(Boolean)
									.join(' ')}
								onchange={() => toggle(transcription.id)}
							/>
						{/if}
						<div class="min-w-0 flex-1">
							<span class="font-semibold">{transcription.displayLabel}</span>
							{#if transcription.title && transcription.title !== transcription.displayLabel}
								<span class="text-muted">{transcription.title}</span>
							{/if}
						</div>
						{#if transcription.hands.length > 1}
							<select
								class="select select-sm w-44"
								aria-label={'Text used for correctors of ' +
									transcription.displayLabel}
								value={correctorTreatment(transcription.id)}
								disabled={!selected.has(transcription.id)}
								onchange={event =>
									setTreatment(
										transcription.id,
										event.currentTarget.value as WitnessTreatment
									)}
							>
								<option value="fragmentary">Corrections only</option>
								<option value="full">Full text</option>
							</select>
						{/if}
					</div>
					{#if transcription.hands.length > 1}
						<fieldset
							class="mt-2 flex flex-wrap gap-x-5 gap-y-1"
							class:ml-8={onSelectionChange}
						>
							<legend class="sr-only"
								>Hands to collate in {transcription.displayLabel}</legend
							>
							{#each transcription.hands as hand (hand.id)}
								<label class="flex cursor-pointer items-center gap-2 py-1 text-sm">
									<input
										type="checkbox"
										class="checkbox checkbox-xs"
										checked={isHandIncluded(transcription.id, hand.id)}
										disabled={!selected.has(transcription.id) || isSaving}
										onchange={event =>
											setHandIncluded(
												transcription.id,
												hand.id,
												event.currentTarget.checked
											)}
									/>
									{hand.label}
								</label>
							{/each}
						</fieldset>
					{/if}
				</li>
			{/each}
		</ul>
	{:else}
		<p class="text-muted mt-4 text-sm">None of these transcriptions have correctors.</p>
	{/if}
{/if}
