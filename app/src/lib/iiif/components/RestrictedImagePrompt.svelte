<script lang="ts">
	import { untrack } from 'svelte';
	import { fetchUnlockedImages } from '../intf';
	import { confirmIntfSession, intfSession } from '../intf-session.svelte';
	import IntfSignInForm from './IntfSignInForm.svelte';

	let {
		docId,
		refused,
		onUnlocked,
	}: {
		docId: string;
		/** INTF already answered this account without opening the image. */
		refused: boolean;
		onUnlocked: (images: Record<string, string>) => Promise<void>;
	} = $props();

	let busy = $state(false);
	let failure = $state('');
	let changingAccount = $state(false);
	let triedHash = untrack(() => (refused ? intfSession.hash : null));

	$effect(() => {
		const { hash } = intfSession;
		if (!hash || hash === triedHash) return;
		triedHash = hash;
		untrack(() => void unlock());
	});

	async function unlock() {
		if (busy) return;
		busy = true;
		failure = '';
		changingAccount = false;
		try {
			const images = await fetchUnlockedImages(docId);
			if (Object.keys(images).length || (await confirmIntfSession()))
				await onUnlocked(images);
			else failure = 'Your INTF session has ended. Sign in again.';
		} catch (cause) {
			failure = cause instanceof Error ? cause.message : 'The images did not load.';
		} finally {
			busy = false;
		}
	}
</script>

<section
	class="space-y-3 border-b border-base-300 bg-base-200 px-3 py-3 text-sm"
	aria-label="Restricted image"
>
	{#if busy}
		<p role="status">
			<span class="loading loading-spinner loading-sm mr-2 align-middle"></span>
			Opening the images with your INTF account…
		</p>
	{:else}
		{#if failure}
			<p class="text-error" role="alert">{failure}</p>
		{/if}
		{#if intfSession.hash && !changingAccount}
			{#if !failure}<p>Your INTF account does not open this image.</p>{/if}
			<div class="flex flex-wrap gap-2">
				<button type="button" class="btn btn-soft btn-xs" onclick={unlock}>Try again</button
				>
				<button
					type="button"
					class="btn btn-soft btn-xs"
					onclick={() => (changingAccount = true)}>Use another account</button
				>
			</div>
		{:else}
			{#if !failure}
				<p>
					INTF opens this image only to accounts with expert access.
					<a
						class="link"
						href="https://ntvmr.uni-muenster.de/license-agreement"
						target="_blank"
						rel="noreferrer">How to get it</a
					>
				</p>
			{/if}
			<IntfSignInForm
				onCancel={changingAccount ? () => (changingAccount = false) : undefined}
			/>
		{/if}
	{/if}
</section>
