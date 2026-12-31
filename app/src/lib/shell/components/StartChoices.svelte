<script lang="ts">
	import { resolve } from '$app/paths';
	import ArrowsLeftRight from 'phosphor-svelte/lib/ArrowsLeftRight';
	import FileArrowUp from 'phosphor-svelte/lib/FileArrowUp';
	import PencilSimple from 'phosphor-svelte/lib/PencilSimple';

	let { projectId = null }: { projectId?: string | null } = $props();

	const query = $derived(projectId ? `?projectId=${encodeURIComponent(projectId)}` : '');
	const choices = $derived([
		{
			href: resolve(`/transcription/new${query}`),
			icon: PencilSimple,
			title: 'Transcribe a manuscript',
			description: 'Work beside images from CSNTM, INTF, a IIIF library or image links.',
		},
		{
			href: resolve(`/transcription/import${query}`),
			icon: FileArrowUp,
			title: 'Add transcriptions',
			description: 'Drop in TEI files or a whole folder, or pick from the IGNTP library.',
		},
		{
			href: resolve(`/collation/new${query}`),
			icon: ArrowsLeftRight,
			title: 'Collate witnesses',
			description: 'Compare one verse or many across your transcriptions.',
		},
	]);
</script>

<ul class="grid gap-4 md:grid-cols-3">
	{#each choices as { href, icon: Icon, title, description } (title)}
		<li>
			<a
				{href}
				class="flex h-full items-start gap-4 rounded-box border border-base-content/25 bg-base-100 p-5 transition-colors hover:border-primary hover:bg-base-200 focus-visible:outline-2 focus-visible:outline-offset-2 md:flex-col"
			>
				<Icon size={32} class="shrink-0 text-primary" aria-hidden="true" />
				<span>
					<span class="block heading-section">{title}</span>
					<span class="text-muted mt-1 block">{description}</span>
				</span>
			</a>
		</li>
	{/each}
</ul>
