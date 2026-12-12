<script lang="ts">
	import { asset, resolve } from '$app/paths';
	import { recordWelcomeSkipped } from '$lib/shell/welcome-gate';
</script>

<svelte:head><title>Welcome to Apatosaurus</title></svelte:head>

<main class="mx-auto flex min-h-dvh max-w-xl items-center px-4 py-8">
	<section class="w-full rounded-box border border-base-300 bg-base-100 p-6 shadow-md sm:p-10">
		<img src={asset('/icons/icon-96x96.png')} alt="" class="h-14 w-14" />
		<h1 class="mt-5 font-serif text-3xl font-bold sm:text-4xl">Welcome to Apatosaurus</h1>
		<p class="mt-4 leading-relaxed">
			A project holds your transcriptions, collations and analyses. Start in this browser,
			even offline, or connect a folder to sync your work.
		</p>
		<div class="mt-7 grid gap-3">
			<a href={resolve('/projects')} class="btn btn-primary" onclick={recordWelcomeSkipped}
				>Create a project</a
			>
			<a href={resolve('/data')} class="btn btn-outline" onclick={recordWelcomeSkipped}
				>Open from a folder or account</a
			>
			<a
				href={resolve('/projects#restore')}
				class="btn btn-outline"
				onclick={recordWelcomeSkipped}>Restore a ZIP</a
			>
		</div>
		<p class="mt-5 text-sm">
			Clearing site data removes the browser copy. Keep a ZIP outside this browser for
			recovery.
		</p>
	</section>
</main>
