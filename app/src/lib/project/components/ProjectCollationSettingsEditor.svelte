<script lang="ts">
	import type {
		RegularizationRule,
		RegularizationType,
		SuppliedTextMode,
	} from '$lib/collation/collation-types';
	import Plus from 'phosphor-svelte/lib/Plus';
	import ToggleLeft from 'phosphor-svelte/lib/ToggleLeft';
	import ToggleRight from 'phosphor-svelte/lib/ToggleRight';
	import Trash from 'phosphor-svelte/lib/Trash';

	let {
		rules,
		lowercase,
		ignoreWordBreaks,
		ignorePunctuation,
		suppliedTextMode,
		segmentation,
		onAddRule,
		onRemoveRule,
		onToggleRule,
		onSetRuleType,
		onSetLowercase,
		onSetIgnoreWordBreaks,
		onSetIgnorePunctuation,
		onSetSuppliedTextMode,
		onSetSegmentation,
	} = $props<{
		rules: RegularizationRule[];
		lowercase: boolean;
		ignoreWordBreaks: boolean;
		ignorePunctuation: boolean;
		suppliedTextMode: SuppliedTextMode;
		segmentation: boolean;
		onAddRule: (rule: RegularizationRule) => void;
		onRemoveRule: (ruleId: string) => void;
		onToggleRule: (ruleId: string) => void;
		onSetRuleType: (ruleId: string, type: RegularizationType) => void;
		onSetLowercase: (value: boolean) => void;
		onSetIgnoreWordBreaks: (value: boolean) => void;
		onSetIgnorePunctuation: (value: boolean) => void;
		onSetSuppliedTextMode: (value: SuppliedTextMode) => void;
		onSetSegmentation: (value: boolean) => void;
	}>();

	let newPattern = $state('');
	let newReplacement = $state('');
	let newDescription = $state('');
	let newType = $state<RegularizationType>('none');

	let projectRules = $derived(
		rules.filter((rule: RegularizationRule) => rule.scope === 'project')
	);

	function addProjectRule() {
		if (!newPattern.trim()) return;
		onAddRule({
			id: crypto.randomUUID(),
			pattern: newPattern,
			replacement: newReplacement,
			scope: 'project',
			description: newDescription || `${newPattern} -> ${newReplacement}`,
			enabled: true,
			type: newType,
		});
		newPattern = '';
		newReplacement = '';
		newDescription = '';
		newType = 'none';
	}
</script>

{#snippet toggle(
	title: string,
	text: string,
	checked: boolean,
	onchange: (event: Event & { currentTarget: HTMLInputElement }) => void
)}
	<label class="flex cursor-pointer items-center justify-between gap-4 py-2.5">
		<span>
			<span class="block font-medium">{title}</span>
			<span class="text-muted block text-sm">{text}</span>
		</span>
		<input type="checkbox" class="toggle toggle-primary" {checked} {onchange} />
	</label>
{/snippet}

<div class="space-y-6">
	<div class="divide-y divide-base-300">
		{@render toggle(
			'Ignore capital letters',
			'Capitals still show in the alignment.',
			lowercase,
			event => onSetLowercase(event.currentTarget.checked)
		)}
		{@render toggle(
			'Ignore punctuation',
			'Punctuation still shows in the alignment.',
			ignorePunctuation,
			event => onSetIgnorePunctuation(event.currentTarget.checked)
		)}
		{@render toggle(
			'Ignore word breaks',
			'Also leaves word breaks out of the readings.',
			ignoreWordBreaks,
			event => {
				const input = event.currentTarget;
				onSetIgnoreWordBreaks(input.checked);
				input.checked = ignoreWordBreaks;
			}
		)}
		{@render toggle(
			'Join matching words',
			'Neighbouring words on which all witnesses agree share one column.',
			segmentation,
			event => onSetSegmentation(event.currentTarget.checked)
		)}
		<label class="flex flex-wrap items-center justify-between gap-3 py-2.5">
			<span class="font-medium">Supplied text</span>
			<select
				class="select w-60"
				value={suppliedTextMode}
				onchange={event =>
					onSetSuppliedTextMode(event.currentTarget.value as SuppliedTextMode)}
			>
				<option value="clear">Compare as clear text</option>
				<option value="gap">Treat as a gap</option>
			</select>
		</label>
	</div>

	<form
		class="space-y-3"
		onsubmit={event => {
			event.preventDefault();
			addProjectRule();
		}}
	>
		<div>
			<h3 class="heading-panel">Spelling rules</h3>
			<p class="text-muted text-sm">
				Compare one spelling as another, such as θς as θεος. Patterns are regular
				expressions.
			</p>
		</div>
		<div class="grid gap-3 sm:grid-cols-2">
			<label class="space-y-1.5">
				<span class="block text-sm">Pattern</span>
				<input
					type="text"
					class="input w-full font-greek"
					placeholder="θς"
					bind:value={newPattern}
				/>
			</label>
			<label class="space-y-1.5">
				<span class="block text-sm">Replace with</span>
				<input
					type="text"
					class="input w-full font-greek"
					placeholder="θεος"
					bind:value={newReplacement}
				/>
			</label>
			<label class="space-y-1.5">
				<span class="block text-sm">Type</span>
				<select class="select w-full" bind:value={newType}>
					<option value="none">Ordinary</option>
					<option value="ns">Nomen sacrum</option>
				</select>
			</label>
			<label class="space-y-1.5">
				<span class="block text-sm">Note (optional)</span>
				<input type="text" class="input w-full" bind:value={newDescription} />
			</label>
		</div>
		<button type="submit" class="btn btn-outline gap-1" disabled={!newPattern.trim()}>
			<Plus size={14} />
			Add rule
		</button>
	</form>

	{#if projectRules.length > 0}
		<div class="space-y-2">
			{#each projectRules as rule (rule.id)}
				<div
					class="flex items-start gap-2 rounded-box border border-base-300/40 bg-base-100 px-3 py-2.5 transition-opacity"
					class:opacity-50={!rule.enabled}
				>
					<button
						type="button"
						class="btn btn-ghost btn-xs btn-circle mt-0.5 shrink-0"
						title={rule.enabled ? 'Disable rule' : 'Enable rule'}
						onclick={() => onToggleRule(rule.id)}
					>
						{#if rule.enabled}
							<ToggleRight size={18} class="text-success" />
						{:else}
							<ToggleLeft size={18} class="text-muted" />
						{/if}
					</button>
					<div class="min-w-0 flex-1">
						<div class="truncate font-mono text-xs">
							<span class="text-error/80">{rule.pattern}</span>
							<span class="mx-1 text-muted">&rarr;</span>
							<span class="text-success/80">{rule.replacement || '(delete)'}</span>
						</div>
						<div class="mt-0.5 text-xs text-muted">{rule.description}</div>
						<div class="mt-1 flex items-center gap-2">
							<select
								class="select select-xs w-36"
								value={rule.type}
								onchange={event =>
									onSetRuleType(
										rule.id,
										(event.currentTarget as HTMLSelectElement)
											.value as RegularizationType
									)}
							>
								<option value="none">Ordinary</option>
								<option value="ns">Nomen sacrum</option>
							</select>
						</div>
					</div>
					<button
						type="button"
						class="btn btn-ghost btn-xs btn-circle shrink-0"
						title="Remove rule"
						onclick={() => onRemoveRule(rule.id)}
					>
						<Trash size={14} />
					</button>
				</div>
			{/each}
		</div>
	{/if}
</div>
