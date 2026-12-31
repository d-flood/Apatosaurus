const STEPS = [
	[1, 1],
	[1, 2],
	[2, 1],
	[1, 0],
	[0, 1],
];

/**
 * Finds each word's boxes in a read line. Boxes do not record their text, so once editing has
 * joined, split, added or removed words, they are paired in order by how well their sizes agree.
 */
export function matchWords(lengths: number[], widths: number[]): number[][] {
	if (lengths.length === widths.length) return lengths.map((_, index) => [index]);
	const matches: number[][] = lengths.map(() => []);
	if (!lengths.length || !widths.length) return matches;

	const scale = sum(widths) / sum(lengths);
	const best: { cost: number; step: number[] }[][] = [];
	for (let word = 0; word <= lengths.length; word += 1) {
		best.push([]);
		for (let box = 0; box <= widths.length; box += 1) {
			best[word][box] = { cost: word || box ? Infinity : 0, step: [0, 0] };
			for (const [words, boxes] of STEPS) {
				if (words > word || boxes > box) continue;
				const length = sum(lengths.slice(word - words, word)) * scale;
				const width = sum(widths.slice(box - boxes, box));
				const cost = best[word - words][box - boxes].cost + Math.abs(length - width);
				if (cost < best[word][box].cost) best[word][box] = { cost, step: [words, boxes] };
			}
		}
	}

	let [word, box] = [lengths.length, widths.length];
	while (word || box) {
		const [words, boxes] = best[word][box].step;
		for (let w = word - words; w < word; w += 1)
			for (let b = box - boxes; b < box; b += 1) matches[w].push(b);
		word -= words;
		box -= boxes;
	}
	return matches;
}

function sum(values: number[]): number {
	return values.reduce((total, value) => total + value, 0);
}
