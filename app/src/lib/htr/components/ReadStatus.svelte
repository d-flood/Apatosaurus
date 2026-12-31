<script lang="ts">
	import X from 'phosphor-svelte/lib/X';
	import type { ReadProgress } from '../image-reads.svelte';

	let {
		reads,
		onDismiss,
		onQueue,
	}: {
		reads: ReadProgress[];
		onDismiss: (ref: string) => void;
		onQueue: (action: 'resume' | 'cancel') => void;
	} = $props();
	const queued = $derived(
		reads.filter(read => read.state === 'queued' || read.state === 'paused')
	);
	const paused = $derived(queued.some(read => read.state === 'paused'));
	const active = $derived(
		reads.filter(read => read.state !== 'queued' && (read.state !== 'paused' || read.failure))
	);
</script>

{#if reads.length}
	<div class="max-h-40 shrink-0 overflow-y-auto text-sm">
		{#if queued.length}
			<div class="flex flex-wrap items-center gap-3 bg-base-200 px-3 py-1">
				<span role="status"
					>{queued.length}
					{queued.length === 1 ? 'image' : 'images'}
					{paused ? 'paused' : 'queued'}</span
				>
				{#if paused}<button
						type="button"
						class="btn btn-xs btn-primary"
						onclick={() => onQueue('resume')}>Resume HTR</button
					>{/if}
				<button type="button" class="btn btn-ghost btn-xs" onclick={() => onQueue('cancel')}
					>Cancel queued images</button
				>
			</div>
		{/if}
		{#each active as read (read.ref)}
			{@const label = read.image.canvas.canvasLabel}
			{#if read.failure}
				<div
					class="flex items-center gap-3 bg-error px-3 py-2 text-error-content"
					role="alert"
				>
					<p class="min-w-0 flex-1 break-words">Image {label}: {read.failure}</p>
					{#if read.state === 'failed'}<button
							type="button"
							class="cursor-pointer"
							aria-label="Dismiss"
							onclick={() => onDismiss(read.ref)}
							><X size={16} aria-hidden="true" /></button
						>{:else if read.skippable}<button
							type="button"
							class="btn btn-xs"
							onclick={() => onDismiss(read.ref)}>Skip image</button
						>{/if}
				</div>
			{:else}
				<p class="bg-base-200 px-3 py-2" role="status">
					<span class="loading loading-spinner loading-sm mr-2 align-middle"></span>
					{#if read.state === 'sending'}
						Sending image {label} to be read. Keep this transcription open.
					{:else if read.state === 'reading'}
						Reading image {label}. This can take a few minutes. If you leave, its text
						is added when you come back.
					{:else}
						The connection was lost while reading image {label}. Still trying.
					{/if}
				</p>
			{/if}
		{/each}
	</div>
{/if}
