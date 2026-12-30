<script module lang="ts">
	import type { ProjectOption } from '$lib/db/repositories/projects';
	import { formatRelativeTime } from '$lib/shell/source-labels';

	export interface DashboardDocument {
		id: string;
		type: 'Transcription' | 'Collation';
		title: string;
		projectName: string;
		updatedAt: string;
		href: string;
	}

	export interface DashboardAttentionItem {
		id: string;
		title: string;
		description: string;
		href: string;
		linkLabel: string;
		dismissLabel?: string;
		onDismiss?: () => void;
	}

	export interface DashboardProps {
		projects: ProjectOption[];
		lastOpenedProject: ProjectOption | null;
		recentDocuments: DashboardDocument[];
		attentionItems: DashboardAttentionItem[];
		isLoading?: boolean;
		error?: string | null;
		appVersion?: string;
	}
</script>

<script lang="ts">
	import { resolve } from '$app/paths';
	import ErrorScreen from './ErrorScreen.svelte';
	import StartChoices from './StartChoices.svelte';

	let {
		projects,
		lastOpenedProject,
		recentDocuments,
		attentionItems,
		isLoading = false,
		error = null,
		appVersion = 'development',
	}: DashboardProps = $props();
</script>

<svelte:head><title>Apatosaurus</title></svelte:head>

{#if isLoading}
	<main class="mx-auto flex min-h-[60vh] max-w-6xl items-center justify-center p-4">
		<div class="flex items-center gap-3 text-sm text-muted">
			<span class="loading loading-spinner loading-md"></span>
			Loading your work…
		</div>
	</main>
{:else if error && projects.length === 0}
	<ErrorScreen title="Your work didn't load" detail={error} />
{:else}
	<main class="container mx-auto max-w-5xl space-y-10 px-4 py-8 sm:py-12">
		{#if error}
			<div class="alert alert-error" role="alert">{error}</div>
		{/if}

		{#if recentDocuments.length > 0}
			<section data-testid="dashboard-continue">
				<h1 class="heading-page">Continue where you left off</h1>
				<ul
					class="mt-4 divide-y divide-base-300 rounded-box border border-base-300 bg-base-100"
					aria-label="Recent documents"
				>
					{#each recentDocuments as document (document.type + document.id)}
						<li class="flex items-center gap-4 p-4">
							<div class="min-w-0 flex-1">
								<h2 class="heading-panel wrap-anywhere">
									{document.title}
								</h2>
								<p class="text-sm text-muted">
									{document.type}{projects.length > 1
										? ` in ${document.projectName}`
										: ''}, changed {formatRelativeTime(document.updatedAt)}
								</p>
							</div>
							<a href={document.href} class="btn btn-sm">Open</a>
						</li>
					{/each}
				</ul>
			</section>
		{/if}

		<section data-testid="dashboard-start">
			{#if recentDocuments.length > 0}
				<h2 class="heading-section">Start something new</h2>
			{:else}
				<h1 class="heading-page">What would you like to do?</h1>
				<p class="mt-2">Your work is saved in this browser as you go. No account needed.</p>
			{/if}
			<div class="mt-5"><StartChoices projectId={lastOpenedProject?.id} /></div>
			<p class="mt-5">
				Have work elsewhere?
				<a class="link" href={resolve('/data')}>Open it from a folder or account</a> or
				<a class="link" href={resolve('/projects#restore')}>restore a ZIP</a>.
			</p>
		</section>

		{@render needsAttention()}

		<footer
			class="flex flex-wrap items-center justify-between gap-2 border-t border-base-300 pt-5 text-sm text-muted"
		>
			<span class="flex gap-4">
				<a href={resolve('/about')} class="link link-hover">About Apatosaurus</a>
				<a href={resolve('/privacy')} class="link link-hover">Privacy</a>
			</span>
			<span>Version {appVersion}</span>
		</footer>
	</main>
{/if}

{#snippet needsAttention()}
	{#if attentionItems.length > 0}
		<section data-testid="dashboard-attention">
			<h2 class="heading-section">Needs attention</h2>
			<div class="mt-3 grid gap-3 md:grid-cols-2">
				{#each attentionItems as item (item.id)}
					<article class="rounded-box border border-warning/30 bg-warning/8 p-4">
						<h3 class="heading-panel">{item.title}</h3>
						<p class="mt-1 text-sm leading-relaxed text-muted">
							{item.description}
						</p>
						<div class="mt-2 -ml-3 flex flex-wrap gap-1">
							<a href={item.href} class="btn btn-ghost btn-sm">
								{item.linkLabel}
							</a>
							{#if item.onDismiss}
								<button
									type="button"
									class="btn btn-ghost btn-sm text-muted"
									onclick={item.onDismiss}
								>
									{item.dismissLabel}
								</button>
							{/if}
						</div>
					</article>
				{/each}
			</div>
		</section>
	{/if}
{/snippet}
