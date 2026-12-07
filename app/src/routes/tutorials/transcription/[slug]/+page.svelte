<script lang="ts">
	import { resolve } from '$app/paths';
	import ArrowLeft from 'phosphor-svelte/lib/ArrowLeft';
	import ArrowRight from 'phosphor-svelte/lib/ArrowRight';
	import LessonSteps from '$lib/tutorials/components/LessonSteps.svelte';
	import TutorialVideoPlayer from '$lib/tutorials/components/TutorialVideoPlayer.svelte';

	let { data } = $props();
</script>

<svelte:head>
	<title>{data.lesson.title} — Tutorials — Apatosaurus</title>
</svelte:head>

<main class="mx-auto max-w-6xl px-4 py-8">
	<a
		href={resolve('/tutorials')}
		class="inline-flex items-center gap-1.5 text-sm text-base-content/60 hover:text-primary"
	>
		<ArrowLeft size={14} aria-hidden="true" />
		Tutorials
	</a>

	<div class="mt-4 grid gap-10 lg:grid-cols-[minmax(0,1fr)_16rem]">
		<article class="min-w-0">
			<header>
				<p
					class="text-xs font-semibold uppercase tracking-[0.14em] text-primary sm:text-sm sm:tracking-[0.18em]"
				>
					Transcription Editor · Lesson {data.lesson.order} of {data.lessons.length}
				</p>
				<h1 class="mt-1 font-serif text-3xl font-bold tracking-tight sm:text-4xl">
					{data.lesson.title}
				</h1>
				<p class="mt-3 max-w-2xl leading-relaxed text-base-content/70">
					{data.lesson.summary}
				</p>
			</header>

			<div class="mt-6">
				<TutorialVideoPlayer lesson={data.lesson} />
			</div>

			<section class="mt-10">
				<h2 class="mb-3 font-serif text-2xl font-semibold">Steps</h2>
				<LessonSteps steps={data.lesson.steps} />
			</section>

			<section class="mt-10">
				<h2 class="font-serif text-2xl font-semibold">Controls in this lesson</h2>
				<dl
					class="mt-3 overflow-hidden rounded-box border border-base-300/60 bg-base-100 shadow-sm"
				>
					{#each data.lesson.controls as control (control.label)}
						<div
							class="grid gap-x-6 gap-y-1 border-b border-base-300/50 px-4 py-3 last:border-b-0 sm:grid-cols-[17rem_minmax(0,1fr)] sm:px-5"
						>
							<dt class="flex flex-wrap items-center gap-2 text-sm font-semibold">
								{control.label}
								<span class="badge badge-outline badge-sm font-normal">
									{control.location}
								</span>
							</dt>
							<dd class="text-sm leading-relaxed text-base-content/70">
								{control.purpose}
							</dd>
						</div>
					{/each}
				</dl>
			</section>

			{#if data.lesson.notes?.length}
				<section class="mt-10 rounded-box bg-base-200/55 p-5">
					<h2 class="font-serif text-xl font-semibold">Good to know</h2>
					<ul
						class="mt-2 list-inside list-disc space-y-1 text-sm leading-relaxed text-base-content/70"
					>
						{#each data.lesson.notes as note (note)}
							<li>{note}</li>
						{/each}
					</ul>
				</section>
			{/if}

			<nav class="mt-10 grid gap-3 sm:grid-cols-2" aria-label="Lesson navigation">
				{#if data.previous}
					<a
						href={resolve('/tutorials/transcription/[slug]', {
							slug: data.previous.slug,
						})}
						class="group rounded-box border border-base-300/60 bg-base-100 p-4 shadow-sm transition-colors hover:border-primary/50"
					>
						<span class="flex items-center gap-1.5 text-xs text-base-content/50">
							<ArrowLeft size={12} aria-hidden="true" />
							<span class="sr-only">Previous:</span>
							Lesson {data.previous.order}
						</span>
						<span class="mt-1 block font-serif font-semibold group-hover:text-primary">
							{data.previous.title}
						</span>
					</a>
				{/if}
				{#if data.next}
					<a
						href={resolve('/tutorials/transcription/[slug]', { slug: data.next.slug })}
						class="group rounded-box border border-base-300/60 bg-base-100 p-4 shadow-sm transition-colors hover:border-primary/50 sm:col-start-2 sm:text-right"
					>
						<span
							class="flex items-center gap-1.5 text-xs text-base-content/50 sm:justify-end"
						>
							<span class="sr-only">Next:</span>
							Lesson {data.next.order}
							<ArrowRight size={12} aria-hidden="true" />
						</span>
						<span class="mt-1 block font-serif font-semibold group-hover:text-primary">
							{data.next.title}
						</span>
					</a>
				{/if}
			</nav>
		</article>

		<nav
			class="hidden lg:sticky lg:top-6 lg:block lg:self-start"
			aria-label="Transcription Editor lessons"
		>
			<p class="px-2.5 text-xs font-semibold uppercase tracking-wide text-base-content/45">
				Transcription Editor
			</p>
			<ol class="mt-2 space-y-0.5">
				{#each data.lessons as item (item.slug)}
					{@const current = item.slug === data.lesson.slug}
					<li>
						<a
							href={resolve('/tutorials/transcription/[slug]', { slug: item.slug })}
							aria-current={current ? 'page' : undefined}
							class={[
								'flex items-baseline gap-2 rounded-field px-2.5 py-1.5 text-sm',
								current
									? 'bg-base-200 font-semibold text-primary'
									: 'hover:bg-base-200/60',
							]}
						>
							<span class="w-3 shrink-0 text-base-content/45">{item.order}</span>
							<span class="min-w-0 flex-1 truncate">{item.shortTitle}</span>
							<span class="shrink-0 text-xs font-normal text-base-content/45">
								{item.durationSeconds} sec
							</span>
						</a>
					</li>
				{/each}
			</ol>
		</nav>
	</div>
</main>
