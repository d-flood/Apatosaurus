<script lang="ts">
	import type { TutorialStep } from '../catalog';

	interface Props {
		steps: TutorialStep[];
		heading?: 'h3' | 'h4';
	}

	let { steps, heading = 'h3' }: Props = $props();
</script>

<ol class="overflow-hidden rounded-box border border-base-300/60 bg-base-100 shadow-sm">
	{#each steps as step, index (step.title)}
		<li class="flex gap-3 border-b border-base-300/50 p-4 last:border-b-0 sm:gap-4 sm:p-5">
			<span class="w-6 shrink-0 text-center font-serif text-xl leading-7 text-primary">
				{index + 1}
			</span>
			<div class="min-w-0">
				<svelte:element this={heading} class="font-serif text-lg font-semibold leading-7">
					{step.title}
				</svelte:element>
				<p class="mt-1 text-sm leading-relaxed text-base-content/75">{step.body}</p>
				{#if step.tip}
					<p
						class="mt-3 border-l-2 border-primary/40 pl-3 text-sm leading-relaxed text-base-content/65"
					>
						<span class="font-semibold text-base-content">Tip</span> — {step.tip}
					</p>
				{/if}
			</div>
		</li>
	{/each}
</ol>
