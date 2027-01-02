/** Loads the next image once the shown one has arrived, so that turning the page does not wait. */
export function loadAfter(shownUrl: string, nextUrl: string): () => void {
	// Without a reference, the browser may drop a loaded image before it is shown.
	let next: HTMLImageElement | undefined;
	const observer = new PerformanceObserver(list => {
		if (next || !list.getEntriesByName(shownUrl).length) return;
		next = new Image();
		next.src = nextUrl;
	});
	observer.observe({ type: 'resource', buffered: true });
	return () => {
		observer.disconnect();
		next = undefined;
	};
}

export function savesData(): boolean {
	const { connection } = navigator as Navigator & { connection?: { saveData?: boolean } };
	return connection?.saveData === true;
}
