<script lang="ts">
	import { syncService } from '$lib/backup/sync-service.svelte';
	import { recordLastUsedLocation } from '$lib/shell/last-used-location';
	import ProjectDestination from '$lib/project/components/ProjectDestination.svelte';

	interface Props {
		projects: { id: string; name: string }[];
		destinationId: string;
		onclose: () => void;
	}

	let { projects, destinationId = $bindable(), onclose }: Props = $props();

	let dialog = $state<HTMLDialogElement>();
	let selected = $state.raw(new Set<string>());
	let approved = $state(false);
	let failures = $state.raw<{ name: string; message: string }[]>([]);
	let isMoving = $state(false);

	const destination = $derived(
		syncService.destinations.find(location => location.id === destinationId)
	);
	const checked = $derived(projects.filter(project => selected.has(project.id)));

	function toggle(projectId: string, include: boolean) {
		const next = new Set(selected);
		if (include) next.add(projectId);
		else next.delete(projectId);
		selected = next;
	}

	async function move(event: SubmitEvent) {
		event.preventDefault();
		if (
			!destination ||
			destination.issue ||
			isMoving ||
			!checked.length ||
			(destination.kind === 'team' && !approved)
		)
			return;
		const locationId = destination.id;
		isMoving = true;
		const nextFailures: { name: string; message: string }[] = [];
		let moved = 0;
		for (const project of checked) {
			try {
				await syncService.moveProject(project.id, locationId);
				moved += 1;
			} catch (cause) {
				nextFailures.push({
					name: project.name,
					message: cause instanceof Error ? cause.message : 'Could not start syncing.',
				});
			}
		}
		if (moved > 0) recordLastUsedLocation(locationId);
		failures = nextFailures;
		isMoving = false;
		if (nextFailures.length === 0) dialog?.close();
	}
</script>

<dialog
	bind:this={dialog}
	{@attach node => node.showModal()}
	class="modal modal-bottom sm:modal-middle"
	aria-label="Sync projects"
	{onclose}
	oncancel={event => isMoving && event.preventDefault()}
>
	<form class="modal-box w-full space-y-3 sm:max-w-md" onsubmit={move}>
		<h2 class="font-serif text-lg font-bold">Sync projects</h2>
		<p class="text-sm text-base-content/70">
			Select projects to sync with this folder. Your browser keeps a working copy. Edits and
			deletions sync both ways.
		</p>
		<ul class="max-h-64 space-y-2 overflow-y-auto">
			{#each projects as project (project.id)}
				<li>
					<label class="flex cursor-pointer items-center gap-3 text-sm">
						<input
							type="checkbox"
							class="checkbox checkbox-sm"
							checked={selected.has(project.id)}
							disabled={isMoving}
							onchange={event => toggle(project.id, event.currentTarget.checked)}
						/>
						{project.name}
					</label>
				</li>
			{/each}
		</ul>
		<ProjectDestination
			move
			label="Sync folder"
			bind:value={destinationId}
			bind:approved
			disabled={isMoving}
		/>
		{#if failures.length > 0}
			<ul class="space-y-1 text-sm text-error" role="alert">
				{#each failures as failure, index (index)}
					<li><span class="font-medium">{failure.name}</span>: {failure.message}</li>
				{/each}
			</ul>
		{/if}
		<div class="modal-action mt-2">
			<button
				type="button"
				class="btn btn-sm btn-ghost"
				disabled={isMoving}
				onclick={() => dialog?.close()}
			>
				Not now
			</button>
			<button
				type="submit"
				class="btn btn-sm btn-primary"
				disabled={isMoving ||
					checked.length === 0 ||
					!destination ||
					!!destination.issue ||
					(destination.kind === 'team' && !approved)}
			>
				{#if isMoving}<span class="loading loading-spinner loading-xs"></span>{/if}
				Start syncing
			</button>
		</div>
	</form>
</dialog>
