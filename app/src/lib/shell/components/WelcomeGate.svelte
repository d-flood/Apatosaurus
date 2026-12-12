<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { signInCompletion } from '$lib/backup/sign-in-completion.svelte';
	import { syncService } from '$lib/backup/sync-service.svelte';
	import { ensureLocalDbRuntime } from '$lib/db/runtime';
	import { readWelcomeSkipped, shouldShowWelcome } from '$lib/shell/welcome-gate';
	import { onMount, type Snippet } from 'svelte';

	let { children }: { children: Snippet } = $props();

	let decided = $state(false);

	let runtimeReady = $state(false);

	onMount(() => {
		if (readWelcomeSkipped() || new URLSearchParams(window.location.search).has('missing')) {
			decided = true;
			return;
		}
		void ensureLocalDbRuntime().then(
			() => (runtimeReady = true),
			() => (decided = true)
		);
	});

	$effect(() => {
		if (decided || !runtimeReady) return;
		if (signInCompletion.completing || signInCompletion.error || syncService.loadError) {
			decided = true;
			return;
		}
		if (!syncService.projectsReady || !syncService.storageReady) return;
		if (
			!syncService.storage.locations.length &&
			shouldShowWelcome({
				accountCount: syncService.storage.accounts.length,
				projectCount: syncService.projects.length,
				skipped: readWelcomeSkipped(),
			})
		) {
			void goto(resolve('/welcome'), { replaceState: true });
			return;
		}
		decided = true;
	});
</script>

{#if decided}
	{@render children()}
{:else}
	<main class="mx-auto flex min-h-[60vh] max-w-6xl items-center justify-center p-4">
		<span class="loading loading-spinner loading-md" aria-label="Loading"></span>
	</main>
{/if}
