<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import {
		adjacentCollations,
		flattenCollationGroups,
		groupProjectCollations,
	} from '$lib/collation/collation-groups';
	import { collationState } from '$lib/collation/collation-state.svelte';
	import { listProjectCollationNavItems, subscribeLocalDbInvalidations } from '$lib/db/client';
	import type { ProjectCollationNavItem } from '$lib/db/repositories/collations';
	import CaretDown from 'phosphor-svelte/lib/CaretDown';
	import CaretLeft from 'phosphor-svelte/lib/CaretLeft';
	import CaretRight from 'phosphor-svelte/lib/CaretRight';
	import Check from 'phosphor-svelte/lib/Check';
	import { tick } from 'svelte';

	const SKIP_SETTLED_KEY = 'apatosaurus:collation-skip-settled';

	function readSkipSettled(): boolean {
		try {
			return sessionStorage.getItem(SKIP_SETTLED_KEY) === '1';
		} catch {
			return false;
		}
	}

	let navItems = $state.raw<ProjectCollationNavItem[]>([]);
	let filterQuery = $state('');
	let menuOpen = $state(false);
	let skipSettled = $state(readSkipSettled());
	let menuEl = $state<HTMLDetailsElement | null>(null);
	let loadRunId = 0;

	const groups = $derived(groupProjectCollations(navItems));
	const ordered = $derived(flattenCollationGroups(groups));
	const neighbors = $derived(
		adjacentCollations(ordered, collationState.collationId, {
			skip: skipSettled ? item => item.unconfirmedUnitCount === 0 : undefined,
		})
	);
	const currentItem = $derived(neighbors.index >= 0 ? ordered[neighbors.index] : null);
	const currentLabel = $derived(
		collationState.segment?.name || currentItem?.title || currentItem?.verseIdentifier || ''
	);
	const unconfirmedInCurrent = $derived(collationState.unconfirmedUnitCount);

	const filteredGroups = $derived.by(() => {
		const query = filterQuery.trim().toLowerCase();
		if (!query) return groups;
		return groups
			.map(group => {
				if (group.path.toLowerCase().includes(query)) return group;
				const items = group.items.filter(
					item =>
						item.title.toLowerCase().includes(query) ||
						item.verseIdentifier.toLowerCase().includes(query)
				);
				return { ...group, items };
			})
			.filter(group => group.items.length > 0);
	});

	function setSkipSettled(next: boolean) {
		skipSettled = next;
		try {
			sessionStorage.setItem(SKIP_SETTLED_KEY, next ? '1' : '0');
		} catch {
			// Ignore unavailable storage.
		}
	}

	async function loadNavItems(projectId: string) {
		const runId = ++loadRunId;
		try {
			const items = await listProjectCollationNavItems(projectId);
			if (runId !== loadRunId || collationState.projectId !== projectId) return;
			navItems = items;
		} catch (err) {
			console.error('Failed to load project collation navigation list:', err);
		}
	}

	$effect(() => {
		const projectId = collationState.projectId;
		if (!projectId || !collationState.collationId) {
			navItems = [];
			return;
		}
		void loadNavItems(projectId);
		return subscribeLocalDbInvalidations(event => {
			if (event.domain === 'collations' || event.domain === 'all') {
				void loadNavItems(projectId);
			}
		});
	});

	function hrefFor(id: string): string {
		return resolve('/collation/[id]/[phase]', { id, phase: collationState.phase });
	}

	function closeMenu() {
		if (menuEl) menuEl.open = false;
		menuOpen = false;
		filterQuery = '';
	}

	function navigateTo(targetId: string) {
		closeMenu();
		if (targetId === collationState.collationId) return;
		void goto(hrefFor(targetId));
	}

	function confirmVerseAndAdvance() {
		const nextTarget = neighbors.next;
		collationState.confirmAllUnitAttestations();
		if (nextTarget) {
			navigateTo(nextTarget.id);
		} else {
			void collationState.flushPendingSave();
		}
	}

	async function handleMenuToggle(event: Event) {
		const details = event.currentTarget as HTMLDetailsElement;
		menuOpen = details.open;
		if (!details.open) {
			filterQuery = '';
			return;
		}
		await tick();
		details
			.querySelector<HTMLElement>('[aria-current="page"]')
			?.scrollIntoView({ block: 'nearest' });
	}

	function handleWindowClick(event: MouseEvent) {
		if (!menuOpen || !menuEl) return;
		if (!menuEl.contains(event.target as Node)) closeMenu();
	}

	function handleKeydown(event: KeyboardEvent) {
		if (event.defaultPrevented) return;
		if (event.key === 'Escape' && menuOpen) {
			event.preventDefault();
			closeMenu();
			menuEl?.querySelector('summary')?.focus();
			return;
		}
		if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
		const target = event.target as HTMLElement | null;
		if (
			target &&
			(target.tagName === 'INPUT' ||
				target.tagName === 'TEXTAREA' ||
				target.tagName === 'SELECT' ||
				target.isContentEditable)
		) {
			return;
		}
		if (event.code === 'BracketLeft' || event.key === '[') {
			if (!neighbors.prev) return;
			event.preventDefault();
			navigateTo(neighbors.prev.id);
		} else if (event.code === 'BracketRight' || event.key === ']') {
			if (!neighbors.next) return;
			event.preventDefault();
			navigateTo(neighbors.next.id);
		}
	}
</script>

<svelte:window onkeydown={handleKeydown} onclick={handleWindowClick} />

<div class="flex flex-wrap items-center gap-2">
	{#if ordered.length > 1 && collationState.collationId}
		<nav
			class="flex items-center gap-0.5 rounded-lg border border-base-300/70 bg-base-100/80 p-0.5"
			aria-label="Collation navigation"
		>
			<button
				type="button"
				class="btn btn-ghost btn-xs btn-square"
				aria-label="Previous collation"
				title={neighbors.prev
					? `Previous: ${neighbors.prev.title} (Alt+[)`
					: skipSettled
						? 'No earlier unconfirmed collation'
						: 'No previous collation'}
				disabled={!neighbors.prev}
				onclick={() => neighbors.prev && navigateTo(neighbors.prev.id)}
			>
				<CaretLeft size={14} />
			</button>

			<details bind:this={menuEl} class="dropdown" ontoggle={handleMenuToggle}>
				<summary
					class="btn btn-ghost btn-xs h-7 min-h-0 gap-1.5 px-2 font-normal list-none"
					aria-label="Collation table of contents"
					title="Open collation list"
				>
					<span
						class="max-w-[10rem] sm:max-w-[14rem] truncate font-mono text-xs text-base-content/85"
					>
						{currentLabel || 'Collation'}
					</span>
					{#if neighbors.index >= 0}
						<span class="hidden sm:inline text-[11px] tabular-nums text-muted">
							{neighbors.index + 1}/{ordered.length}
						</span>
					{/if}
					{#if skipSettled}
						<span class="badge badge-xs badge-warning badge-soft hidden sm:inline-flex">
							Unconfirmed
						</span>
					{/if}
					<CaretDown size={12} class="shrink-0 text-muted" />
				</summary>

				<div
					class="dropdown-content z-30 mt-2 w-[min(22rem,calc(100vw-2rem))] rounded-box border border-base-300/70 bg-base-100 p-2 shadow-xl"
				>
					<div
						class="mb-2 flex items-center justify-between gap-2 border-b border-base-200 px-1 pb-2"
					>
						<label
							class="flex cursor-pointer items-center gap-2 text-xs text-base-content/75"
						>
							<input
								type="checkbox"
								class="checkbox checkbox-xs"
								checked={skipSettled}
								onchange={e => setSkipSettled(e.currentTarget.checked)}
							/>
							<span>Skip settled verses</span>
						</label>
					</div>

					{#if ordered.length > 10}
						<div class="mb-2 px-1">
							<input
								type="search"
								class="input input-xs w-full"
								placeholder="Filter collations..."
								aria-label="Filter collations"
								bind:value={filterQuery}
							/>
						</div>
					{/if}

					<div class="max-h-[min(24rem,65vh)] overflow-y-auto space-y-2">
						{#if filteredGroups.length === 0}
							<p class="px-2 py-3 text-center text-xs text-muted">
								No matching collations.
							</p>
						{:else}
							{#each filteredGroups as group (group.path)}
								<div>
									{#if group.path}
										<div
											class="px-2 py-1 text-[11px] font-semibold uppercase tracking-wide text-muted flex items-center justify-between"
										>
											<span class="truncate">{group.path}</span>
											<span class="tabular-nums font-normal">
												{group.items.length}
											</span>
										</div>
									{/if}
									<ul class="space-y-0.5">
										{#each group.items as item (item.id)}
											{@const isCurrent =
												item.id === collationState.collationId}
											{@const itemUnconfirmed = isCurrent
												? unconfirmedInCurrent
												: item.unconfirmedUnitCount}
											<li>
												<a
													href={hrefFor(item.id)}
													class={[
														'flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-sm transition-colors',
														isCurrent
															? 'bg-primary/12 font-medium text-primary'
															: 'hover:bg-base-200/80 text-base-content/85',
													]}
													aria-current={isCurrent ? 'page' : undefined}
													onclick={closeMenu}
												>
													<span class="truncate font-serif"
														>{item.title}</span
													>
													<span
														class="flex shrink-0 items-center gap-1.5"
													>
														{#if itemUnconfirmed > 0}
															<span
																class="badge badge-xs badge-warning badge-soft tabular-nums"
																title={`${itemUnconfirmed} unconfirmed`}
															>
																{itemUnconfirmed}
															</span>
														{/if}
														{#if item.verseIdentifier && item.verseIdentifier !== item.title}
															<span
																class="font-mono text-[11px] text-muted"
															>
																{item.verseIdentifier}
															</span>
														{/if}
													</span>
												</a>
											</li>
										{/each}
									</ul>
								</div>
							{/each}
						{/if}
					</div>
				</div>
			</details>

			<button
				type="button"
				class="btn btn-ghost btn-xs btn-square"
				aria-label="Next collation"
				title={neighbors.next
					? `Next: ${neighbors.next.title} (Alt+])`
					: skipSettled
						? 'No later unconfirmed collation'
						: 'No next collation'}
				disabled={!neighbors.next}
				onclick={() => neighbors.next && navigateTo(neighbors.next.id)}
			>
				<CaretRight size={14} />
			</button>
		</nav>
	{:else if collationState.segment}
		<span class="text-sm text-muted font-mono">
			{collationState.segment.name}
		</span>
	{/if}

	{#if unconfirmedInCurrent > 0 && collationState.collationId}
		<button
			type="button"
			class="btn btn-warning btn-soft btn-xs gap-1"
			onclick={confirmVerseAndAdvance}
		>
			<Check size={13} weight="bold" />
			<span>{neighbors.next ? 'Confirm verse & next' : 'Confirm verse'}</span>
		</button>
	{/if}
</div>
