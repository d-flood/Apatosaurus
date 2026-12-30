<script lang="ts">
	import { resolve } from '$app/paths';
	import TranscriptionForm from '$lib/transcription/components/TranscriptionForm.svelte';

	let { data } = $props();
	const importHref = $derived(
		resolve(
			`/transcription/import${data.projectId ? `?projectId=${encodeURIComponent(data.projectId)}` : ''}`
		)
	);
</script>

<svelte:head><title>New transcription</title></svelte:head>

<main class="container mx-auto max-w-2xl space-y-6 p-4 sm:py-8">
	<div>
		<h1 class="heading-page">Which manuscript?</h1>
		<p class="mt-1">
			Already have a TEI file? <a class="link" href={importHref}>Add it instead</a>
		</p>
	</div>
	<TranscriptionForm {data} />
</main>
