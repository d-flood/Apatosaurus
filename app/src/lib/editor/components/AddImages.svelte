<script lang="ts">
	import { intfManuscriptUrl, parseGaNumber } from '$lib/iiif/intf';
	import Image from 'phosphor-svelte/lib/Image';

	let {
		gaNumber,
		cancelLabel,
		onAdd,
		onCancel,
	}: {
		gaNumber: string | null;
		cancelLabel: string;
		onAdd: (source: string) => Promise<void>;
		onCancel?: () => void;
	} = $props();

	let text = $state('');
	let busy = $state(false);
	let failure = $state<{ message: string; gaNumber: string | null } | null>(null);

	async function add(source: string) {
		if (!source.trim() || busy) return;
		busy = true;
		failure = null;
		try {
			await onAdd(source);
		} catch (cause) {
			failure = {
				message: cause instanceof Error ? cause.message : 'These images did not load.',
				gaNumber: parseGaNumber(source),
			};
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
			void add(text);
		}}
	>
		<div class="space-y-1">
			<h2 class="heading-section">Add manuscript images</h2>
			<p class="text-muted text-sm">
				Each image you go to automatically creates a transcription page.
			</p>
		</div>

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
			<li>A GA number, such as P46 or 1739, for the images INTF shares</li>
			<li>A IIIF manifest link from a library</li>
			<li>Links to image files, one on each line</li>
		</ul>

		{#if failure}
			<div class="alert alert-error block text-sm" role="alert">
				<p>{failure.message}</p>
				{#if failure.gaNumber}
					<p class="mt-2">
						If you have an INTF account, sign in there, open
						<a
							class="link"
							href={intfManuscriptUrl(failure.gaNumber)}
							target="_blank"
							rel="noreferrer">the INTF record for {failure.gaNumber}</a
						>, copy the whole page and paste it above.
					</p>
				{/if}
			</div>
		{/if}

		<div class="flex justify-end gap-2">
			{#if onCancel}
				<button type="button" class="btn btn-ghost" disabled={busy} onclick={onCancel}
					>{cancelLabel}</button
				>
			{/if}
			<button
				type="submit"
				class={['btn', gaNumber ? 'btn-outline' : 'btn-primary']}
				disabled={busy || !text.trim()}
			>
				{#if busy}<span class="loading loading-spinner loading-sm"></span>{/if}
				{busy ? 'Getting images…' : 'Add images'}
			</button>
		</div>
	</form>
</div>
