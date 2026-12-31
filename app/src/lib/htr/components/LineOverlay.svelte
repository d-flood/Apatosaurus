<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import type { ViewerState } from 'triiiceratops/svelte';

	import { lineHighlights } from '../line-highlights.svelte';
	import { isSameLink, lineLinkAtPoint, type LineLink } from '../line-link';
	import type { LineOverlaySource } from '../lineOverlayPlugin';
	import type { Box, Polygon } from '../service.svelte';

	let { viewer, source }: { viewer: ViewerState; source: LineOverlaySource } = $props();

	let svg: SVGSVGElement;
	let hovered = $state.raw<LineLink | null>(null);
	let frame = $state(0);

	const canvasId = $derived(source.canvasId);
	const lines = $derived(lineHighlights.lines || lineHighlights.words ? source.lines : []);
	const link = $derived(hovered ?? source.activeLine);
	const line = $derived(lines.find(({ id }) => id === link?.lineId));
	const words = $derived(line?.words.filter((_, index) => link?.words.includes(index)) ?? []);

	$effect(() => {
		if (line) return viewer.subscribeFrame(() => (frame += 1));
	});

	$effect(() => {
		void source.activeLine;
		untrack(revealActiveLine);
	});

	$effect(() => {
		void lines;
		untrack(() => hover(null));
	});

	onMount(() => {
		const stage = svg.closest('.plugin-overlay-layer')?.parentElement;
		const leave = () => hover(null);
		stage?.addEventListener('pointermove', handleMove);
		stage?.addEventListener('pointerleave', leave);
		const stopTaps = viewer.subscribeSurfaceTap(point => {
			const tapped = linkAt(point);
			if (tapped) source.onPick(tapped);
		});
		return () => {
			stage?.removeEventListener('pointermove', handleMove);
			stage?.removeEventListener('pointerleave', leave);
			stopTaps();
			hover(null);
		};
	});

	function handleMove(event: PointerEvent) {
		if (event.buttons) return;
		const overImage = event.target instanceof Element && event.target.closest('.renderer-root');
		const { left, top } = svg.getBoundingClientRect();
		hover(overImage ? linkAt({ x: event.clientX - left, y: event.clientY - top }) : null);
	}

	function hover(next: LineLink | null) {
		if (isSameLink(next, hovered)) return;
		hovered = next;
		source.onHover(next);
	}

	function linkAt(point: { x: number; y: number }): LineLink | null {
		if (!lines.length || viewer.isPluginOpen('annotation-editor')) return null;
		const size = viewer.canvasSize(canvasId);
		const at = viewer.screenToCanvas(point, canvasId);
		return size && at && lineLinkAtPoint(lines, at.x / size.width, at.y / size.height);
	}

	function toScreen(polygon: Polygon): { x: number; y: number }[] {
		const size = viewer.canvasSize(canvasId);
		if (!size) return [];
		return polygon.flatMap(
			([x, y]) =>
				viewer.canvasToScreen({ x: x * size.width, y: y * size.height }, canvasId) ?? []
		);
	}

	function cornersOf([x, y, width, height]: Box): Polygon {
		return [
			[x, y],
			[x + width, y],
			[x + width, y + height],
			[x, y + height],
		];
	}

	function pointsOf(polygon: Polygon): string {
		void frame;
		return toScreen(polygon)
			.map(({ x, y }) => `${x},${y}`)
			.join(' ');
	}

	/** Moves a magnified image to the text being edited, and leaves it alone if that shows. */
	function revealActiveLine() {
		const active = lines.find(({ id }) => id === source.activeLine?.lineId);
		if (!active) return;
		const word = lineHighlights.words && active.words[source.activeLine?.words[0] ?? -1];
		const points = toScreen(word ? cornersOf(word) : active.polygon);
		if (!points.length) return;
		const { width, height } = viewer.containerSize;
		const [xs, ys] = [points.map(({ x }) => x), points.map(({ y }) => y)];
		const [left, right] = [Math.min(...xs), Math.max(...xs)];
		const [top, bottom] = [Math.min(...ys), Math.max(...ys)];
		const showsAcross = right > 0 && left < width;
		const showsDown = top >= 0 && bottom <= height;
		if (showsAcross && showsDown) return;
		const target = viewer.screenToCanvas(
			{
				x: showsAcross ? width / 2 : (left + right) / 2,
				y: showsDown ? height / 2 : (top + bottom) / 2,
			},
			canvasId
		);
		if (target) viewer.panTo(target, canvasId);
	}
</script>

<!-- The viewer's shadow root keeps out the app's classes, so the shapes carry their own styles. -->
<svg
	bind:this={svg}
	aria-hidden="true"
	style="position: absolute; inset: 0; width: 100%; height: 100%; stroke: var(--color-primary); stroke-linejoin: round"
>
	{#if line && lineHighlights.lines}
		<polygon
			data-read-line={line.id}
			points={pointsOf(line.polygon)}
			style="fill: color-mix(in oklab, var(--color-primary) 12%, transparent); stroke-width: 2"
		/>
	{/if}
	{#if lineHighlights.words}
		{#each words as word (word)}
			<polygon
				data-read-word
				points={pointsOf(cornersOf(word))}
				style="fill: color-mix(in oklab, var(--color-primary) 28%, transparent); stroke-width: 1.5"
			/>
		{/each}
	{/if}
</svg>
