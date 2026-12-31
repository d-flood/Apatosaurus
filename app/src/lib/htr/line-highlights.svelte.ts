const STORAGE_KEY = 'htrLineHighlights';

type Highlight = 'lines' | 'words';

let shown = $state.raw(readSaved());

/** Whether read lines and words are highlighted in the text and on the image together. */
export const lineHighlights = {
	get lines() {
		return shown.lines;
	},
	get words() {
		return shown.words;
	},
	toggle(highlight: Highlight) {
		shown = { ...shown, [highlight]: !shown[highlight] };
		window.localStorage.setItem(STORAGE_KEY, JSON.stringify(shown));
	},
};

if (typeof window !== 'undefined')
	window.addEventListener('storage', event => {
		if (event.key === STORAGE_KEY || event.key === null) shown = readSaved();
	});

function readSaved(): Record<Highlight, boolean> {
	const saved = typeof window === 'undefined' ? null : window.localStorage.getItem(STORAGE_KEY);
	return { lines: true, words: false, ...JSON.parse(saved ?? '{}') };
}
