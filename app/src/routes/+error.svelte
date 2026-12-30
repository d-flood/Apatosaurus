<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import ErrorScreen from '$lib/shell/components/ErrorScreen.svelte';
	import { networkStatus } from '$lib/shell/network-status.svelte';

	const detail = $derived(page.error?.message ?? '');
	// Chromium, Firefox, Safari and Vite each word a failed code download differently.
	const downloadFailed = $derived(
		/dynamically imported module|importing a module script failed|unable to preload css/i.test(
			detail
		)
	);
	const title = $derived(
		page.status === 404
			? 'Page not found'
			: downloadFailed
				? "This page didn't download"
				: "This page didn't load"
	);
</script>

<svelte:head><title>{title} · Apatosaurus</title></svelte:head>

{#if page.status === 404}
	<ErrorScreen {title} message="Nothing exists at this address. The link may be old or mistyped.">
		{#snippet actions()}
			<a href={resolve('/')} class="btn btn-primary">Go to home</a>
			<a href={resolve('/projects')} class="btn btn-ghost">View projects</a>
		{/snippet}
	</ErrorScreen>
{:else if downloadFailed}
	<ErrorScreen
		{title}
		message={networkStatus.online
			? 'Check your connection, then reload the page.'
			: "You're offline, and this page isn't saved for offline use yet. Reconnect, then reload the page."}
		{detail}
	/>
{:else}
	<ErrorScreen {title} {detail} />
{/if}
