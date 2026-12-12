<script lang="ts">
	import {
		addDeviceLocation,
		addTeamLocation,
		browseTeamFolders,
		inspectGoogleTeamFolder,
		reconnectDeviceLocation,
		signOutAccount,
		type GoogleTeamFolder,
	} from '$lib/backup/location-connections';
	import { beginSignIn, issueToken, providerLabel } from '$lib/backup/storage-account-auth';
	import { signInCompletion } from '$lib/backup/sign-in-completion.svelte';
	import StorageSignInButtons from '$lib/backup/components/StorageSignInButtons.svelte';
	import {
		hasDriveScope,
		pickGoogleFolder,
		requestDriveAccess,
		teamLocationAccounts,
	} from '$lib/backup/google-team-locations';
	import type { FolderListing } from '$lib/backup/folder-browser';
	import { LOCATION_ROOT_FOLDER_ID } from '$lib/backup/providers/provider';
	import { syncService } from '$lib/backup/sync-service.svelte';
	import { networkStatus } from '$lib/shell/network-status.svelte';
	import { type ProjectLocation, type StorageAccount } from '$lib/storage/project-locations';
	import { isLocalFolderProviderSupported } from '$lib/shell/capabilities';
	const accounts = $derived(syncService.storage.accounts);
	const locations = $derived(syncService.storage.locations);
	let handledDriveAccess = signInCompletion.lastCompleted;
	let signOutDialog = $state<HTMLDialogElement>();
	let signingOutAccount = $state<StorageAccount | null>(null);
	let removeOnSignOut = $state(false);
	let isSigningOut = $state(false);
	let signOutError = $state<string | null>(null);
	let isAddingLocation = $state(false);
	let reconnectingLocationId = $state<string | null>(null);
	let locationError = $state<string | null>(null);
	let teamDialog = $state<HTMLDialogElement>();
	let teamAccountId = $state('');
	let teamFolderId = $state(LOCATION_ROOT_FOLDER_ID);
	let teamListing = $state.raw<FolderListing | null>(null);
	let isBrowsingTeam = $state(false);
	let isAddingTeam = $state(false);
	let teamError = $state<string | null>(null);
	let googleFolder = $state.raw<GoogleTeamFolder | null>(null);
	let isPickingGoogleFolder = $state(false);
	const teamAccounts = $derived(teamLocationAccounts(accounts));
	const cloudLocations = $derived(locations.filter(location => location.kind !== 'device'));
	const deviceLocations = $derived(locations.filter(location => location.kind === 'device'));
	const teamAccount = $derived(teamAccounts.find(account => account.id === teamAccountId));
	const teamFolderSegments = $derived(
		teamFolderId === LOCATION_ROOT_FOLDER_ID ? [] : teamFolderId.split('/')
	);
	function accountLabel(location: ProjectLocation): string {
		const account = accountFor(location);
		return account
			? `${providerLabel(account.provider)} · ${account.email}`
			: 'Signed-out account';
	}

	function accountFor(location: ProjectLocation): StorageAccount | undefined {
		return location.accountId
			? syncService.storage.byAccount.get(location.accountId)
			: undefined;
	}

	function accountNeedsReconnect(accountId: string): boolean {
		return locations.some(
			location => location.accountId === accountId && locationNeedsReconnect(location.id)
		);
	}

	$effect(() => {
		const completed = signInCompletion.lastCompleted;
		if (completed?.driveAccess && completed !== handledDriveAccess) {
			handledDriveAccess = completed;
			void continueDriveAccess(completed.accountId);
		}
	});

	async function continueDriveAccess(accountId: string) {
		await syncService.refreshStorage();
		const account = teamAccounts.find(candidate => candidate.id === accountId);
		if (account && hasDriveScope(account)) {
			openTeamLocation(account.id);
			void chooseGoogleFolder();
		}
	}

	function openSignOut(account: StorageAccount) {
		signingOutAccount = account;
		removeOnSignOut = false;
		signOutError = null;
		signOutDialog?.showModal();
	}

	async function confirmSignOut(event: SubmitEvent) {
		event.preventDefault();
		if (!signingOutAccount || isSigningOut) return;
		isSigningOut = true;
		signOutError = null;
		try {
			await signOutAccount(signingOutAccount.id, removeOnSignOut);
			signOutDialog?.close();
		} catch (cause) {
			signOutError = cause instanceof Error ? cause.message : 'Sign-out did not complete.';
		} finally {
			isSigningOut = false;
			await syncService.refreshStorage();
		}
	}

	function locationNeedsReconnect(id: string) {
		return syncService.reconnectLocationIds.has(id);
	}
	async function addFolderLocation() {
		isAddingLocation = true;
		locationError = null;
		try {
			await addDeviceLocation();
			await syncService.refreshStorage();
		} catch (cause) {
			if (cause instanceof DOMException && cause.name === 'AbortError') return;
			locationError = cause instanceof Error ? cause.message : 'Failed to add the folder.';
		} finally {
			isAddingLocation = false;
		}
	}

	function openTeamLocation(accountId = teamAccounts[0]?.id ?? '') {
		teamAccountId = accountId;
		teamDialog?.showModal();
		selectTeamAccount();
	}

	function selectTeamAccount() {
		teamError = null;
		googleFolder = null;
		if (teamAccount?.provider === 'dropbox') void browseTeam(LOCATION_ROOT_FOLDER_ID);
	}

	async function chooseGoogleFolder() {
		const account = teamAccount;
		if (!account || isPickingGoogleFolder) return;
		if (!hasDriveScope(account)) {
			requestDriveAccess(account);
			return;
		}
		isPickingGoogleFolder = true;
		teamError = null;
		teamDialog?.close();
		try {
			const token = await issueToken(account.id, 'google', false);
			const folderId = await pickGoogleFolder(token.accessToken);
			if (folderId) googleFolder = await inspectGoogleTeamFolder(account.id, folderId);
		} catch (cause) {
			teamError = cause instanceof Error ? cause.message : 'The folder could not be opened.';
		} finally {
			isPickingGoogleFolder = false;
			teamDialog?.showModal();
		}
	}

	async function browseTeam(folderId: string) {
		teamFolderId = folderId;
		teamListing = null;
		teamError = null;
		isBrowsingTeam = true;
		try {
			teamListing = await browseTeamFolders(teamAccountId, folderId);
		} catch (cause) {
			teamError = cause instanceof Error ? cause.message : 'Folders could not be listed.';
		} finally {
			isBrowsingTeam = false;
		}
	}

	function browseTeamUp() {
		void browseTeam(teamFolderSegments.slice(0, -1).join('/') || LOCATION_ROOT_FOLDER_ID);
	}

	async function confirmTeamLocation(event: SubmitEvent) {
		event.preventDefault();
		const folderId =
			teamAccount?.provider === 'google'
				? googleFolder?.id
				: teamFolderId === LOCATION_ROOT_FOLDER_ID
					? undefined
					: teamFolderId;
		if (isAddingTeam || !folderId) return;
		isAddingTeam = true;
		teamError = null;
		try {
			await addTeamLocation(teamAccountId, folderId);
			teamDialog?.close();
			await syncService.refreshStorage();
		} catch (cause) {
			teamError = cause instanceof Error ? cause.message : 'Failed to add the team location.';
		} finally {
			isAddingTeam = false;
		}
	}

	async function reconnectLocation(locationId: string) {
		reconnectingLocationId = locationId;
		locationError = null;
		try {
			await reconnectDeviceLocation(locationId);
		} catch (cause) {
			if (cause instanceof DOMException && cause.name === 'AbortError') return;
			locationError = cause instanceof Error ? cause.message : 'Failed to reconnect.';
		} finally {
			reconnectingLocationId = null;
		}
	}
</script>

<section class="rounded-box border border-base-300/60 bg-base-100 p-5 shadow-sm">
	<h2 class="font-serif text-xl font-semibold">Storage accounts</h2>
	<p class="mt-1 text-sm text-base-content/80">
		Signing in opens projects from connected folders. Existing browser projects stay here until
		you choose to move them.
	</p>
	{#if signInCompletion.completing}
		<div class="mt-4 flex items-center gap-2 text-sm text-base-content/80">
			<span class="loading loading-spinner loading-sm"></span>Finishing sign-in...
		</div>
	{/if}
	{#if accounts.length > 0}
		<ul class="mt-4 divide-y divide-base-300/60">
			{#each accounts as account (account.id)}
				<li class="flex flex-wrap items-center justify-between gap-3 py-3">
					<div class="min-w-0">
						<div class="break-words font-medium">{account.displayName}</div>
						<div class="break-all text-sm text-base-content/80">
							{providerLabel(account.provider)} · {account.email}
						</div>
					</div>
					<div class="flex flex-wrap gap-2">
						{#if !account.signedIn}
							<span class="badge badge-ghost badge-sm self-center"> Signed out </span>
							<button
								type="button"
								class="btn btn-outline btn-sm"
								disabled={!networkStatus.online || signInCompletion.completing}
								onclick={() =>
									beginSignIn(account.provider, { loginHint: account.email })}
							>
								Sign in
							</button>
						{:else}
							{#if accountNeedsReconnect(account.id)}
								<button
									type="button"
									class="btn btn-warning btn-sm"
									disabled={!networkStatus.online || signInCompletion.completing}
									onclick={() =>
										beginSignIn(account.provider, { loginHint: account.email })}
								>
									Reconnect
								</button>
							{/if}
							<button
								type="button"
								class="btn btn-ghost btn-sm"
								onclick={() => openSignOut(account)}
							>
								Sign out
							</button>
						{/if}
					</div>
				</li>
			{/each}
		</ul>
	{/if}
	{#if cloudLocations.length > 0}
		<h3 class="mt-5 text-sm font-semibold">Locations</h3>
		<p class="sr-only">Projects already in a location download to this device.</p>
		<ul class="mt-1 divide-y divide-base-300/60">
			{#each cloudLocations as location (location.id)}
				<li class="min-w-0 py-3">
					<div class="break-words font-medium">{location.displayPath}</div>
					<div class="text-xs text-base-content/80">
						{location.kind === 'team' ? 'Team · ' : ''}{accountLabel(location)}
					</div>
				</li>
			{/each}
		</ul>
	{/if}
	{#if teamAccounts.length > 0}
		<button
			type="button"
			class="btn btn-outline btn-sm mt-3 w-full"
			disabled={!networkStatus.online}
			onclick={() => openTeamLocation()}
		>
			Add team location
		</button>
	{/if}
	<div class="mt-5">
		<StorageSignInButtons />
	</div>
</section>
<section class="rounded-box border border-base-300/60 bg-base-100 p-5 shadow-sm">
	<h2 class="font-serif text-xl font-semibold">Folder on this computer</h2>
	<p class="mt-2 text-sm">
		Choose a folder to sync files outside this browser. Selecting it again restores projects
		removed from this device. Anyone with access to the folder can read its files.
	</p>
	{#if locationError}
		<div class="alert alert-error mt-3 py-2 text-sm" role="alert">
			{locationError}
		</div>
	{/if}
	{#if deviceLocations.length === 0}
		<p class="mt-4 text-sm text-base-content/80">
			{isLocalFolderProviderSupported()
				? 'No folders yet.'
				: 'This browser cannot connect a computer folder. You can still export a ZIP.'}
		</p>
	{:else}
		<ul class="mt-4 divide-y divide-base-300/60">
			{#each deviceLocations as location (location.id)}
				<li class="flex flex-wrap items-center justify-between gap-3 py-3">
					<div class="min-w-0 truncate font-medium">
						{location.displayPath}
					</div>
					{#if locationNeedsReconnect(location.id)}
						<button
							type="button"
							class="btn btn-warning btn-sm"
							disabled={reconnectingLocationId === location.id}
							onclick={() => reconnectLocation(location.id)}
						>
							Reconnect
						</button>
					{/if}
				</li>
			{/each}
		</ul>
	{/if}
	{#if isLocalFolderProviderSupported()}
		<button
			type="button"
			class="btn btn-outline btn-sm mt-4 w-full"
			disabled={isAddingLocation}
			onclick={addFolderLocation}
		>
			{isAddingLocation ? 'Adding folder...' : 'Add folder on this computer'}
		</button>
	{/if}
</section>
<dialog
	bind:this={signOutDialog}
	class="modal modal-bottom sm:modal-middle"
	aria-label="Sign out"
	oncancel={event => isSigningOut && event.preventDefault()}
>
	<form class="modal-box w-full max-w-md space-y-3" onsubmit={confirmSignOut}>
		<h3 class="font-serif text-lg font-bold">Sign out of {signingOutAccount?.email}</h3>
		<p class="text-sm text-base-content/80">What should happen to this account's projects?</p>
		<label class="flex cursor-pointer items-start gap-3">
			<input
				type="radio"
				class="radio radio-sm mt-0.5"
				name="sign-out-projects"
				value={false}
				bind:group={removeOnSignOut}
				disabled={isSigningOut}
			/>
			<span>
				<span class="block text-sm font-medium">Keep on this device</span>
				<span class="block text-xs text-base-content/80">
					Stops syncing until you sign in again.
				</span>
			</span>
		</label>
		<label class="flex cursor-pointer items-start gap-3">
			<input
				type="radio"
				class="radio radio-sm mt-0.5"
				name="sign-out-projects"
				value={true}
				bind:group={removeOnSignOut}
				disabled={isSigningOut}
			/>
			<span>
				<span class="block text-sm font-medium">Remove from this device</span>
				<span class="block text-xs text-base-content/80">
					Deletes local copies only. Cloud copies are kept.
				</span>
			</span>
		</label>
		{#if signOutError}
			<p class="text-sm text-error" role="alert">{signOutError}</p>
		{/if}
		<div class="modal-action mt-2">
			<button
				type="button"
				class="btn btn-sm btn-ghost"
				disabled={isSigningOut}
				onclick={() => signOutDialog?.close()}
			>
				Cancel
			</button>
			<button type="submit" class="btn btn-sm btn-primary" disabled={isSigningOut}>
				{isSigningOut ? 'Signing out...' : 'Sign out'}
			</button>
		</div>
	</form>
</dialog>

<dialog
	bind:this={teamDialog}
	class="modal modal-bottom sm:modal-middle"
	aria-label="Add team location"
	oncancel={event => isAddingTeam && event.preventDefault()}
>
	<form class="modal-box w-full max-w-lg space-y-3" onsubmit={confirmTeamLocation}>
		<h3 class="font-serif text-lg font-bold">Add team location</h3>
		{#if teamAccounts.length > 1}
			<label class="block text-sm font-medium" for="team-account">Account</label>
			<select
				id="team-account"
				class="select select-sm w-full"
				bind:value={teamAccountId}
				onchange={selectTeamAccount}
				disabled={isAddingTeam}
			>
				{#each teamAccounts as account (account.id)}
					<option value={account.id}>
						{providerLabel(account.provider)} · {account.displayName} · {account.email}
					</option>
				{/each}
			</select>
		{/if}
		{#if teamAccount?.provider === 'google'}
			<p class="text-sm text-base-content/80">Pick a shared Google Drive folder.</p>
			{#if !hasDriveScope(teamAccount)}
				<p class="text-sm text-base-content/80">
					Google will ask for full Drive access, including permission to read, edit and
					delete files across your Drive. Continue only if you want this access for team
					folders.
				</p>
			{/if}
			<div class="flex flex-wrap items-center gap-3">
				<button
					type="button"
					class="btn btn-outline btn-sm"
					disabled={isPickingGoogleFolder || isAddingTeam}
					onclick={chooseGoogleFolder}
				>
					{hasDriveScope(teamAccount) ? 'Choose folder' : 'Continue to Google'}
				</button>
				{#if googleFolder}
					<span class="min-w-0 truncate text-sm" aria-label="Chosen folder">
						{googleFolder.name}
					</span>
					{#if googleFolder.hasMarker}
						<span class="badge badge-primary badge-sm">Location</span>
					{/if}
				{/if}
			</div>
		{:else}
			<p class="text-sm text-base-content/80">Open a shared Dropbox folder.</p>
			<p class="sr-only">Folders marked Location already hold projects.</p>
			<div class="flex items-center gap-2">
				<button
					type="button"
					class="btn btn-ghost btn-sm"
					disabled={teamFolderSegments.length === 0 || isBrowsingTeam || isAddingTeam}
					onclick={browseTeamUp}
				>
					Up
				</button>
				<span class="min-w-0 truncate font-mono text-sm" aria-label="Current folder">
					/{teamFolderSegments.join('/')}
				</span>
			</div>
			<ul
				class="max-h-72 divide-y divide-base-300/60 overflow-y-auto rounded-box border border-base-300/60"
				aria-label="Folders"
			>
				{#if isBrowsingTeam}
					<li class="flex items-center gap-2 p-3 text-sm text-base-content/80">
						<span class="loading loading-spinner loading-sm"></span>Loading folders...
					</li>
				{:else if teamListing && teamListing.folders.length === 0}
					<li class="p-3 text-sm text-base-content/80">No folders here.</li>
				{:else if teamListing}
					{#each teamListing.folders as folder (folder.id)}
						<li>
							<button
								type="button"
								class="flex w-full items-center justify-between gap-3 p-3 text-left text-sm hover:bg-base-200"
								disabled={isAddingTeam}
								onclick={() => browseTeam(folder.id)}
							>
								<span class="min-w-0 truncate">{folder.name}</span>
								{#if folder.hasMarker}
									<span class="badge badge-primary badge-sm">Location</span>
								{/if}
							</button>
						</li>
					{/each}
				{/if}
			</ul>
		{/if}
		{#if teamError}
			<p class="text-sm text-error" role="alert">{teamError}</p>
		{/if}
		<div class="modal-action mt-2 flex-wrap">
			<button
				type="button"
				class="btn btn-sm btn-ghost"
				disabled={isAddingTeam}
				onclick={() => teamDialog?.close()}
			>
				Cancel
			</button>
			<button
				type="submit"
				class="btn btn-sm btn-primary"
				disabled={isAddingTeam ||
					(teamAccount?.provider === 'google'
						? !googleFolder
						: !teamListing || teamFolderSegments.length === 0)}
			>
				{#if isAddingTeam}
					Adding...
				{:else if (teamAccount?.provider === 'google' ? googleFolder : teamListing)?.hasMarker}
					Add team location
				{:else}
					Make this a team location
				{/if}
			</button>
		</div>
	</form>
</dialog>
