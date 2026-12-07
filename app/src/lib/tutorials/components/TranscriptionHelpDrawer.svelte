<script lang="ts">
	import { resolve } from '$app/paths';
	import ArrowRight from 'phosphor-svelte/lib/ArrowRight';
	import BookOpenText from 'phosphor-svelte/lib/BookOpenText';
	import X from 'phosphor-svelte/lib/X';
	import { TRANSCRIPTION_LESSONS, type TutorialLesson } from '../catalog';
	import TutorialVideoPlayer from './TutorialVideoPlayer.svelte';

	interface Props {
		open: boolean;
		onClose: () => void;
		initialSlug?: string;
	}

	let { open, onClose, initialSlug = TRANSCRIPTION_LESSONS[0].slug }: Props = $props();

	let activeSlug = $state(TRANSCRIPTION_LESSONS[0].slug);

	$effect(() => {
		if (initialSlug) {
			activeSlug = initialSlug;
		}
	});

	const activeLesson = $derived<TutorialLesson>(
		TRANSCRIPTION_LESSONS.find(lesson => lesson.slug === activeSlug) ?? TRANSCRIPTION_LESSONS[0]
	);

	function handleKeydown(event: KeyboardEvent) {
		if (open && event.key === 'Escape') {
			onClose();
		}
	}
</script>

<svelte:window onkeydown={handleKeydown} />

{#if open}
	<aside
		class="fixed right-0 top-0 z-50 flex h-full w-full max-w-lg flex-col border-l border-base-300 bg-base-100 shadow-2xl"
		aria-label="Transcription Editor Tutorials"
		data-testid="transcription-help-drawer"
	>
		<header class="flex items-center justify-between gap-3 border-b border-base-300 px-4 py-3">
			<div class="flex items-center gap-2">
				<BookOpenText size={20} class="text-primary" aria-hidden="true" />
				<div>
					<h2 class="font-serif text-lg font-bold leading-tight">
						Transcription Tutorials
					</h2>
					<p class="text-xs text-base-content/65">
						Watch a short clip beside your workspace
					</p>
				</div>
			</div>
			<button
				type="button"
				class="btn btn-sm btn-circle btn-ghost"
				onclick={onClose}
				aria-label="Close tutorials drawer"
			>
				<X size={18} />
			</button>
		</header>

		<div class="border-b border-base-300 bg-base-200/50 px-3 py-2.5">
			<div class="flex flex-wrap gap-1.5" role="tablist" aria-label="Transcription lessons">
				{#each TRANSCRIPTION_LESSONS as lesson (lesson.slug)}
					<button
						type="button"
						role="tab"
						aria-selected={lesson.slug === activeLesson.slug}
						class={[
							'btn btn-xs',
							lesson.slug === activeLesson.slug ? 'btn-primary' : 'btn-ghost',
						]}
						onclick={() => (activeSlug = lesson.slug)}
					>
						{lesson.order}. {lesson.shortTitle}
					</button>
				{/each}
			</div>
		</div>

		<div class="flex-1 space-y-4 overflow-y-auto p-4">
			<div>
				<p class="text-xs font-semibold uppercase tracking-[0.14em] text-primary">
					Lesson {activeLesson.order} of {TRANSCRIPTION_LESSONS.length}
				</p>
				<h3 class="mt-1 font-serif text-xl font-bold">{activeLesson.title}</h3>
				<p class="mt-1.5 text-sm leading-relaxed text-base-content/75">
					{activeLesson.summary}
				</p>
			</div>

			<TutorialVideoPlayer lesson={activeLesson} compact />

			<ol class="space-y-3">
				{#each activeLesson.steps as step, index (step.title)}
					<li class="rounded-box border border-base-300/80 bg-base-200/35 p-3">
						<div class="flex items-start gap-2.5">
							<span
								class="badge badge-primary badge-sm mt-0.5 shrink-0 font-semibold"
							>
								{index + 1}
							</span>
							<div class="min-w-0 space-y-1">
								<h4 class="text-sm font-semibold">{step.title}</h4>
								<p class="text-xs leading-relaxed text-base-content/75">
									{step.body}
								</p>
								{#if step.tip}
									<p
										class="rounded bg-base-100/90 px-2.5 py-1.5 text-xs text-base-content/80"
									>
										<strong class="font-semibold text-primary">Tip:</strong>
										{step.tip}
									</p>
								{/if}
							</div>
						</div>
					</li>
				{/each}
			</ol>
		</div>

		<footer
			class="flex items-center justify-between gap-2 border-t border-base-300 bg-base-200/40 px-4 py-3"
		>
			<a
				href={resolve('/tutorials/transcription/[slug]', { slug: activeLesson.slug })}
				class="btn btn-sm btn-outline gap-1.5"
			>
				<span>Open full tutorial page</span>
				<ArrowRight size={14} aria-hidden="true" />
			</a>
			<a href={resolve('/tutorials/transcription')} class="link link-hover text-xs">
				All {TRANSCRIPTION_LESSONS.length} lessons
			</a>
		</footer>
	</aside>
{/if}
