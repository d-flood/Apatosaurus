<script lang="ts">
	import { resolve } from '$app/paths';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import {
		createCommittedTranscriptionCheckpoint,
		getProjectTranscriptionStatusForOwnedTranscription,
		getTranscription,
		listManifestSources,
		listDocumentFileProblems,
		listPageCanvasLinks,
		listTranscriptionVersions,
		loadTranscriptionVersionContent,
		replaceTranscriptionCurrent,
		restoreTranscriptionVersion,
		savePageCanvasLinks,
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
	import ErrorScreen from '$lib/shell/components/ErrorScreen.svelte';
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
	import ReadStatus from '$lib/htr/components/ReadStatus.svelte';
	import { loadLocate, type Locate } from '$lib/htr/finder';
	import { downloadForReading } from '$lib/htr/download';
	import { ImageReads } from '$lib/htr/image-reads.svelte';
	import { lineHighlights } from '$lib/htr/line-highlights.svelte';
	import { isSameLink, type LineLink } from '$lib/htr/line-link';
	import { htrAccess } from '$lib/htr/service.svelte';
	import { linesOnImage, readPageId, type PageSurfaces } from '$lib/htr/zones';
	import { parseGaNumber } from '$lib/iiif/intf';
	import { savedImagesOpen, saveImagesOpen } from '$lib/iiif/layout';
	import { isPaired, isSameImage, newPageIndex, pageCanvasLinkInput } from '$lib/iiif/linking';
	import { imagePopupChannel, type ImagePopupChannel } from '$lib/iiif/popup-sync';
	import type {
		ImageReading,
		ImageView,
		PageDraft,
		PageFocus,
		PageImage,
		PageRef,
		TranscriptionSelectionQuote,
	} from '$lib/iiif/types';
	import { findGaNumber } from '$lib/tei/witness-names';
	import type { PageEditorMetadata } from '$lib/editor/pageFormwork';
	import TranscriptionEditor from '$lib/editor/components/TranscriptionEditor.svelte';
	import CheckCircle from 'phosphor-svelte/lib/CheckCircle';
	import Warning from 'phosphor-svelte/lib/Warning';
	import type { DocumentFileProblemListing } from '$lib/db/repositories/document-refresh';
	import { onMount, untrack } from 'svelte';

	let { data } = $props();
	const transcriptionIdValue = page.params.id;

	if (!transcriptionIdValue) {
		throw new Error('Transcription ID is required');
	}
	const transcriptionId: string = transcriptionIdValue;

	type ScrollToVerseRequest = {
		book: string;
		chapter: string;
		verse: string;
		token: string;
	};
	type TranscriptionEditorHandle = {
		flushPendingAutosave: () => Promise<boolean>;
		insertReading: (reading: ImageReading, index: number, locate: Locate) => PageRef[];
		goToLine: (line: LineLink) => void;
	};

	let transcription = $state<TranscriptionRecord | null>(null);
	let transcriptionDocument = $state.raw<StoredTranscriptionDocument | null>(null);
	let transcriptionVersionStatus = $state<ProjectTranscriptionStatus | null>(null);
	let loadError = $state<string | null>(null);
	let missing = $state(false);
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
	let editorPages = $state<PageEditorMetadata[]>([]);
	let pageFocus = $state.raw<PageFocus | null>(null);
	let selectedTranscriptionQuote = $state<TranscriptionSelectionQuote | null>(null);
	let imageView = $state.raw<ImageView | null>(null);
	let surfaces = $state.raw<PageSurfaces>(new Map());
	let activeLine = $state.raw<LineLink | null>(null);
	let hoveredLine = $state.raw<LineLink | null>(null);
	let pageDraft = $state.raw<PageDraft | null>(null);
	let pairingImage = $state.raw<PageImage | null>(null);
	let pairingFailure = $state<string | null>(null);
	let scrollToPageRequest = $state<{ pageId: string; token: number } | null>(null);
	let toolbarHost = $state<HTMLElement | null>(null);
	let statusBarHost = $state<HTMLElement | null>(null);
	let imagePopup = $state.raw<{ window: Window; channel: ImagePopupChannel } | null>(null);
	let presence: EditingPresenceTracker | null = null;
	const presenceProjectId = $derived(transcriptionVersionStatus?.projectId ?? null);
	const presenceDocumentId = $derived(transcriptionVersionStatus?.projectTranscriptionId ?? null);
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

	const transcriptionTitle = $derived(
		typeof transcription?.title === 'string' ? transcription.title : 'Untitled transcription'
	);

	const gaNumber = $derived(
		findGaNumber(transcriptionDocument?.teiHeader) ?? parseGaNumber(transcription?.siglum ?? '')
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
		if (!transcription)
			iiifWorkspaceOpen =
				savedImagesOpen(transcriptionId) ?? parsed?.document?.pages.length === 0;
		transcriptionDocument = parsed?.document ?? null;
		transcription = parsed?.transcription ?? null;
		loadError = null;
		missing = !nextTranscription;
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

	const visibleDraft = $derived(
		pairingImage && isSameImage(pageDraft?.image, pairingImage) ? null : pageDraft
	);

	function handleDraftChange(draft: PageDraft | null) {
		if (!isSameImage(draft?.image, pairingImage)) pairingImage = null;
		pageDraft = draft;
	}

	const pairPage = (page: PageRef, image: PageImage) => pairPages([page], image);

	async function pairPages(pages: PageRef[], image: PageImage) {
		pairingImage = image;
		pairingFailure = null;
		try {
			await flushEditor();
			await savePageCanvasLinks(
				pages.map(page =>
					pageCanvasLinkInput(transcriptionId, image.source, {
						page,
						canvas: image.canvas,
					})
				)
			);
		} catch (cause) {
			pairingImage = null;
			const reason = cause instanceof Error ? cause.message : '';
			pairingFailure = `${pages[0]?.pageName || 'The page'} was not paired with its image. ${reason}`;
		}
	}

	async function addReading(reading: ImageReading) {
		const { source, canvas } = reading.image;
		const [sources, locate, links] = await Promise.all([
			listManifestSources(transcriptionId),
			loadLocate(),
			listPageCanvasLinks(transcriptionId),
		]);
		if (
			!sources.some(item => item.id === source.id) ||
			isPaired(reading.image, links, editorPages)
		)
			return;
		if (fileProblem) throw new Error('Saving is blocked, so its text was not added.');
		if (!transcriptionEditorRef) throw new Error('The editor is closed.');
		const index = newPageIndex(
			editorPages,
			links.filter(link => link.manifestSourceId === source.id),
			canvas
		);
		// A failed pairing can leave the read text saved without its image link.
		const readIds = reading.reading.pages.map((_, offset) => readPageId(reading.ref, offset));
		const inserted = editorPages.filter(page => readIds.includes(page.pageId));
		const pages = inserted.length
			? inserted
			: transcriptionEditorRef.insertReading(reading, index, locate);
		await pairPages(pages, reading.image);
		if (pairingFailure) throw new Error(pairingFailure);
		await flushEditor();
		if (imageView?.canvasId === canvas.canvasId) handleRequestPageJump(pages[0].pageId);
	}

	const imageReads = new ImageReads(transcriptionId, addReading, image =>
		downloadForReading(transcriptionId, image, () => editorPages)
	);

	function controlQueue(action: 'resume' | 'cancel') {
		if (action === 'cancel') imageReads.cancelQueued();
		else if (!fileProblem) imageReads.resume();
	}

	function dismissRead(ref: string) {
		const isPaused = imageReads.progress.some(
			read => read.ref === ref && read.state === 'paused'
		);
		imageReads.dismiss(ref);
		if (isPaused) controlQueue('resume');
	}

	$effect(() => {
		if (transcriptionEditorRef && !fileProblem && htrAccess.token)
			untrack(() => imageReads.resume());
	});

	function handleActivePage(page: PageEditorMetadata | null, moved: boolean) {
		if (!page) pageFocus = null;
		else if (moved || page.pageId !== pageFocus?.pageId)
			pageFocus = { pageId: page.pageId, token: (pageFocus?.token ?? 0) + 1 };
	}

	const readLines = $derived(
		imageView && (iiifWorkspaceOpen || imagePopup)
			? linesOnImage(
					surfaces,
					imageView.canvasId,
					editorPages.map(page => page.pageId)
				)
			: []
	);
	const linkedLine = $derived.by(() => {
		if (!lineHighlights.lines && !lineHighlights.words) return null;
		const line = hoveredLine ?? activeLine;
		return readLines.some(({ id }) => id === line?.lineId) ? line : null;
	});

	function handleActiveLine(line: LineLink | null) {
		if (!isSameLink(line, activeLine)) activeLine = line;
	}

	const goToLine = (line: LineLink) => transcriptionEditorRef?.goToLine(line);

	function setImagesOpen(open: boolean) {
		iiifWorkspaceOpen = open;
		saveImagesOpen(transcriptionId, open);
	}

	function handlePopupClosed() {
		if (!imagePopup) return;
		imagePopup = null;
		pageDraft = null;
		hoveredLine = null;
		setImagesOpen(true);
	}

	function toggleInlineIiifWorkspace() {
		if (imagePopup && !imagePopup.window.closed) imagePopup.window.focus();
		else setImagesOpen(!iiifWorkspaceOpen);
	}

	function handlePopOutViewer() {
		const session = crypto.randomUUID();
		const url = `${resolve('/transcription/[id]/iiif', { id: transcriptionId })}?session=${session}`;
		const popup = window.open(url, '_blank', 'popup=yes,width=1440,height=960');
		if (!popup) return;
		imagePopup = { window: popup, channel: imagePopupChannel(transcriptionId, session) };
		setImagesOpen(false);
	}

	function sendStateToPopup() {
		if (!imagePopup) return;
		imagePopup.channel.send(imagePopup.window, {
			type: 'main-state',
			pages: editorPages,
			pageFocus,
			selectionQuote: selectedTranscriptionQuote,
			gaNumber,
			title: transcriptionTitle,
			view: untrack(() => imageView),
			readOnly: fileProblem !== null,
			reads: imageReads.progress,
			readNotice: imageReads.notice,
		});
	}

	// Sent apart from the main state, which makes the popup return to the focused page.
	function sendLinesToPopup() {
		imagePopup?.channel.send(imagePopup.window, { type: 'main-lines', readLines, activeLine });
	}

	function handleWindowMessage(event: MessageEvent) {
		if (!imagePopup || event.source !== imagePopup.window) return;
		const message = imagePopup.channel.read(event);
		if (message?.type === 'popup-ready') {
			sendStateToPopup();
			sendLinesToPopup();
		} else if (message?.type === 'popup-view') imageView = message.view;
		else if (message?.type === 'popup-draft') handleDraftChange(message.draft);
		else if (message?.type === 'popup-read') imageReads.start(message.request);
		else if (message?.type === 'popup-queue') controlQueue(message.action);
		else if (message?.type === 'popup-dismiss-read') dismissRead(message.ref);
		else if (message?.type === 'popup-hover-line') hoveredLine = message.line;
		else if (message?.type === 'popup-pick-line') goToLine(message.line);
		else if (message?.type === 'popup-page-jump') handleRequestPageJump(message.pageId);
		else if (message?.type === 'popup-closed') handlePopupClosed();
	}

	onMount(() => {
		window.addEventListener('message', handleWindowMessage);

		const timer = window.setInterval(() => {
			nowMs = Date.now();
		}, 60000);

		return () => {
			window.removeEventListener('message', handleWindowMessage);
			window.clearInterval(timer);
			imageReads.close();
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
		if (!imagePopup) return;
		const { window: popup } = imagePopup;
		const interval = window.setInterval(() => {
			if (popup.closed) handlePopupClosed();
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
		missing = false;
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

	$effect(sendStateToPopup);
	$effect(sendLinesToPopup);
	import { showDocumentOwner } from '$lib/shell/document-owner.svelte';
	$effect(() => showDocumentOwner(presenceProjectId));
</script>

{#if missing}
	<ErrorScreen
		title="Transcription not found"
		message="It may have been deleted, or it isn't on this device."
	>
		{#snippet actions()}
			<a href={resolve('/transcription')} class="btn btn-primary">Back to transcriptions</a>
		{/snippet}
	</ErrorScreen>
{:else if loadError}
	<ErrorScreen title="This transcription didn't load" detail={loadError} />
{:else if !transcription}
	<div class="container mx-auto max-w-2xl p-4">
		<div class="alert alert-info">
			<span>Loading transcription...</span>
		</div>
	</div>
{:else}
	<div
		class={[
			'mx-auto max-w-450 px-2 sm:px-4',
			iiifWorkspaceOpen
				? 'flex h-[calc(100dvh-var(--header-height))] flex-col gap-3 py-2 lg:flex-row'
				: 'pb-28',
		]}
	>
		{#if iiifWorkspaceOpen}
			<div class="h-[45%] shrink-0 lg:h-auto lg:w-[48%]">
				<IiifWorkspace
					transcriptionId={transcription.id}
					pages={editorPages}
					{pageFocus}
					selectionQuote={selectedTranscriptionQuote}
					{gaNumber}
					initialView={imageView}
					{readLines}
					{activeLine}
					onHoverLine={line => (hoveredLine = line)}
					onPickLine={goToLine}
					onPageJump={handleRequestPageJump}
					reads={imageReads.progress}
					readNotice={imageReads.notice}
					onRead={fileProblem ? undefined : request => imageReads.start(request)}
					onQueue={controlQueue}
					onDismissRead={dismissRead}
					onDraftChange={handleDraftChange}
					onViewChange={view => (imageView = view)}
					onPopOut={handlePopOutViewer}
					onClose={() => setImagesOpen(false)}
				/>
			</div>
		{/if}
		<div class={iiifWorkspaceOpen ? 'min-h-0 min-w-0 flex-1 overflow-y-auto px-1' : ''}>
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
				<h1 class="heading-page break-words">{transcription.title}</h1>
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
							parses. The app shows the last version that parsed and leaves the file
							as it is. Fix the file in your XML editor, then reopen the project.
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

			{#if !iiifWorkspaceOpen && !imagePopup}
				<ReadStatus
					reads={imageReads.progress}
					onQueue={controlQueue}
					onDismiss={dismissRead}
				/>
			{/if}

			{#if pairingFailure}
				<div class="alert alert-error mb-4" role="alert">{pairingFailure}</div>
			{/if}

			{#key editorKey}
				<div>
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
							>Versions and verse<span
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
							onActivePageChange={handleActivePage}
							onSurfacesChange={next => (surfaces = next)}
							onActiveLineChange={handleActiveLine}
							{linkedLine}
							pageDraft={visibleDraft}
							onPairPage={pairPage}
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
		</div>
	</div>
{/if}
