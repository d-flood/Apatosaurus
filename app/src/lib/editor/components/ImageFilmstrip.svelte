<script lang="ts">
	import type { CanvasRef } from '$lib/iiif/types';
	import Check from 'phosphor-svelte/lib/Check';

	let {
		canvases,
		currentCanvasId,
		pageNamesByCanvas,
		onSelect,
	}: {
		canvases: CanvasRef[];
		currentCanvasId: string;
		pageNamesByCanvas: Map<string, string>;
		onSelect: (canvasId: string) => void;
	} = $props();

	let strip = $state<HTMLElement>();

	$effect(() => {
		const current = strip?.querySelector<HTMLElement>(
			`[data-canvas-id="${CSS.escape(currentCanvasId)}"]`
		);
		if (!strip || !current) return;
		strip.scrollLeft =
			current.offsetLeft - strip.offsetLeft - (strip.clientWidth - current.offsetWidth) / 2;
	});

	const STEPS: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1 };

	function moveWithArrows(event: KeyboardEvent) {
		const step = STEPS[event.key];
		if (!step) return;
		event.preventDefault();
		const index = canvases.findIndex(canvas => canvas.canvasId === currentCanvasId);
		const next = canvases[index + step];
		if (!next) return;
		onSelect(next.canvasId);
		strip
			?.querySelector<HTMLElement>(`[data-canvas-id="${CSS.escape(next.canvasId)}"]`)
			?.focus({ preventScroll: true });
	}
</script>

<div
	bind:this={strip}
	role="toolbar"
	tabindex="-1"
	aria-label="Images"
	class="hidden shrink-0 gap-1.5 sm:flex overflow-x-auto border-t border-base-300 bg-base-200 p-2"
	onkeydown={moveWithArrows}
>
	{#each canvases as canvas (canvas.canvasId)}
		{@const current = canvas.canvasId === currentCanvasId}
		{@const pageName = pageNamesByCanvas.get(canvas.canvasId)}
		<button
			type="button"
			data-canvas-id={canvas.canvasId}
			class={[
				'group flex w-14 shrink-0 cursor-pointer flex-col gap-1 rounded-field p-1 text-xs outline-offset-1',
				current ? 'bg-primary text-primary-content' : 'hover:bg-base-300',
			]}
			tabindex={current ? 0 : -1}
			aria-current={current ? 'true' : undefined}
			aria-label={`Image ${canvas.canvasLabel}, ${pageName === undefined ? 'no page yet' : `page ${pageName}`}`}
			onclick={() => onSelect(canvas.canvasId)}
		>
			<span
				class="relative block h-16 w-full overflow-hidden rounded-field bg-base-300 text-base-content"
			>
				{#if canvas.thumbnailUrl}
					<img
						src={canvas.thumbnailUrl}
						alt=""
						loading="lazy"
						decoding="async"
						class="m-0 h-full w-full object-cover"
					/>
				{/if}
				{#if pageName !== undefined}
					<span
						class="absolute right-0.5 bottom-0.5 grid size-4 place-items-center rounded-full bg-success text-success-content"
					>
						<Check size={10} weight="bold" aria-hidden="true" />
					</span>
				{/if}
			</span>
			<span class="w-full truncate text-center">{canvas.canvasLabel}</span>
		</button>
	{/each}
</div>
