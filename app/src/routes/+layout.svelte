<script lang="ts">
	import { afterNavigate } from '$app/navigation';
	import favicon from '$lib/assets/favicon.ico';
	import { cbgmScheduler } from '$lib/cbgm/cbgm-scheduler.svelte';
	import { checkStoragePersistence } from '$lib/shell/capabilities';
	import { ensureLocalDbRuntime } from '$lib/db/runtime';
	import { signInCompletion } from '$lib/backup/sign-in-completion.svelte';
	import StorageSignInButtons from '$lib/backup/components/StorageSignInButtons.svelte';
	import { syncService } from '$lib/backup/sync-service.svelte';
	import { registerServiceWorker, scheduleCacheWarm } from '$lib/shell/sw-registration';
	import ErrorScreen from '$lib/shell/components/ErrorScreen.svelte';
	import IndexRebuildProgress from '$lib/shell/components/IndexRebuildProgress.svelte';
	import Navbar from '$lib/shell/components/Navbar.svelte';
	import StorageBanner from '$lib/shell/components/StorageBanner.svelte';
	import { onMount } from 'svelte';
	import '../app.css';

	let { children } = $props();

	let headerHeight = $state(0);
	let resetCrashedPage: (() => void) | null = null;

	afterNavigate(() => {
		syncService.notePageRendered();
		resetCrashedPage?.();
		resetCrashedPage = null;
	});

	function handlePageCrash(error: unknown, reset: () => void) {
		console.error('Page crashed:', error);
		resetCrashedPage = reset;
	}

	onMount(() => {
		void initializeApp();
		void signInCompletion.completeFromRedirect();
		void registerServiceWorker().then(registration => {
			if (registration) scheduleCacheWarm(registration, 'routes');
		});
	});

	async function resumeCbgmComputations() {
		const { persistCbgmComputations, refreshCbgmPresence } =
			await import('$lib/cbgm/cbgm-analysis-runs');
		persistCbgmComputations(cbgmScheduler);
		refreshCbgmPresence(cbgmScheduler);
		await cbgmScheduler.start();
	}

	async function initializeApp() {
		try {
			void checkStoragePersistence();
			await ensureLocalDbRuntime();
			resumeCbgmComputations().catch(error =>
				console.error('Failed to resume CBGM computations:', error)
			);
			await syncService.initLocalDB('local');
		} catch (err) {
			console.error('Failed to initialize local runtime:', err);
		}
	}
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
</svelte:head>

<div bind:offsetHeight={headerHeight}>
	<Navbar />
	<StorageBanner />

	{#if signInCompletion.error}
		<div class="mx-auto max-w-5xl px-4 pt-4">
			<div class="alert alert-error alert-vertical text-sm sm:alert-horizontal" role="alert">
				<div class="w-full flex-1 space-y-3">
					<p>{signInCompletion.error}</p>
					<div class="max-w-md"><StorageSignInButtons size="sm" /></div>
				</div>
				<button
					type="button"
					class="btn btn-ghost btn-xs"
					onclick={() => signInCompletion.dismissError()}>Dismiss</button
				>
			</div>
		</div>
	{/if}
</div>

<div style:--header-height="{headerHeight}px">
	<svelte:boundary onerror={handlePageCrash}>
		{@render children?.()}
		{#snippet failed(error)}
			<ErrorScreen
				title="This page stopped working"
				detail={error instanceof Error ? error.message : String(error)}
			/>
		{/snippet}
	</svelte:boundary>
</div>

<IndexRebuildProgress />
