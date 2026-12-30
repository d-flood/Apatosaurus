<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import type { Snippet } from 'svelte';

	let {
		title,
		message = 'Try reloading. If it keeps happening, the technical details below say what went wrong.',
		detail,
		actions,
	}: {
		title: string;
		message?: string;
		detail?: string;
		actions?: Snippet;
	} = $props();
</script>

<main class="container mx-auto max-w-2xl px-4 py-12 sm:py-20">
	<div role="alert">
		<h1 class="heading-page">{title}</h1>
		<p class="mt-3 leading-relaxed text-muted">{message}</p>
	</div>
	<div class="mt-6 flex flex-wrap gap-2">
		{#if actions}
			{@render actions()}
		{:else}
			<button type="button" class="btn btn-primary" onclick={() => location.reload()}
				>Reload page</button
			>
			{#if page.url.pathname !== '/'}
				<a href={resolve('/')} class="btn btn-ghost">Go to home</a>
			{/if}
		{/if}
	</div>
	{#if detail}
		<details class="mt-8 text-sm">
			<summary class="cursor-pointer text-muted">Technical details</summary>
			<pre
				class="mt-2 rounded-box border border-base-300 bg-base-200 p-3 text-xs whitespace-pre-wrap wrap-anywhere">{detail}</pre>
		</details>
	{/if}
</main>
