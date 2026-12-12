<script lang="ts">
	import FilePicker from '$lib/shell/components/FilePicker.svelte';
	import ProjectSelector, {
		type Destination,
	} from '$lib/shell/components/ProjectSelector.svelte';
	import ImportResults from '$lib/transcription/components/ImportResults.svelte';
	import { ImportSession } from '$lib/transcription/import-session.svelte';
	import {
		filePath,
		prepareLocalTeiImport,
		selectTeiFiles,
		type LocalTeiImportDefaults,
	} from '$lib/transcription/local-tei-import';

	let { data }: { data: { projectId?: string } } = $props();
	const session = new ImportSession();
	let files = $state.raw<File[]>([]);
	let defaults = $state<LocalTeiImportDefaults>({
		transcriber: '',
		repository: '',
		settlement: '',
		language: '',
	});
	let replaceExisting = $state(false);

	function choose(project: Destination | null) {
		replaceExisting = false;
		session.choose(project);
	}

	function handleFolderChange(event: Event) {
		files = selectTeiFiles((event.currentTarget as HTMLInputElement).files ?? []);
		session.results = [];
	}

	function handleImport() {
		const metadata = { ...defaults };
		return session.run(
			files.map(file => ({
				fileName: filePath(file),
				read: async () => prepareLocalTeiImport(file.name, await file.text(), metadata),
			})),
			replaceExisting
		);
	}
</script>

<div class="container mx-auto max-w-3xl space-y-6 p-4">
	<h1 class="text-2xl font-bold">Import TEI Folder</h1>

	<ProjectSelector
		label="Import into project"
		requestedId={data.projectId}
		disabled={session.busy}
		onChoose={choose}
	/>

	<FilePicker
		label="Folder"
		directory
		disabled={session.busy}
		onchange={handleFolderChange}
		testid="tei-folder-input"
	/>

	<label class="flex items-start gap-2 text-sm">
		<input
			type="checkbox"
			class="checkbox checkbox-sm mt-0.5"
			bind:checked={replaceExisting}
			disabled={session.busy}
		/>
		<span>
			Replace matching transcriptions in this project
			<span class="block text-base-content/70">
				Matched by siglum. Earlier content stays in version history.
			</span>
		</span>
	</label>

	<fieldset class="fieldset rounded-box border border-base-300 bg-base-200 p-4">
		<legend class="fieldset-legend text-lg">Defaults for missing metadata</legend>
		<p class="text-sm text-base-content/70">
			TEI headers take precedence. Title and siglum default to the file name.
		</p>
		<div class="grid gap-2 sm:grid-cols-2">
			<label class="input w-full">
				<span class="font-bold label">Transcriber</span>
				<input
					type="text"
					class="grow"
					bind:value={defaults.transcriber}
					disabled={session.busy}
				/>
			</label>
			<label class="input w-full">
				<span class="font-bold label">Repository</span>
				<input
					type="text"
					class="grow"
					bind:value={defaults.repository}
					disabled={session.busy}
				/>
			</label>
			<label class="input w-full">
				<span class="font-bold label">Settlement</span>
				<input
					type="text"
					class="grow"
					bind:value={defaults.settlement}
					disabled={session.busy}
				/>
			</label>
			<label class="input w-full">
				<span class="font-bold label">Language</span>
				<input
					type="text"
					class="grow"
					bind:value={defaults.language}
					disabled={session.busy}
				/>
			</label>
		</div>
	</fieldset>

	<button
		type="button"
		class="btn btn-success w-full"
		disabled={!session.ready || files.length === 0}
		onclick={handleImport}
	>
		{#if session.busy}
			Importing...
		{:else}
			Import {files.length} TEI {files.length === 1 ? 'file' : 'files'}
		{/if}
	</button>

	<ImportResults {session} folder />
</div>
