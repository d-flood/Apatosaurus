<script lang="ts">
	import type { ImageAction } from '../imageOptionsPlugin';

	let { getActions, close }: { getActions: () => ImageAction[]; close: () => void } = $props();
</script>

<ul class="tri-menu tri-menu-surface" style="max-width: 15rem">
	{#each getActions() as { icon: Icon, label, run } (label)}
		<li>
			<button
				type="button"
				class="tri-menu-item"
				onclick={() => {
					close();
					run();
				}}><Icon aria-hidden="true" />{label}</button
			>
		</li>
	{/each}
</ul>
