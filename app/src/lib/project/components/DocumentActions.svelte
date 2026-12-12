<script lang="ts">
	import { resolve } from '$app/paths';
	import type { ProjectRecord } from '$lib/db/repositories/projects';
	let {
		project,
		id,
		title,
		kind,
		conflict,
		deleting,
		remove,
	}: {
		project: ProjectRecord;
		id: string;
		title: string;
		kind: 'collation' | 'transcription';
		conflict: boolean;
		deleting: boolean;
		remove: () => Promise<void>;
	} = $props();

	function confirmDelete() {
		if (
			confirm(
				'Delete “' +
					title +
					'” and its version history from “' +
					project.name +
					'”? This cannot be undone. If this project syncs, the deletion will also reach other devices and collaborators.'
			)
		)
			void remove();
	}
</script>

<div
	class="flex shrink-0 flex-wrap items-center justify-end gap-1 whitespace-nowrap max-sm:max-w-32"
>
	{#if conflict}
		<span class="badge badge-sm badge-warning">Conflict copy</span>
		<a
			href={resolve('/projects/[id]/conflicts/[copyId]', { id: project.id, copyId: id })}
			class="btn btn-ghost btn-sm">Reconcile</a
		>
	{:else}
		<a
			href={kind === 'collation'
				? resolve('/collation/[id]', { id })
				: resolve('/transcription/[id]', { id })}
			class="btn btn-ghost btn-sm">Open</a
		>
	{/if}
	<details class="dropdown dropdown-end">
		<summary
			class="btn btn-ghost btn-sm btn-circle list-none text-lg"
			aria-label={'More actions for ' + title}>...</summary
		>
		<div class="dropdown-content z-20 mt-1 w-36 rounded-box bg-base-100 p-2 shadow-lg">
			<button
				type="button"
				class="btn btn-ghost btn-sm w-full justify-start text-error"
				disabled={deleting}
				onclick={confirmDelete}>{deleting ? 'Deleting...' : 'Delete'}</button
			>
		</div>
	</details>
</div>
