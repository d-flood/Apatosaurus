<script lang="ts">
	import type { Snippet } from 'svelte';
	let {
		label,
		busy,
		close,
		children,
	}: { label: string; busy: boolean; close: () => void; children: Snippet } = $props();
	function open(dialog: HTMLDialogElement) {
		dialog.showModal();
		return () => dialog.close();
	}
</script>

<dialog
	class="modal"
	aria-label={label}
	aria-busy={busy}
	{@attach open}
	oncancel={event => {
		event.preventDefault();
		if (!busy) close();
	}}
>
	<div class="modal-box max-w-xl max-h-[90dvh] overflow-y-auto">
		{@render children()}
	</div>
	<button
		type="button"
		class="modal-backdrop"
		tabindex="-1"
		disabled={busy}
		aria-label="Dismiss"
		onclick={close}
	></button>
</dialog>
