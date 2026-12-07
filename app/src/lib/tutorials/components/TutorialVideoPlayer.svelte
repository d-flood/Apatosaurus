<script lang="ts">
	import { asset } from '$app/paths';
	import ArrowClockwise from 'phosphor-svelte/lib/ArrowClockwise';
	import type { TutorialLesson } from '../catalog';

	interface Props {
		lesson: TutorialLesson;
	}

	let { lesson }: Props = $props();

	const speeds = [0.75, 1, 1.25, 1.5] as const;
	let playbackRate = $state<number>(1);
	let videoEl = $state<HTMLVideoElement | null>(null);

	function applySpeed(rate: number) {
		playbackRate = rate;
		if (videoEl) {
			videoEl.playbackRate = rate;
		}
	}

	function replay() {
		if (!videoEl) return;
		videoEl.currentTime = 0;
		videoEl.playbackRate = playbackRate;
		void videoEl.play();
	}

	$effect(() => {
		lesson.videoPath;
		if (videoEl) {
			videoEl.playbackRate = playbackRate;
		}
	});
</script>

<figure
	class="overflow-hidden rounded-box border border-base-300/60 bg-base-100 shadow-sm"
	data-testid="tutorial-video-player"
>
	<div class="relative aspect-video w-full bg-base-200">
		{#key lesson.videoPath}
			<video
				bind:this={videoEl}
				class="h-full w-full object-contain"
				controls
				playsinline
				preload="metadata"
				poster={asset(lesson.posterPath)}
				aria-label={`${lesson.title} tutorial video`}
				onloadedmetadata={() => {
					if (videoEl) videoEl.playbackRate = playbackRate;
				}}
			>
				<source src={asset(lesson.videoPath)} type="video/webm" />
				<p class="p-4 text-sm text-base-content/75">
					Your browser cannot play WebM video. Follow the written steps below.
				</p>
			</video>
		{/key}
	</div>

	<figcaption
		class="flex flex-wrap items-center justify-between gap-2 border-t border-base-300/60 px-4 py-2 text-xs text-base-content/60"
	>
		<span>Silent walkthrough · {lesson.durationSeconds} sec</span>

		<div class="flex items-center gap-1">
			<div class="join" role="group" aria-label="Playback speed">
				{#each speeds as speed (speed)}
					<button
						type="button"
						class={[
							'btn btn-xs join-item',
							playbackRate === speed ? 'btn-active' : 'btn-ghost',
						]}
						aria-pressed={playbackRate === speed}
						onclick={() => applySpeed(speed)}
					>
						{speed}×
					</button>
				{/each}
			</div>
			<button
				type="button"
				class="btn btn-xs btn-ghost gap-1"
				onclick={replay}
				aria-label="Replay tutorial video"
			>
				<ArrowClockwise size={14} aria-hidden="true" />
				<span>Replay</span>
			</button>
		</div>
	</figcaption>
</figure>
