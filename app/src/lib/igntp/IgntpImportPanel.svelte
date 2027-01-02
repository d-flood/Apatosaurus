<script lang="ts">
	import { SvelteSet } from 'svelte/reactivity';

	import type { IgntpCatalog, IgntpCatalogEntry } from '$lib/igntp/types';

	interface Props {
		catalog: IgntpCatalog;
		importedKeys?: string[];
		isImporting?: boolean;
		disabled?: boolean;
		onImport: (entries: IgntpCatalogEntry[]) => void | Promise<void>;
	}

	let {
		catalog,
		importedKeys = [],
		isImporting = false,
		disabled = false,
		onImport,
	}: Props = $props();
	let query = $state('');
	let reviewing = $state(false);
	let selectedPaths = $state.raw(new Set<string>());
	const openGroups = new SvelteSet<string>();

	const importedKeySet = $derived(new Set(importedKeys));
	const selected = $derived(
		catalog.groups
			.flatMap(group => group.entries)
			.filter(entry => selectedPaths.has(entry.path) && isImportable(entry))
	);
	const shownGroups = $derived(
		catalog.groups
			.map(group => ({
				name: group.name.replace(/_transcriptions$/, '').replaceAll('_', ' '),
				entries: group.entries.filter(entry =>
					reviewing ? selected.includes(entry) : matchesQuery(entry)
				),
			}))
			.filter(group => group.entries.length > 0)
	);
	const openAll = $derived(reviewing || !!query.trim() || shownGroups.length === 1);

	function matchesQuery(entry: IgntpCatalogEntry): boolean {
		const wanted = query.trim().toLocaleLowerCase();
		return [entry.fileName, entry.siglum, entry.title].some(field =>
			field.toLocaleLowerCase().includes(wanted)
		);
	}

	function isAlreadyImported(entry: IgntpCatalogEntry): boolean {
		return entry.matchKeys.some(key => importedKeySet.has(key));
	}

	function isImportable(entry: IgntpCatalogEntry): boolean {
		return entry.isSupported && !isAlreadyImported(entry);
	}

	function toggleGroup(name: string, open: boolean) {
		if (openAll) return;
		if (open) openGroups.add(name);
		else openGroups.delete(name);
	}

	function select(entries: IgntpCatalogEntry[], checked: boolean) {
		const next = new Set(selectedPaths);
		for (const { path } of entries) {
			if (checked) next.add(path);
			else next.delete(path);
		}
		selectedPaths = next;
	}

	async function handleImport() {
		if (disabled || isImporting || !selected.length) return;
		await onImport(selected);
		reviewing = false;
	}
</script>

<section class="space-y-4" aria-label="IGNTP library">
	<label class="input w-full">
		<span class="label">Search</span>
		<input
			type="search"
			class="grow"
			placeholder="Siglum, title or file name"
			aria-label="Search the IGNTP library"
			bind:value={query}
			disabled={reviewing}
		/>
	</label>

	{#each shownGroups as group (group.name)}
		{@const importable = group.entries.filter(isImportable)}
		{@const allSelected =
			importable.length > 0 && importable.every(entry => selectedPaths.has(entry.path))}
		<details
			class="collapse-arrow collapse border border-base-300 bg-base-100"
			bind:open={
				() => openAll || openGroups.has(group.name), open => toggleGroup(group.name, open)
			}
		>
			<summary class="collapse-title">
				<h2 class="heading-section inline">{group.name}</h2>
				<span class="text-muted ml-2 text-sm">{group.entries.length}</span>
			</summary>
			<div class="collapse-content space-y-2">
				<button
					type="button"
					class="btn btn-sm btn-ghost"
					disabled={disabled || isImporting || !importable.length}
					onclick={() => select(importable, !allSelected)}
				>
					{allSelected ? 'Clear these' : `Select all ${importable.length}`}
				</button>
				<ul class="divide-y divide-base-300 rounded-box border border-base-300 bg-base-100">
					{#each group.entries as entry (entry.path)}
						{@const importedAlready = isAlreadyImported(entry)}
						<li
							class="[contain-intrinsic-block-size:auto_4rem] [content-visibility:auto]"
						>
							<label
								class={[
									'flex items-center gap-3 px-4 py-2.5',
									isImportable(entry) && 'cursor-pointer hover:bg-base-200',
								]}
							>
								<input
									type="checkbox"
									class="checkbox checkbox-sm"
									checked={selectedPaths.has(entry.path) && isImportable(entry)}
									disabled={disabled || isImporting || !isImportable(entry)}
									onchange={event => select([entry], event.currentTarget.checked)}
								/>
								<span class="w-20 shrink-0 font-semibold">{entry.siglum}</span>
								<span class="min-w-0 flex-1">
									{entry.title}
									<span class="text-muted block text-sm break-all"
										>{entry.fileName}</span
									>
								</span>
								{#if importedAlready}
									<span class="text-muted text-sm">Already here</span>
								{:else if !entry.isSupported}
									<span class="text-sm"
										>{entry.unsupportedReason ?? 'Unsupported'}</span
									>
								{/if}
							</label>
						</li>
					{/each}
				</ul>
			</div>
		</details>
	{:else}
		<p class="rounded-box bg-base-200 px-4 py-8 text-center">
			{reviewing ? 'Nothing selected.' : 'No transcription matches this search.'}
		</p>
	{/each}

	<div
		class="sticky bottom-0 flex flex-wrap items-center justify-end gap-2 border-t border-base-300 bg-base-100 py-3"
	>
		{#if reviewing || selected.length}
			<button
				type="button"
				class="btn btn-ghost"
				aria-pressed={reviewing}
				onclick={() => (reviewing = !reviewing)}
			>
				{reviewing ? 'Back to the library' : 'Show selected'}
			</button>
		{/if}
		<button
			type="button"
			class="btn btn-primary"
			disabled={disabled || isImporting || !selected.length}
			onclick={handleImport}
		>
			{#if isImporting}
				Adding…
			{:else if selected.length}
				Add {selected.length}
				{selected.length === 1 ? 'transcription' : 'transcriptions'}
			{:else}
				Add transcriptions
			{/if}
		</button>
	</div>
</section>
