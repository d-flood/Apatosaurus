<script lang="ts">
	import { browser } from '$app/environment';
	import { asset, resolve } from '$app/paths';
	import { page } from '$app/state';

	import { activeComputation, isComputing } from '$lib/cbgm/cbgm-progress';
	import { cbgmScheduler, type CbgmScheduler } from '$lib/cbgm/cbgm-scheduler.svelte';
	import { syncService } from '$lib/backup/sync-service.svelte';
	import { documentOwner } from '$lib/shell/document-owner.svelte';
	import {
		buildNavbarProjectTargets,
		buildProjectSwitcherTarget,
		readLastOpenedProjectId,
		resolveLastOpenedProjectId,
		type ProjectSection,
	} from '$lib/shell/last-opened-project';
	import { notificationCenter } from '$lib/shell/notification-center.svelte';
	import SyncStatusIndicator from '$lib/backup/components/SyncStatusIndicator.svelte';
	import Bell from 'phosphor-svelte/lib/Bell';
	import CaretDown from 'phosphor-svelte/lib/CaretDown';
	import Moon from 'phosphor-svelte/lib/Moon';
	import Pause from 'phosphor-svelte/lib/Pause';
	import Sun from 'phosphor-svelte/lib/Sun';
	import { onMount } from 'svelte';

	let { scheduler = cbgmScheduler }: { scheduler?: Pick<CbgmScheduler, 'progress'> } = $props();

	let theme = $state('');
	const scopedDocument = $derived(
		/^\/(?:transcription|collation|cbgm)\//.test(page.url.pathname)
	);
	const projectPage = $derived(
		/^\/projects\/[^/]+\/(?:collations|transcriptions|settings|cbgm|location)$/.test(
			page.url.pathname
		)
	);
	const projects = $derived(syncService.projects);
	const linkProjects = $derived(
		scopedDocument && !projects.some(project => project.id === navigationProjectId())
			? []
			: projects
	);

	let projectTargets = $derived.by(() => {
		return buildNavbarProjectTargets(navigationProjectId(), linkProjects);
	});
	let lastOpenedProjectName = $derived.by(() => {
		const projectId = resolveLastOpenedProjectId(navigationProjectId(), linkProjects);
		return projects.find(project => project.id === projectId)?.name ?? 'Projects';
	});
	let runningAnalysisId = $derived(activeComputation(scheduler.progress)?.analysisId ?? null);
	let cbgmTarget = $derived(
		runningAnalysisId
			? resolve('/cbgm/[analysisId]', { analysisId: runningAnalysisId })
			: projectTargets.cbgm
	);
	let cbgmActivity = $derived(
		isComputing(scheduler.progress)
			? 'computing'
			: scheduler.progress?.state === 'paused'
				? 'paused'
				: null
	);

	function toggleTheme() {
		if (browser) {
			const currentThemeInput = document.getElementById('activeTheme') as HTMLInputElement;
			theme = currentThemeInput.value === 'minuscule' ? 'majuscule' : 'minuscule';
			currentThemeInput.value = theme;
			localStorage.setItem('theme', theme);
			document.documentElement.setAttribute('data-theme', theme);
		}
	}

	onMount(() => {
		if (browser) {
			theme = document.documentElement.dataset.theme ?? 'majuscule';
		}
	});

	function navigationProjectId(): string | null {
		const projectId = page.url.pathname.match(
			/^\/projects\/([^/]+)\/(?:transcriptions|collations|cbgm|settings|location|backup|conflicts)(?:\/|$)/
		)?.[1];
		if (projectId) return decodeURIComponent(projectId);
		if (scopedDocument) return documentOwner.projectId;
		return readLastOpenedProjectId();
	}

	function openProjectSection(): ProjectSection {
		if (page.url.pathname.startsWith('/collation/')) return 'collations';
		if (page.url.pathname.startsWith('/cbgm/')) return 'cbgm';
		const section = page.url.pathname.match(
			/^\/projects\/[^/]+\/(transcriptions|collations|cbgm|settings|location)(?:\/|$)/
		)?.[1];
		if (
			section === 'collations' ||
			section === 'cbgm' ||
			section === 'settings' ||
			section === 'location' ||
			section === 'transcriptions'
		) {
			return section;
		}
		return 'transcriptions';
	}

	function badgeClass(tone?: 'neutral' | 'warning' | 'error' | 'success'): string {
		if (tone === 'warning') return 'badge-warning';
		if (tone === 'error') return 'badge-error';
		if (tone === 'success') return 'badge-success';
		return 'badge-neutral';
	}

	function actionClass(
		variant?: 'primary' | 'secondary' | 'neutral' | 'error' | 'ghost'
	): string {
		if (variant === 'primary') return 'btn btn-xs btn-primary';
		if (variant === 'secondary') return 'btn btn-xs btn-secondary';
		if (variant === 'neutral') return 'btn btn-xs btn-neutral';
		if (variant === 'error') return 'btn btn-xs btn-error';
		return 'btn btn-xs btn-ghost';
	}
</script>

{#snippet cbgmIndicator()}
	{#if cbgmActivity === 'computing'}
		<span
			class="loading loading-spinner loading-xs text-info"
			role="img"
			aria-label="Computing"
			title="Computing"
		></span>
	{:else if cbgmActivity === 'paused'}
		<span class="inline-flex text-warning" role="img" aria-label="Paused" title="Paused">
			<Pause size={14} weight="fill" aria-hidden="true" />
		</span>
	{/if}
{/snippet}

<nav class="navbar bg-base-200 font-serif shadow-sm" aria-label="Primary">
	<div class="navbar-start flex-1 gap-2 lg:gap-4">
		<a href={resolve('/')} class="shrink-0 hover:brightness-90">
			<span class="sr-only">Apatosaurus - Home</span>
			<img src={asset('/icons/icon-96x96.png')} alt="Apatosaurus Logo" class="w-12 h-12" />
		</a>

		<div class="dropdown hidden lg:block">
			<button
				type="button"
				tabindex="0"
				class="btn btn-ghost max-w-56"
				aria-label={`Open project switcher: ${lastOpenedProjectName}`}
			>
				<span class="truncate">{lastOpenedProjectName}</span>
				<CaretDown aria-hidden="true" size={16} />
			</button>
			<ul
				tabindex="-1"
				class="menu dropdown-content bg-base-100 rounded-box z-30 mt-3 w-64 p-2 shadow-lg"
			>
				{#each projects as project (project.id)}
					<li>
						<a href={buildProjectSwitcherTarget(openProjectSection(), project.id)}>
							{project.name}
						</a>
					</li>
				{/each}
				{#if projects.length > 0}<li class="my-1 border-t border-base-300"></li>{/if}
				<li><a href={resolve('/projects')}>Manage projects…</a></li>
			</ul>
		</div>

		<div class="dropdown lg:hidden">
			<button
				type="button"
				tabindex="0"
				aria-label="Open navigation menu"
				class="btn btn-ghost btn-square"
			>
				<span class="indicator">
					{#if cbgmActivity}
						<span class="indicator-item" aria-hidden="true">
							{@render cbgmIndicator()}
						</span>
					{/if}
					<svg
						xmlns="http://www.w3.org/2000/svg"
						class="h-5 w-5"
						fill="none"
						viewBox="0 0 24 24"
						stroke="currentColor"
					>
						<path
							stroke-linecap="round"
							stroke-linejoin="round"
							stroke-width="2"
							d="M4 6h16M4 12h8m-8 6h16"
						/>
					</svg>
				</span>
			</button>
			<ul
				tabindex="-1"
				class="menu menu-sm dropdown-content bg-base-100 rounded-box z-30 mt-3 w-64 p-2 shadow-lg"
			>
				<li><a href={projectTargets.transcriptions}>Transcriptions</a></li>
				<li><a href={projectTargets.collations}>Collations</a></li>
				<li><a href={cbgmTarget}>CBGM {@render cbgmIndicator()}</a></li>
				<li><a href={resolve('/tutorials')}>Tutorials</a></li>
				<li class="menu-title">Switch project</li>
				{#each projects as project (project.id)}
					<li>
						<a href={buildProjectSwitcherTarget(openProjectSection(), project.id)}>
							{project.name}
						</a>
					</li>
				{/each}
				<li><a href={resolve('/projects')}>Manage projects…</a></li>
			</ul>
		</div>

		<ul class="menu menu-horizontal hidden px-1 lg:flex">
			{#if projectPage}
				<li class="text-lg"><a href={resolve('/')}>Dashboard</a></li>
				<li class="text-lg"><a href={resolve('/projects')}>Projects</a></li>
			{:else}
				<li class="text-lg"><a href={projectTargets.transcriptions}>Transcriptions</a></li>
				<li class="text-lg"><a href={projectTargets.collations}>Collations</a></li>
			{/if}
			{#if !projectPage || runningAnalysisId}
				<li class="text-lg"><a href={cbgmTarget}>CBGM {@render cbgmIndicator()}</a></li>
			{/if}
			<li class="text-lg"><a href={resolve('/tutorials')}>Tutorials</a></li>
		</ul>
	</div>
	<div class="navbar-end w-auto gap-2">
		<a href={resolve('/data')} class="rounded-field">
			<SyncStatusIndicator />
		</a>
		<div class="dropdown dropdown-end">
			<div
				tabindex="0"
				role="button"
				aria-label="Notifications"
				class="btn btn-ghost btn-circle"
			>
				<div class="indicator">
					<Bell size={22} />
					{#if notificationCenter.count > 0}
						<span class="badge badge-sm badge-error indicator-item"
							>{notificationCenter.count}</span
						>
					{/if}
				</div>
			</div>
			<div
				class="dropdown-content card card-compact bg-base-100 rounded-box z-30 mt-3 w-96 max-w-[92vw] shadow-xl"
			>
				<div class="card-body p-3">
					<div class="flex items-center justify-between">
						<h3 class="font-semibold">Notifications</h3>
						{#if notificationCenter.count > 0}
							<span class="badge badge-outline">{notificationCenter.count}</span>
						{/if}
					</div>
					{#if notificationCenter.items.length === 0}
						<p class="text-sm text-base-content/70">No notifications.</p>
					{:else}
						<div class="space-y-2 max-h-80 overflow-y-auto pr-1">
							{#each notificationCenter.items as item (item.id)}
								<div
									class="rounded-box border border-base-300 bg-base-200/40 p-3 space-y-2"
								>
									<div class="flex items-center justify-between gap-2">
										<div class="font-medium text-sm">{item.title}</div>
										<span class={`badge badge-xs ${badgeClass(item.tone)}`}
											>{item.tone ?? 'notice'}</span
										>
									</div>
									<p class="text-xs text-base-content/80 leading-relaxed">
										{item.message}
									</p>
									{#if item.actions && item.actions.length > 0}
										<div class="flex flex-wrap gap-2">
											{#each item.actions as action (action.id)}
												{#if action.href}
													<a
														class={actionClass(action.variant)}
														href={action.href}
													>
														{action.label}
													</a>
												{:else}
													<button
														class={actionClass(action.variant)}
														onclick={async () => {
															await action.onSelect?.();
														}}
													>
														{action.label}
													</button>
												{/if}
											{/each}
										</div>
									{/if}
								</div>
							{/each}
						</div>
					{/if}
				</div>
			</div>
		</div>
		<label class="swap swap-rotate h-10 w-10" aria-label="Toggle Theme">
			<input type="checkbox" onchange={toggleTheme} checked={theme === 'minuscule'} />
			<Sun class="swap-on h-10 w-10 fill-current" />
			<Moon class="swap-off h-10 w-10 fill-current" />
		</label>
	</div>
</nav>
