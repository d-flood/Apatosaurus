function layoutKey(transcriptionId: string) {
	return `transcription:${transcriptionId}:iiif-layout`;
}

export function savedImagesOpen(transcriptionId: string): boolean | undefined {
	try {
		return JSON.parse(window.localStorage.getItem(layoutKey(transcriptionId)) ?? '{}').open;
	} catch {
		return undefined;
	}
}

export function saveImagesOpen(transcriptionId: string, open: boolean) {
	window.localStorage.setItem(layoutKey(transcriptionId), JSON.stringify({ open }));
}
