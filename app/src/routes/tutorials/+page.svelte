<script lang="ts">
	import { asset, resolve } from '$app/paths';
	import ArrowRight from 'phosphor-svelte/lib/ArrowRight';
	import BookOpenText from 'phosphor-svelte/lib/BookOpenText';
	import { TUTORIAL_SECTIONS } from '$lib/tutorials/catalog';
</script>

<svelte:head>
	<title>Tutorials — Apatosaurus</title>
</svelte:head>

<main class="mx-auto max-w-6xl px-4 py-8">
	<header class="mb-10 max-w-3xl">
		<p class="text-sm font-semibold uppercase tracking-[0.18em] text-primary">Tutorials</p>
		<h1 class="mt-2 font-serif text-4xl font-bold tracking-tight">Learn Apatosaurus</h1>
		<p class="mt-3 leading-relaxed text-base-content/75">
			Short, focused video walkthroughs paired with written step-by-step guides. Each tutorial
			can be read here or opened right beside your workspace from the editor’s Tutorials
			button.
		</p>
	</header>

	<div class="space-y-10">
		{#each TUTORIAL_SECTIONS as section (section.id)}
			<section class="rounded-box border border-base-300 bg-base-100 p-6 shadow-sm">
				<div class="flex flex-wrap items-start justify-between gap-4">
					<div class="max-w-2xl">
						<div class="flex items-center gap-2 text-primary">
							<BookOpenText size={22} aria-hidden="true" />
							<span class="text-xs font-semibold uppercase tracking-[0.16em]">
								{section.tagline}
							</span>
						</div>
						<h2 class="mt-1.5 font-serif text-3xl font-bold">{section.title}</h2>
						<p class="mt-2 text-sm leading-relaxed text-base-content/75">
							{section.description}
						</p>
					</div>
					<div class="flex flex-wrap gap-2">
						<a
							href={resolve('/tutorials/transcription/[slug]', {
								slug: section.lessons[0].slug,
							})}
							class="btn btn-primary btn-sm gap-1.5"
						>
							<span>Start Lesson 1</span>
							<ArrowRight size={15} aria-hidden="true" />
						</a>
						<a
							href={resolve('/tutorials/transcription')}
							class="btn btn-outline btn-sm"
						>
							View full syllabus
						</a>
					</div>
				</div>

				<div class="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
					{#each section.lessons as lesson (lesson.slug)}
						<a
							href={resolve('/tutorials/transcription/[slug]', { slug: lesson.slug })}
							class="group flex flex-col overflow-hidden rounded-box border border-base-300 bg-base-200/35 transition hover:border-primary/60 hover:shadow-md"
						>
							<div
								class="relative aspect-video w-full overflow-hidden bg-base-300/60"
							>
								<img
									src={asset(lesson.posterPath)}
									alt={`${lesson.title} video preview`}
									loading="lazy"
									class="h-full w-full object-cover transition duration-300 group-hover:scale-[1.02]"
								/>
								<span
									class="badge badge-neutral badge-sm absolute bottom-2 right-2 shadow"
								>
									{lesson.durationLabel}
								</span>
							</div>
							<div class="flex flex-1 flex-col p-4">
								<p
									class="text-xs font-semibold uppercase tracking-[0.14em] text-primary"
								>
									Lesson {lesson.order}
								</p>
								<h3
									class="mt-1 font-serif text-lg font-bold group-hover:text-primary"
								>
									{lesson.title}
								</h3>
								<p
									class="mt-1.5 flex-1 text-xs leading-relaxed text-base-content/70"
								>
									{lesson.summary}
								</p>
								<div
									class="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-primary"
								>
									<span>Watch &amp; read</span>
									<ArrowRight
										size={14}
										class="transition group-hover:translate-x-0.5"
										aria-hidden="true"
									/>
								</div>
							</div>
						</a>
					{/each}
				</div>
			</section>
		{/each}
	</div>

	<section
		class="mt-8 rounded-box border border-dashed border-base-300 bg-base-200/30 p-5 text-sm text-base-content/70"
	>
		<h2 class="font-serif text-lg font-semibold text-base-content">More sections planned</h2>
		<p class="mt-1 leading-relaxed">
			Additional video walkthroughs for the multi-phase Collation workflow, CBGM analysis, and
			project backup &amp; sync will be added here next.
		</p>
	</section>
</main>
