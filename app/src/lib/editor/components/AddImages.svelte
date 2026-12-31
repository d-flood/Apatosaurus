<script lang="ts">
	import DropboxLogo from 'phosphor-svelte/lib/DropboxLogo';
	import GoogleDriveLogo from 'phosphor-svelte/lib/GoogleDriveLogo';
	import Image from 'phosphor-svelte/lib/Image';

	import { drivePickerConfigured, pickDriveImages } from '$lib/backup/google-picker';
	import { beginSignIn, providerLabel } from '$lib/backup/storage-account-auth';
	import { syncService } from '$lib/backup/sync-service.svelte';
	import { driveImageSource, dropboxImageSource } from '$lib/iiif/drive-images';
	import { loadImageSource } from '$lib/iiif/image-sources';
	import type { CloudImage, ImageSourceInput } from '$lib/iiif/types';
	import type { StorageAccount } from '$lib/storage/project-locations';
	import DropboxImagePicker from './DropboxImagePicker.svelte';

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

	type Provider = StorageAccount['provider'];
	const providers: Provider[] = drivePickerConfigured ? ['google', 'dropbox'] : ['dropbox'];
	let selected = $state({ google: '', dropbox: '' });
	let browsing = $state.raw<StorageAccount | null>(null);
	let reviewAccount = $state.raw<StorageAccount | null>(null);
	let files = $state.raw<CloudImage[]>([]);
	let reversed = $state(false);
	const ordered = $derived(reversed ? files.toReversed() : files);

	function add(source: string) {
		if (source.trim()) return attempt(async () => onAdd(await loadImageSource(source)));
	}

	function review(account: StorageAccount, images: CloudImage[]) {
		if (!images.length) return;
		reviewAccount = account;
		files = images;
		reversed = false;
	}

	function choose(provider: Provider, account?: StorageAccount) {
		failure = '';
		if (!account) return beginSignIn(provider);
		if (provider === 'dropbox') {
			browsing = account;
			return;
		}
		return attempt(async () => review(account, await pickDriveImages(account.id)));
	}

	function submit() {
		const account = reviewAccount;
		if (!account) {
			if (!browsing) void add(text);
			return;
		}
		void attempt(async () =>
			onAdd(
				account.provider === 'dropbox'
					? await dropboxImageSource(account, ordered)
					: await driveImageSource(account.id, ordered)
			)
		);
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
			submit();
		}}
	>
		<div class="space-y-1">
			<h2 class="heading-section">Add manuscript images</h2>
			<p class="text-muted text-sm">
				Each image you go to automatically creates a transcription page.
			</p>
		</div>

		{#if browsing}
			{@const account = browsing}
			<div hidden={!!reviewAccount}>
				<DropboxImagePicker
					{account}
					onPick={images => review(account, images)}
					onCancel={() => (browsing = null)}
				/>
			</div>
		{/if}

		{#if reviewAccount}
			{@const service = providerLabel(reviewAccount.provider)}
			<div class="space-y-2">
				<h3 class="font-medium">
					{ordered.length}
					{ordered.length === 1 ? 'image' : 'images'} from {service}
				</h3>
				<p class="text-muted text-sm">
					Check the filename order. Images stay in {service}. Anyone opening them needs
					access to the originals.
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
		{:else if !browsing}
			{#each providers as provider (provider)}
				{@const accounts = syncService.storage.accounts.filter(
					a => a.signedIn && a.provider === provider
				)}
				{@const current = accounts.find(a => a.id === selected[provider]) ?? accounts[0]}
				{#if accounts.length > 1}
					<select
						class="select w-full"
						aria-label={provider === 'google' ? 'Google account' : 'Dropbox account'}
						value={current.id}
						onchange={event => (selected[provider] = event.currentTarget.value)}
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
					onclick={() => choose(provider, current)}
				>
					{#if provider === 'google'}<GoogleDriveLogo
							size={18}
							aria-hidden="true"
						/>{:else}<DropboxLogo size={18} aria-hidden="true" />{/if}
					{current ? 'Choose from' : 'Sign in to'}
					{providerLabel(provider)}
				</button>
			{/each}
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

		{#if !browsing || reviewAccount}
			<div class="flex justify-end gap-2">
				{#if files.length}
					<button
						class="btn btn-ghost"
						type="button"
						disabled={busy}
						onclick={() => {
							files = [];
							reviewAccount = null;
							failure = '';
						}}>Back</button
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
		{/if}
	</form>
</div>
