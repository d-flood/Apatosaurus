<script lang="ts">
	import { onDestroy, onMount, untrack } from 'svelte';
	import { TriiiceratopsViewer, type ThemeConfig, type ViewerState } from 'triiiceratops/svelte';
	import {
		createAnnotationEditorPlugin,
		type AnnotationEditorExtension,
	} from '@triiiceratops/plugin-annotation-editor';
	import ArrowsOutSimple from 'phosphor-svelte/lib/ArrowsOutSimple';
	import Eye from 'phosphor-svelte/lib/Eye';
	import EyeSlash from 'phosphor-svelte/lib/EyeSlash';
	import Image from 'phosphor-svelte/lib/Image';
	import Key from 'phosphor-svelte/lib/Key';
	import LinkBreak from 'phosphor-svelte/lib/LinkBreak';
	import LinkSimple from 'phosphor-svelte/lib/LinkSimple';
	import Plus from 'phosphor-svelte/lib/Plus';
	import SignIn from 'phosphor-svelte/lib/SignIn';
	import SignOut from 'phosphor-svelte/lib/SignOut';
	import Trash from 'phosphor-svelte/lib/Trash';
	import X from 'phosphor-svelte/lib/X';

	import {
		cacheManifest,
		deleteManifestSource,
		deletePageCanvasLink,
		ensureManifestSource,
		listManifestSources,
		listPageCanvasLinks,
		savePageCanvasLinks,
		subscribeLocalDbInvalidations,
	} from '$lib/db/client';
	import HtrTokenForm from '$lib/htr/components/HtrTokenForm.svelte';
	import ReadStatus from '$lib/htr/components/ReadStatus.svelte';
	import type { ReadNotice, ReadProgress } from '$lib/htr/image-reads.svelte';
	import { lineHighlights } from '$lib/htr/line-highlights.svelte';
	import type { LineLink } from '$lib/htr/line-link';
	import { createLineOverlayPlugin } from '$lib/htr/lineOverlayPlugin';
	import { countPagesLeft, forgetHtrToken, htrAccess } from '$lib/htr/service.svelte';
	import type { ReadLine } from '$lib/htr/zones';
	import { AppAnnotationAdapter } from '$lib/iiif/AppAnnotationAdapter';
	import { beginSignIn } from '$lib/backup/storage-account-auth';
	import { drivePickerConfigured, pickDriveImages } from '$lib/backup/google-picker';
	import { driveViewer } from '$lib/iiif/drive-viewer.svelte';
	import { canvasImageUrls, labelPairedCanvases, listManifestCanvases } from '$lib/iiif/canvases';
	import CsntmImagePrompt from '$lib/iiif/components/CsntmImagePrompt.svelte';
	import IntfSignInForm from '$lib/iiif/components/IntfSignInForm.svelte';
	import RestrictedImagePrompt from '$lib/iiif/components/RestrictedImagePrompt.svelte';
	import {
		csntmSession,
		isCsntmUrl,
		openCsntmSignIn,
		signOutOfCsntm,
	} from '$lib/iiif/csntm-session.svelte';
	import { csntmPlugin } from '$lib/iiif/csntmPlugin.svelte';
	import { fetchManifest } from '$lib/iiif/image-sources';
	import { createImageOptionsPlugin, type ImageAction } from '$lib/iiif/imageOptionsPlugin';
	import { restrictedImageDocId } from '$lib/iiif/intf';
	import { intfSession, signOutOfIntf } from '$lib/iiif/intf-session.svelte';
	import {
		matchPagesToImages,
		newPageIndex,
		pageCanvasLinkInput,
		pairInOrder,
		suggestPageName,
		type PageImagePair,
	} from '$lib/iiif/linking';
	import { restoreCachedManifest } from '$lib/iiif/manifestCache';
	import { loadAfter, savesData } from '$lib/iiif/prefetch';
	import { replaceCanvasImages } from '$lib/iiif/syntheticManifest';
	import { createTranscriptionAnnotationExtension } from '$lib/iiif/transcriptionAnnotationExtension';
	import type {
		CanvasRef,
		ImageSourceInput,
		ImageView,
		ManifestSourceSummary,
		PageCanvasLink,
		PageDraft,
		PageFocus,
		PageImage,
		PageRef,
		TranscriptionSelectionQuote,
	} from '$lib/iiif/types';
	import { getPageLabelCandidates, type PageEditorMetadata } from '../pageFormwork';
	import AddImages from './AddImages.svelte';

	type SourceRef = Pick<ManifestSourceSummary, 'id' | 'manifestUrl'>;

	let {
		transcriptionId,
		pages,
		pageFocus,
		selectionQuote = null,
		gaNumber = null,
		initialView = null,
		readLines,
		activeLine,
		onHoverLine,
		onPickLine,
		onPageJump,
		reads,
		readNotice,
		onRead,
		onQueue,
		onDismissRead,
		onDraftChange,
		onViewChange,
		onPopOut,
		onClose,
	}: {
		transcriptionId: string;
		pages: PageEditorMetadata[];
		pageFocus: PageFocus | null;
		selectionQuote?: TranscriptionSelectionQuote | null;
		gaNumber?: string | null;
		initialView?: ImageView | null;
		/** The lines that were read from the shown image. */
		readLines: ReadLine[];
		activeLine: LineLink | null;
		onHoverLine: (line: LineLink | null) => void;
		onPickLine: (line: LineLink) => void;
		onPageJump: (pageId: string) => void;
		reads: ReadProgress[];
		readNotice: ReadNotice | null;
		/** Without it, images cannot be read. */
		onRead?: (request: PageImage[]) => void;
		onQueue: (action: 'resume' | 'cancel') => void;
		onDismissRead: (ref: string) => void;
		onDraftChange: (draft: PageDraft | null) => void;
		onViewChange: (view: ImageView | null) => void;
		onPopOut?: () => void;
		onClose?: () => void;
	} = $props();

	let sources = $state.raw<ManifestSourceSummary[]>([]);
	let links = $state.raw<PageCanvasLink[]>([]);
	let loaded = $state(false);
	let view = $state.raw(untrack(() => initialView));
	let reveal = $state(false);
	let adding = $state(false);
	let signingIn = $state(false);
	let enteringToken = $state<'to read' | 'to batch' | 'to save' | null>(null);
	let wantsAnotherPage = $state(false);
	let notice = $state.raw<{ text: string; tone: 'info' | 'error'; undo?: () => void } | null>(
		null
	);
	let viewerState = $state<ViewerState | undefined>();

	const source = $derived(
		sources.find(candidate => candidate.id === view?.sourceId) ?? sources[0] ?? null
	);
	const canvases = $derived(listManifestCanvases(source?.manifestJson));
	const sourceLinks = $derived(
		links.filter(
			link =>
				link.manifestSourceId === source?.id &&
				pages.some(page => page.pageId === link.pageId)
		)
	);
	const canvas = $derived(
		canvases.find(candidate => candidate.canvasId === view?.canvasId) ??
			canvasOfPage(pageFocus?.pageId) ??
			canvases[0] ??
			null
	);
	const shownImage = $derived<PageImage | null>(
		source && canvas
			? { source: { id: source.id, manifestUrl: source.manifestUrl }, canvas }
			: null
	);
	const linkedPages = $derived(
		pages.filter(page =>
			sourceLinks.some(
				link => link.pageId === page.pageId && link.canvasId === canvas?.canvasId
			)
		)
	);
	const pagesWithoutImage = $derived(
		pages.filter(page => !sourceLinks.some(link => link.pageId === page.pageId))
	);
	const focusedPage = $derived(pages.find(page => page.pageId === pageFocus?.pageId) ?? null);
	const pageNamesByCanvas = $derived.by(() => {
		const names = new Map<string, string>();
		for (const page of pages) {
			const link = sourceLinks.find(candidate => candidate.pageId === page.pageId);
			if (!link) continue;
			const earlier = names.get(link.canvasId);
			names.set(link.canvasId, earlier ? `${earlier}, ${nameOf(page)}` : nameOf(page));
		}
		return names;
	});
	// A new manifest object makes the viewer reload and undo a move in progress, so compare by value.
	const pageNamesKey = $derived(JSON.stringify([...pageNamesByCanvas]));
	const unlockedImages = $derived(
		source?.metadata.unlockedImages as Record<string, string> | undefined
	);
	const drive = driveViewer(
		() => source,
		() => canvas?.canvasId
	);
	const labelledManifest = $derived.by(() => {
		if (!source?.manifestJson) return null;
		const labelled = labelPairedCanvases(
			source.manifestJson,
			new Map(JSON.parse(pageNamesKey))
		);
		return unlockedImages
			? replaceCanvasImages(labelled, unlockedImages)
			: drive.display(labelled);
	});
	const restrictedDocId = $derived.by(() => {
		const url = source?.syntheticCanvases.find(
			candidate => candidate.canvas_id === canvas?.canvasId
		)?.image_url;
		return url && !unlockedImages?.[url] ? restrictedImageDocId(url) : null;
	});
	const csntmService = $derived(
		canvas?.imageServiceUrl && isCsntmUrl(canvas.imageServiceUrl)
			? canvas.imageServiceUrl
			: null
	);
	const pairableAfter = $derived.by((): PageImagePair[] => {
		const last = linkedPages.at(-1);
		if (!last || !canvas) return [];
		const following = pairInOrder(pages, canvases, last.pageId, canvas.canvasId).slice(1);
		const paired = following.findIndex(
			pair => canvasOfPage(pair.page.pageId) || pageNamesByCanvas.has(pair.canvas.canvasId)
		);
		return paired < 0 ? following : following.slice(0, paired);
	});
	const draft = $derived.by((): PageDraft | null => {
		if (!loaded || adding || !shownImage) return null;
		if (linkedPages.length && !wantsAnotherPage) return null;
		const index = newPageIndex(pages, sourceLinks, shownImage.canvas);
		return {
			image: shownImage,
			index,
			name: suggestPageName(
				shownImage.canvas,
				pages[index - 1]?.pageName ?? null,
				pages.flatMap(page => page.pageName ?? [])
			),
			pagesWithoutImage: pagesWithoutImage.map(({ pageId, pageName, pageOrder }) => ({
				pageId,
				pageName,
				pageOrder,
			})),
			reveal,
		};
	});

	$effect(() => {
		void pages.length;
		untrack(() => (wantsAnotherPage = false));
	});

	$effect(() => onDraftChange(draft));
	$effect(() =>
		onViewChange(source && canvas ? { sourceId: source.id, canvasId: canvas.canvasId } : null)
	);
	onDestroy(() => onDraftChange(null));

	$effect(() => {
		const pageId = pageFocus?.pageId;
		void pageFocus?.token;
		untrack(() => {
			const target = canvasOfPage(pageId);
			if (target && target.canvasId !== canvas?.canvasId) show(target.canvasId);
		});
	});

	$effect(() => {
		const shown = viewerState?.canvasId;
		untrack(() => {
			if (shown && shown !== canvas?.canvasId && canvases.some(c => c.canvasId === shown))
				goTo(shown);
		});
	});

	$effect(() => {
		if (source && !source.manifestJson) void loadMissingManifest(source);
	});

	const shownUrl = $derived(wholeImageUrl(canvas));
	const nextUrl = $derived(wholeImageUrl(canvas && canvases[canvases.indexOf(canvas) + 1]));
	$effect(() => {
		if (shownUrl && nextUrl && !savesData()) return loadAfter(shownUrl, nextUrl);
	});

	onMount(() => {
		void refresh();
		return subscribeLocalDbInvalidations(event => {
			if (event.domain === 'iiif' || event.domain === 'all') void refresh();
			else if (event.domain === 'iiif-pairings') void refreshLinks();
		});
	});

	async function refresh() {
		[sources, links] = await Promise.all([
			listManifestSources(transcriptionId),
			listPageCanvasLinks(transcriptionId),
		]);
		loaded = true;
	}

	async function refreshLinks() {
		links = await listPageCanvasLinks(transcriptionId);
	}

	async function attempt(run: () => Promise<void>) {
		notice = null;
		try {
			await run();
		} catch (cause) {
			notice = {
				tone: 'error',
				text: cause instanceof Error ? cause.message : 'That did not work. Try again.',
			};
		}
	}

	function loadMissingManifest(missing: ManifestSourceSummary) {
		return attempt(async () => {
			await restoreCachedManifest(missing, {
				fetchManifestJson: fetchManifest,
				cacheManifest,
			});
			await refresh();
		});
	}

	/** Finds the address of an image that the viewer loads whole and anyone may open. */
	function wholeImageUrl(shown: CanvasRef | null | undefined): string | null {
		if (!source?.manifestJson || !shown || shown.imageServiceUrl || drive.provider) return null;
		const [url] = canvasImageUrls(source.manifestJson, shown.canvasId);
		return url && !restrictedImageDocId(url) ? url : null;
	}

	function nameOf(page: PageRef): string {
		return page.pageName || `Page ${page.pageOrder}`;
	}

	function canvasOfPage(pageId: string | undefined): CanvasRef | undefined {
		const link = sourceLinks.find(candidate => candidate.pageId === pageId);
		return link && canvases.find(candidate => candidate.canvasId === link.canvasId);
	}

	function show(canvasId: string) {
		if (!source) return;
		view = { sourceId: source.id, canvasId };
		reveal = false;
		wantsAnotherPage = false;
	}

	function goTo(canvasId: string) {
		show(canvasId);
		reveal = true;
		if (linkedPages[0]) onPageJump(linkedPages[0].pageId);
	}

	async function addImages(input: ImageSourceInput) {
		const added = await ensureManifestSource({
			transcriptionId,
			manifestUrl: input.manifestUrl,
			label: input.label,
			manifestJson: input.manifestJson,
			metadata: input.unlockedImages && { unlockedImages: input.unlockedImages },
		});
		const unpaired = pages.filter(
			page =>
				!links.some(
					link => link.manifestSourceId === added.id && link.pageId === page.pageId
				)
		);
		const pairs = matchPagesToImages(
			unpaired.map(page => ({ ...page, labels: getPageLabelCandidates(page) })),
			listManifestCanvases(input.manifestJson)
		);
		await pairWith(added, pairs);
		await refresh();
		view = { sourceId: added.id, canvasId: '' };
		adding = false;
		const news = [
			input.notice,
			pairs.length && `${pairs.length} of ${pages.length} pages matched to their images.`,
		].filter(Boolean);
		notice = news.length ? { tone: 'info', text: news.join(' ') } : null;
	}

	async function saveUnlockedImages(images: Record<string, string>) {
		if (!source) return;
		await cacheManifest({
			manifestUrl: source.manifestUrl,
			metadata: { unlockedImages: images },
		});
		await refresh();
	}

	async function pairWith(target: SourceRef, pairs: PageImagePair[]) {
		if (!pairs.length) return;
		await savePageCanvasLinks(
			pairs.map(pair => pageCanvasLinkInput(transcriptionId, target, pair))
		);
	}

	async function unpair(target: SourceRef, pairs: PageImagePair[]) {
		for (const { page, canvas } of pairs) {
			await deletePageCanvasLink({
				transcriptionId,
				pageId: page.pageId,
				manifestSourceId: target.id,
				canvasId: canvas.canvasId,
			});
		}
		await refreshLinks();
	}

	function useForPage(page: PageRef) {
		return attempt(async () => {
			if (!source || !canvas) return;
			await pairWith(source, [{ page, canvas }]);
			await refreshLinks();
			onPageJump(page.pageId);
		});
	}

	function pairFollowing() {
		return attempt(async () => {
			if (!source) return;
			const target = source;
			const pairs = pairableAfter;
			await pairWith(target, pairs);
			await refreshLinks();
			notice = {
				tone: 'info',
				text:
					pairs.length === 1
						? 'The next page is paired with the next image.'
						: `The next ${pairs.length} pages are paired with the images after this one.`,
				undo: () => attempt(() => unpair(target, pairs)),
			};
		});
	}

	const hasActiveReads = $derived(reads.some(read => read.state !== 'failed'));
	const eligible = $derived.by(() => {
		if (!source || !onRead || hasActiveReads || canvases.length < 2) return [];
		const restricted = new Set(
			source.syntheticCanvases
				.filter(
					item =>
						restrictedImageDocId(item.image_url) && !unlockedImages?.[item.image_url]
				)
				.map(item => item.canvas_id)
		);
		return canvases.filter(
			item => !pageNamesByCanvas.has(item.canvasId) && !restricted.has(item.canvasId)
		);
	});
	let batch = $state.raw<{ sourceId: string; remaining: number } | null>(null);
	let checking = $state(false);

	function readShownImage() {
		if (!htrAccess.token) enteringToken = 'to read';
		else if (shownImage && !linkedPages.length) onRead?.([shownImage]);
	}

	function reviewBatch() {
		if (!htrAccess.token) {
			enteringToken = 'to batch';
			return;
		}
		if (!source || checking) return;
		const sourceId = source.id;
		checking = true;
		void attempt(async () => {
			try {
				batch = { sourceId, remaining: await countPagesLeft() };
			} finally {
				checking = false;
			}
		});
	}

	function startBatch() {
		if (!source || batch?.sourceId !== source.id || !eligible.length) return;
		const ref = { id: source.id, manifestUrl: source.manifestUrl };
		batch = null;
		onRead?.(eligible.map(canvas => ({ source: ref, canvas })));
	}

	async function reopenDrive() {
		const id = drive.accountId;
		if (!id) return;
		await attempt(async () => {
			const files = await pickDriveImages(id);
			if (files.length) drive.useAccount(id);
		});
	}

	const readNoticeRef = $derived(readNotice?.ref);
	$effect(() => {
		if (readNoticeRef) notice = { tone: 'info', text: untrack(() => readNotice!.text) };
	});

	function removeSource() {
		return attempt(async () => {
			if (!source) return;
			if (reads.some(read => read.image.source.id === source?.id && read.state !== 'failed'))
				throw new Error('Finish HTR or cancel queued images before removing this set.');
			const confirmed = window.confirm(
				`Remove the images “${source.label}”? Their page pairings and annotations are removed too. The transcribed text stays.`
			);
			if (!confirmed) return;
			await deleteManifestSource({ transcriptionId, manifestSourceId: source.id });
			view = null;
			await refresh();
		});
	}

	function signOut(library: 'INTF' | 'CSNTM') {
		void (library === 'INTF' ? signOutOfIntf() : signOutOfCsntm());
		notice = {
			tone: 'info',
			text: `Signed out of ${library}. Images already opened stay available on this device.`,
		};
	}

	const annotationContext = $derived.by(() => {
		const page =
			linkedPages.find(item => item.pageId === focusedPage?.pageId) ?? linkedPages[0];
		if (!source || !canvas || !page) return null;
		return {
			manifestSourceId: source.id,
			sourceCanvasId: canvas.canvasId,
			pageId: page.pageId,
			anchor: {
				role: 'page' as const,
				pageId: page.pageId,
				pageName: page.pageName,
				pageOrder: page.pageOrder,
				canvasId: canvas.canvasId,
				manifestSourceId: source.id,
				quote: selectionQuote?.pageId === page.pageId ? selectionQuote.text : null,
			},
		};
	});

	const sourceActions: ImageAction[] = [
		{ icon: Image, label: 'Add more images…', run: () => (adding = true) },
		{ icon: Trash, label: 'Remove these images…', run: removeSource },
	];
	const imageActions = $derived.by((): ImageAction[] => {
		const actions: ImageAction[] = [];
		if (canvas && focusedPage && !linkedPages.includes(focusedPage))
			actions.push({
				icon: LinkSimple,
				label: `Use this image for ${nameOf(focusedPage)}`,
				run: () => useForPage(focusedPage),
			});
		if (linkedPages.length)
			actions.push({
				icon: Plus,
				label: 'Start another page from this image',
				run: () => {
					reveal = true;
					wantsAnotherPage = true;
				},
			});
		for (const page of linkedPages)
			actions.push({
				icon: LinkBreak,
				label: `Unpair from ${nameOf(page)}`,
				run: () => {
					if (source && canvas) void attempt(() => unpair(source, [{ page, canvas }]));
				},
			});
		if (onPopOut)
			actions.push({
				icon: ArrowsOutSimple,
				label: 'Open in a second window',
				run: onPopOut,
			});
		if (readLines.length)
			for (const highlight of ['lines', 'words'] as const) {
				const isShown = lineHighlights[highlight];
				actions.push({
					icon: isShown ? EyeSlash : Eye,
					label: `${isShown ? 'Stop highlighting' : 'Highlight'} ${highlight}`,
					run: () => lineHighlights.toggle(highlight),
				});
			}
		return [
			...actions,
			...sourceActions,
			...(intfSession.hash
				? [{ icon: SignOut, label: 'Sign out of INTF', run: () => signOut('INTF') }]
				: restrictedDocId
					? []
					: [
							{
								icon: SignIn,
								label: 'Sign in to INTF…',
								run: () => (signingIn = true),
							},
						]),
			...(csntmSession.token
				? [{ icon: SignOut, label: 'Sign out of CSNTM', run: () => signOut('CSNTM') }]
				: csntmService
					? [{ icon: SignIn, label: 'Sign in to CSNTM…', run: openCsntmSignIn }]
					: []),
			{
				icon: Key,
				label: htrAccess.token ? 'Change reading token…' : 'Add reading token…',
				run: () => (enteringToken = 'to save'),
			},
			...(htrAccess.token
				? [{ icon: Trash, label: 'Remove reading token', run: forgetHtrToken }]
				: []),
		];
	});

	// Bitwarden alerts and disables its menu if a modal opens beside this many popovers,
	// so credential forms open inline and take focus themselves.
	function focusFirstInput(node: HTMLElement) {
		node.querySelector('input')?.focus();
	}

	const plugins = [
		createAnnotationEditorPlugin({
			adapter: new AppAnnotationAdapter(
				() => transcriptionId,
				(manifestId, canvasId) =>
					manifestId === source?.id && canvasId === canvas?.canvasId
						? annotationContext
						: null
			),
			user: { id: 'Apatopwa Editor', name: 'Apatopwa Editor' },
			tools: ['rectangle', 'polygon', 'point'],
			defaultTool: 'rectangle',
			extension: createTranscriptionAnnotationExtension(
				() => ({
					isAnnotationEditorOpen: viewerState?.isPluginOpen('annotation-editor') ?? false,
					persistenceContext: annotationContext,
					selectionQuote,
				}),
				invalidate => viewerState?.subscribe(invalidate) || (() => {})
			) as AnnotationEditorExtension,
		}),
		createImageOptionsPlugin(() => imageActions),
		createLineOverlayPlugin({
			get canvasId() {
				return canvas?.canvasId;
			},
			get lines() {
				return readLines;
			},
			get activeLine() {
				return activeLine;
			},
			onHover: line => onHoverLine(line),
			onPick: line => onPickLine(line),
		}),
		csntmPlugin,
	];

	const viewerConfig = {
		messages: {
			en: {
				previous_canvas: 'Previous image',
				next_canvas: 'Next image',
				go_to_canvas: 'Go to image',
			},
		},
		controls: 'unified',
		viewingMode: 'individuals',
		toolbarOpen: true,
		showToggle: false,
		toolbar: {
			showSearch: false,
			showViewingMode: false,
			showStructures: false,
		},
		gallery: { open: window.matchMedia('(min-width: 40rem)').matches, size: 150 },
		annotations: { open: false, visible: true, position: 'right', width: '20rem' },
		information: { position: 'right' },
		plugins: { 'annotation-editor': { visible: true, open: false, position: 'right' } },
	} as const;

	const viewerTheme: ThemeConfig = {
		radiusBox: '0.5rem',
		radiusButtons: '0.5rem',
		radiusSelector: '0.5rem',
		border: '1.5px',
		cssVars: {
			'--tri-color-primary': 'var(--color-primary)',
			'--tri-color-primary-content': 'var(--color-primary-content)',
			'--tri-color-neutral': 'var(--color-neutral)',
			'--tri-color-neutral-content': 'var(--color-neutral-content)',
			'--tri-color-success': 'var(--color-success)',
			'--tri-color-success-content': 'var(--color-success-content)',
			'--tri-color-warning': 'var(--color-warning)',
			'--tri-color-warning-content': 'var(--color-warning-content)',
			'--tri-color-error': 'var(--color-error)',
			'--tri-color-error-content': 'var(--color-error-content)',
			'--tri-viewer-bg': 'var(--color-base-200)',
			'--tri-toolbar-bg': 'var(--color-base-100)',
			'--tri-panel-bg': 'var(--color-base-100)',
			'--tri-input-bg': 'var(--color-base-200)',
			'--tri-surface-border': 'var(--color-base-300)',
			'--tri-content': 'var(--color-base-content)',
		},
	};
</script>

<section
	aria-label="Manuscript images"
	class="flex h-full min-h-0 min-w-0 flex-col overflow-hidden rounded-box border border-base-300 bg-base-100 shadow-sm"
>
	{#if !loaded}
		<p class="text-muted m-auto text-sm" role="status">Loading images…</p>
	{:else if adding || !source}
		<AddImages
			{gaNumber}
			onAdd={addImages}
			cancelLabel={source ? 'Cancel' : 'Continue without images'}
			onCancel={source ? () => (adding = false) : onClose}
		/>
	{:else}
		<div
			class="flex min-h-10 flex-wrap items-center gap-x-3 gap-y-1 border-b border-base-300 px-3 py-1.5 text-sm"
		>
			{#if sources.length > 1}
				<select
					class="select select-sm w-auto max-w-40 min-w-0"
					aria-label="Image set"
					value={source.id}
					onchange={event => {
						view = { sourceId: event.currentTarget.value, canvasId: '' };
					}}
				>
					{#each sources as option (option.id)}
						<option value={option.id}>{option.label}</option>
					{/each}
				</select>
			{/if}
			{#if canvas}
				{#if linkedPages.length}
					<p>
						{linkedPages.length > 1 ? 'Pages' : 'Page'}
						{#each linkedPages as page, index (page.pageId)}{index ? ', ' : ''}<button
								type="button"
								class="link font-medium"
								onclick={() => onPageJump(page.pageId)}>{nameOf(page)}</button
							>{/each}
					</p>
					{#if pairableAfter.length}
						<button type="button" class="btn btn-soft btn-xs" onclick={pairFollowing}>
							Pair the next {pairableAfter.length === 1
								? 'page'
								: `${pairableAfter.length} pages`} in order
						</button>
					{/if}
				{:else}
					<p class="text-muted">No page yet. Type in the empty page to start it.</p>
					{#if onRead && !restrictedDocId && (!drive.provider || drive.accountId)}
						<button
							type="button"
							class="btn btn-soft btn-xs"
							title="Transcribes Greek minuscule"
							disabled={hasActiveReads || drive.loading || !!drive.error}
							onclick={readShownImage}>HTR this image</button
						>
					{/if}
					{#if focusedPage && pagesWithoutImage.includes(focusedPage)}
						<button
							type="button"
							class="btn btn-soft btn-xs"
							onclick={() => useForPage(focusedPage)}
							>Use for {nameOf(focusedPage)}</button
						>
					{/if}
				{/if}
			{:else}
				{#each sourceActions as action (action.label)}
					<button type="button" class="btn btn-soft btn-xs" onclick={action.run}
						>{action.label}</button
					>
				{/each}
			{/if}
			{#if eligible.length && (!drive.provider || drive.accountId) && batch?.sourceId !== source.id}
				<button
					type="button"
					disabled={checking || !!drive.error}
					class="btn btn-primary btn-xs"
					onclick={reviewBatch}
					>{checking
						? 'Checking allowance…'
						: `HTR ${eligible.length} unpaired ${eligible.length === 1 ? 'image' : 'images'}…`}</button
				>
			{/if}
		</div>

		<ReadStatus
			{reads}
			onQueue={action => {
				if (action === 'resume' && !htrAccess.token) enteringToken = 'to save';
				else onQueue(action);
			}}
			onDismiss={onDismissRead}
		/>
		{#if batch && batch.sourceId === source.id && eligible.length}
			<section
				class="space-y-2 border-b border-base-300 bg-base-200 px-3 py-3 text-sm"
				aria-label="Confirm batch HTR"
			>
				<h3 class="font-medium">
					Read {eligible.length} unpaired {eligible.length === 1 ? 'image' : 'images'} in order?
				</h3>
				<p>
					{batch.remaining} pages left on your token. A two-page image uses two pages. HTR stops
					when the allowance runs out.
				</p>
				<p>
					These images will be sent to the reading service for Greek minuscule. If you
					close the transcription, the queue resumes when you reopen it in this browser.
				</p>
				<div class="flex justify-end gap-2">
					<button
						type="button"
						class="btn btn-sm btn-ghost"
						onclick={() => (batch = null)}>Cancel</button
					>
					<button
						type="button"
						class="btn btn-sm btn-primary"
						disabled={batch.remaining === 0 || !!drive.error}
						onclick={startBatch}>Start HTR</button
					>
				</div>
			</section>
		{/if}
		{#if drive.provider}
			{@const provider = drive.provider}
			<div class="flex flex-wrap items-center gap-2 px-3 py-1 text-sm">
				{#if !drive.accounts.length}
					<button type="button" class="btn btn-sm" onclick={() => beginSignIn(provider)}
						>Sign in to {drive.label}</button
					>
				{:else if drive.accounts.length > 1}
					<select
						aria-label="{drive.accountLabel} account for images"
						class="select select-sm w-auto"
						value={drive.accountId ?? ''}
						onchange={event => drive.useAccount(event.currentTarget.value)}
					>
						<option disabled value="">Choose a {drive.accountLabel} account</option>
						{#each drive.accounts as account (account.id)}<option value={account.id}
								>{account.email}</option
							>{/each}
					</select>
				{/if}
				{#if drive.loading}<span role="status">Opening image from {drive.label}…</span>
				{:else if drive.error}
					<span class="text-error" role="alert">{drive.error}</span>
					<button
						type="button"
						class="btn btn-xs"
						onclick={() => drive.useAccount(drive.accountId ?? '')}>Retry</button
					>
					{#if drive.provider === 'google' && drivePickerConfigured}<button
							type="button"
							class="btn btn-xs"
							onclick={reopenDrive}>Choose again in Drive</button
						>{/if}
					<button type="button" class="btn btn-xs" onclick={() => beginSignIn(provider)}
						>Reconnect {drive.label}</button
					>
				{/if}
			</div>
		{/if}

		{#if notice}
			<div
				class={[
					'flex items-center gap-3 px-3 py-2 text-sm',
					notice.tone === 'error'
						? 'bg-error text-error-content'
						: 'bg-info text-info-content',
				]}
				role={notice.tone === 'error' ? 'alert' : 'status'}
			>
				<p class="min-w-0 flex-1 break-words">{notice.text}</p>
				{#if notice.undo}
					<button type="button" class="link" onclick={notice.undo}>Undo</button>
				{/if}
				<button
					type="button"
					class="cursor-pointer"
					aria-label="Dismiss"
					onclick={() => (notice = null)}><X size={16} aria-hidden="true" /></button
				>
			</div>
		{/if}

		{#if restrictedDocId}
			{#key source.id}
				<RestrictedImagePrompt
					docId={restrictedDocId}
					refused={!!unlockedImages}
					onUnlocked={saveUnlockedImages}
				/>
			{/key}
		{:else if signingIn && !intfSession.hash}
			<section
				class="border-b border-base-300 bg-base-200 px-3 py-3"
				{@attach focusFirstInput}
			>
				<IntfSignInForm
					onSignedIn={() => (signingIn = false)}
					onCancel={() => (signingIn = false)}
				/>
			</section>
		{/if}

		{#if enteringToken}
			<section
				class="border-b border-base-300 bg-base-200 px-3 py-3"
				{@attach focusFirstInput}
			>
				<HtrTokenForm
					onAccepted={() => {
						const action = enteringToken;
						enteringToken = null;
						if (action === 'to read') readShownImage();
						if (action === 'to batch') reviewBatch();
					}}
					onCancel={() => (enteringToken = null)}
				/>
			</section>
		{/if}

		{#if csntmService}
			<CsntmImagePrompt service={csntmService} />
		{/if}

		<div class="min-h-0 flex-1">
			{#if labelledManifest && canvas}
				<TriiiceratopsViewer
					manifestId={source.id}
					manifestJson={labelledManifest}
					canvasId={canvas.canvasId}
					config={viewerConfig}
					themeConfig={viewerTheme}
					{plugins}
					onpluginerror={() =>
						(notice = { tone: 'error', text: 'Image annotations did not load.' })}
					bind:viewerState
				/>
			{:else if !notice}
				<p class="text-muted p-6 text-center text-sm" role="status">Loading images…</p>
			{/if}
		</div>
	{/if}
</section>
