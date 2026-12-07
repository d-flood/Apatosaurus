<script lang="ts">
	import { resolve } from '$app/paths';
	import ArrowLeft from 'phosphor-svelte/lib/ArrowLeft';
	import ArrowRight from 'phosphor-svelte/lib/ArrowRight';
	import Info from 'phosphor-svelte/lib/Info';
	import TutorialVideoPlayer from '$lib/tutorials/components/TutorialVideoPlayer.svelte';

	let { data } = $props();
</script>

<svelte:head>
	<title>{data.lesson.title} — Transcription Tutorials — Apatosaurus</title>
</svelte:head>

<main class="mx-auto max-w-6xl px-4 py-8">
	<nav
		class="mb-4 flex flex-wrap items-center gap-2 text-sm text-base-content/65"
		aria-label="Breadcrumb"
	>
		<a href={resolve('/tutorials')} class="hover:text-primary">Tutorials</a>
		<span aria-hidden="true">/</span>
		<a href={resolve('/tutorials/transcription')} class="hover:text-primary">
			Transcription Editor
		</a>
		<span aria-hidden="true">/</span>
		<span class="font-medium text-base-content">Lesson {data.lesson.order}</span>
	</nav>

	<div class="grid gap-8 lg:grid-cols-[1fr_18rem]">
		<article class="min-w-0 space-y-6">
			<header>
				<p class="text-xs font-semibold uppercase tracking-[0.16em] text-primary">
					Transcription Lesson {data.lesson.order} of {data.lessons.length}
				</p>
				<h1 class="mt-1 font-serif text-3xl font-bold tracking-tight sm:text-4xl">
					{data.lesson.title}
				</h1>
				<p class="mt-2.5 leading-relaxed text-base-content/75">
					{data.lesson.summary}
				</p>
			</header>

			<TutorialVideoPlayer lesson={data.lesson} />

			<section class="space-y-4">
				<h2 class="font-serif text-2xl font-bold">Step-by-step instructions</h2>
				<ol class="space-y-3">
					{#each data.lesson.steps as step, index (step.title)}
						<li class="rounded-box border border-base-300 bg-base-100 p-4 shadow-sm">
							<div class="flex items-start gap-3">
								<span class="badge badge-primary mt-0.5 shrink-0 font-semibold">
									{index + 1}
								</span>
								<div class="min-w-0 space-y-1.5">
									<h3 class="font-serif text-lg font-semibold">{step.title}</h3>
									<p class="text-sm leading-relaxed text-base-content/80">
										{step.body}
									</p>
									{#if step.tip}
										<div
											class="mt-2 flex items-start gap-2 rounded-lg border border-primary/20 bg-primary/5 px-3 py-2 text-xs leading-relaxed text-base-content/85"
										>
											<Info
												size={16}
												class="mt-0.5 shrink-0 text-primary"
												aria-hidden="true"
											/>
											<span>
												<strong class="font-semibold text-primary"
													>Tip:</strong
												>
												{step.tip}
											</span>
										</div>
									{/if}
								</div>
							</div>
						</li>
					{/each}
				</ol>
			</section>

			<section class="rounded-box border border-base-300 bg-base-100 p-5 shadow-sm">
				<h2 class="font-serif text-xl font-bold">Controls covered in this lesson</h2>
				<div class="mt-3 overflow-x-auto">
					<table class="table table-sm">
						<thead>
							<tr>
								<th>Control</th>
								<th>Where to find it</th>
								<th>What it does</th>
							</tr>
						</thead>
						<tbody>
							{#each data.lesson.controls as control (control.label)}
								<tr>
									<td class="font-semibold">{control.label}</td>
									<td>
										<span class="badge badge-neutral badge-sm">
											{control.location}
										</span>
									</td>
									<td class="text-base-content/80">{control.purpose}</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
			</section>

			{#if data.lesson.notes && data.lesson.notes.length > 0}
				<section
					class="rounded-box border border-base-300 bg-base-200/45 p-4 text-sm text-base-content/80"
				>
					<h2 class="font-serif text-base font-bold text-base-content">Good to know</h2>
					<ul class="mt-1.5 list-inside list-disc space-y-1">
						{#each data.lesson.notes as note (note)}
							<li>{note}</li>
						{/each}
					</ul>
				</section>
			{/if}

			<nav
				class="flex flex-wrap items-center justify-between gap-3 border-t border-base-300 pt-5"
				aria-label="Lesson navigation"
			>
				{#if data.previous}
					<a
						href={resolve('/tutorials/transcription/[slug]', {
							slug: data.previous.slug,
						})}
						class="btn btn-outline btn-sm gap-2"
					>
						<ArrowLeft size={15} aria-hidden="true" />
						<span>{data.previous.order}. {data.previous.shortTitle}</span>
					</a>
				{:else}
					<a
						href={resolve('/tutorials/transcription')}
						class="btn btn-ghost btn-sm gap-2"
					>
						<ArrowLeft size={15} aria-hidden="true" />
						<span>All transcription lessons</span>
					</a>
				{/if}

				{#if data.next}
					<a
						href={resolve('/tutorials/transcription/[slug]', { slug: data.next.slug })}
						class="btn btn-primary btn-sm gap-2"
					>
						<span>Next: {data.next.order}. {data.next.shortTitle}</span>
						<ArrowRight size={15} aria-hidden="true" />
					</a>
				{:else}
					<a href={resolve('/tutorials')} class="btn btn-primary btn-sm gap-2">
						<span>Back to Tutorials</span>
						<ArrowRight size={15} aria-hidden="true" />
					</a>
				{/if}
			</nav>
		</article>

		<aside class="space-y-4 lg:sticky lg:top-6 lg:self-start">
			<div class="rounded-box border border-base-300 bg-base-100 p-4 shadow-sm">
				<h2 class="font-serif text-base font-bold">Transcription lessons</h2>
				<ol class="mt-3 space-y-1">
					{#each data.lessons as item (item.slug)}
						<li>
							<a
								href={resolve('/tutorials/transcription/[slug]', {
									slug: item.slug,
								})}
								aria-current={item.slug === data.lesson.slug ? 'page' : undefined}
								class={[
									'flex items-baseline justify-between gap-2 rounded-lg px-2.5 py-2 text-sm transition',
									item.slug === data.lesson.slug
										? 'bg-primary text-primary-content font-semibold'
										: 'hover:bg-base-200',
								]}
							>
								<span class="truncate">{item.order}. {item.shortTitle}</span>
								<span
									class={[
										'shrink-0 text-xs',
										item.slug === data.lesson.slug
											? 'text-primary-content/85'
											: 'text-base-content/55',
									]}
								>
									{item.durationLabel}
								</span>
							</a>
						</li>
					{/each}
				</ol>
			</div>
		</aside>
	</div>
</main>
