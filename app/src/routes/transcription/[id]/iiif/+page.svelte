<script lang="ts">
	import { page } from '$app/state';
	import { ensureLocalDbRuntime } from '$lib/db/runtime';
	import IiifWorkspace from '$lib/editor/components/IiifWorkspace.svelte';
	import { imagePopupChannel, type ImagePopupMessage } from '$lib/iiif/popup-sync';
	import { onMount } from 'svelte';

	const transcriptionId = page.params.id!;
	const channel = imagePopupChannel(transcriptionId, page.url.searchParams.get('session') ?? '');

	let main = $state.raw<Extract<ImagePopupMessage, { type: 'main-state' }> | null>(null);
	let lines = $state.raw<Extract<ImagePopupMessage, { type: 'main-lines' }> | null>(null);
	let ready = $state(false);
	let loadError = $state<string | null>(null);

	function send(message: ImagePopupMessage) {
		if (window.opener) channel.send(window.opener, message);
	}

	function receive(event: MessageEvent) {
		const message = event.source === window.opener ? channel.read(event) : null;
		if (message?.type === 'main-state') main = message;
		else if (message?.type === 'main-lines') lines = message;
	}

	onMount(() => {
		if (!window.opener) {
			loadError = 'Open this window from the images of a transcription.';
			return;
		}
		send({ type: 'popup-ready' });
		ensureLocalDbRuntime().then(
			() => (ready = true),
			cause => {
				loadError = cause instanceof Error ? cause.message : 'The images did not load.';
			}
		);
	});
</script>

<svelte:head><title>{main ? `Images: ${main.title}` : 'Images'}</title></svelte:head>
<svelte:window onmessage={receive} onpagehide={() => send({ type: 'popup-closed' })} />

<div class="h-dvh p-2">
	{#if loadError}
		<div class="alert alert-error mx-auto max-w-xl" role="alert">{loadError}</div>
	{:else if main && ready}
		<IiifWorkspace
			{transcriptionId}
			pages={main.pages}
			pageFocus={main.pageFocus}
			selectionQuote={main.selectionQuote}
			gaNumber={main.gaNumber}
			initialView={main.view}
			readLines={lines?.readLines ?? []}
			activeLine={lines?.activeLine ?? null}
			onHoverLine={line => send({ type: 'popup-hover-line', line })}
			onPickLine={line => send({ type: 'popup-pick-line', line })}
			onPageJump={pageId => send({ type: 'popup-page-jump', pageId })}
			reads={main.reads}
			readNotice={main.readNotice}
			onRead={main.readOnly ? undefined : request => send({ type: 'popup-read', request })}
			onQueue={action => send({ type: 'popup-queue', action })}
			onDismissRead={ref => send({ type: 'popup-dismiss-read', ref })}
			onDraftChange={draft => send({ type: 'popup-draft', draft })}
			onViewChange={view => send({ type: 'popup-view', view })}
		/>
	{:else}
		<p class="p-6 text-center" role="status">Loading images…</p>
	{/if}
</div>
