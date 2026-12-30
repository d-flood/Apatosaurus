<script lang="ts">
	import type { PageDraft } from '$lib/iiif/types';
	import { untrack } from 'svelte';

	let {
		draft,
		isNameTaken,
		onStart,
		onUsePage,
	}: {
		draft: PageDraft;
		isNameTaken: (name: string) => boolean;
		onStart: (name: string, text: string, pasted: boolean) => void;
		onUsePage: (pageId: string) => void;
	} = $props();

	let name = $derived(draft.name);
	const nameTaken = $derived(isNameTaken(name));
	let line = $state<HTMLInputElement>();
	const id = $props.id();

	function start(text: string, pasted = false) {
		if (!untrack(() => nameTaken)) onStart(name.trim(), text, pasted);
	}
</script>

<section
	data-page-draft
	aria-label="New page"
	class="not-prose mb-4 rounded-box border-2 border-dashed border-primary/60 p-4 font-sans"
>
	<div class="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
		<label class="flex items-center gap-2 font-medium">
			New page
			<input
				bind:value={name}
				class={['input input-sm w-24', nameTaken && 'input-error']}
				aria-invalid={nameTaken}
				aria-describedby={nameTaken ? `${id}-taken` : undefined}
				placeholder="1r"
				onkeydown={event => {
					if (event.key !== 'Enter') return;
					event.preventDefault();
					line?.focus();
				}}
			/>
		</label>
		{#if draft.image}
			<span class="text-muted">for image {draft.image.canvas.canvasLabel}</span>
			{#if draft.pagesWithoutImage.length}
				<select
					class="select select-sm ml-auto w-auto"
					aria-label="Pair this image with a page you already have"
					onchange={event => onUsePage(event.currentTarget.value)}
				>
					<option value="" selected disabled>Pair with an existing page…</option>
					{#each draft.pagesWithoutImage as page (page.pageId)}
						<option value={page.pageId}
							>{page.pageName || `Page ${page.pageOrder}`}</option
						>
					{/each}
				</select>
			{/if}
		{/if}
	</div>
	{#if nameTaken}
		<p id={`${id}-taken`} class="mt-1 text-sm text-error" role="alert">
			There is already a page named {name.trim()}. Choose another name.
		</p>
	{/if}
	<input
		bind:this={line}
		class="font-greek mt-3 w-full rounded-field border border-base-300 bg-base-100 px-3 py-2 text-xl"
		aria-label="First line of the new page"
		placeholder="Start typing the first line"
		autocomplete="off"
		autocapitalize="off"
		spellcheck="false"
		disabled={nameTaken}
		oninput={event => {
			if (event instanceof InputEvent && event.isComposing) return;
			start(event.currentTarget.value);
		}}
		oncompositionend={event => start(event.currentTarget.value)}
		onpaste={event => {
			event.preventDefault();
			start(event.clipboardData?.getData('text/plain') ?? '', true);
		}}
		onkeydown={event => {
			if (event.key === 'Enter' && !event.isComposing) start('');
		}}
	/>
</section>
