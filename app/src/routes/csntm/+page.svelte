<script lang="ts">
	import { onMount } from 'svelte';
	import { beginCsntmSignIn, completeCsntmSignIn } from '$lib/iiif/csntm-session.svelte';

	let message = $state('Signing in to CSNTM…');
	let failed = $state(false);

	onMount(async () => {
		const answer = new URLSearchParams(window.location.search);
		try {
			if (!answer.has('state')) return await beginCsntmSignIn();
			const signedIn = await completeCsntmSignIn(answer);
			message = `${signedIn ? 'Signed in to CSNTM.' : 'Sign-in cancelled.'} You can close this window.`;
			window.close();
		} catch (cause) {
			failed = true;
			message = cause instanceof Error ? cause.message : 'The sign-in did not work.';
		}
	});
</script>

<svelte:head>
	<title>Sign in to CSNTM · Apatosaurus</title>
</svelte:head>

<main class="mx-auto max-w-md px-4 py-16 text-center">
	<p role={failed ? 'alert' : 'status'}>{message}</p>
</main>
