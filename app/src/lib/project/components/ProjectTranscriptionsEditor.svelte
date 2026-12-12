<script lang="ts">
	import type { ProjectTranscriptionOption } from '$lib/project/projects';
	import type { WitnessTreatment } from '$lib/collation/collation-types';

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
	} = $props<{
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
	}>();

	function normalizeWitnessTreatment(treatment: WitnessTreatment): 'full' | 'fragmentary' {
		return treatment === 'full' ? 'full' : 'fragmentary';
	}

	function getHandKindLabel(kind: ProjectTranscriptionOption['hands'][number]['kind']): string {
		return kind === 'corrector' ? 'Corrector' : 'Base';
	}

	let selected = $derived(new Set(selectedTranscriptionIds));
	let allSelected = $derived(
		allTranscriptions.length > 0 && selected.size === allTranscriptions.length
	);

	let allSelectedWitnessesFull = $derived(
		selectedTranscriptionIds.length > 0 &&
			selectedTranscriptionIds.every(
				(transcriptionId: string) =>
					normalizeWitnessTreatment(getTreatment(transcriptionId)) === 'full'
			)
	);
</script>

<div class="rounded-box border border-base-300/50 bg-base-100 p-4 shadow-md">
	<div class="mb-3 flex items-center justify-between gap-3">
		<div>
			<h2 class="font-serif text-lg font-semibold">Project Transcriptions</h2>
			<p class="text-xs text-muted">
				{onSelectionChange
					? 'Choose sources for this collation. Clearing a box keeps the transcription and its history.'
					: 'Set corrector treatment and included hands for the entire project.'}
			</p>
		</div>
		{#if isSaving}
			<span class="loading loading-spinner loading-xs"></span>
		{/if}
	</div>

	<div
		class="mb-3 flex items-center justify-between gap-4 rounded-box border border-base-300/50 bg-base-200/40 px-3 py-2.5"
	>
		<div>
			<div class="text-sm font-medium">Corrector treatment</div>
			<div class="sr-only">Applies to corrector hands in all selected transcriptions.</div>
		</div>
		<label class="flex items-center gap-3">
			<span
				class={`text-xs ${!allSelectedWitnessesFull ? 'font-semibold text-base-content/85' : 'text-muted'}`}
			>
				Fragmentary
			</span>
			<input
				type="checkbox"
				class="toggle toggle-sm toggle-primary"
				checked={allSelectedWitnessesFull}
				disabled={selectedTranscriptionIds.length === 0}
				onchange={event =>
					setAllTreatments(
						selectedTranscriptionIds,
						(event.currentTarget as HTMLInputElement).checked ? 'full' : 'fragmentary'
					)}
			/>
			<span
				class={`text-xs ${allSelectedWitnessesFull ? 'font-semibold text-base-content/85' : 'text-muted'}`}
			>
				Full
			</span>
		</label>
	</div>

	{#if isLoading}
		<div class="flex items-center gap-2 rounded-box bg-base-200/70 p-4 text-sm text-muted">
			<span class="loading loading-spinner loading-sm"></span>
			Loading transcription settings...
		</div>
	{:else if allTranscriptions.length === 0}
		<div class="rounded-box border border-dashed border-base-300/80 p-4 text-sm text-muted">
			No transcriptions available yet.
		</div>
	{:else}
		{#if onSelectionChange}<label class="mb-2 flex items-center gap-2 px-1">
				<input
					type="checkbox"
					class="checkbox checkbox-sm"
					checked={allSelected}
					disabled={isSaving || allTranscriptions.length === 0}
					onchange={event =>
						onSelectionChange?.(
							event.currentTarget.checked
								? allTranscriptions.map((t: ProjectTranscriptionOption) => t.id)
								: []
						)}
					indeterminate={!allSelected && selected.size > 0}
				/>
				<span class="text-xs text-muted">
					Select all ({allTranscriptions.length})
				</span>
			</label>{/if}
		<div class="max-h-[24rem] space-y-1 overflow-y-auto pr-1">
			{#each allTranscriptions as transcription (transcription.id)}
				<div
					class="rounded-box border border-base-300/50 bg-base-100 px-3 py-2 transition-colors hover:border-info/40"
				>
					<div class="flex items-start gap-3">
						<div class="flex min-w-0 flex-1 items-start gap-3">
							{#if onSelectionChange}
								<input
									type="checkbox"
									class="checkbox checkbox-sm"
									checked={selected.has(transcription.id)}
									disabled={isSaving}
									aria-label={[transcription.displayLabel, transcription.title]
										.filter(Boolean)
										.join(' ')}
									onchange={() =>
										onSelectionChange?.(
											selected.has(transcription.id)
												? selectedTranscriptionIds.filter(
														(id: string) => id !== transcription.id
													)
												: [...selectedTranscriptionIds, transcription.id]
										)}
								/>{/if}
							<div class="min-w-0 flex-1">
								<div class="font-mono text-sm font-bold">
									{transcription.displayLabel}
								</div>
								{#if transcription.title}
									<div class="text-xs text-muted">
										{transcription.title}
									</div>
								{/if}
								{#if transcription.description}
									<div class="line-clamp-1 text-xs text-muted">
										{transcription.description}
									</div>
								{/if}
							</div>
						</div>
						<div
							class="ml-auto flex items-center gap-1.5 self-center pl-2"
							data-treatment-control
						>
							<span
								class={`text-[11px] ${normalizeWitnessTreatment(getTreatment(transcription.id)) !== 'full' ? 'font-semibold text-base-content/85' : 'text-muted'}`}
							>
								Frag.
							</span>
							<input
								type="checkbox"
								class="toggle toggle-xs toggle-primary"
								aria-label={'Full treatment for ' + transcription.displayLabel}
								checked={normalizeWitnessTreatment(
									getTreatment(transcription.id)
								) === 'full'}
								disabled={!selected.has(transcription.id)}
								onchange={event =>
									setTreatment(
										transcription.id,
										(event.currentTarget as HTMLInputElement).checked
											? 'full'
											: 'fragmentary'
									)}
							/>
							<span
								class={`text-[11px] ${normalizeWitnessTreatment(getTreatment(transcription.id)) === 'full' ? 'font-semibold text-base-content/85' : 'text-muted'}`}
							>
								Full
							</span>
						</div>
					</div>

					{#if transcription.hands.length > 1}
						<div
							class="mt-2 ml-7 space-y-1.5 border-t border-base-300/40 pt-2"
							data-hand-control
						>
							<div class="text-[11px] font-medium uppercase tracking-wide text-muted">
								Included hands
							</div>
							{#each transcription.hands as hand (hand.id)}
								<label
									class="flex items-center justify-between gap-3 rounded-box bg-base-200/35 px-2 py-1.5"
								>
									<div class="min-w-0">
										<div
											class="flex items-center gap-2 text-xs font-medium text-base-content/80"
										>
											<span class="truncate">{hand.label}</span>
											<span class="badge badge-ghost badge-xs"
												>{getHandKindLabel(hand.kind)}</span
											>
											{#if hand.isBaseHand}
												<span class="badge badge-primary badge-xs"
													>Default</span
												>
											{/if}
										</div>
									</div>
									<input
										type="checkbox"
										class="checkbox checkbox-xs"
										checked={isHandIncluded(transcription.id, hand.id)}
										disabled={!selected.has(transcription.id) || isSaving}
										onchange={event =>
											setHandIncluded(
												transcription.id,
												hand.id,
												(event.currentTarget as HTMLInputElement).checked
											)}
									/>
								</label>
							{/each}
						</div>
					{/if}
				</div>
			{/each}
		</div>
	{/if}
</div>
