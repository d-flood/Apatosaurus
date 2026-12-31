import type { HtrReading } from '$lib/htr/service.svelte';

export interface PageRef {
	pageId: string;
	pageName: string | null;
	pageOrder: number;
}

export interface CanvasRef {
	manifestId: string;
	canvasId: string;
	canvasLabel: string;
	canvasOrder: number;
	imageServiceUrl: string | null;
	thumbnailUrl: string | null;
}

export interface ManifestSourceSummary {
	id: string;
	transcriptionId: string;
	manifestUrl: string;
	label: string;
	sourceKind: 'external' | 'app';
	defaultCanvasId: string | null;
	defaultImageServiceUrl: string | null;
	syntheticCanvases: IiifSyntheticCanvas[];
	manifestJson: Record<string, any> | null;
	metadata: Record<string, unknown>;
	createdAt: string;
	updatedAt: string;
}

export interface IiifSyntheticCanvas {
	canvas_id: string;
	label: string;
	width: number;
	height: number;
	image_url: string;
	thumbnail_url: string | null;
	metadata: Array<{ label: string; value: string }>;
}

export interface ImageSourceInput {
	manifestUrl: string;
	label: string;
	manifestJson: Record<string, any>;
	/** What was left out, for the scholar to read. */
	notice: string | null;
	/** Links only this reader may use, by the placeholder saved in the manifest. */
	unlockedImages?: Record<string, string>;
}

export interface ImageView {
	sourceId: string;
	canvasId: string;
}

/** Asks the images to follow the text; a new token repeats the request for the same page. */
export interface PageFocus {
	pageId: string;
	token: number;
}

export interface PageImage {
	source: Pick<ManifestSourceSummary, 'id' | 'manifestUrl'>;
	canvas: CanvasRef;
}

/** An empty page offered where nothing is transcribed yet: beside an image, or in a new document. */
export interface PageDraft {
	image: PageImage | null;
	index: number;
	name: string;
	pagesWithoutImage: PageRef[];
	reveal: boolean;
}

/** An image to send to the reading service, with the links where a full-size copy may be found. */
export interface ImageToRead {
	image: PageImage;
	urls: string[];
}

/** What the reading service found in an image. */
export interface ImageReading {
	image: PageImage;
	reading: HtrReading;
}

export interface PageCanvasLink {
	id: string;
	transcriptionId: string;
	pageId: string;
	pageNameSnapshot: string;
	pageOrder: number;
	manifestSourceId: string;
	manifestUrlSnapshot: string;
	canvasId: string;
	canvasOrder: number;
	canvasLabel: string;
	imageServiceUrl: string | null;
	thumbnailUrl: string | null;
	linkRole: string;
	createdAt: string;
	updatedAt: string;
}

export interface TranscriptionSelectionQuote {
	text: string;
	pageId: string;
	pageName: string | null;
	pageOrder: number;
	from: number;
	to: number;
}

export interface SavePageCanvasLinkInput {
	transcriptionId: string;
	pageId: string;
	pageNameSnapshot: string;
	pageOrder: number;
	manifestSourceId: string;
	manifestUrlSnapshot: string;
	canvasId: string;
	canvasOrder: number;
	canvasLabel: string;
	imageServiceUrl: string | null;
	thumbnailUrl: string | null;
	linkRole?: string;
}

export interface AnnotationAnchor {
	pageId: string;
	pageName?: string | null;
	pageOrder?: number;
	role?: 'page' | 'column' | 'line' | 'line-range' | 'marginalia' | 'note' | 'word-region';
	columnId?: string | null;
	lineId?: string | null;
	lineEndId?: string | null;
	marginaliaId?: string | null;
	quote?: string | null;
	canvasId?: string;
	manifestSourceId?: string;
}
