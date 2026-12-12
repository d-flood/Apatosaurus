<script lang="ts">
	import type { MetadataConflict, MetadataResolution } from '$lib/backup/project-metadata-sync';
	import { syncService } from '$lib/backup/sync-service.svelte';

	let {
		projectId,
		conflict,
		disabled,
	}: {
		projectId: string;
		conflict: MetadataConflict;
		disabled: boolean;
	} = $props();

	const labels = {
		name: 'Name',
		description: 'Description',
		charter: 'Charter',
		collation_settings: 'Collation settings',
	};
	const sides = ['local', 'remote'] as const;
	let choices = $state<MetadataResolution['choices']>({});
	let saving = $state(false);
	let error = $state('');
	const complete = $derived(
		conflict.fields.every(field => field.automatic || choices[field.key])
	);

	async function apply() {
		if (saving || disabled || !complete) return;
		saving = true;
		error = '';
		try {
			await syncService.resolveProjectSettings(projectId, {
				token: conflict.token,
				choices: { ...choices },
			});
		} catch (cause) {
			error =
				cause instanceof Error ? cause.message : 'Could not apply settings. Retry sync.';
		} finally {
			saving = false;
		}
	}
</script>

<section class="mt-4 min-w-0 space-y-3 text-sm" aria-label="Compare project settings">
	<div>
		<h3 class="font-semibold">Compare project settings</h3>
		<p>
			Choose which values to keep on this device and in the shared folder. Changes made on
			just one side are included automatically.
		</p>
	</div>
	{#each conflict.fields as field (field.key)}
		<fieldset class="min-w-0" disabled={saving}>
			<legend class="mb-1 font-medium">{labels[field.key]}</legend>
			<div class="grid min-w-0 gap-2 sm:grid-cols-2">
				{#each sides as side}
					{@const selected = (field.automatic ?? choices[field.key]) === side}
					{@const local = side === 'local'}
					<label
						class={`block min-w-0 rounded-box border p-3 ${selected ? 'border-primary bg-primary/5' : 'border-base-300'} ${field.automatic ? '' : 'cursor-pointer'}`}
					>
						<span class="flex flex-wrap items-center gap-2 font-medium">
							{#if !field.automatic}
								<input
									type="radio"
									class="radio radio-sm radio-primary"
									name={`${projectId}-${field.key}`}
									aria-label={`${labels[field.key]} from ${local ? 'this device' : 'the shared folder'}`}
									checked={selected}
									onchange={() => (choices[field.key] = side)}
								/>
							{/if}
							{local ? 'This device' : 'Shared folder'}
							{#if field.automatic && selected}<span
									class="badge badge-sm badge-outline">Included</span
								>{/if}
						</span>
						<span
							class="mt-2 block max-h-52 overflow-auto whitespace-pre-wrap [overflow-wrap:anywhere]"
							>{field[side] || '(empty)'}</span
						>
					</label>
				{/each}
			</div>
		</fieldset>
	{/each}
	{#if error}<p class="text-error" role="alert">{error}</p>{/if}
	<button
		type="button"
		class="btn btn-primary btn-sm"
		disabled={saving || disabled || !complete}
		onclick={apply}
	>
		{saving ? 'Applying choices…' : 'Apply choices and sync'}
	</button>
</section>
