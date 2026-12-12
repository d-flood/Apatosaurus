<script lang="ts">
	import { fetchAndPrepareIgntpImport } from '$lib/igntp/igntp-import';
	import IgntpImportPanel from '$lib/igntp/IgntpImportPanel.svelte';
	import { flattenIgntpCatalogEntries, igntpCatalog } from '$lib/igntp/catalog';
	import ProjectSelector from '$lib/shell/components/ProjectSelector.svelte';
	import ImportResults from '$lib/transcription/components/ImportResults.svelte';
	import { ImportSession } from '$lib/transcription/import-session.svelte';

	let { data }: { data: { projectId?: string } } = $props();
	const session = new ImportSession();
	const entries = new Map(flattenIgntpCatalogEntries().map(entry => [entry.path, entry]));
	const showResults = $derived(session.busy || !!session.results.length || !!session.error);

	function handleImport(paths: string[]) {
		return session.run(
			paths.map(path => {
				const entry = entries.get(path);
				return {
					fileName: entry?.fileName ?? path,
					duplicateKey: entry?.duplicateKey,
					read: async () => {
						if (!entry?.isSupported) throw new Error('Catalog entry unavailable.');
						return fetchAndPrepareIgntpImport(entry, {
							signal: AbortSignal.timeout(20_000),
						});
					},
				};
			})
		);
	}
</script>

<div
	class="mb-6 flex min-h-0 flex-1 flex-col gap-4 lg:grid lg:grid-rows-[auto_minmax(0,1fr)] {showResults
		? 'lg:grid-cols-[minmax(0,1fr)_22rem]'
		: 'lg:grid-cols-1'}"
>
	<div class="max-w-md lg:col-span-full">
		<ProjectSelector
			label="Import into project"
			requestedId={data.projectId}
			disabled={session.busy}
			onChoose={session.choose}
		/>
	</div>
	{#if showResults}
		<aside
			class="max-h-60 shrink-0 overflow-y-auto lg:col-start-2 lg:row-start-2 lg:max-h-none"
		>
			<ImportResults {session} />
		</aside>
	{/if}
	<div class="min-h-0 flex-1 lg:col-start-1 lg:row-start-2">
		<IgntpImportPanel
			catalog={igntpCatalog}
			importedKeys={Array.from(session.existing?.keys() ?? [])}
			isImporting={session.busy}
			disabled={!session.ready}
			onImport={handleImport}
		/>
	</div>
</div>
