<script lang="ts">
	import { resolve } from '$app/paths';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import {
		createCommittedTranscriptionCheckpoint,
		getProjectTranscriptionStatusForOwnedTranscription,
		getTranscription,
		listDocumentFileProblems,
		listTranscriptionVersions,
		loadTranscriptionVersionContent,
		replaceTranscriptionCurrent,
		restoreTranscriptionVersion,
		subscribeLocalDbInvalidations,
		updateTranscriptionVersionNote,
	} from '$lib/db/client';
	import { ensureLocalDbRuntime } from '$lib/db/runtime';
	import type { ProjectTranscriptionStatus } from '$lib/db/repositories/projects';
	import {
		getVerseIndexRowsForTranscription,
		type VerseIndexRow,
	} from '$lib/transcription/verse-index';
	import {
		parseLocalTranscriptionRecord,
		type TranscriptionRecord,
	} from '$lib/transcription/model';
	import type { StoredTranscriptionDocument } from '$lib/transcription/content';
	import IiifWorkspace from '$lib/editor/components/IiifWorkspace.svelte';
	import EntityHeader from '$lib/shell/components/EntityHeader.svelte';
	import OfflineNotice from '$lib/shell/components/OfflineNotice.svelte';
	import EditingNotice from '$lib/shell/components/EditingNotice.svelte';
	import {
		trackEditingPresence,
		type EditingPresenceTracker,
	} from '$lib/backup/editing-presence-tracker';
	import VersionControls, {
		type VersionActions,
	} from '$lib/shell/components/VersionControls.svelte';
	import { compareTranscriptions, formatTranscriptionPart } from '$lib/shell/version-compare';
	import TranscriptionLineage from '$lib/transcription/components/TranscriptionLineage.svelte';
	import type { TranscriptionSelectionQuote } from '$lib/iiif/types';
	import type { PageEditorMetadata } from '$lib/editor/pageFormwork';
	import TranscriptionEditor from '$lib/editor/components/TranscriptionEditor.svelte';
	import TranscriptionHelpDrawer from '$lib/tutorials/components/TranscriptionHelpDrawer.svelte';
	import BookOpenText from 'phosphor-svelte/lib/BookOpenText';
	import CheckCircle from 'phosphor-svelte/lib/CheckCircle';
	import Warning from 'phosphor-svelte/lib/Warning';
	import type { DocumentFileProblemListing } from '$lib/db/repositories/document-refresh';
	import { onMount } from 'svelte';

	let { data } = $props();
	const transcriptionIdValue = page.params.id;

	if (!transcriptionIdValue) {
		throw new Error('Transcription ID is required');
	}
	const transcriptionId: string = transcriptionIdValue;

	type IiifWorkspaceSelection = string | 'composite';
	type IiifWorkspaceSyncState = {
		selection: IiifWorkspaceSelection | null;
		canvasId: string | null;
		sidebarOpen: boolean;
		activeTab: 'sources' | 'linking';
	};
	type IiifSyncMessage =
		| {
				type: 'main-state';
				pages: PageEditorMetadata[];
				activePageId: string | null;
				selectionQuote: TranscriptionSelectionQuote | null;
				viewerState: IiifWorkspaceSyncState | null;
		  }
		| { type: 'popup-ready' }
		| { type: 'popup-viewer-state'; viewerState: IiifWorkspaceSyncState | null }
		| { type: 'popup-page-jump'; pageId: string }
		| { type: 'popup-closed' };
	type IiifSyncEnvelope = {
		source: 'apatopwa-iiif-sync';
		transcriptionId: string;
		sessionId: string;
		message: IiifSyncMessage;
	};
	type ScrollToVerseRequest = {
		book: string;
		chapter: string;
		verse: string;
		token: string;
	};
	type TranscriptionEditorHandle = {
		flushPendingAutosave: () => Promise<boolean>;
	};

	let transcription = $state<TranscriptionRecord | null>(null);
	let transcriptionDocument = $state.raw<StoredTranscriptionDocument | null>(null);
	let transcriptionVersionStatus = $state<ProjectTranscriptionStatus | null>(null);
	let loadError = $state<string | null>(null);
	let versionStatusError = $state<string | null>(null);
	let fileProblem = $state<DocumentFileProblemListing | null>(null);
	let unsubscribeInvalidations: (() => void) | null = null;
	let nowMs = $state(Date.now());
	let hasUnsavedChanges = $state(false);
	let saveFailure = $state<string>();
	let optionsOpen = $state(false);
	let editorKey = $state(0);
	let workingHash = $state<string>();
	let copyId = $state<string>();
	let loadToken = 0;
	let iiifWorkspaceOpen = $state(false);
	let iiifPopupOpen = $state(false);
	let helpDrawerOpen = $state(false);
	let editorPages = $state<PageEditorMetadata[]>([]);
	let activePageId = $state<string | null>(null);
	let selectedTranscriptionQuote = $state<TranscriptionSelectionQuote | null>(null);
	let iiifWorkspaceLastState = $state<IiifWorkspaceSyncState | null>(null);
	let iiifWorkspaceRestoreState = $state<IiifWorkspaceSyncState | null>(null);
	let scrollToPageRequest = $state<{ pageId: string; token: number } | null>(null);
	let toolbarHost = $state<HTMLElement | null>(null);
	let statusBarHost = $state<HTMLElement | null>(null);
	let iiifPopupWindow: Window | null = null;
	let presence: EditingPresenceTracker | null = null;
	const presenceProjectId = $derived(transcriptionVersionStatus?.projectId ?? null);
	const presenceDocumentId = $derived(transcriptionVersionStatus?.projectTranscriptionId ?? null);
	let iiifPopupSessionId = $state<string | null>(null);
	let lastPostedIiifStateKey = $state('');
	let sendPopupRestoreState = $state(false);
	let verseIndexOptions = $state<VerseIndexRow[]>([]);
	let forcedVerseKey = $state('');
	let forcedVerseNonce = $state(0);
	let transcriptionEditorRef = $state<TranscriptionEditorHandle | null>(null);

	const scrollToVerseRequest = $derived.by<ScrollToVerseRequest | null>(() => {
		const book = page.url.searchParams.get('book')?.trim() ?? '';
		const chapter = page.url.searchParams.get('chapter')?.trim() ?? '';
		const verse = page.url.searchParams.get('verse')?.trim() ?? '';
		if (!book || !chapter || !verse) return null;
		const key = `${book}\u0001${chapter}\u0001${verse}`;

		return {
			book,
			chapter,
			verse,
			token: key === forcedVerseKey ? `${key}\u0001${forcedVerseNonce}` : key,
		};
	});

	const currentVerseIdentifier = $derived.by(() => {
		const request = scrollToVerseRequest;
		if (!request) return '';
		if (!request.chapter) return [request.book, request.verse].filter(Boolean).join(' ');
		return `${request.book} ${request.chapter}:${request.verse}`;
	});

	let goToVerseIdentifier = $derived(currentVerseIdentifier);

	const normalizedVerseIndexLookup = $derived.by(() => {
		const lookup = new Map<string, VerseIndexRow | null>();
		for (const row of verseIndexOptions) {
			const short = (row.chapter + ':' + row.verse).toLowerCase();
			if (row.chapter) lookup.set(short, lookup.has(short) ? null : row);
		}
		for (const row of verseIndexOptions)
			lookup.set(row.verse_identifier.trim().toLowerCase(), row);
		return lookup;
	});
	const selectedVerse = $derived(
		normalizedVerseIndexLookup.get(goToVerseIdentifier.trim().toLowerCase())
	);
	let optionsToggle = $state<HTMLButtonElement>();

	function cloneForMessage<T>(value: T): T {
		return JSON.parse(JSON.stringify(value)) as T;
	}

	function sanitizeInlineRestoreState(
		nextState: IiifWorkspaceSyncState | null
	): IiifWorkspaceSyncState | null {
		if (!nextState) return null;
		if (nextState.selection === 'composite') return nextState;
		return {
			...nextState,
			selection: null,
			canvasId: null,
		};
	}

	function isIiifSyncEnvelope(value: unknown): value is IiifSyncEnvelope {
		if (!value || typeof value !== 'object') return false;
		const candidate = value as Record<string, unknown>;
		return (
			candidate.source === 'apatopwa-iiif-sync' &&
			typeof candidate.transcriptionId === 'string' &&
			typeof candidate.sessionId === 'string' &&
			typeof candidate.message === 'object' &&
			candidate.message !== null
		);
	}

	const iiifLayoutStorageKey = `transcription:${transcriptionId}:iiif-layout`;

	const transcriptionTitle = $derived(
		typeof transcription?.title === 'string' ? transcription.title : 'Untitled transcription'
	);

	const lastSavedText = $derived.by(() => {
		const value = transcription?.updated_at;
		if (!value) return 'Local save time unavailable';
		const savedMs = new Date(value).getTime();
		if (!Number.isFinite(savedMs)) return 'Local save time unavailable';
		const diffSeconds = Math.max(0, Math.floor((nowMs - savedMs) / 1000));
		if (diffSeconds < 5) return 'Saved locally just now';
		if (diffSeconds < 60) return `Saved locally ${diffSeconds}s ago`;
		const diffMinutes = Math.floor(diffSeconds / 60);
		if (diffMinutes < 60) return `Saved locally ${diffMinutes}m ago`;
		const diffHours = Math.floor(diffMinutes / 60);
		if (diffHours < 24) return `Saved locally ${diffHours}h ago`;
		const diffDays = Math.floor(diffHours / 24);
		return `Saved locally ${diffDays}d ago`;
	});

	const versionDisabledReason = $derived.by(() => {
		if (copyId) return 'Open the conflict copy to manage its versions.';
		if (!transcriptionVersionStatus?.isProjectOwned) {
			return 'Only project transcriptions have versions.';
		}
		if (!transcriptionEditorRef) return 'Editor is still loading.';
		return '';
	});

	async function flushEditor() {
		const flushed = await transcriptionEditorRef?.flushPendingAutosave?.();
		if (!flushed) throw new Error('Local save failed. Try again.');
	}

	async function reloadEditor() {
		await Promise.all([loadTranscription(), loadTranscriptionVersionStatus()]);
		editorKey += 1;
	}

	const versionActions: VersionActions = {
		list: () => listTranscriptionVersions(transcriptionId),
		async name(label, note) {
			if (!transcriptionVersionStatus) throw new Error('Version status is loading.');
			await flushEditor();
			const version = await createCommittedTranscriptionCheckpoint({
				projectTranscriptionId: transcriptionVersionStatus.projectTranscriptionId,
				label,
				commitMessage: note,
			});
			await Promise.all([loadTranscription(), loadTranscriptionVersionStatus()]);
			return version.warnings?.map(warning => warning.message) ?? [];
		},
		async restore(versionId) {
			await flushEditor();
			const previous = await restoreTranscriptionVersion(transcriptionId, versionId);
			await reloadEditor();
			return async () => {
				await flushEditor();
				await replaceTranscriptionCurrent(transcriptionId, previous);
				await reloadEditor();
			};
		},
		editNote: (versionId, note) =>
			updateTranscriptionVersionNote(transcriptionId, versionId, note),
		async compare(leftVersionId, rightVersionId) {
			if (!rightVersionId) await flushEditor();
			const [left, right] = await Promise.all([
				loadTranscriptionVersionContent(transcriptionId, leftVersionId),
				loadTranscriptionVersionContent(transcriptionId, rightVersionId),
			]);
			return compareTranscriptions(left, right);
		},
		formatPart: formatTranscriptionPart,
	};

	function handleSaveStateChange(saved: boolean) {
		hasUnsavedChanges = !saved;
		if (!saved) presence?.noteEdit();
		if (saved) {
			nowMs = Date.now();
		}
	}

	function handleRequestPageJump(pageId: string) {
		scrollToPageRequest = {
			pageId,
			token: Date.now(),
		};
	}

	async function loadTranscription(isCancelled: () => boolean = () => false, external = false) {
		const token = ++loadToken;
		await ensureLocalDbRuntime();
		const nextTranscription = await getTranscription(transcriptionId);
		if (isCancelled() || token !== loadToken || (external && (hasUnsavedChanges || copyId)))
			return;
		if (external && transcription && workingHash !== nextTranscription?.workingHash)
			editorKey++;
		workingHash = nextTranscription?.workingHash;
		const parsed = nextTranscription ? parseLocalTranscriptionRecord(nextTranscription) : null;
		transcriptionDocument = parsed?.document ?? null;
		transcription = parsed?.transcription ?? null;
		loadError = nextTranscription ? null : 'Failed to load transcription';
	}

	let ownSavesInFlight = 0;
	let invalidationsDuringOwnSaves = 0;

	// The worker posts a save's invalidation before its reply, so each successful own save accounts for one.
	function handleContentSave(
		save: Promise<{ verseSetChanged: boolean; workingHash?: string; savedId?: string }>,
		updatedAt: string
	) {
		ownSavesInFlight += 1;
		void save
			.then(
				({ verseSetChanged, workingHash: hash, savedId }) => {
					loadToken++;
					saveFailure = undefined;
					workingHash = hash;
					if (savedId && savedId !== transcriptionId) copyId = savedId;
					invalidationsDuringOwnSaves -= 1;
					if (transcription) transcription.updated_at = updatedAt;
					void loadTranscriptionVersionStatus();
					if (verseSetChanged) void loadVerseIndex();
				},
				cause => {
					saveFailure = cause instanceof Error ? cause.message : 'Local save failed.';
				}
			)
			.finally(() => {
				ownSavesInFlight -= 1;
				if (ownSavesInFlight > 0) return;
				const missedExternalChange = invalidationsDuringOwnSaves > 0;
				invalidationsDuringOwnSaves = 0;
				if (missedExternalChange) reloadAfterExternalChange();
			});
	}

	function reloadAfterExternalChange(isCancelled: () => boolean = () => false) {
		void loadTranscriptionVersionStatus(isCancelled);
		void loadTranscription(isCancelled, true);
		void loadVerseIndex(isCancelled);
	}

	async function loadTranscriptionVersionStatus(isCancelled: () => boolean = () => false) {
		await ensureLocalDbRuntime();
		try {
			const nextStatus =
				await getProjectTranscriptionStatusForOwnedTranscription(transcriptionId);
			const problems = nextStatus?.projectId
				? await listDocumentFileProblems(nextStatus.projectId)
				: [];
			if (isCancelled()) return;
			transcriptionVersionStatus = nextStatus;
			fileProblem =
				problems.find(
					problem =>
						problem.entityType === 'transcription' &&
						problem.projectTranscriptionId === nextStatus?.projectTranscriptionId
				) ?? null;
			versionStatusError = null;
		} catch (err) {
			if (isCancelled()) return;
			transcriptionVersionStatus = null;
			versionStatusError =
				err instanceof Error ? err.message : 'Failed to load version status';
			console.error('Failed to load transcription version status:', err);
		}
	}

	async function loadVerseIndex(isCancelled: () => boolean = () => false) {
		await ensureLocalDbRuntime();
		const rows = await getVerseIndexRowsForTranscription(transcriptionId);
		if (isCancelled()) return;
		verseIndexOptions = rows.sort((a, b) =>
			a.verse_identifier.localeCompare(b.verse_identifier, undefined, {
				numeric: true,
				sensitivity: 'base',
			})
		);
	}

	function buildVerseHref(book: string, chapter: string, verse: string): string {
		const url = new URL(page.url);
		url.searchParams.set('book', book);
		url.searchParams.set('chapter', chapter);
		url.searchParams.set('verse', verse);
		return `${url.pathname}${url.search}`;
	}

	async function handleGoToVerse(event: SubmitEvent) {
		event.preventDefault();

		if (!selectedVerse) return;

		if (optionsOpen) {
			optionsOpen = false;
			optionsToggle?.focus({ preventScroll: true });
		}
		const { book, chapter, verse } = selectedVerse;
		goToVerseIdentifier = selectedVerse.verse_identifier;

		const key = `${book}\u0001${chapter}\u0001${verse}`;
		forcedVerseKey = key;
		forcedVerseNonce += 1;

		await goto(buildVerseHref(book, chapter, verse), {
			keepFocus: true,
			noScroll: true,
			replaceState: false,
		});
	}

	function postMainIiifState(message: Extract<IiifSyncMessage, { type: 'main-state' }>) {
		if (!iiifPopupOpen || !iiifPopupWindow || iiifPopupWindow.closed || !iiifPopupSessionId)
			return;
		const sessionId = iiifPopupSessionId;
		const envelope: IiifSyncEnvelope = {
			source: 'apatopwa-iiif-sync',
			transcriptionId,
			sessionId,
			message: cloneForMessage(message),
		};
		iiifPopupWindow.postMessage(envelope, window.location.origin);
	}

	function handlePopupClosed() {
		if (!iiifPopupOpen) return;
		iiifPopupOpen = false;
		iiifPopupWindow = null;
		iiifPopupSessionId = null;
		iiifWorkspaceRestoreState = sanitizeInlineRestoreState(iiifWorkspaceLastState);
		iiifWorkspaceOpen = true;
	}

	function toggleInlineIiifWorkspace() {
		if (iiifPopupOpen) {
			if (iiifPopupWindow && !iiifPopupWindow.closed) {
				iiifPopupWindow.focus();
				sendPopupRestoreState = true;
				lastPostedIiifStateKey = '';
				return;
			}
			handlePopupClosed();
		}
		if (!iiifWorkspaceOpen) {
			iiifWorkspaceRestoreState = sanitizeInlineRestoreState(iiifWorkspaceLastState);
		}
		iiifWorkspaceOpen = !iiifWorkspaceOpen;
	}

	function handlePopOutViewer(manifestSourceId: string | null) {
		if (iiifPopupWindow && !iiifPopupWindow.closed) {
			iiifPopupOpen = true;
			iiifPopupWindow.focus();
			sendPopupRestoreState = true;
			lastPostedIiifStateKey = '';
			return;
		}
		const popupUrl = new URL(`/transcription/${transcriptionId}/iiif`, window.location.origin);
		const popupSessionId = crypto.randomUUID();
		if (manifestSourceId) {
			popupUrl.searchParams.set('manifestSourceId', manifestSourceId);
		}
		popupUrl.searchParams.set('session', popupSessionId);
		const popupWindow = window.open(
			popupUrl.toString(),
			'_blank',
			'popup=yes,width=1440,height=960'
		);
		if (!popupWindow || popupWindow.closed) {
			return;
		}
		iiifPopupWindow = popupWindow;
		iiifPopupSessionId = popupSessionId;
		iiifPopupOpen = true;
		iiifWorkspaceOpen = false;
		sendPopupRestoreState = true;
		lastPostedIiifStateKey = '';
	}

	function handleWindowMessage(event: MessageEvent) {
		if (event.origin !== window.location.origin) return;
		if (!isIiifSyncEnvelope(event.data)) return;
		if (event.data.transcriptionId !== transcriptionId) return;
		if (event.data.sessionId !== iiifPopupSessionId) return;
		if (iiifPopupWindow && event.source !== iiifPopupWindow) return;

		const { message } = event.data;
		if (message.type === 'popup-ready') {
			if (event.source instanceof Window) {
				iiifPopupWindow = event.source;
			}
			sendPopupRestoreState = true;
			lastPostedIiifStateKey = '';
			return;
		}
		if (message.type === 'popup-viewer-state') {
			iiifWorkspaceLastState = message.viewerState;
			return;
		}
		if (message.type === 'popup-page-jump') {
			handleRequestPageJump(message.pageId);
			return;
		}
		if (message.type === 'popup-closed') {
			handlePopupClosed();
		}
	}

	onMount(() => {
		window.addEventListener('message', handleWindowMessage);

		try {
			const rawLayout = window.localStorage.getItem(iiifLayoutStorageKey);
			if (rawLayout) {
				const parsed = JSON.parse(rawLayout) as { open?: boolean };
				iiifWorkspaceOpen = parsed.open ?? iiifWorkspaceOpen;
			}
		} catch {}

		const timer = window.setInterval(() => {
			nowMs = Date.now();
		}, 60000);

		return () => {
			window.removeEventListener('message', handleWindowMessage);
			iiifPopupWindow = null;
			window.clearInterval(timer);
		};
	});

	$effect(() => {
		if (!presenceProjectId || !presenceDocumentId) return;
		const tracker = trackEditingPresence(presenceProjectId, presenceDocumentId);
		presence = tracker;
		return () => {
			tracker.close();
			if (presence === tracker) presence = null;
		};
	});

	$effect(() => {
		if (!iiifPopupOpen) return;
		const interval = window.setInterval(() => {
			if (iiifPopupWindow?.closed) {
				handlePopupClosed();
			}
		}, 500);
		return () => window.clearInterval(interval);
	});

	$effect(() => {
		if (!transcriptionId) return;

		let cancelled = false;
		verseIndexOptions = [];
		unsubscribeInvalidations?.();
		unsubscribeInvalidations = null;
		transcription = null;
		hasUnsavedChanges = false;
		saveFailure = undefined;
		workingHash = undefined;
		copyId = undefined;
		transcriptionVersionStatus = null;
		loadError = null;
		versionStatusError = null;

		void loadTranscription(() => cancelled).catch(err => {
			if (cancelled) return;
			loadError = err instanceof Error ? err.message : 'Failed to load transcription';
			console.error('Failed to load transcription:', err);
		});
		void loadTranscriptionVersionStatus(() => cancelled);

		unsubscribeInvalidations = subscribeLocalDbInvalidations(event => {
			if (event.projectId && presenceProjectId && event.projectId !== presenceProjectId)
				return;
			if (event.entityId && event.entityId !== transcriptionId) return;
			if (event.domain === 'projects') void loadTranscriptionVersionStatus(() => cancelled);
			if (event.domain !== 'transcriptions' && event.domain !== 'all') return;
			if (event.external && event.workingHash && event.workingHash === workingHash) return;
			if (ownSavesInFlight > 0) invalidationsDuringOwnSaves += 1;
			else reloadAfterExternalChange(() => cancelled);
		});

		void loadVerseIndex(() => cancelled).catch(err => {
			if (cancelled) return;
			console.error('Failed to load verse index:', err);
		});

		return () => {
			cancelled = true;
			unsubscribeInvalidations?.();
			unsubscribeInvalidations = null;
		};
	});

	$effect(() => {
		if (typeof window === 'undefined') return;
		window.localStorage.setItem(
			iiifLayoutStorageKey,
			JSON.stringify({ open: iiifWorkspaceOpen })
		);
	});

	$effect(() => {
		if (!iiifPopupOpen) return;
		const message = {
			type: 'main-state',
			pages: editorPages,
			activePageId,
			selectionQuote: selectedTranscriptionQuote,
			viewerState: sendPopupRestoreState ? iiifWorkspaceLastState : null,
		} satisfies Extract<IiifSyncMessage, { type: 'main-state' }>;
		const nextKey = JSON.stringify(message);
		if (nextKey === lastPostedIiifStateKey) return;
		lastPostedIiifStateKey = nextKey;
		postMainIiifState(message);
		if (sendPopupRestoreState) {
			sendPopupRestoreState = false;
		}
	});
	import { showDocumentOwner } from '$lib/shell/document-owner.svelte';
	$effect(() => showDocumentOwner(presenceProjectId));
</script>

{#if loadError}
	<div class="container mx-auto max-w-2xl p-4">
		<div class="alert alert-error">
			<span>Error loading transcription: {loadError}</span>
		</div>
	</div>
{:else if !transcription}
	<div class="container mx-auto max-w-2xl p-4">
		<div class="alert alert-info">
			<span>Loading transcription...</span>
		</div>
	</div>
{:else}
	<div class="mx-auto max-w-450 px-2 sm:px-4 pb-28">
		{#if copyId}<div class="alert alert-warning" role="status">
				Another editor changed the original. Your edits are saving to a conflict copy.
				<a
					class="link"
					data-sveltekit-reload
					href={resolve('/transcription/[id]', { id: copyId })}>Open conflict copy</a
				>
			</div>{/if}
		<div class="my-4 text-center">
			{#if presenceProjectId}<a
					href={resolve('/projects/[id]/transcriptions', { id: presenceProjectId })}
					class="link text-sm">Back to transcriptions</a
				>{/if}
			<h1 class="font-serif text-xl sm:text-3xl break-words">{transcription.title}</h1>
			<div class="font-sans text-sm opacity-75 mt-1 inline-flex items-center gap-1">
				<span
					class="inline-flex h-4 w-4 items-center justify-center"
					class:invisible={hasUnsavedChanges}
					aria-hidden="true"
				>
					<CheckCircle size={16} weight="fill" />
				</span>
				<span>{hasUnsavedChanges ? 'Unsaved local edits' : lastSavedText}</span>
			</div>
		</div>
		{#if saveFailure}
			<div class="alert alert-error" role="alert">
				Local edits are still unsaved. {saveFailure}
				<button
					type="button"
					class="btn btn-sm"
					onclick={() => transcriptionEditorRef?.flushPendingAutosave()}
					>Retry save</button
				>
			</div>
		{/if}
		<OfflineNotice />
		{#if fileProblem}
			<div class="alert alert-error mb-4 items-start text-sm" role="alert">
				<Warning size={20} weight="fill" class="mt-0.5 shrink-0" aria-hidden="true" />
				<div class="min-w-0">
					<p class="font-semibold">Saving is blocked</p>
					<p class="mt-1">
						This transcription's TEI file was changed outside the app and no longer
						parses. The app shows the last version that parsed and leaves the file as it
						is. Fix the file in your XML editor, then reopen the project.
					</p>
					<p class="mt-1 break-all font-mono text-xs">{fileProblem.path}</p>
					<p class="mt-1 break-words text-xs">{fileProblem.message}</p>
				</div>
			</div>
		{/if}
		{#if presenceProjectId && presenceDocumentId}
			{#key `${presenceProjectId}/${presenceDocumentId}`}
				<EditingNotice projectId={presenceProjectId} documentId={presenceDocumentId} />
			{/key}
		{/if}

		<div class={['gap-4', iiifWorkspaceOpen ? 'flex items-start' : '']}>
			{#key editorKey}
				<div class={['min-w-0', iiifWorkspaceOpen ? 'flex-1' : '']}>
					<div
						class="sticky top-0 z-20 mb-4 rounded-box border border-base-300 bg-base-100/95 p-1 sm:p-3 shadow-sm backdrop-blur"
					>
						<div bind:this={toolbarHost}></div>
						<button
							type="button"
							bind:this={optionsToggle}
							class="btn btn-ghost btn-sm w-full justify-between sm:hidden"
							aria-controls="editor-options"
							aria-expanded={optionsOpen}
							onclick={() => (optionsOpen = !optionsOpen)}
							>Versions, verse and tutorials<span
								aria-hidden="true"
								class="size-2 rotate-45 border-r-2 border-b-2 mr-1"
								class:rotate-225={optionsOpen}
							></span></button
						>
						<div
							id="editor-options"
							class={[
								'max-sm:max-h-[36dvh] max-sm:overflow-y-auto',
								!optionsOpen && 'max-sm:hidden',
							]}
						>
							{#if transcriptionVersionStatus?.isProjectOwned}
								<div class="mt-2 border-t border-base-300 pt-2">
									<div class="flex flex-wrap items-center justify-between gap-3">
										<div class="space-y-2">
											<EntityHeader
												label="Transcription"
												projectName={transcriptionVersionStatus.projectName}
											/>
											<TranscriptionLineage
												status={transcriptionVersionStatus}
											/>
										</div>
										<VersionControls
											actions={versionActions}
											basedOnVersionId={transcriptionVersionStatus
												.currentCheckpoint?.revisionId ?? null}
											changedSinceBase={transcriptionVersionStatus.commitState !==
												'clean'}
											disabledReason={versionDisabledReason}
										/>
									</div>
								</div>
							{:else if versionStatusError}
								<p class="mt-3 text-right text-xs text-warning" role="status">
									Version status unavailable: {versionStatusError}
								</p>
							{/if}
							<form
								class="mt-2 flex flex-wrap items-center justify-end gap-2"
								onsubmit={handleGoToVerse}
							>
								<label class="flex items-center gap-2 min-w-0 sm:min-w-72 flex-1">
									<span class="label max-sm:sr-only">
										<span class="text-muted text-sm">Go To Verse</span>
									</span>
									<input
										bind:value={goToVerseIdentifier}
										aria-describedby={goToVerseIdentifier.trim() &&
										!selectedVerse
											? 'verse-hint'
											: undefined}
										class="input input-sm w-full"
										list="transcription-verse-index"
										placeholder="Select or type a verse"
									/>
									<datalist id="transcription-verse-index">
										{#each verseIndexOptions as row (row.id)}
											<option value={row.verse_identifier}></option>
										{/each}
									</datalist>
								</label>
								<button
									type="submit"
									class="btn btn-sm btn-primary"
									disabled={!selectedVerse}
								>
									Go To
								</button>
								<button
									type="button"
									class="btn btn-sm btn-outline gap-1.5"
									onclick={() => (helpDrawerOpen = true)}
									aria-label="Open Transcription Tutorials"
								>
									<BookOpenText size={16} aria-hidden="true" />
									<span>Tutorials</span>
								</button>
							</form>
							{#if goToVerseIdentifier.trim() && !selectedVerse}
								<p id="verse-hint" class="mt-1 text-sm text-muted" role="status">
									{selectedVerse === null
										? 'More than one book matches. Include the book name.'
										: 'No matching verse. Choose a reference from the list.'}
								</p>
							{/if}
						</div>
					</div>
					<div data-transcription-scroll-container>
						<TranscriptionEditor
							bind:this={transcriptionEditorRef}
							{transcription}
							{transcriptionDocument}
							{workingHash}
							{data}
							onSaveStateChange={handleSaveStateChange}
							onContentSave={handleContentSave}
							onPagesChange={pages => (editorPages = pages)}
							onActivePageChange={page => (activePageId = page?.pageId || null)}
							onTextSelectionChange={selection =>
								(selectedTranscriptionQuote = selection)}
							onReferenceEditionsUsedChange={editionIds => {
								if (transcription)
									transcription = {
										...transcription,
										referenceEditionsUsed: editionIds,
									};
							}}
							onToggleIiifWorkspace={toggleInlineIiifWorkspace}
							{iiifWorkspaceOpen}
							toolbarTarget={toolbarHost}
							statusBarTarget={statusBarHost}
							{scrollToPageRequest}
							{scrollToVerseRequest}
							readOnly={fileProblem !== null}
						/>
					</div>
					<div class="sticky bottom-0 z-30 pointer-events-none">
						<div class="pointer-events-auto">
							<div bind:this={statusBarHost}></div>
						</div>
					</div>
				</div>
			{/key}
			{#if iiifWorkspaceOpen}
				<div class="sticky top-16 h-[calc(100vh-5rem)] w-[46%] shrink-0">
					<IiifWorkspace
						transcriptionId={transcription.id}
						{transcriptionTitle}
						pages={editorPages}
						{activePageId}
						selectionQuote={selectedTranscriptionQuote}
						restoreState={iiifWorkspaceRestoreState}
						onRequestPageJump={handleRequestPageJump}
						onViewerStateChange={state => (iiifWorkspaceLastState = state)}
						onPopOut={handlePopOutViewer}
					/>
				</div>
			{/if}
		</div>
	</div>
	<TranscriptionHelpDrawer open={helpDrawerOpen} onClose={() => (helpDrawerOpen = false)} />
{/if}
