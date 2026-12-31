<script lang="ts">
	import { saveHtrToken } from '../service.svelte';

	let {
		busy = $bindable(false),
		onAccepted,
		onCancel,
	}: { busy?: boolean; onAccepted: () => void; onCancel: () => void } = $props();

	let token = $state('');
	let failure = $state('');

	async function save() {
		if (busy) return;
		busy = true;
		failure = '';
		try {
			await saveHtrToken(token.trim());
			onAccepted();
		} catch (cause) {
			failure = cause instanceof Error ? cause.message : 'The token was not saved.';
		} finally {
			busy = false;
		}
	}
</script>

<form
	class="space-y-3"
	aria-label="Access token"
	aria-busy={busy}
	onsubmit={event => {
		event.preventDefault();
		void save();
	}}
>
	<p class="text-sm">
		The reader transcribes Greek minuscule hands. It cannot read majuscules. You need an access
		token from the maintainer of Apatosaurus.
	</p>
	<div class="flex flex-wrap items-end gap-3">
		<label class="min-w-40 flex-1 space-y-1">
			<span class="block text-sm font-medium">Access token</span>
			<input
				type="password"
				class="input input-sm w-full"
				autocomplete="off"
				spellcheck="false"
				required
				disabled={busy}
				bind:value={token}
			/>
		</label>
		<div class="flex gap-2">
			<button type="button" class="btn btn-ghost btn-sm" disabled={busy} onclick={onCancel}
				>Cancel</button
			>
			<button type="submit" class="btn btn-primary btn-sm" disabled={busy}>
				{busy ? 'Checking…' : 'Save'}
			</button>
		</div>
	</div>
	{#if failure}
		<p class="text-sm text-error" role="alert">{failure}</p>
	{/if}
	<p class="text-muted text-sm">
		The token stays in this browser. Images you choose to read are sent to the reading service.
	</p>
</form>
