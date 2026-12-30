import type { StoredTranscriptionDocument } from './content';

/** Names the chapters a transcription covers, such as `Rom 1–3, 16; 1Cor 2`. */
export function describeVerseCoverage(document: Pick<StoredTranscriptionDocument, 'pages'>) {
	const books = new Map<string, Set<number>>();
	for (const page of document.pages)
		for (const column of page.columns)
			for (const line of column.lines)
				for (const item of line.items) {
					if (item.type !== 'milestone' || item.kind !== 'verse') continue;
					const book = item.attrs.book?.trim() ?? '';
					const chapters = books.get(book) ?? new Set();
					books.set(book, chapters.add(Number(item.attrs.chapter)));
				}
	return [...books].map(([book, chapters]) => `${book} ${ranges(chapters)}`.trim()).join('; ');
}

function ranges(values: Set<number>): string {
	const runs: [number, number][] = [];
	for (const value of [...values].filter(Boolean).sort((a, b) => a - b)) {
		const last = runs.at(-1);
		if (last && value === last[1] + 1) last[1] = value;
		else runs.push([value, value]);
	}
	return runs.map(([from, to]) => (from === to ? `${from}` : `${from}–${to}`)).join(', ');
}
