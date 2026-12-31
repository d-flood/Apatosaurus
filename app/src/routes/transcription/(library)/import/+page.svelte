<script lang="ts">
	import { igntpCatalog } from '$lib/igntp/catalog';
	import IgntpImportPanel from '$lib/igntp/IgntpImportPanel.svelte';
	import type { IgntpCatalogEntry } from '$lib/igntp/types';
	import ProjectSelector from '$lib/shell/components/ProjectSelector.svelte';
	import ImportResults from '$lib/transcription/components/ImportResults.svelte';
	import TeiFileDrop from '$lib/transcription/components/TeiFileDrop.svelte';
	import { ImportSession } from '$lib/transcription/import-session.svelte';
	import { prepareTeiImport, readTeiFile } from '$lib/transcription/tei-import';
	import { resolve } from '$app/paths';

	let { data }: { data: { projectId?: string; source: 'files' | 'igntp' } } = $props();
	const session = new ImportSession();
	const libraryCount = igntpCatalog.groups.reduce((sum, group) => sum + group.entries.length, 0);

	function sourceLink(source: 'files' | 'igntp') {
		const params = new URLSearchParams({ source });
		if (data.projectId) params.set('projectId', data.projectId);
		return resolve(`/transcription/import?${params}`);
	}

	async function readLibraryEntry(entry: IgntpCatalogEntry) {
		const response = await fetch(`/igntp/${entry.path}`, {
			signal: AbortSignal.timeout(20_000),
		});
		if (!response.ok) throw new Error(`This file did not load (${response.status}).`);
		const prepared = prepareTeiImport(await response.text(), entry);
		return {
			...prepared,
			matchKeys: entry.matchKeys,
			metadata: { ...prepared.metadata, title: entry.title },
		};
	}
</script>

<svelte:head><title>Add transcriptions</title></svelte:head>

<main class="container mx-auto max-w-4xl space-y-6 p-4 sm:py-8">
	<h1 class="heading-page">Add transcriptions</h1>

	<ProjectSelector
		label="Add to project"
		requestedId={data.projectId}
		allowDefault
		disabled={session.busy}
		onChoose={session.choose}
	/>

	<nav class="tabs tabs-box w-fit" aria-label="Where the transcriptions come from">
		{#each [['files', 'Your TEI files'], ['igntp', `IGNTP library (${libraryCount})`]] as const as [source, label] (source)}
			<a
				href={sourceLink(source)}
				class={['tab', data.source === source && 'tab-active']}
				aria-current={data.source === source ? 'page' : undefined}
				data-sveltekit-replacestate>{label}</a
			>
		{/each}
	</nav>

	<ImportResults {session} />

	{#if data.source === 'files'}
		<TeiFileDrop
			disabled={!session.ready}
			onFiles={files =>
				session.run(
					files.map(file => ({ fileName: file.name, read: () => readTeiFile(file) }))
				)}
		/>
	{:else}
		<IgntpImportPanel
			catalog={igntpCatalog}
			importedKeys={Array.from(session.existing?.keys() ?? [])}
			isImporting={session.busy}
			disabled={!session.ready}
			onImport={entries =>
				session.run(
					entries.map(entry => ({
						fileName: entry.fileName,
						matchKeys: entry.matchKeys,
						read: () => readLibraryEntry(entry),
					}))
				)}
		/>
	{/if}
</main>
