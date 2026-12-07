<script lang="ts">
	import { asset, resolve } from '$app/paths';
	import ArrowRight from 'phosphor-svelte/lib/ArrowRight';
	import Play from 'phosphor-svelte/lib/Play';
	import { TUTORIAL_SECTIONS } from '$lib/tutorials/catalog';
</script>

<svelte:head>
	<title>Tutorials — Apatosaurus</title>
</svelte:head>

<main class="mx-auto max-w-5xl px-4 py-8">
	<header class="mb-8">
		<h1 class="font-serif text-4xl font-bold tracking-tight">Tutorials</h1>
		<p class="mt-3 max-w-2xl leading-relaxed text-base-content/70">
			Short video walkthroughs, each paired with written steps. Open a lesson here, or beside
			your work from the editor’s Tutorials button.
		</p>
	</header>

	<div class="space-y-10">
		{#each TUTORIAL_SECTIONS as section (section.id)}
			{@const totalSeconds = section.lessons.reduce(
				(total, lesson) => total + lesson.durationSeconds,
				0
			)}
			<section>
				<p class="text-xs font-semibold uppercase tracking-wide text-base-content/45">
					{section.lessons.length} lessons · {Math.round(totalSeconds / 60)} min of video
				</p>
				<h2 class="font-serif text-2xl font-semibold">{section.title}</h2>
				<p class="mt-2 max-w-3xl text-sm leading-relaxed text-base-content/70">
					{section.description}
				</p>

				<ol
					class="mt-4 overflow-hidden rounded-box border border-base-300/60 bg-base-100 shadow-sm"
				>
					{#each section.lessons as lesson (lesson.slug)}
						<li class="border-b border-base-300/50 last:border-b-0">
							<a
								href={resolve('/tutorials/transcription/[slug]', {
									slug: lesson.slug,
								})}
								class="group flex items-center gap-3 p-3 transition-colors hover:bg-base-200/60 sm:gap-4 sm:p-4"
							>
								<span
									class="w-6 shrink-0 self-start text-center font-serif text-xl leading-7 text-primary sm:self-center"
								>
									{lesson.order}
								</span>
								<img
									src={asset(lesson.posterPath)}
									alt=""
									loading="lazy"
									class="hidden aspect-video w-36 shrink-0 rounded-field border border-base-300/60 object-cover object-top sm:block"
								/>
								<div class="min-w-0 flex-1">
									<h3
										class="font-serif text-lg font-semibold leading-snug group-hover:text-primary"
									>
										{lesson.title}
									</h3>
									<p class="mt-1 text-sm leading-relaxed text-base-content/65">
										{lesson.summary}
									</p>
									<p
										class="mt-1.5 flex items-center gap-1.5 text-xs text-base-content/50"
									>
										<Play size={10} weight="fill" aria-hidden="true" />
										{lesson.durationSeconds} sec · {lesson.steps.length} steps
									</p>
								</div>
								<ArrowRight
									size={18}
									class="hidden shrink-0 text-base-content/30 group-hover:text-primary sm:block"
									aria-hidden="true"
								/>
							</a>
						</li>
					{/each}
				</ol>
			</section>
		{/each}
	</div>

	<p class="mt-8 text-sm text-base-content/50">
		Collation, CBGM, and backup &amp; sync tutorials are coming next.
	</p>
</main>
