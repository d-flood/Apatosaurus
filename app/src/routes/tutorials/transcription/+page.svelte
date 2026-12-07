<script lang="ts">
	import { asset, resolve } from '$app/paths';
	import ArrowLeft from 'phosphor-svelte/lib/ArrowLeft';
	import ArrowRight from 'phosphor-svelte/lib/ArrowRight';
	import { TRANSCRIPTION_LESSONS } from '$lib/tutorials/catalog';
</script>

<svelte:head>
	<title>Transcription Tutorials — Apatosaurus</title>
</svelte:head>

<main class="mx-auto max-w-5xl px-4 py-8">
	<nav class="mb-4 text-sm text-base-content/65" aria-label="Breadcrumb">
		<a href={resolve('/tutorials')} class="inline-flex items-center gap-1.5 hover:text-primary">
			<ArrowLeft size={14} aria-hidden="true" />
			<span>All Tutorials</span>
		</a>
	</nav>

	<header class="mb-8 flex flex-wrap items-end justify-between gap-4">
		<div class="max-w-3xl">
			<p class="text-sm font-semibold uppercase tracking-[0.18em] text-primary">
				Transcription Editor
			</p>
			<h1 class="mt-1.5 font-serif text-4xl font-bold tracking-tight">
				Transcription Tutorials
			</h1>
			<p class="mt-3 leading-relaxed text-base-content/75">
				Work through all {TRANSCRIPTION_LESSONS.length} short lessons in order to learn the full
				manuscript transcription workflow, or jump straight to the topic you need.
			</p>
		</div>
		<a
			href={resolve('/tutorials/transcription/[slug]', {
				slug: TRANSCRIPTION_LESSONS[0].slug,
			})}
			class="btn btn-primary btn-sm gap-1.5"
		>
			<span>Start Lesson 1</span>
			<ArrowRight size={15} aria-hidden="true" />
		</a>
	</header>

	<ol class="space-y-4">
		{#each TRANSCRIPTION_LESSONS as lesson (lesson.slug)}
			<li>
				<a
					href={resolve('/tutorials/transcription/[slug]', { slug: lesson.slug })}
					class="group grid gap-4 overflow-hidden rounded-box border border-base-300 bg-base-100 p-4 shadow-sm transition hover:border-primary/60 hover:shadow-md md:grid-cols-[18rem_1fr]"
				>
					<div class="relative aspect-video overflow-hidden rounded-lg bg-base-300/60">
						<img
							src={asset(lesson.posterPath)}
							alt={`${lesson.title} video preview`}
							loading="lazy"
							class="h-full w-full object-cover transition duration-300 group-hover:scale-[1.02]"
						/>
						<span class="badge badge-neutral badge-sm absolute bottom-2 right-2 shadow">
							{lesson.durationLabel}
						</span>
					</div>

					<div class="flex flex-col justify-between gap-3">
						<div>
							<p
								class="text-xs font-semibold uppercase tracking-[0.14em] text-primary"
							>
								Lesson {lesson.order} of {TRANSCRIPTION_LESSONS.length}
							</p>
							<h2 class="mt-1 font-serif text-2xl font-bold group-hover:text-primary">
								{lesson.title}
							</h2>
							<p class="mt-2 text-sm leading-relaxed text-base-content/75">
								{lesson.summary}
							</p>
						</div>

						<div class="flex flex-wrap items-center justify-between gap-2 pt-1">
							<div class="flex flex-wrap gap-1.5">
								{#each lesson.controls.slice(0, 4) as control (control.label)}
									<span class="badge badge-outline badge-sm text-xs">
										{control.label}
									</span>
								{/each}
							</div>
							<span
								class="inline-flex items-center gap-1 text-sm font-semibold text-primary"
							>
								<span>Open lesson</span>
								<ArrowRight
									size={15}
									class="transition group-hover:translate-x-0.5"
									aria-hidden="true"
								/>
							</span>
						</div>
					</div>
				</a>
			</li>
		{/each}
	</ol>
</main>
