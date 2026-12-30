<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { COLLATION_PHASES, type CollationPhase } from '$lib/collation/collation-types';
	import { collationState } from '$lib/collation/collation-state.svelte';
	import ErrorScreen from '$lib/shell/components/ErrorScreen.svelte';
	import OfflineNotice from '$lib/shell/components/OfflineNotice.svelte';
	import EditingNotice from '$lib/shell/components/EditingNotice.svelte';
	import { trackEditingPresence } from '$lib/backup/editing-presence-tracker';
	import { untrack } from 'svelte';

	let { children, params } = $props();
	let error = $state<string | null>(null);
	let missing = $state(false);
	let isBootstrapping = $state(true);

	function parsePreferredPhase(value: string | undefined): CollationPhase | undefined {
		if (value === 'regularization') return 'alignment';
		return value && COLLATION_PHASES.includes(value as CollationPhase)
			? (value as CollationPhase)
			: undefined;
	}

	$effect(() => {
		const id = params.id;
		const preferredPhase = untrack(() => parsePreferredPhase(page.params.phase));
		let cancelled = false;
		let stopPresence: (() => void) | null = null;

		void untrack(async () => {
			error = null;
			missing = false;
			try {
				const loaded = await collationState.loadCollationById(id, { preferredPhase });
				if (cancelled) return;
				missing = !loaded;
			} catch (err) {
				if (cancelled) return;
				error = err instanceof Error ? err.message : 'Failed to load collation.';
			} finally {
				if (!cancelled) isBootstrapping = false;
			}
			if (cancelled || error || missing) return;
			const { projectId, collationId } = collationState;
			if (!projectId || !collationId) return;
			const presence = trackEditingPresence(projectId, collationId);
			const stopEdits = collationState.onEdit(presence.noteEdit);
			stopPresence = () => {
				stopEdits();
				presence.close();
			};
		});

		return () => {
			cancelled = true;
			stopPresence?.();
		};
	});
</script>

{#if isBootstrapping || (!collationState.collationId && collationState.isLoading)}
	<div class="flex items-center justify-center h-[50vh]">
		<div class="flex items-center gap-3">
			<span class="loading loading-spinner loading-lg"></span>
			<span class="text-lg text-muted">Loading collation...</span>
		</div>
	</div>
{:else if missing}
	<ErrorScreen
		title="Collation not found"
		message="It may have been deleted, or it isn't on this device."
	>
		{#snippet actions()}
			<a href={resolve('/collation')} class="btn btn-primary">Back to collations</a>
		{/snippet}
	</ErrorScreen>
{:else if error}
	<ErrorScreen title="This collation didn't load" detail={error} />
{:else}
	<div class="px-4">
		<OfflineNotice />
		{#if collationState.projectId && collationState.collationId}
			{#key collationState.collationId}
				<EditingNotice
					projectId={collationState.projectId}
					documentId={collationState.collationId}
				/>
			{/key}
		{/if}
	</div>
	{@render children()}
{/if}
