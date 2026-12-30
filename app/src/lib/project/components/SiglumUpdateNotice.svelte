<script lang="ts">
	import { onMount } from 'svelte';

	import { applySiglumUpdates, listSiglumUpdates } from '$lib/db/client';
	import type { SiglumUpdate } from '$lib/db/repositories/siglum-updates';
	import SourceDialog from '$lib/shell/components/SourceDialog.svelte';

	let { projectId }: { projectId: string } = $props();

	const dismissedKey = $derived(`siglumUpdateDismissed:${projectId}`);
	let updates = $state.raw<SiglumUpdate[]>([]);
	let selectedIds = $state.raw<string[]>([]);
	let reviewing = $state(false);
	let saving = $state(false);
	let error = $state('');

	const available = $derived(updates.filter(update => !update.conflict));

	onMount(async () => {
		if (localStorage.getItem(dismissedKey)) return;
		try {
			updates = await listSiglumUpdates(projectId);
			selectedIds = available.map(update => update.transcriptionId);
		} catch (cause) {
			console.error('[siglum-updates] listing failed', cause);
		}
	});

	function dismiss() {
		localStorage.setItem(dismissedKey, '1');
		updates = [];
		reviewing = false;
	}

	async function apply() {
		saving = true;
		error = '';
		try {
			await applySiglumUpdates(projectId, selectedIds);
			dismiss();
		} catch (cause) {
			error = cause instanceof Error ? cause.message : 'Could not update the sigla.';
		} finally {
			saving = false;
		}
	}
</script>

{#if updates.length}
	<div
		class="mb-4 flex flex-wrap items-center gap-3 rounded-box border border-info/40 bg-info/10 p-3 text-sm"
	>
		<p class="min-w-0 flex-1 basis-64">
			{updates.length === 1 ? 'One witness is' : `${updates.length} witnesses are`} named by shelfmark
			or INTF document number. You can switch to GA numbers.
		</p>
		<div class="flex gap-2">
			<button type="button" class="btn btn-sm btn-info" onclick={() => (reviewing = true)}>
				Review names
			</button>
			<button type="button" class="btn btn-sm btn-ghost" onclick={dismiss}>Keep as is</button>
		</div>
	</div>
{/if}

{#if reviewing}
	<SourceDialog
		label="Switch to GA numbers"
		busy={saving}
		close={() => {
			if (!saving) reviewing = false;
		}}
	>
		<h2 class="heading-panel">Switch to GA numbers</h2>
		<p class="mt-1 text-sm">
			Saved collations are renamed too. Texts, alignments and decisions stay the same, and
			each shelfmark stays in its transcription's file.
		</p>
		<ul class="mt-4 max-h-80 divide-y divide-base-300 overflow-y-auto">
			{#each updates as update (update.transcriptionId)}
				<li>
					<label class="flex items-start gap-3 py-2">
						<input
							type="checkbox"
							class="checkbox checkbox-sm mt-0.5"
							value={update.transcriptionId}
							bind:group={selectedIds}
							disabled={saving || update.conflict}
						/>
						<span class="min-w-0 text-sm wrap-anywhere">
							<span>{update.current} → <strong>{update.proposed}</strong></span>
							<span class="block text-muted">{update.title}</span>
							{#if update.conflict}
								<span class="block text-error">
									A hand-entered witness in this project is already called {update.proposed}.
								</span>
							{/if}
						</span>
					</label>
				</li>
			{/each}
		</ul>
		{#if error}<p class="mt-3 text-sm text-error" role="alert">{error}</p>{/if}
		<div class="mt-5 flex flex-wrap justify-end gap-2">
			<button
				type="button"
				class="btn btn-sm btn-ghost"
				disabled={saving}
				onclick={() => (reviewing = false)}
			>
				Cancel
			</button>
			<button
				type="button"
				class="btn btn-sm btn-primary"
				disabled={saving || !selectedIds.length}
				onclick={apply}
			>
				{saving ? 'Updating…' : `Update ${selectedIds.length} of ${updates.length}`}
			</button>
		</div>
	</SourceDialog>
{/if}
