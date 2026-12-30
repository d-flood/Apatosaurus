<script lang="ts">
	import { signInToIntf } from '../intf-session.svelte';

	let {
		busy = $bindable(false),
		onSignedIn,
		onCancel,
	}: { busy?: boolean; onSignedIn?: () => void; onCancel?: () => void } = $props();

	let userName = $state('');
	let password = $state('');
	let failure = $state('');

	async function signIn() {
		if (busy) return;
		busy = true;
		failure = '';
		try {
			await signInToIntf(userName.trim(), password);
			onSignedIn?.();
		} catch (cause) {
			failure = cause instanceof Error ? cause.message : 'Signing in did not work.';
		} finally {
			password = '';
			busy = false;
		}
	}
</script>

<form
	class="space-y-3"
	aria-label="Sign in to INTF"
	aria-busy={busy}
	onsubmit={event => {
		event.preventDefault();
		void signIn();
	}}
>
	<div class="flex flex-wrap items-end gap-3">
		<label class="min-w-40 flex-1 space-y-1">
			<span class="block text-sm font-medium">INTF username (not email)</span>
			<input
				type="text"
				name="username"
				class="input input-sm w-full"
				autocomplete="username"
				autocapitalize="none"
				spellcheck="false"
				required
				disabled={busy}
				bind:value={userName}
			/>
		</label>
		<label class="min-w-40 flex-1 space-y-1">
			<span class="block text-sm font-medium">Password</span>
			<input
				type="password"
				name="password"
				class="input input-sm w-full"
				autocomplete="current-password"
				required
				disabled={busy}
				bind:value={password}
			/>
		</label>
		<div class="flex gap-2">
			{#if onCancel}
				<button
					type="button"
					class="btn btn-ghost btn-sm"
					disabled={busy}
					onclick={onCancel}>Cancel</button
				>
			{/if}
			<button type="submit" class="btn btn-primary btn-sm" disabled={busy}>
				{busy ? 'Signing in…' : 'Sign in'}
			</button>
		</div>
	</div>
	{#if failure}
		<p class="text-sm text-error" role="alert">{failure}</p>
	{/if}
	<p class="text-muted text-sm">
		Your password goes only to INTF and is not saved. You stay signed in on this browser.
	</p>
</form>
