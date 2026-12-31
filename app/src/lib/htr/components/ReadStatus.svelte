<script lang="ts">
	import X from 'phosphor-svelte/lib/X';

	import type { ReadProgress } from '../image-reads.svelte';

	let { reads, onDismiss }: { reads: ReadProgress[]; onDismiss: (ref: string) => void } =
		$props();
</script>

{#each reads as read (read.ref)}
	{@const label = read.image.canvas.canvasLabel}
	{#if read.state === 'failed'}
		<div
			class="flex items-center gap-3 bg-error px-3 py-2 text-sm text-error-content"
			role="alert"
		>
			<p class="min-w-0 flex-1 break-words">Image {label}: {read.failure}</p>
			<button
				type="button"
				class="cursor-pointer"
				aria-label="Dismiss"
				onclick={() => onDismiss(read.ref)}><X size={16} aria-hidden="true" /></button
			>
		</div>
	{:else}
		<p class="bg-base-200 px-3 py-2 text-sm" role="status">
			<span class="loading loading-spinner loading-sm mr-2 align-middle"></span>
			{#if read.state === 'sending'}
				Sending image {label} to be read. Keep this transcription open.
			{:else if read.state === 'reading'}
				Reading image {label}. This can take a few minutes. If you leave, its text is added
				when you come back.
			{:else}
				The connection was lost while reading image {label}. Still trying.
			{/if}
		</p>
	{/if}
{/each}
