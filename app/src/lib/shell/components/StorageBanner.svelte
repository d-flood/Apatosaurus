<script lang="ts">
	import X from 'phosphor-svelte/lib/X';
	import { page } from '$app/state';
	import { resolve } from '$app/paths';
	import MoveProjectsDialog from '$lib/backup/components/MoveProjectsDialog.svelte';
	import { signInCompletion } from '$lib/backup/sign-in-completion.svelte';
	import { beginSignIn, providerLabel } from '$lib/backup/storage-account-auth';
	import { syncService } from '$lib/backup/sync-service.svelte';
	import { isBrowserOnly } from '$lib/backup/sync-status';
	import { readLastUsedLocationId } from '$lib/shell/last-used-location';
	import { networkStatus } from '$lib/shell/network-status.svelte';
	import {
		deriveStorageBanner,
		readStorageBannerDismissed,
		recordStorageBannerDismissed,
	} from '$lib/shell/storage-banner';

	let dismissed = $state(readStorageBannerDismissed());
	let moveDestinationId = $state<string | null>(null);
	let offeredSignIn = signInCompletion.lastCompleted;
	const projects = $derived(syncService.projects);
	const storage = $derived(syncService.storage);
	const browserOnly = $derived(
		projects.filter(project => isBrowserOnly(storage.byProject.get(project.id)))
	);
	const banner = $derived(
		deriveStorageBanner({
			...storage,
			projectIds: projects.map(project => project.id),
			reconnectAccountIds: new Set(
				storage.locations.flatMap(location =>
					location.accountId && syncService.reconnectLocationIds.has(location.id)
						? [location.accountId]
						: []
				)
			),
			unavailableIds: new Set(
				syncService.destinations
					.filter(location => location.issue)
					.map(location => location.id)
			),
			lastUsedLocationId: readLastUsedLocationId(),
			dismissed,
		})
	);
	const affected = $derived.by(() => {
		if (!banner || !('account' in banner)) return browserOnly;
		const account = banner.account;
		return projects.filter(
			project => syncService.projectLocation(project.id)?.accountId === account.id
		);
	});

	$effect(() => {
		const completed = signInCompletion.lastCompleted;
		if (
			!completed ||
			completed === offeredSignIn ||
			completed.driveAccess ||
			!syncService.projectsReady ||
			!syncService.canUseDestination(completed.location.id)
		)
			return;
		offeredSignIn = completed;
		if (browserOnly.length) moveDestinationId = completed.location.id;
	});
</script>

{#if syncService.storageReady && !syncService.loadError && banner && affected.length && page.url.pathname !== '/data' && !page.url.pathname.endsWith('/location')}
	<section aria-label="Storage" class="border-b border-base-300 bg-base-200">
		<div
			class="mx-auto flex max-w-6xl flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2 sm:px-4 text-sm"
		>
			<p class="min-w-0 flex-1 basis-32 wrap-anywhere">
				{#if affected.length === 1}
					<a
						class="link font-medium"
						href={resolve('/projects/[id]/location', { id: affected[0].id })}
						>{affected[0].name}</a
					>
				{:else}
					<a class="link font-medium" href={resolve('/data')}
						>{affected.length} projects</a
					>
				{/if}
				{#if 'account' in banner}
					· {providerLabel(banner.account.provider)} · {banner.account.email}
					· {banner.kind === 'signed-out' ? 'Signed out' : 'Reconnect account'}. Sync is
					paused.
				{:else}
					{affected.length === 1 ? 'is' : 'are'} saved only in this browser.
				{/if}
			</p>
			{#if 'account' in banner}
				{@const account = banner.account}
				<button
					class="btn btn-sm btn-warning"
					disabled={!networkStatus.online || signInCompletion.completing}
					onclick={() => beginSignIn(account.provider, { loginHint: account.email })}
					>{banner.kind === 'signed-out' ? 'Sign in' : 'Reconnect'}</button
				>
			{:else}
				{#if banner.kind === 'move'}
					{@const destination = banner.destination}
					<button
						class="btn btn-sm btn-outline"
						onclick={() => (moveDestinationId = destination.id)}
						>Choose projects to sync</button
					>
				{:else}
					<a class="btn btn-sm btn-outline" href={resolve('/data')}>Keep a copy</a>
				{/if}
				<button
					class="btn btn-sm btn-ghost max-sm:btn-square"
					aria-label="Dismiss"
					onclick={() => {
						recordStorageBannerDismissed();
						dismissed = true;
					}}
					><X size={16} class="sm:hidden" /><span class="max-sm:hidden">Dismiss</span
					></button
				>
			{/if}
		</div>
	</section>
{/if}

{#if moveDestinationId}
	<MoveProjectsDialog
		projects={browserOnly}
		bind:destinationId={moveDestinationId}
		onclose={() => (moveDestinationId = null)}
	/>
{/if}
