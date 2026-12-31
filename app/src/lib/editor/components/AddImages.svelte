<script lang="ts">
	import Image from 'phosphor-svelte/lib/Image';

	import {
		drivePickerConfigured,
		pickDriveImages,
		type PickedImage,
	} from '$lib/backup/google-picker';
	import { beginSignIn } from '$lib/backup/storage-account-auth';
	import { syncService } from '$lib/backup/sync-service.svelte';
	import { driveImageSource } from '$lib/iiif/drive-images';
	import { loadImageSource } from '$lib/iiif/image-sources';
	import type { ImageSourceInput } from '$lib/iiif/types';

	let {
		gaNumber,
		cancelLabel,
		onAdd,
		onCancel,
	}: {
		gaNumber: string | null;
		cancelLabel: string;
		onAdd: (source: ImageSourceInput) => Promise<void>;
		onCancel?: () => void;
	} = $props();

	let text = $state('');
	let busy = $state(false);
	let failure = $state('');

	const accounts = $derived(
		syncService.storage.accounts.filter(
			account => account.signedIn && account.provider === 'google'
		)
	);
	let selected = $state('');
	const accountId = $derived(
		accounts.find(account => account.id === selected)?.id ?? accounts[0]?.id
	);
	let files = $state.raw<PickedImage[]>([]);
	let reversed = $state(false);
	const ordered = $derived(reversed ? files.toReversed() : files);

	function add(source: string) {
		if (source.trim()) return attempt(async () => onAdd(await loadImageSource(source)));
	}

	function chooseDrive() {
		if (!accountId) return beginSignIn('google');
		const id = accountId;
		return attempt(async () => {
			files = await pickDriveImages(id);
			reversed = false;
		});
	}

	async function attempt(run: () => Promise<void>) {
		if (busy) return;
		busy = true;
		failure = '';
		try {
			await run();
		} catch (cause) {
			failure = cause instanceof Error ? cause.message : 'These images did not load.';
		} finally {
			busy = false;
		}
	}
</script>

<div class="flex h-full items-start justify-center overflow-y-auto p-6">
	<form
		class="my-auto w-full max-w-md space-y-4"
		aria-busy={busy}
		onsubmit={event => {
			event.preventDefault();
			if (ordered.length && accountId) {
				const id = accountId;
				void attempt(async () => onAdd(await driveImageSource(id, ordered)));
			} else void add(text);
		}}
	>
		<div class="space-y-1">
			<h2 class="heading-section">Add manuscript images</h2>
			<p class="text-muted text-sm">
				Each image you go to automatically creates a transcription page.
			</p>
		</div>

		{#if ordered.length}
			<div class="space-y-2">
				<h3 class="font-medium">
					{ordered.length}
					{ordered.length === 1 ? 'image' : 'images'} from Google Drive
				</h3>
				<p class="text-muted text-sm">
					Check the filename order. Images stay in Drive. Anyone opening them needs access
					to the originals.
				</p>
				<ol
					class="max-h-48 list-decimal overflow-auto rounded-box bg-base-200 py-2 pr-3 pl-10 text-sm"
				>
					{#each ordered as file (file.id)}<li class="break-all">{file.name}</li>{/each}
				</ol>
				{#if files.length > 1}
					<label class="flex items-center gap-2 text-sm"
						><input
							type="checkbox"
							class="checkbox checkbox-sm"
							bind:checked={reversed}
							disabled={busy}
						/> Reverse order</label
					>
				{/if}
			</div>
		{:else}
			{#if drivePickerConfigured}
				{#if accounts.length > 1}
					<select
						class="select w-full"
						aria-label="Google account"
						value={accountId}
						onchange={event => (selected = event.currentTarget.value)}
						disabled={busy}
					>
						{#each accounts as account (account.id)}<option value={account.id}
								>{account.email}</option
							>{/each}
					</select>
				{/if}
				<button
					type="button"
					class="btn btn-outline w-full"
					disabled={busy || !syncService.storageReady}
					onclick={chooseDrive}
				>
					{accountId ? 'Choose from Google Drive' : 'Sign in to Google Drive'}
				</button>
			{/if}
			{#if gaNumber}
				<button
					type="button"
					class="btn btn-primary w-full"
					disabled={busy}
					onclick={() => add(gaNumber)}
				>
					<Image size={18} aria-hidden="true" />
					Get images of {gaNumber} from INTF
				</button>
			{/if}

			<label class="block space-y-1.5">
				<span class="text-sm font-medium">
					{gaNumber ? 'Or use other images' : 'Where are the images?'}
				</span>
				<textarea
					bind:value={text}
					class="textarea w-full"
					rows="3"
					spellcheck="false"
					aria-describedby="add-images-help"
					placeholder="P46"
					disabled={busy}
					onkeydown={event => {
						if (event.key === 'Enter' && !event.shiftKey) {
							event.preventDefault();
							void add(text);
						}
					}}
				></textarea>
			</label>
			<ul id="add-images-help" class="text-muted list-disc space-y-0.5 pl-5 text-sm">
				<li>A GA number, such as P46 or 1739, for its images at INTF</li>
				<li>A IIIF manifest link from a library</li>
				<li>Links to image files, one on each line</li>
			</ul>
		{/if}

		{#if failure}
			<div class="alert alert-error text-sm" role="alert">{failure}</div>
		{/if}

		<div class="flex justify-end gap-2">
			{#if files.length}
				<button
					class="btn btn-ghost"
					type="button"
					disabled={busy}
					onclick={() => (files = [])}>Back</button
				>
			{:else if onCancel}
				<button type="button" class="btn btn-ghost" disabled={busy} onclick={onCancel}
					>{cancelLabel}</button
				>
			{/if}
			<button
				type="submit"
				class={['btn', gaNumber && !files.length ? 'btn-outline' : 'btn-primary']}
				disabled={busy || (!files.length && !text.trim())}
			>
				{#if busy}<span class="loading loading-spinner loading-sm"></span>{/if}
				{busy ? 'Getting images…' : 'Add images'}
			</button>
		</div>
	</form>
</div>
