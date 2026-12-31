<script lang="ts">
	import FolderOpen from 'phosphor-svelte/lib/FolderOpen';
	import { onMount } from 'svelte';

	import { isCloudProviderError } from '$lib/backup/providers/provider';
	import { beginSignIn } from '$lib/backup/storage-account-auth';
	import { listDropboxFolder, type DropboxFolder } from '$lib/iiif/dropbox-images';
	import type { CloudImage } from '$lib/iiif/types';
	import type { StorageAccount } from '$lib/storage/project-locations';

	let {
		account,
		onPick,
		onCancel,
	}: {
		account: StorageAccount;
		onPick: (images: CloudImage[]) => void;
		onCancel: () => void;
	} = $props();

	let path = $state('');
	let folder = $state.raw<DropboxFolder | null>(null);
	let selected = $state<string[]>([]);
	let error = $state('');
	let reconnect = $state(false);
	const controller = new AbortController();
	const images = $derived(folder?.images ?? []);
	const all = $derived(images.length > 0 && selected.length === images.length);

	onMount(() => {
		void browse('');
		return () => controller.abort();
	});

	async function browse(next: string) {
		path = next;
		folder = null;
		selected = [];
		error = '';
		reconnect = false;
		try {
			folder = await listDropboxFolder(account, path, controller.signal);
		} catch (cause) {
			reconnect = isCloudProviderError(cause, 'reauthorization-required');
			error = reconnect
				? 'Your Dropbox session has expired.'
				: isCloudProviderError(cause, 'rate-limited')
					? 'Dropbox is busy. Try again in a minute.'
					: 'Could not open this Dropbox folder. Check your connection and folder access.';
		}
	}

	function review() {
		const ids = new Set(selected);
		onPick(images.filter(image => ids.has(image.id)));
	}
</script>

<div class="space-y-3">
	<div class="flex items-center gap-2">
		{#if path}
			<button
				type="button"
				class="btn btn-sm btn-ghost"
				disabled={!folder && !error}
				onclick={() => browse(path.slice(0, path.lastIndexOf('/')))}>Up</button
			>
		{/if}
		<h3 class="break-all font-medium">Dropbox{path}</h3>
	</div>
	{#if error}
		<div class="alert alert-error text-sm" role="alert">
			{error}
			{#if reconnect}
				<button type="button" class="btn btn-sm" onclick={() => beginSignIn('dropbox')}
					>Reconnect Dropbox</button
				>
			{:else}
				<button type="button" class="btn btn-sm" onclick={() => browse(path)}>Retry</button>
			{/if}
		</div>
	{:else if !folder}
		<p class="text-muted text-sm" role="status">Opening Dropbox folder…</p>
	{:else}
		{#if images.length}
			<label class="flex items-center gap-2 text-sm">
				<input
					type="checkbox"
					class="checkbox checkbox-sm"
					checked={all}
					indeterminate={!all && selected.length > 0}
					onchange={() => (selected = all ? [] : images.map(image => image.id))}
				/>
				Select all images in this folder ({images.length})
			</label>
		{:else}
			<p class="text-muted text-sm">No JPEG or PNG images in this folder.</p>
		{/if}
		{#if folder.folders.length || images.length}
			<div class="max-h-60 overflow-y-auto rounded-box border border-base-300 text-sm">
				{#each folder.folders as child (child.path)}
					<button
						type="button"
						class="flex w-full items-center gap-2 p-2 text-left break-all hover:bg-base-200"
						onclick={() => browse(child.path)}
					>
						<FolderOpen size={18} class="shrink-0" aria-hidden="true" />{child.name}
					</button>
				{/each}
				{#each images as image (image.id)}
					<label
						class="flex cursor-pointer items-center gap-2 p-2 break-all hover:bg-base-200"
					>
						<input
							class="checkbox checkbox-sm"
							type="checkbox"
							value={image.id}
							bind:group={selected}
						/>
						{image.name}
					</label>
				{/each}
			</div>
		{/if}
	{/if}
	<div class="flex justify-end gap-2">
		<button type="button" class="btn btn-ghost" onclick={onCancel}>Cancel</button>
		<button type="button" class="btn btn-primary" disabled={!selected.length} onclick={review}
			>Review order{selected.length ? ' (' + selected.length + ')' : ''}</button
		>
	</div>
</div>
