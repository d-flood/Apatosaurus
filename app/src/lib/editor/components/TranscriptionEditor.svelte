<script lang="ts">
	import { exportTranscriptionTei, updateTranscriptionContent } from '$lib/db/client';
	import { ensureLocalDbRuntime } from '$lib/db/runtime';
	import { registerPendingSave } from '$lib/db/pending-saves';
	import { fromProseMirror, toProseMirror } from '@apatosaurus/tei-transcription';
	import {
		addReferenceEditionUsed,
		coerceTranscriptionDocument,
		EMPTY_TRANSCRIPTION_DOC,
		getReferenceEditionAttributions,
		getReferenceEditionsUsed,
		serializeNormalizedPagesDocument,
		TRANSCRIPTION_FORMAT,
		mergeWithCanonicalDocument,
		type StoredTranscriptionDocument,
	} from '$lib/transcription/content';
	import type { TranscriptionRecord } from '$lib/transcription/model';
	import { getEditor } from '$lib/editor/schema/index';
	import { initializeEditorContent } from '$lib/editor/content-initialization';
	import { createPageConversionCache } from '$lib/editor/page-conversion-cache';
	import {
		createColumnSplitTransaction,
		prepareManuscriptDocumentEntry,
		setLineWrapped,
	} from '$lib/editor/structure';
	import { Editor } from '@tiptap/core';
	import { NodeSelection, TextSelection, type EditorState } from '@tiptap/pm/state';
	import { createDebouncedSave } from '../debounced-save';
	import {
		editorTooltips,
		findVerseContentAnchor,
		getVerticalScrollHost,
		jumpToNode,
		portal,
	} from '../editor-dom';
	import { mount, onMount, unmount, untrack } from 'svelte';
	import AbbreviationPanel from './AbbreviationPanel.svelte';
	import BubbleMenu from './BubbleMenu.svelte';
	import EditorToolbar from './EditorToolbar.svelte';
	import PageDraftCard from './PageDraftCard.svelte';
	import InspectorHost from './InspectorHost.svelte';
	import {
		buildEditorNoteAttrs,
		buildCorrectionNodeAttrs,
		buildGapAttrs,
		buildHandShiftAttrs,
		buildSpaceAttrs,
		buildTeiMilestoneAttrs,
		countUnconfirmedVerses,
		deletePage as deletePageCommand,
		getCurrentMilestoneValues,
		hasUnconfirmedText,
		insertMetamarkForSelection,
		insertSelectableCarrierNode,
		insertMilestoneNode as insertStructuredMilestoneNode,
		reviewCurrentVerse as reviewCurrentVerseCommand,
		updateNodeAttrs,
	} from '../editorCommands';
	import {
		createDefaultFormWorkAttrs,
		extractPageMetadata,
		findFirstLineInsertPos,
		type PageEditorMetadata,
	} from '../pageFormwork';
	import { buildPlainTextFormWorkContent } from '../formworkContent';
	import { createDefaultMarginaliaAttrs } from '../marginalia';
	import { pageDraftPlugin, pagePosition, placePageDraft } from '../page-draft';
	import CorrectionWorkspace from './CorrectionWorkspace.svelte';
	import StatusBar from './StatusBar.svelte';
	import TeiNodeInspector, { getNodeLabel } from './TeiNodeInspector.svelte';
	import TranscriptionMetadataDialog from './TranscriptionMetadataDialog.svelte';
	import type { Correction } from '../types';
	import {
		applyAbbreviationMark,
		applyCorrectionMark,
		captureAbbreviationTarget,
		captureCorrectionTarget,
		DEFAULT_INSPECTOR_CARRIER_TYPES,
		getPageAtPosition,
		getSelectedTranscriptionQuote,
		getSelectedInspectorNode,
		inspectorSelectionKey,
		readAbbreviationDraft,
		readCorrectionDraft,
		removeAbbreviationMark,
		removeCorrectionMark,
		type TextMarkTarget,
	} from '../editorInteractions';
	import type {
		ImageReading,
		PageDraft,
		PageImage,
		PageRef,
		TranscriptionSelectionQuote,
	} from '$lib/iiif/types';
	import type { ReferenceEditionCatalogEntry } from '$lib/reference-editions/catalog';
	import type { ParsedReferenceEdition } from '$lib/reference-editions/source';
	import { suggestPageName } from '$lib/iiif/linking';
	import type { Locate } from '$lib/htr/finder';
	import { buildReadColumns, SCHOLIA, type VerseContext } from '$lib/htr/read-page';
	import {
		findLinkedText,
		lineLinkAtCaret,
		lineLinkPlugin,
		showLineLink,
		type LineLink,
	} from '$lib/htr/line-link';
	import { lineHighlights } from '$lib/htr/line-highlights.svelte';
	import {
		buildSurface,
		readPageId,
		readSurfaces,
		withSurfaces,
		type PageSurfaces,
	} from '$lib/htr/zones';
	import { UNCONFIRMED_SEED_META } from '../schema/marks';
	import { milestoneContextAt } from '../schema/transcription-index';
	import { insertReferenceEditionRange } from '$lib/reference-editions/insertion';
	import ReferenceEditionPicker from './ReferenceEditionPicker.svelte';

	let {
		transcription,
		transcriptionDocument = null,
		data,
		onSaveStateChange,
		onContentSave,
		workingHash,
		onPagesChange,
		onActivePageChange,
		onTextSelectionChange,
		onReferenceEditionsUsedChange,
		onSurfacesChange,
		onActiveLineChange,
		linkedLine = null,
		onToggleIiifWorkspace,
		iiifWorkspaceOpen = false,
		toolbarTarget = null,
		statusBarTarget = null,
		pageDraft = null,
		onPairPage,
		scrollToPageRequest = null,
		scrollToVerseRequest = null,
		readOnly = false,
	}: {
		transcription: TranscriptionRecord | undefined | null;
		transcriptionDocument?: StoredTranscriptionDocument | null;
		data: any;
		onSaveStateChange?: (saved: boolean) => void;
		workingHash?: string;
		onContentSave?: (
			save: ReturnType<typeof updateTranscriptionContent>,
			updatedAt: string
		) => void;
		onPagesChange?: (pages: PageEditorMetadata[]) => void;
		/** `moved` is false when the text changed around a caret that stayed put. */
		onActivePageChange?: (page: PageEditorMetadata | null, moved: boolean) => void;
		onTextSelectionChange?: (selection: TranscriptionSelectionQuote | null) => void;
		onReferenceEditionsUsedChange?: (editionIds: string[]) => void;
		/** Reports where the pages were read on their images. */
		onSurfacesChange?: (surfaces: PageSurfaces) => void;
		/** Reports the read line that the caret is in. */
		onActiveLineChange?: (line: LineLink | null) => void;
		/** The line that is highlighted on the image. */
		linkedLine?: LineLink | null;
		onToggleIiifWorkspace?: () => void;
		iiifWorkspaceOpen?: boolean;
		toolbarTarget?: HTMLElement | null;
		statusBarTarget?: HTMLElement | null;
		pageDraft?: PageDraft | null;
		onPairPage?: (page: PageRef, image: PageImage) => void;
		scrollToPageRequest?: { pageId: string; token: number } | null;
		scrollToVerseRequest?: {
			book: string;
			chapter: string;
			verse: string;
			token: string;
		} | null;
		readOnly?: boolean;
	} = $props();

	let transcriptionElement = $state<HTMLElement | null>(null);
	let editorState = $state<{ editor: Editor | null }>({ editor: null });
	let transcriptionMetadataDialog = $state<HTMLDialogElement | undefined>();
	let pageName = $state('');
	let pagesOpen = $state(false);
	let exportLoading = $state(false);
	let exportWarning = $state<string | null>(null);
	let markVisibility = $state({
		lacunose: true,
		unclear: true,
		unconfirmed: true,
		correction: true,
		abbreviation: true,
		punctuation: true,
		untranscribed: true,
		gap: true,
		book: true,
		chapter: true,
		verse: true,
		wrappedArrow: true,
		paragraphStart: true,
	});
	let bubbleMenu = $state<HTMLElement | null>(null);
	let stackColumns = $state(false);

	let hasPage = $state(false);
	let canonicalDocument = $state<StoredTranscriptionDocument>(EMPTY_TRANSCRIPTION_DOC);
	let unconfirmedVerseCount = $state(0);
	let referenceEditionPickerOpen = $state(false);
	let surfaces: PageSurfaces = new Map();
	let pendingReferenceEditionsUsed: string[] | null = null;
	let pendingReferenceEditionAttributions: Record<string, string> | null = null;

	interface CursorPosition {
		pageName?: string;
		column?: number;
		line?: number;
		book?: string;
		chapter?: string;
		verse?: string;
	}

	let pages = $state<PageEditorMetadata[]>([]);
	let pagesNeedUpdate = $state(false);
	let lastScrollToPageToken: number | null = null;
	let jumpScroll: AbortController | null = null;
	let lastScrollToVerseToken: string | null = null;

	let cursorPosition = $state<CursorPosition>({});
	let selectedTeiNode = $state<{ pos: number; type: string; attrs: Record<string, any> } | null>(
		null
	);
	let lastInspectorSelectionKey = $state('');
	let dismissedInspectorSelectionKey = $state('');
	let inspectorPanelOpen = $state(false);

	type DrawerMode = 'inspector' | 'correction' | 'abbreviation';
	let drawerMode = $state<DrawerMode>('inspector');
	let inspectorDrawerOpen = $derived(
		drawerMode === 'inspector'
			? inspectorPanelOpen && selectedTeiNode !== null
			: drawerMode === 'correction' || drawerMode === 'abbreviation'
	);

	let correctionDraftCorrections = $state<Correction[]>([]);
	let correctionTarget = $state<TextMarkTarget | null>(null);

	let abbrType = $state('nomSac');
	let abbrExpansion = $state('');
	let abbrRend = $state('\u00AF');
	let abbreviationTarget = $state<TextMarkTarget | null>(null);

	function createEditorPageId(): string {
		if (typeof crypto?.randomUUID === 'function') {
			return `page-${crypto.randomUUID()}`;
		}
		return `page-${Math.random().toString(36).slice(2, 12)}`;
	}

	function createEditorNodeId(prefix: string): string {
		if (typeof crypto?.randomUUID === 'function') {
			return `${prefix}-${crypto.randomUUID()}`;
		}
		return `${prefix}-${Math.random().toString(36).slice(2, 12)}`;
	}

	function normalizePageName(name: string | null | undefined): string {
		return name?.trim().toLowerCase() ?? '';
	}

	function findPageById(doc: any, pageId: string): { node: any; pos: number } | null {
		let found: { node: any; pos: number } | null = null;
		doc.forEach((node: any, pos: number) => {
			if (!found && node.type.name === 'page' && node.attrs.pageId === pageId) {
				found = { node, pos };
			}
		});
		return found;
	}

	function pageNameExists(name: string, excludedPageId?: string): boolean {
		const normalizedName = normalizePageName(name);
		if (!normalizedName) return false;

		const editor = editorState.editor;
		if (!editor) {
			return pages.some(
				page =>
					page.pageId !== excludedPageId &&
					normalizePageName(page.pageName) === normalizedName
			);
		}

		let duplicateFound = false;
		editor.state.doc.forEach(node => {
			if (
				node.attrs.pageId !== excludedPageId &&
				normalizePageName(node.attrs.pageName) === normalizedName
			)
				duplicateFound = true;
		});
		return duplicateFound;
	}

	const pageNameDuplicate = $derived(pageNameExists(pageName));
	function checkForPages(editor: Editor | null): boolean {
		return (editor?.state.doc.childCount ?? 0) > 0;
	}

	function rebuildPageList() {
		if (!editorState.editor) return;
		const pageList: PageEditorMetadata[] = [];
		editorState.editor.state.doc.forEach((node, pos) => {
			if (node.type.name === 'page') {
				const metadata = extractPageMetadata(node, pos);
				metadata.pageOrder = pageList.length + 1;
				pageList.push(metadata);
			}
		});
		pages = pageList;
		onPagesChange?.(pageList);
	}

	function getActivePageMetadata(editor: Editor | null): PageEditorMetadata | null {
		if (!editor) return null;
		const page = getPageAtPosition(editor.state.doc, editor.state.selection.from);
		if (!page) return null;
		const activePage = extractPageMetadata(page.node, page.pos);
		activePage.pageOrder = page.index + 1;
		return activePage;
	}

	function updateSelectedTeiNode(editor: Editor | null) {
		selectedTeiNode = getSelectedInspectorNode(editor, DEFAULT_INSPECTOR_CARRIER_TYPES);
		syncInspectorPanel();
	}

	function updateSelectedTextQuote(editor: Editor | null) {
		onTextSelectionChange?.(getSelectedTranscriptionQuote(editor));
	}

	function dismissInspectorPanel() {
		if (drawerMode === 'inspector') {
			dismissedInspectorSelectionKey = inspectorSelectionKey(selectedTeiNode);
			inspectorPanelOpen = false;
		} else {
			drawerMode = 'inspector';
		}
	}

	let correctionSession = $state(0);

	function openCorrectionDrawer() {
		const draft = readCorrectionDraft(editorState.editor);
		const target = captureCorrectionTarget(editorState.editor);
		if (draft === null || !target) return;
		correctionDraftCorrections = draft;
		correctionTarget = target;

		correctionSession += 1;
		drawerMode = 'correction';
	}

	function applyCorrectionFromDrawer(corrections: Correction[]) {
		applyCorrectionMark(editorState.editor, correctionTarget, corrections);
		correctionTarget = null;
		drawerMode = 'inspector';
	}

	function removeCorrectionFromDrawer() {
		removeCorrectionMark(editorState.editor, correctionTarget);
		correctionTarget = null;
		drawerMode = 'inspector';
	}

	function openAbbreviationDrawer() {
		const draft = readAbbreviationDraft(editorState.editor);
		const target = captureAbbreviationTarget(editorState.editor);
		if (!draft || !target) return;
		abbrType = draft.type;
		abbrExpansion = draft.expansion;
		abbrRend = draft.rend;
		abbreviationTarget = target;

		drawerMode = 'abbreviation';
	}

	function applyAbbreviationFromDrawer() {
		if (
			!applyAbbreviationMark(editorState.editor, abbreviationTarget, {
				type: abbrType,
				expansion: abbrExpansion,
				rend: abbrRend,
			})
		) {
			abbreviationTarget = null;
			drawerMode = 'inspector';
			return;
		}
		abbreviationTarget = null;
		drawerMode = 'inspector';
	}

	function removeAbbreviationFromDrawer() {
		removeAbbreviationMark(editorState.editor, abbreviationTarget);
		abbreviationTarget = null;
		drawerMode = 'inspector';
	}

	function scrollSelectedNodeAboveDrawer() {
		if (!editorState.editor) return;
		const { view } = editorState.editor;
		const domAtPos = view.domAtPos(view.state.selection.from);
		const selectedElement =
			domAtPos.node instanceof HTMLElement ? domAtPos.node : domAtPos.node.parentElement;
		if (!selectedElement) return;

		requestAnimationFrame(() => {
			const drawerHeight = window.innerHeight * 0.5;
			const rect = selectedElement.getBoundingClientRect();
			const visibleBottom = window.innerHeight - drawerHeight;
			const margin = 48;
			if (rect.bottom > visibleBottom - margin) {
				const scrollBy = rect.bottom - (visibleBottom - margin);
				getVerticalScrollHost(selectedElement).scrollBy({
					top: scrollBy,
					behavior: 'smooth',
				});
			}
		});
	}

	$effect(() => {
		editorState.editor?.setEditable(!readOnly, false);
	});

	$effect(() => {
		if (pagesOpen && pagesNeedUpdate) {
			rebuildPageList();
			pagesNeedUpdate = false;
		}
	});

	function syncInspectorPanel() {
		const key = inspectorSelectionKey(selectedTeiNode);

		if (!key) {
			lastInspectorSelectionKey = '';
			dismissedInspectorSelectionKey = '';
			inspectorPanelOpen = false;
			return;
		}

		drawerMode = 'inspector';

		if (key !== lastInspectorSelectionKey) {
			lastInspectorSelectionKey = key;
			dismissedInspectorSelectionKey = '';
			inspectorPanelOpen = true;
			scrollSelectedNodeAboveDrawer();
			return;
		}

		if (!inspectorPanelOpen && dismissedInspectorSelectionKey !== key) {
			inspectorPanelOpen = true;
			scrollSelectedNodeAboveDrawer();
		}
	}

	function updatePageName(pageId: string, newName: string): boolean {
		if (!editorState.editor) return false;
		if (pageNameExists(newName, pageId)) return false;

		editorState.editor
			.chain()
			.command(({ tr, state }) => {
				const page = findPageById(state.doc, pageId);
				if (!page) return false;
				tr.setNodeMarkup(page.pos, undefined, {
					...page.node.attrs,
					pageName: newName.trim() || null,
				});
				return true;
			})
			.run();

		return true;
	}

	function deletePage(pageId: string) {
		const editor = editorState.editor;
		if (!editor) return;

		editor
			.chain()
			.command(({ tr, state }) => {
				const page = findPageById(state.doc, pageId);
				if (!page) return false;

				deletePageCommand(tr, page);
				return true;
			})
			.run();
	}

	function updatePageFormWork(
		pageId: string,
		kind: 'pageLabel' | 'runningTitle' | 'catchword' | 'quireSignature',
		newText: string
	) {
		if (!editorState.editor) return;

		const nextContent = buildPlainTextFormWorkContent(newText);

		editorState.editor
			.chain()
			.command(({ tr, state }) => {
				const page = findPageById(state.doc, pageId);
				if (!page) return false;
				const pageMetadata = extractPageMetadata(page.node, page.pos);
				const existing =
					kind === 'pageLabel'
						? pageMetadata.pageLabel
						: kind === 'runningTitle'
							? pageMetadata.runningTitle
							: kind === 'catchword'
								? pageMetadata.catchword
								: pageMetadata.quireSignature;
				if (existing?.pos) {
					if (nextContent.length === 0) {
						const node = state.doc.nodeAt(existing.pos);
						if (node) {
							tr.delete(existing.pos, existing.pos + node.nodeSize);
						}
						return true;
					}

					const node = state.doc.nodeAt(existing.pos);
					if (node?.type.name === 'fw') {
						tr.replaceWith(
							existing.pos + 1,
							existing.pos + node.nodeSize - 1,
							nextContent.map(child => state.schema.nodeFromJSON(child))
						);
					}
					return true;
				}

				if (nextContent.length === 0) {
					return true;
				}

				const pageNode = page.node;

				const insertPos = findFirstLineInsertPos(pageNode, page.pos);
				if (insertPos === null) {
					return false;
				}

				const formWorkNode = state.schema.nodes.fw?.create(
					createDefaultFormWorkAttrs(kind),
					nextContent.map(child => state.schema.nodeFromJSON(child))
				);
				if (!formWorkNode) {
					return false;
				}

				tr.insert(insertPos, formWorkNode);
				return true;
			})
			.run();
	}

	function insertMarginalia() {
		if (!editorState.editor) return;

		const attrs = createDefaultMarginaliaAttrs('Marginal');
		insertSelectableCarrierNode(editorState.editor, 'fw', attrs);
	}

	onMount(() => {
		const savedVisibility = localStorage.getItem('markVisibility');
		if (savedVisibility) {
			try {
				const saved = JSON.parse(savedVisibility);
				if (saved && typeof saved === 'object') {
					markVisibility = { ...markVisibility, ...saved };
				}
			} catch (e) {
				console.warn('Failed to parse saved mark visibility:', e);
			}
		}

		if (!transcriptionElement || !bubbleMenu || !editorState || !transcription) {
			console.warn('TranscriptionEditor missing required props:', {
				transcriptionElement: !!transcriptionElement,
				bubbleMenu: !!bubbleMenu,
				editorState: !!editorState,
				transcription: !!transcription,
			});
			return;
		}

		try {
			void ensureLocalDbRuntime().catch(error => {
				console.error('[Autosave] Runtime init failed:', error);
			});
			const editor = getEditor(transcriptionElement, bubbleMenu);
			const initialDocument =
				transcriptionDocument ??
				coerceTranscriptionDocument(transcription.content_json) ??
				EMPTY_TRANSCRIPTION_DOC;
			canonicalDocument = initialDocument;
			surfaces = readSurfaces(initialDocument);
			onSurfacesChange?.(surfaces);
			const initialPm = toProseMirror(initialDocument) as any;
			const repairResult = prepareManuscriptDocumentEntry(initialPm);
			if (repairResult.repaired && repairResult.issues.length > 0) {
				console.warn(
					'[Transcription] Repaired invalid manuscript content during editor init:',
					repairResult.issues
				);
			}
			initializeEditorContent(editor, repairResult.doc, { emitUpdate: false });

			editorState.editor = editor;
			editor.setEditable(!readOnly, false);
			if (repairResult.repaired && repairResult.issues.length > 0 && !readOnly) {
				onSaveStateChange?.(false);
				debouncedAutosave();
			}

			let selectionUpdatedBy: unknown = null;
			editor.on('update', ({ transaction }: { transaction: any }) => {
				if (transaction.docChanged) {
					unconfirmedVerseCount = countUnconfirmedVerses(editor);
					exportWarning = null;
					onSaveStateChange?.(false);
					const pageCountChanged =
						transaction.before.childCount !== transaction.doc.childCount;
					pagesNeedUpdate = true;
					if (pageCountChanged) {
						rebuildPageList();
						pagesNeedUpdate = false;
					}
					if (pageCountChanged) hasPage = checkForPages(editor);
					debouncedAutosave();
				}
				if (transaction !== selectionUpdatedBy) updateSelectionDerivedState(editor, false);
			});

			editor.on('selectionUpdate', ({ transaction }: { transaction: any }) => {
				selectionUpdatedBy = transaction;
				updateSelectionDerivedState(editor, !transaction.docChanged);
			});

			hasPage = checkForPages(editor);
			unconfirmedVerseCount = countUnconfirmedVerses(editor);
			rebuildPageList();
			updateSelectionDerivedState(editor, true);
			editor.registerPlugin(pageDraftPlugin(renderPageDraft));
			editor.registerPlugin(lineLinkPlugin(() => surfaces));

			const handleVisibilityChange = () => {
				if (document.visibilityState === 'hidden') {
					void flushAutosave();
				}
			};
			const handleBeforeUnload = () => {
				void flushAutosave();
			};
			document.addEventListener('visibilitychange', handleVisibilityChange);
			window.addEventListener('beforeunload', handleBeforeUnload);
			return () => {
				void flushAutosave();
				editor.destroy();
				document.removeEventListener('visibilitychange', handleVisibilityChange);
				window.removeEventListener('beforeunload', handleBeforeUnload);
			};
		} catch (error) {
			console.error('Failed to initialize editor:', error);
		}
	});

	$effect(() => {
		localStorage.setItem('markVisibility', JSON.stringify(markVisibility));
	});

	function insertUntranscribed(reason: string, extent: 'partial' | 'full') {
		if (!reason || !editorState.editor) return;

		const { state, view } = editorState.editor;

		if (extent === 'full') {
			const from = state.selection.$from;
			let linePos: number | null = null;
			let lineNode: any = null;

			state.doc.nodesBetween(from.pos, from.pos, (node, pos) => {
				if (node.type.name === 'line') {
					linePos = pos;
					lineNode = node;
					return false;
				}
			});

			if (linePos !== null && lineNode) {
				const lineStart = linePos + 1;
				const lineEnd = linePos + (lineNode.nodeSize as number) - 1;
				const tr = state.tr;

				if (lineNode.content.size > 0) {
					tr.delete(lineStart, lineEnd);
				}

				tr.insert(
					lineStart,
					state.schema.nodes.untranscribed.create({
						reason,
						extent: 'full',
					})
				);
				tr.setSelection(NodeSelection.create(tr.doc, lineStart));

				view.dispatch(tr);
			}
		} else {
			insertSelectableCarrierNode(editorState.editor, 'untranscribed', {
				reason,
				extent: 'partial',
			});
		}
	}

	function insertGap(reason: string, unit: string, extent: string) {
		insertSelectableCarrierNode(editorState.editor, 'gap', buildGapAttrs(reason, unit, extent));
	}

	function insertSpace(unit: string, extent: string) {
		insertSelectableCarrierNode(editorState.editor, 'space', buildSpaceAttrs(unit, extent));
	}

	function insertHandShift(newHand: string, medium: string) {
		const attrs = buildHandShiftAttrs(newHand, medium);
		if (!attrs) return;
		insertSelectableCarrierNode(editorState.editor, 'handShift', attrs);
	}

	function insertEditorNote(type: string, text: string) {
		const attrs = buildEditorNoteAttrs(type, text);
		if (!attrs) return;
		insertSelectableCarrierNode(editorState.editor, 'teiAtom', attrs);
	}

	function insertMetamark(functionValue: string) {
		insertMetamarkForSelection(editorState.editor, functionValue);
	}

	function insertCorrectionNode() {
		insertSelectableCarrierNode(
			editorState.editor,
			'correctionNode',
			buildCorrectionNodeAttrs()
		);
	}

	function insertReferenceEdition(
		entry: ReferenceEditionCatalogEntry,
		source: ParsedReferenceEdition,
		startPosition: number,
		endPosition: number
	) {
		if (!insertReferenceEditionRange(editorState.editor, source, startPosition, endPosition))
			return;
		const pendingDocument = pendingReferenceEditionsUsed
			? {
					...canonicalDocument,
					referenceEditionsUsed: pendingReferenceEditionsUsed,
					referenceEditionAttributions:
						pendingReferenceEditionAttributions ||
						canonicalDocument.referenceEditionAttributions,
				}
			: canonicalDocument;
		const updatedDocument = addReferenceEditionUsed(
			pendingDocument,
			entry.id,
			entry.attribution
		);
		pendingReferenceEditionsUsed = getReferenceEditionsUsed(updatedDocument);
		pendingReferenceEditionAttributions = getReferenceEditionAttributions(updatedDocument);
	}

	function toggleWordWrapped() {
		const editor = editorState.editor;
		if (!editor) return;
		const { state, view } = editor;
		const from = state.selection.$from;
		for (let depth = from.depth; depth > 0; depth -= 1) {
			const formWork = from.node(depth);
			if (formWork.type.name !== 'fw') continue;
			let offset = 0;
			let lineBreakPos: number | null = null;
			for (let index = 0; index < from.index(depth); index += 1) {
				const child = formWork.child(index);
				if (child.type.name === 'lineBreak') {
					lineBreakPos = from.before(depth) + 1 + offset;
				}
				offset += child.nodeSize;
			}
			if (lineBreakPos !== null) {
				const lineBreak = state.doc.nodeAt(lineBreakPos);
				const teiAttrs = { ...(lineBreak?.attrs.teiAttrs || {}) };
				if (teiAttrs.break === 'no') delete teiAttrs.break;
				else teiAttrs.break = 'no';
				view.dispatch(
					state.tr.setNodeMarkup(lineBreakPos, undefined, {
						...lineBreak?.attrs,
						teiAttrs,
					})
				);
			}
			return;
		}
		let lineNode: any = null;
		let linePos = null;
		state.doc.nodesBetween(from.pos, from.pos, (node, pos) => {
			if (node.type.name === 'line') {
				lineNode = node as any;
				linePos = pos;
				return false;
			}
		});
		if (lineNode && linePos !== null) {
			const newAttrs = setLineWrapped(lineNode.attrs, !lineNode.attrs.wrapped);
			const tr = state.tr.setNodeMarkup(linePos, null, newAttrs);
			view.dispatch(tr);
		}
	}

	function toggleParagraphStart() {
		const editor = editorState.editor;
		if (!editor) return;
		const { state, view } = editor;
		const from = state.selection.$from;
		let lineNode: any = null;
		let linePos: number | null = null;
		state.doc.nodesBetween(from.pos, from.pos, (node: any, pos: number) => {
			if (node.type.name === 'line') {
				lineNode = node;
				linePos = pos;
				return false;
			}
		});
		if (lineNode && linePos !== null) {
			const newValue = !lineNode.attrs['paragraph-start'];
			const newAttrs = { ...lineNode.attrs, 'paragraph-start': newValue };
			const tr = state.tr.setNodeMarkup(linePos, null, newAttrs);
			view.dispatch(tr);
		}
	}

	/** Insert position is document-derived: `insertContent` from selection can replace the manuscript. */
	function pageInsertPosition(state: EditorState): number {
		const resolvedFrom = state.selection.$from;
		for (let depth = resolvedFrom.depth; depth > 0; depth--) {
			if (resolvedFrom.node(depth).type.name === 'page') return resolvedFrom.after(depth);
		}
		return state.doc.content.size;
	}

	function insertPageNode(
		editor: Editor,
		insertAt: number,
		attrs: { pageId: string; pageName: string | null },
		columns: Array<{ zone?: string; text?: string }>
	) {
		const { state, view } = editor;
		const pageNode = state.schema.nodeFromJSON({
			type: 'page',
			attrs,
			content: columns.map(({ zone, text }) => ({
				type: 'column',
				attrs: { columnId: createEditorNodeId('col'), ...(zone && { zone }) },
				content: [
					{
						type: 'line',
						attrs: { lineId: createEditorNodeId('line') },
						...(text && { content: [{ type: 'text', text }] }),
					},
				],
			})),
		});
		const tr = state.tr.insert(insertAt, pageNode);
		const caret = insertAt + 3 + (columns[0].text?.length ?? 0);
		tr.setSelection(TextSelection.near(tr.doc.resolve(caret), -1));
		view.dispatch(tr);

		hasPage = true;
		// TipTap's focus command waits a frame, which would lose a letter typed meanwhile.
		view.focus();
	}

	function insertNamedPage(columns: Array<{ zone?: string }>) {
		const editor = editorState.editor;
		if (!editor || pageNameExists(pageName)) return;
		insertPageNode(
			editor,
			pageInsertPosition(editor.state),
			{ pageId: createEditorPageId(), pageName: pageName || null },
			columns
		);
		pageName = '';
	}

	const insertPage = () => insertNamedPage([{}]);
	const insertFramedPage = () =>
		insertNamedPage(['top', 'left', 'right', 'bottom', 'center'].map(zone => ({ zone })));

	const FIRST_PAGE: PageDraft = {
		image: null,
		index: 0,
		name: '1r',
		pagesWithoutImage: [],
		reveal: false,
	};
	const shownDraft = $derived(readOnly ? null : (pageDraft ?? (hasPage ? null : FIRST_PAGE)));

	function renderPageDraft(host: HTMLElement) {
		const card = mount(PageDraftCard, {
			target: host,
			props: {
				get draft() {
					return shownDraft ?? FIRST_PAGE;
				},
				isNameTaken: name => pageNameExists(name),
				onStart: startDraftedPage,
				onUsePage: pageId => {
					const page = pages.find(candidate => candidate.pageId === pageId);
					if (page && shownDraft?.image) onPairPage?.(page, shownDraft.image);
				},
			},
		});
		return () => void unmount(card);
	}

	function startDraftedPage(name: string, text: string, pasted: boolean) {
		const editor = editorState.editor;
		const draft = shownDraft;
		if (!editor || !draft) return;
		const page = { pageId: createEditorPageId(), pageName: name || null };
		insertPageNode(editor, pagePosition(editor.state.doc, draft.index), page, [
			{ text: pasted ? '' : text },
		]);
		if (pasted && text) editor.view.pasteText(text);
		if (draft.image) onPairPage?.({ ...page, pageOrder: draft.index + 1 }, draft.image);
	}

	/** Leaves the caret alone, because a reading can arrive while the scholar types elsewhere. */
	export function insertReading(
		{ ref, image, reading }: ImageReading,
		index: number,
		locate: Locate
	): PageRef[] {
		const editor = editorState.editor;
		if (!editor) throw new Error('The editor is not ready.');
		const { state, view } = editor;
		const insertAt = pagePosition(state.doc, index);
		const takenNames = pages.flatMap(page => page.pageName ?? []);
		const lastScholion = new Map<string, number>();
		state.doc.descendants(({ type, attrs }) => {
			if (type.name !== 'verse' || attrs.book !== SCHOLIA) return;
			const highest = lastScholion.get(attrs.chapter) ?? 0;
			lastScholion.set(attrs.chapter, Math.max(highest, Number(attrs.verse) || 0));
		});
		const nextScholion = (chapter: string) => {
			const next = (lastScholion.get(chapter) ?? 0) + 1;
			lastScholion.set(chapter, next);
			return String(next);
		};

		let previousName = pages[index - 1]?.pageName ?? null;
		let before: VerseContext = milestoneContextAt(state, insertAt);
		const tr = state.tr;
		let position = insertAt;
		surfaces = new Map(surfaces);
		const added = reading.pages.map((readPage, offset): PageRef => {
			const pageId = readPageId(ref, offset);
			const pageName = suggestPageName(image.canvas, previousName, takenNames) || null;
			if (pageName) takenNames.push(pageName);
			previousName = pageName;
			const content = buildReadColumns(readPage, {
				pageId,
				locate,
				before,
				nextScholion,
			});
			const page = state.schema.nodeFromJSON({
				type: 'page',
				attrs: { pageId, pageName },
				content,
			});
			page.descendants(({ type, attrs }) => {
				if (type.name === 'verse') before = attrs;
			});
			tr.insert(position, page);
			position += page.nodeSize;
			surfaces.set(pageId, buildSurface(pageId, image.canvas.canvasId, reading, readPage));
			return { pageId, pageName, pageOrder: index + offset + 1 };
		});
		view.dispatch(
			tr
				.setMeta(UNCONFIRMED_SEED_META, true)
				// Inserting into an empty document looks like replacing all of it.
				.setMeta('allowFullDocumentReplacement', true)
		);
		onSurfacesChange?.(surfaces);
		return added;
	}

	/** Moves the caret to a line that was picked on the image. */
	export function goToLine(link: LineLink) {
		const editor = editorState.editor;
		if (!editor) return;
		const { lines, words } = findLinkedText(editor.state.doc, link, surfaces);
		if (!lines.length) return;
		editor.commands.setTextSelection(words[0]?.from ?? lines[0].from + 1);
		moveBrowserCaret(editor);
		const target = editor.view.nodeDOM(lines[0].from);
		if (!(target instanceof HTMLElement)) return;
		jumpScroll?.abort();
		jumpScroll = jumpToNode(
			target,
			getVerticalScrollHost(target.closest<HTMLElement>('[data-page-id]') ?? target),
			{ behavior: 'smooth', block: 'center', offset: 0 }
		);
	}

	$effect(() => {
		const editor = editorState.editor;
		if (editor) editor.view.dispatch(showLineLink(editor.state, linkedLine));
	});

	$effect(() => {
		const editor = editorState.editor;
		const index = shownDraft?.index ?? null;
		if (editor) editor.view.dispatch(placePageDraft(editor.state, index));
	});

	const revealedImage = $derived(shownDraft?.reveal ? shownDraft.image?.canvas.canvasId : null);

	$effect(() => {
		if (!revealedImage) return;
		const frame = requestAnimationFrame(() => {
			const card = transcriptionElement?.querySelector<HTMLElement>('[data-page-draft]');
			if (card) scrollToPageNode(card);
		});
		return () => cancelAnimationFrame(frame);
	});

	function scrollToPageNode(node: HTMLElement) {
		jumpScroll?.abort();
		jumpScroll = jumpToNode(node, getVerticalScrollHost(node), {
			behavior: 'smooth',
			block: 'start',
			offset: (toolbarTarget?.parentElement?.getBoundingClientRect().height ?? 96) + 24,
		});
	}

	function insertColumn() {
		const editor = editorState.editor;
		const { state, view } = editor || {};
		if (!state || !view) return;
		for (let depth = state.selection.$from.depth; depth > 0; depth -= 1) {
			if (state.selection.$from.node(depth).type.name === 'fw') {
				insertSelectableCarrierNode(editor, 'columnBreak', { teiAttrs: {} });
				return;
			}
		}

		const tr = createColumnSplitTransaction(state);
		if (!tr) return;

		view.dispatch(tr);
	}

	function getCurrentCursorPosition(): CursorPosition {
		const editor = editorState.editor;
		if (!editor) return {};

		const result: CursorPosition = {};
		const { state } = editor;
		const resolvedFrom = state.selection.$from;

		let lineDepth = -1;
		let columnDepth = -1;
		for (let depth = resolvedFrom.depth; depth >= 0; depth--) {
			const node = resolvedFrom.node(depth);
			if (node.type.name === 'page') result.pageName = node.attrs.pageName || undefined;
			if (columnDepth === -1 && node.type.name === 'column') columnDepth = depth;
			if (lineDepth === -1 && node.type.name === 'line') {
				lineDepth = depth;
			}
		}
		if (lineDepth !== -1) {
			result.line = resolvedFrom.index(lineDepth - 1) + 1;
		}
		if (columnDepth !== -1) {
			result.column = resolvedFrom.index(columnDepth - 1) + 1;
		}

		const milestones = getCurrentMilestoneValues(editor);
		result.book = milestones.book;
		result.chapter = milestones.chapter;
		result.verse = milestones.verse;

		return result;
	}

	function updateSelectionDerivedState(editor: Editor | null, moved: boolean) {
		cursorPosition = getCurrentCursorPosition();
		onActivePageChange?.(getActivePageMetadata(editor), moved);
		onActiveLineChange?.(editor && lineLinkAtCaret(editor.state, surfaces));
		updateSelectedTeiNode(editor);
		updateSelectedTextQuote(editor);
	}

	function reviewCurrentVerse() {
		reviewCurrentVerseCommand(editorState.editor);
	}

	function withCanonicalFields(
		editorDocument: StoredTranscriptionDocument
	): StoredTranscriptionDocument {
		const mergedDocument = withSurfaces(
			mergeWithCanonicalDocument(canonicalDocument, editorDocument),
			surfaces
		);
		return pendingReferenceEditionsUsed
			? {
					...mergedDocument,
					referenceEditionsUsed: [...pendingReferenceEditionsUsed],
					referenceEditionAttributions: {
						...(pendingReferenceEditionAttributions || {}),
					},
				}
			: mergedDocument;
	}

	function coerceEditorJsonToDocument(editorJson: unknown): StoredTranscriptionDocument | null {
		try {
			return withCanonicalFields(fromProseMirror(editorJson as any));
		} catch (error) {
			console.error('[Transcription] Failed to convert editor state to AST:', error);
			return null;
		}
	}

	const convertPages = createPageConversionCache();

	function readSavePayload(): {
		document: StoredTranscriptionDocument;
		contentJson: string;
	} | null {
		const editor = editorState.editor;
		if (!editor) return null;
		try {
			const { pages, pageJson } = convertPages(editor.state.doc);
			const document = withCanonicalFields({ type: 'transcriptionDocument', pages });
			return { document, contentJson: serializeNormalizedPagesDocument(document, pageJson) };
		} catch (error) {
			console.error('[Transcription] Failed to convert editor state to AST:', error);
			return null;
		}
	}

	let savedId: string | undefined;
	let savedHash: string | undefined;
	async function persistDocument({
		document,
		contentJson,
	}: {
		document: StoredTranscriptionDocument;
		contentJson: string;
	}): Promise<boolean> {
		const currentTranscription = transcription;
		if (!currentTranscription?.id) return false;
		try {
			const now = new Date().toISOString();
			await ensureLocalDbRuntime();
			const save = updateTranscriptionContent({
				id: savedId ?? currentTranscription.id,
				expectedHash: savedHash ?? workingHash,
				document,
				contentJson,
				format: TRANSCRIPTION_FORMAT,
				updatedAt: now,
			});
			onContentSave?.(save, now);
			const result = await save;
			savedHash = result?.workingHash;
			savedId = result?.savedId;
			const previousReferenceEditions = getReferenceEditionsUsed(canonicalDocument);
			canonicalDocument = document;
			if (
				pendingReferenceEditionsUsed &&
				JSON.stringify(pendingReferenceEditionsUsed) ===
					JSON.stringify(getReferenceEditionsUsed(document))
			) {
				pendingReferenceEditionsUsed = null;
				pendingReferenceEditionAttributions = null;
			}
			if (
				JSON.stringify(previousReferenceEditions) !==
				JSON.stringify(getReferenceEditionsUsed(document))
			) {
				onReferenceEditionsUsedChange?.(getReferenceEditionsUsed(document));
			}
			return true;
		} catch (error) {
			console.error('[Autosave] Failed to persist transcription content:', error);
			return false;
		}
	}

	const autosave = createDebouncedSave({
		read: readSavePayload,
		save: persistDocument,
		onSettled: () => onSaveStateChange?.(true),
	});
	const debouncedAutosave = autosave.schedule;
	const flushAutosave = autosave.flush;
	onMount(() => registerPendingSave(flushAutosave));

	export function flushPendingAutosave(): Promise<boolean> {
		return flushAutosave();
	}

	function insertMilestoneNode(type: 'book' | 'chapter' | 'verse', value: string, event: Event) {
		if (!editorState.editor || !value) return;
		const result = insertStructuredMilestoneNode(editorState.editor, type, value);
		if (result === 'missing-book') {
			alert('Please insert a Book node first');
			return;
		}
		if (result === 'missing-chapter') {
			alert('Please insert a Chapter node first');
			return;
		}
		if (result !== 'ok') return;

		const details = (event.target as HTMLElement).closest('details');
		if (details) details.open = false;
	}

	function insertGenericTeiMilestone(unit: string, value: string, ed: string, event: Event) {
		const attrs = buildTeiMilestoneAttrs(unit, value, ed);
		if (!attrs || !attrs.teiAttrs?.unit) return;
		insertSelectableCarrierNode(editorState.editor, 'teiMilestone', attrs);

		const details = (event.target as HTMLElement).closest('details');
		if (details) details.open = false;
	}

	async function handleTEIExport() {
		if (!editorState.editor || !transcription) {
			return;
		}

		exportLoading = true;

		try {
			exportWarning = null;
			const exportDocument = coerceEditorJsonToDocument(editorState.editor.getJSON());
			if (!exportDocument) {
				throw new Error(
					'Failed to convert editor content to canonical transcription document'
				);
			}
			const teiXml = await exportTranscriptionTei(transcription.id, exportDocument);
			if (hasUnconfirmedText(editorState.editor)) {
				const count = unconfirmedVerseCount;
				exportWarning = `${count} ${count === 1 ? 'verse' : 'verses'} unconfirmed. Exported anyway.`;
			} else {
				exportWarning = null;
			}

			const blob = new Blob([teiXml], { type: 'application/xml' });
			const url = URL.createObjectURL(blob);
			const link = document.createElement('a');
			link.href = url;
			link.download = `${transcription.title || 'transcription'}.xml`;
			document.body.appendChild(link);
			link.click();
			document.body.removeChild(link);
			URL.revokeObjectURL(url);
		} catch (error) {
			console.error('TEI export error:', error);
			exportWarning = `Export failed: ${error instanceof Error ? error.message : 'Unknown error'}`;
		} finally {
			exportLoading = false;
		}
	}

	function updateCarrierNodeAttrs(pos: number, attrs: Record<string, any>) {
		if (!updateNodeAttrs(editorState.editor, pos, attrs)) return;

		updateSelectedTeiNode(editorState.editor);
	}

	// ProseMirror leaves the browser's caret behind while unfocused, then ignores a click on that spot.
	function moveBrowserCaret({ view }: Editor) {
		const focused = document.activeElement;
		if (view.hasFocus()) return;
		view.focus();
		if (focused instanceof HTMLElement) focused.focus({ preventScroll: true });
	}

	$effect(() => {
		if (!scrollToPageRequest || scrollToPageRequest.token === lastScrollToPageToken) {
			return;
		}
		lastScrollToPageToken = scrollToPageRequest.token;
		const { pageId } = scrollToPageRequest;
		const editor = editorState.editor;
		const page = editor && findPageById(editor.state.doc, pageId);
		if (page && untrack(() => getActivePageMetadata(editor)?.pageId) !== pageId) {
			editor.commands.setTextSelection(page.pos + 3);
			moveBrowserCaret(editor);
		}
		requestAnimationFrame(() => {
			const pageNodes =
				transcriptionElement?.querySelectorAll<HTMLElement>('[data-page-id]') || [];
			const target = Array.from(pageNodes).find(node => node.dataset.pageId === pageId);
			if (target) scrollToPageNode(target);
		});
	});

	$effect(() => {
		if (
			!scrollToVerseRequest ||
			scrollToVerseRequest.token === lastScrollToVerseToken ||
			!editorState.editor ||
			!transcriptionElement
		) {
			return;
		}

		const request = scrollToVerseRequest;
		requestAnimationFrame(() => {
			if (request !== scrollToVerseRequest) return;
			const verseNodes =
				transcriptionElement?.querySelectorAll<HTMLElement>('[data-verse]') || [];
			const milestoneTarget = Array.from(verseNodes).find(
				node =>
					node.dataset.book === request.book &&
					node.dataset.chapter === request.chapter &&
					node.dataset.verse === request.verse
			);
			if (!milestoneTarget) return;

			const target =
				milestoneTarget.closest<HTMLElement>('.line, .marginalia-line') ??
				findVerseContentAnchor(transcriptionElement, milestoneTarget);
			lastScrollToVerseToken = request.token;
			jumpScroll?.abort();
			jumpScroll = jumpToNode(
				target,
				getVerticalScrollHost(target.closest<HTMLElement>('[data-page-id]') ?? target),
				{
					behavior: 'instant',
					block: 'start',
					offset:
						(toolbarTarget?.parentElement?.getBoundingClientRect().height ?? 96) + 24,
				}
			);
			if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
				target.animate(
					[
						{
							backgroundColor:
								'color-mix(in oklab, var(--color-primary) 22%, transparent)',
						},
						{ backgroundColor: 'transparent' },
					],
					{ duration: 1800, easing: 'ease-out' }
				);
			}
		});
		return () => jumpScroll?.abort();
	});
</script>

<div class="relative flex flex-col items-center">
	{#if editorState.editor}
		<div use:portal={toolbarTarget} class="w-full">
			<EditorToolbar
				editor={editorState.editor}
				idPrefix="main-editor-toolbar"
				{pageName}
				{pageNameDuplicate}
				{hasPage}
				{exportLoading}
				{cursorPosition}
				onReviewVerse={reviewCurrentVerse}
				onOpenSeedPicker={() => (referenceEditionPickerOpen = true)}
				{iiifWorkspaceOpen}
				sticky={!toolbarTarget}
				onPageNameChange={name => (pageName = name)}
				{onToggleIiifWorkspace}
				onInsertPage={insertPage}
				onInsertFramedPage={insertFramedPage}
				onInsertColumn={insertColumn}
				onToggleWordWrapped={toggleWordWrapped}
				onToggleParagraphStart={toggleParagraphStart}
				onInsertUntranscribed={insertUntranscribed}
				onInsertGap={insertGap}
				onInsertSpace={insertSpace}
				onInsertHandShift={insertHandShift}
				onInsertEditorNote={insertEditorNote}
				onInsertMarginalia={insertMarginalia}
				onInsertMetamark={insertMetamark}
				onInsertCorrectionNode={insertCorrectionNode}
				onInsertGenericTeiMilestone={insertGenericTeiMilestone}
				onInsertMilestoneNode={insertMilestoneNode}
				onTEIExport={handleTEIExport}
			/>
		</div>
	{/if}

	<ReferenceEditionPicker
		open={referenceEditionPickerOpen}
		transcriptionId={transcription?.id || ''}
		requiredEditionIds={getReferenceEditionsUsed(canonicalDocument)}
		onClose={() => (referenceEditionPickerOpen = false)}
		onInsert={insertReferenceEdition}
	/>

	<BubbleMenu
		bind:editor={editorState.editor}
		bind:bubbleMenu
		onOpenCorrection={openCorrectionDrawer}
		onOpenAbbreviation={openAbbreviationDrawer}
	/>

	<div
		use:editorTooltips
		bind:this={transcriptionElement}
		class="prose max-w-none w-full overflow-visible"
		class:stack-columns={stackColumns}
		class:show-lacunose={markVisibility.lacunose}
		class:show-unclear={markVisibility.unclear}
		class:show-unconfirmed={markVisibility.unconfirmed}
		class:hide-unconfirmed={!markVisibility.unconfirmed}
		class:show-correction={markVisibility.correction}
		class:show-abbreviation={markVisibility.abbreviation}
		class:show-punctuation={markVisibility.punctuation}
		class:show-untranscribed={markVisibility.untranscribed}
		class:show-gap={markVisibility.gap}
		class:show-book={markVisibility.book}
		class:show-chapter={markVisibility.chapter}
		class:show-verse={markVisibility.verse}
		class:show-wrappedArrow={markVisibility.wrappedArrow}
		class:show-paragraphStart={markVisibility.paragraphStart}
		class:show-linked-lines={lineHighlights.lines}
		class:show-linked-words={lineHighlights.words}
	></div>
</div>

<InspectorHost
	variant="fixed"
	open={inspectorDrawerOpen}
	title={drawerMode === 'inspector' && selectedTeiNode
		? getNodeLabel(selectedTeiNode)
		: drawerMode === 'correction'
			? 'Scribal Corrections'
			: 'Abbreviation'}
	onClose={dismissInspectorPanel}
>
	{#if drawerMode === 'inspector' && selectedTeiNode && inspectorPanelOpen}
		<TeiNodeInspector
			selectedNode={selectedTeiNode}
			onUpdateNodeAttrs={updateCarrierNodeAttrs}
		/>
	{:else if drawerMode === 'correction'}
		{#key correctionSession}
			<CorrectionWorkspace
				idPrefix="drawer-correction"
				title="Correction Readings"
				description="Add or edit correction readings for the selected text."
				initialCorrections={correctionDraftCorrections}
				applyLabel="Apply"
				onApply={applyCorrectionFromDrawer}
				onRemoveAll={removeCorrectionFromDrawer}
			/>
		{/key}
	{:else if drawerMode === 'abbreviation'}
		<AbbreviationPanel
			bind:abbrType
			bind:abbrExpansion
			bind:abbrRend
			description="Apply an abbreviation mark to the current text selection."
			onApply={applyAbbreviationFromDrawer}
			onRemove={removeAbbreviationFromDrawer}
		/>
	{/if}
</InspectorHost>

<TranscriptionMetadataDialog
	bind:dialog={transcriptionMetadataDialog}
	bind:pagesOpen
	{transcription}
	{canonicalDocument}
	{pages}
	{data}
	onUpdatePageName={updatePageName}
	onDeletePage={deletePage}
	onUpdatePageFormWork={updatePageFormWork}
/>
<div use:portal={statusBarTarget} class="w-full">
	<StatusBar
		bind:markVisibility
		{unconfirmedVerseCount}
		{exportWarning}
		{transcriptionMetadataDialog}
		{cursorPosition}
		bind:stackColumns
		sticky={!statusBarTarget}
	/>
</div>

<style>
	:global(.floating-menu) {
		position: fixed;
		display: flex;
		border-radius: 0.5rem;
		transition:
			opacity 0.1s,
			visibility 0.1s;
		opacity: 0;
		visibility: hidden;
		z-index: 50;
		pointer-events: auto;
	}

	:global(.floating-menu.show) {
		opacity: 1;
		visibility: visible;
	}

	:global(.prose, .ProseMirror, .ProseMirror-focused) {
		outline: none !important;
		box-shadow: none !important;
	}

	:global(.selection-highlight) {
		background-color: oklch(0.8 0.1 250 / 0.4);
		border-radius: 2px;
	}

	:global(.selection-highlight-node),
	:global(.ProseMirror-selectednode) {
		outline: 2px solid oklch(0.6 0.15 250);
		outline-offset: 1px;
		border-radius: 0.5rem;
	}

	:global(.page) {
		overflow: visible;
		width: 100%;
		min-width: 0;
		container-type: inline-size;
		/* Skip layout and paint of off-screen pages; long manuscripts otherwise take seconds to lay out. */
		content-visibility: auto;
		contain-intrinsic-block-size: auto 60rem;
	}

	:global(.column) {
		overflow: visible;
		position: relative;
		min-width: 0;
	}

	:global(.line) {
		overflow-x: auto;
		position: relative;
		scrollbar-width: thin;
	}

	:global(.line::-webkit-scrollbar) {
		height: 4px;
	}

	:global(.line::-webkit-scrollbar-button) {
		display: none;
		width: 0;
		height: 0;
	}

	:global(.marginalia-node) {
		max-width: 14rem;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
		position: relative;
		z-index: 3;
		padding: 0.15rem 0.35rem;
	}

	:global(.line-content) {
		overflow: visible;
		flex: 1 1 0%;
		min-width: 0;
	}

	:global(.ProseMirror .tooltip[data-tip]::before),
	:global(.ProseMirror .tooltip[data-tip]::after) {
		display: none;
	}

	:global(.tei-inline-badge) {
		vertical-align: middle;
	}

	:global(.tei-inline-badge-icon) {
		flex: none;
	}

	:global(.tei-atom-node[data-tag='note']) {
		width: auto;
		height: auto;
		min-width: 0;
		min-height: 0;
		display: inline-flex;
		align-items: center;
		justify-content: center;
	}

	:global(.tei-note-badge) {
		color: var(--color-info-content);
		width: auto;
		height: auto;
		min-width: 0;
		min-height: 0;
		border-radius: 0.35rem;
		overflow: visible;
		gap: 0;
	}

	:global(.tei-note-badge-glyph) {
		display: block;
		width: 1rem;
		height: 1rem;
		flex: none;
		background-color: currentColor;
		mask-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 256 256'%3E%3Cpath d='M88 96a8 8 0 0 1 8-8h64a8 8 0 0 1 0 16H96a8 8 0 0 1-8-8Zm8 40h64a8 8 0 0 0 0-16H96a8 8 0 0 0 0 16Zm32 16H96a8 8 0 0 0 0 16h32a8 8 0 0 0 0-16ZM224 48V156.69A15.86 15.86 0 0 1 219.31 168L168 219.31A15.86 15.86 0 0 1 156.69 224H48a16 16 0 0 1-16-16V48a16 16 0 0 1 16-16H208a16 16 0 0 1 16 16ZM48 208H152V160a8 8 0 0 1 8-8h48V48H48Zm120-40v28.7L196.69 168Z'/%3E%3C/svg%3E");
		mask-repeat: no-repeat;
		mask-position: center;
		mask-size: contain;
		-webkit-mask-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 256 256'%3E%3Cpath d='M88 96a8 8 0 0 1 8-8h64a8 8 0 0 1 0 16H96a8 8 0 0 1-8-8Zm8 40h64a8 8 0 0 0 0-16H96a8 8 0 0 0 0 16Zm32 16H96a8 8 0 0 0 0 16h32a8 8 0 0 0 0-16ZM224 48V156.69A15.86 15.86 0 0 1 219.31 168L168 219.31A15.86 15.86 0 0 1 156.69 224H48a16 16 0 0 1-16-16V48a16 16 0 0 1 16-16H208a16 16 0 0 1 16 16ZM48 208H152V160a8 8 0 0 1 8-8h48V48H48Zm120-40v28.7L196.69 168Z'/%3E%3C/svg%3E");
		-webkit-mask-repeat: no-repeat;
		-webkit-mask-position: center;
		-webkit-mask-size: contain;
	}

	:global(.hand-shift-badge) {
		gap: 0;
	}

	:global(.hand-shift-badge-glyph) {
		display: block;
		width: 1rem;
		height: 1rem;
		flex: none;
		background-color: currentColor;
		mask-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Cpath d='M13 21h8' fill='none' stroke='black' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'/%3E%3Cpath d='M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z' fill='none' stroke='black' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E");
		mask-repeat: no-repeat;
		mask-position: center;
		mask-size: contain;
		-webkit-mask-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Cpath d='M13 21h8' fill='none' stroke='black' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'/%3E%3Cpath d='M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z' fill='none' stroke='black' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E");
		-webkit-mask-repeat: no-repeat;
		-webkit-mask-position: center;
		-webkit-mask-size: contain;
	}

	:global(.tei-inline-badge-label) {
		line-height: 1;
	}

	:global(.line:has(.marginalia-margin[data-placement='lineLeft'])) {
		padding-left: 7rem;
	}

	:global(.line:has(.marginalia-margin[data-placement='lineRight'])),
	:global(.line:has(.marginalia-margin[data-placement='margin'])) {
		padding-right: 7rem;
	}

	:global(.line:has(.marginalia-interlinear[data-placement='lineAbove'])),
	:global(.line:has(.marginalia-column[data-placement='columnTop'])) {
		padding-top: 2rem;
	}

	:global(.line:has(.marginalia-interlinear[data-placement='lineBelow'])),
	:global(.line:has(.marginalia-column[data-placement='columnBottom'])) {
		padding-bottom: 2.25rem;
	}

	:global(.marginalia-margin[data-placement='lineLeft']) {
		position: absolute;
		left: 0.5rem;
		top: 50%;
		transform: translateY(-50%);
	}

	:global(.marginalia-margin[data-placement='lineRight']),
	:global(.marginalia-margin[data-placement='margin']) {
		position: absolute;
		right: 0.5rem;
		top: 50%;
		transform: translateY(-50%);
	}

	:global(.marginalia-interlinear[data-placement='lineAbove']) {
		position: absolute;
		left: 3.25rem;
		top: 0.25rem;
	}

	:global(.marginalia-interlinear[data-placement='lineBelow']) {
		position: absolute;
		left: 3.25rem;
		bottom: 0.25rem;
	}

	:global(.marginalia-column[data-placement='columnTop']) {
		position: absolute;
		left: 50%;
		top: 0.25rem;
		transform: translateX(-50%);
		border-style: dashed;
	}

	:global(.marginalia-column[data-placement='columnBottom']) {
		position: absolute;
		left: 50%;
		bottom: 0.25rem;
		transform: translateX(-50%);
		border-style: dashed;
	}

	:global(.marginalia-inline[data-placement='inline']),
	:global(.marginalia-inline[data-placement='inSpace']) {
		opacity: 0.9;
	}

	:global(.frame-grid:has(> .column[data-zone])) {
		display: grid;
		grid-template-areas:
			'top top top'
			'left center right'
			'bottom bottom bottom';
		grid-template-columns: minmax(0, 1fr) minmax(0, 2fr) minmax(0, 1fr);
		align-items: flex-start;
		gap: 0.5rem;
	}

	:global(.frame-grid:has(> .column[data-zone]) > .column[data-zone='top']) {
		grid-area: top;
	}

	:global(.frame-grid:has(> .column[data-zone]) > .column[data-zone='left']) {
		grid-area: left;
	}

	:global(.frame-grid:has(> .column[data-zone]) > .column[data-zone='center']) {
		grid-area: center;
	}

	:global(.frame-grid:has(> .column[data-zone]) > .column[data-zone='right']) {
		grid-area: right;
	}

	:global(.frame-grid:has(> .column[data-zone]) > .column[data-zone='bottom']) {
		grid-area: bottom;
	}

	:global(.stack-columns .frame-grid),
	:global(.stack-columns .frame-grid:has(> .column[data-zone])) {
		display: flex;
		flex-direction: column;
		align-items: stretch;
	}

	:global(.stack-columns .frame-grid > .column) {
		width: 100%;
		flex: none;
	}

	@container (max-width: 44rem) {
		:global(.frame-grid:has(> .column[data-zone])) {
			grid-template-areas: 'top' 'left' 'center' 'right' 'bottom';
			grid-template-columns: minmax(0, 1fr);
		}
	}
</style>
