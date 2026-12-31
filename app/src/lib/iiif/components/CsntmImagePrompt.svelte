<script lang="ts">
	import { csntmSession, openCsntmSignIn } from '../csntm-session.svelte';
	import { isRefusedByCsntm } from '../csntmPlugin.svelte';

	let { service }: { service: string } = $props();
</script>

{#if isRefusedByCsntm(service)}
	<section
		class="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-base-300 bg-base-200 px-3 py-3 text-sm"
		aria-label="Restricted image"
	>
		<p>
			{csntmSession.token
				? 'Your CSNTM account does not open this image.'
				: 'CSNTM opens this image only to approved researchers.'}
		</p>
		<button type="button" class="btn btn-soft btn-xs" onclick={openCsntmSignIn}
			>{csntmSession.token ? 'Sign in again' : 'Sign in to CSNTM'}</button
		>
	</section>
{/if}
