function layoutKey(transcriptionId: string) {
	return `transcription:${transcriptionId}:iiif-layout`;
}

export function savedImagesOpen(transcriptionId: string): boolean | undefined {
	const layout = window.localStorage.getItem(layoutKey(transcriptionId));
	return layout ? JSON.parse(layout).open : undefined;
}

export function saveImagesOpen(transcriptionId: string, open: boolean) {
	window.localStorage.setItem(layoutKey(transcriptionId), JSON.stringify({ open }));
}
