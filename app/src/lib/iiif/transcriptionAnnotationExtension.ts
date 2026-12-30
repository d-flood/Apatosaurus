import type {
	AnnotationEditorExtension,
	AnnotationEditorRuntimeContext,
	W3CAnnotation,
	W3CAnnotationBody,
} from '@triiiceratops/plugin-annotation-editor';

import type { TranscriptionSelectionQuote } from './types';

interface AnnotationPersistenceContext {
	manifestSourceId: string;
	sourceCanvasId: string;
	pageId: string;
	anchor: {
		pageName?: string | null;
	};
}

export interface TranscriptionAnnotationHostContext {
	isAnnotationEditorOpen: boolean;
	persistenceContext: AnnotationPersistenceContext | null;
	selectionQuote: TranscriptionSelectionQuote | null;
}

function buildTextBody(text: string): W3CAnnotationBody {
	return {
		type: 'TextualBody',
		purpose: 'commenting',
		value: text,
		format: 'text/plain',
	};
}

function canCreateFromContext(hostContext: TranscriptionAnnotationHostContext | null): boolean {
	if (!hostContext) return false;
	if (!hostContext.isAnnotationEditorOpen) return false;
	if (!hostContext.persistenceContext) return false;
	return (
		!hostContext.selectionQuote?.text ||
		hostContext.selectionQuote.pageId === hostContext.persistenceContext.pageId
	);
}

function getDisabledReason(hostContext: TranscriptionAnnotationHostContext | null): string | null {
	if (!hostContext?.persistenceContext) {
		return 'Pair this image with a page before annotating it.';
	}
	if (!hostContext.isAnnotationEditorOpen) {
		return 'Open the annotation editor to create annotations.';
	}
	if (!hostContext.selectionQuote?.text) {
		return null;
	}
	if (hostContext.selectionQuote.pageId !== hostContext.persistenceContext.pageId) {
		return `Select text on ${hostContext.persistenceContext.anchor.pageName || hostContext.persistenceContext.pageId} to annotate this image.`;
	}
	return null;
}

export function createTranscriptionAnnotationExtension(
	getHostContext: () => TranscriptionAnnotationHostContext,
	subscribeHostContext?: (invalidate: () => void) => () => void
): AnnotationEditorExtension<TranscriptionAnnotationHostContext> {
	return {
		getContext: getHostContext,
		subscribe: subscribeHostContext,
		canCreate: ({
			hostContext,
		}: AnnotationEditorRuntimeContext<TranscriptionAnnotationHostContext>) =>
			canCreateFromContext(hostContext),
		getCreateDisabledReason: ({
			hostContext,
		}: AnnotationEditorRuntimeContext<TranscriptionAnnotationHostContext>) =>
			getDisabledReason(hostContext),
		prepareDraft: (
			annotation: W3CAnnotation,
			{ hostContext }: AnnotationEditorRuntimeContext<TranscriptionAnnotationHostContext>
		) => {
			const selectedText = hostContext?.selectionQuote?.text?.trim();
			if (!selectedText) return annotation;
			return {
				...annotation,
				body: [buildTextBody(selectedText)],
			};
		},
		beforeSave: async (
			annotation: W3CAnnotation,
			{ hostContext }: AnnotationEditorRuntimeContext<TranscriptionAnnotationHostContext>
		) => {
			const selectedText = hostContext?.selectionQuote?.text?.trim();
			if (!selectedText) return annotation;
			const currentBodies = Array.isArray(annotation.body)
				? annotation.body
				: annotation.body
					? [annotation.body]
					: [];
			if (currentBodies.length > 0) return annotation;
			return {
				...annotation,
				body: [buildTextBody(selectedText)],
			};
		},
	};
}
