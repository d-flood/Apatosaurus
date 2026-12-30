<script lang="ts">
	import FileArrowUp from 'phosphor-svelte/lib/FileArrowUp';
	import FolderOpen from 'phosphor-svelte/lib/FolderOpen';
	import { readDroppedFiles, selectTeiFiles } from '../tei-import';

	let { disabled, onFiles }: { disabled: boolean; onFiles: (files: File[]) => void } = $props();

	let over = $state(false);
	let problem = $state('');

	function use(files: Iterable<File>) {
		const selected = selectTeiFiles(files);
		problem = selected.length ? '' : 'None of these files is a TEI file ending in .xml.';
		if (selected.length) onFiles(selected);
	}

	function pick(event: Event) {
		const input = event.currentTarget as HTMLInputElement;
		const files = [...(input.files ?? [])];
		input.value = '';
		if (files.length) use(files);
	}

	async function drop(event: DragEvent) {
		event.preventDefault();
		over = false;
		if (disabled || !event.dataTransfer) return;
		try {
			use(await readDroppedFiles(event.dataTransfer));
		} catch {
			problem = 'These files could not be read. Choose them with the buttons instead.';
		}
	}
</script>

{#snippet picker(label: string, icon: typeof FolderOpen, directory: boolean, testid: string)}
	{@const Icon = icon}
	<label
		class={[
			'btn focus-within:outline-2 focus-within:outline-offset-2',
			directory ? 'btn-outline' : 'btn-primary',
			disabled && 'btn-disabled',
		]}
	>
		<Icon size={18} aria-hidden="true" />
		{label}
		<input
			type="file"
			class="sr-only"
			multiple
			webkitdirectory={directory || undefined}
			accept={directory ? undefined : '.xml,text/xml,application/xml'}
			{disabled}
			onchange={pick}
			data-testid={testid}
		/>
	</label>
{/snippet}

<div
	role="group"
	aria-label="TEI files"
	class={[
		'rounded-box border-2 border-dashed px-6 py-12 text-center transition-colors',
		over ? 'border-primary bg-primary/5' : 'border-base-content/30 bg-base-200/50',
	]}
	ondragover={event => {
		event.preventDefault();
		over = !disabled;
	}}
	ondragleave={() => (over = false)}
	ondrop={drop}
>
	<h2 class="heading-section">Drop TEI files or a folder here</h2>
	<p class="text-muted mt-1">Names, sigla and verses are read from each file.</p>
	<div class="mt-5 flex flex-wrap justify-center gap-2">
		{@render picker('Choose files', FileArrowUp, false, 'tei-file-input')}
		{@render picker('Choose a folder', FolderOpen, true, 'tei-folder-input')}
	</div>
	{#if problem}<p role="alert" class="mt-4 text-error">{problem}</p>{/if}
</div>
