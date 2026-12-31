import type { PageEditorMetadata } from '$lib/editor/pageFormwork';
import type { ReadNotice, ReadProgress } from '$lib/htr/image-reads.svelte';
import type { LineLink } from '$lib/htr/line-link';
import type { ReadLine } from '$lib/htr/zones';
import type {
	PageImage,
	ImageView,
	PageDraft,
	PageFocus,
	TranscriptionSelectionQuote,
} from './types';

export type ImagePopupMessage =
	| {
			type: 'main-state';
			pages: PageEditorMetadata[];
			pageFocus: PageFocus | null;
			selectionQuote: TranscriptionSelectionQuote | null;
			gaNumber: string | null;
			title: string;
			view: ImageView | null;
			readOnly: boolean;
			reads: ReadProgress[];
			readNotice: ReadNotice | null;
	  }
	| { type: 'main-lines'; readLines: ReadLine[]; activeLine: LineLink | null }
	| { type: 'popup-ready' }
	| { type: 'popup-view'; view: ImageView | null }
	| { type: 'popup-draft'; draft: PageDraft | null }
	| { type: 'popup-read'; request: PageImage[] }
	| { type: 'popup-queue'; action: 'resume' | 'cancel' }
	| { type: 'popup-dismiss-read'; ref: string }
	| { type: 'popup-hover-line'; line: LineLink | null }
	| { type: 'popup-pick-line'; line: LineLink }
	| { type: 'popup-page-jump'; pageId: string }
	| { type: 'popup-closed' };

const SOURCE = 'apatopwa-image-popup';

export interface ImagePopupChannel {
	send(target: Window, message: ImagePopupMessage): void;
	read(event: MessageEvent): ImagePopupMessage | null;
}

/** Ties messages to one transcription and one popup, so other open windows ignore them. */
export function imagePopupChannel(transcriptionId: string, sessionId: string): ImagePopupChannel {
	const address = JSON.stringify([SOURCE, transcriptionId, sessionId]);
	return {
		send(target, message) {
			target.postMessage({ address, json: JSON.stringify(message) }, window.location.origin);
		},
		read(event) {
			if (event.origin !== window.location.origin || event.data?.address !== address)
				return null;
			return JSON.parse(event.data.json);
		},
	};
}
