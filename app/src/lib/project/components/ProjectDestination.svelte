<script lang="ts">
	import { resolve } from '$app/paths';
	import { syncService } from '$lib/backup/sync-service.svelte';
	import { isLocalFolderProviderSupported } from '$lib/shell/capabilities';
	import { addDeviceLocation } from '$lib/backup/location-connections';

	let {
		value = $bindable(),
		label = 'Location',
		move = false,
		excludeId,
		disabled = false,
		busy = $bindable(false),
		approved = $bindable(false),
	}: {
		value: string;
		label?: string;
		move?: boolean;
		excludeId?: string;
		disabled?: boolean;
		busy?: boolean;
		approved?: boolean;
	} = $props();

	const options = $derived(syncService.destinations.filter(option => option.id !== excludeId));
	const selected = $derived(options.find(option => option.id === value));
	let error = $state('');

	async function chooseFolder() {
		error = '';
		busy = true;
		try {
			const folder = await addDeviceLocation();
			await syncService.refreshStorage();
			value = folder.id;
		} catch (cause) {
			if (!(cause instanceof DOMException && cause.name === 'AbortError'))
				error = cause instanceof Error ? cause.message : 'Could not open the folder.';
		} finally {
			busy = false;
		}
	}
</script>

<div class="min-w-0 space-y-2 text-sm">
	<label class="grid grid-cols-1 min-w-0 gap-1">
		<span class="font-medium">{label}</span>
		<select
			class="select w-full min-w-0 max-w-full h-auto! min-h-9 py-1.5! pr-8! whitespace-normal! wrap-anywhere leading-normal!"
			aria-label={label}
			bind:value
			onchange={() => (approved = false)}
			disabled={disabled || busy}
		>
			<option value="" disabled={move}
				>{move ? 'Choose a folder' : 'This browser only'}</option
			>
			{#each options as option (option.id)}
				<option
					class="whitespace-normal! wrap-anywhere"
					value={option.id}
					disabled={!!option.issue}
				>
					{option.label}{option.issue ? ' · ' + option.issue : ''}
				</option>
			{/each}
		</select>
	</label>
	{#if !value && !move}
		<p>Clearing site data deletes this copy. Export a ZIP to keep a separate copy.</p>
	{:else if value && (!selected || selected.issue)}
		<p role="alert">
			{selected?.issue ?? 'Folder unavailable'}. Choose another location or reconnect in
			<a href={resolve('/data')} class="link">Data &amp; Storage</a>.
		</p>
	{:else if selected}
		<p class="wrap-anywhere text-muted supports-[appearance:base-select]:hidden">
			{selected.label}
		</p>
		{#if selected.kind === 'team'}
			<p class="alert alert-warning text-sm">
				People with access to this shared folder can see the entire project and its
				versions. Editors can change or delete files.
			</p>
			<label class="flex items-center gap-2"
				><input
					class="checkbox checkbox-sm"
					type="checkbox"
					bind:checked={approved}
					{disabled}
				/> Share with this folder’s members</label
			>
		{/if}
	{/if}
	{#if !move}
		<div class="flex flex-wrap gap-x-4 gap-y-2">
			{#if isLocalFolderProviderSupported()}
				<button
					type="button"
					class="link"
					disabled={disabled || busy}
					onclick={chooseFolder}>{busy ? 'Opening…' : 'Add a computer folder'}</button
				>
			{/if}
			<a class="link" href={resolve('/data')}>Connect an account</a>
		</div>
	{/if}
	{#if error}<p class="text-error" role="alert">{error}</p>{/if}
</div>
