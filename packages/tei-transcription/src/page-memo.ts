import type { TextMark, TranscriptionLine, TranscriptionPage } from './types';

/** Calls `compute`, or returns its last result for `key` when every argument is identical. */
export type Memo = <Key extends object, Args extends unknown[], Result>(
	compute: (key: Key, ...args: Args) => Result,
	key: Key,
	...args: Args
) => Result;

export const unmemoized: Memo = (compute, key, ...args) => compute(key, ...args);

/** Sound only for named functions and for keys and results that nothing mutates. */
export function createMemo(): Memo {
	const tables = new Map<unknown, WeakMap<object, { args: unknown[]; result: unknown }>>();
	return (compute, key, ...args) => {
		let table = tables.get(compute);
		if (!table) tables.set(compute, (table = new WeakMap()));
		const last = table.get(key);
		if (
			last?.args.length === args.length &&
			last.args.every((value, index) => value === args[index])
		)
			return last.result as ReturnType<typeof compute>;
		const result = compute(key, ...args);
		table.set(key, { args, result });
		return result;
	};
}

/** A line and the wrapped lines after it, which can share one word and so its correction. */
interface LineChain {
	corrected: boolean;
}

/** Splits pages where no word or correction span crosses the page break. */
export function independentPageRuns(pages: TranscriptionPage[]): TranscriptionPage[][] {
	let chain: LineChain | undefined;
	const edges = pages.map(page => {
		const columns = page.columns.map(column =>
			column.lines.map(line => {
				if (!chain || !line.wrapped) chain = { corrected: false };
				chain.corrected ||= hasCorrection(line);
				return chain;
			})
		);
		return { first: columns[0]?.[0], last: columns.at(-1)?.at(-1) };
	});
	const runs: TranscriptionPage[][] = [];
	pages.forEach((page, index) => {
		const last = edges[index - 1]?.last;
		const { first } = edges[index];
		const independent = last && first && last !== first && !(last.corrected && first.corrected);
		if (index > 0 && !independent) runs.at(-1)!.push(page);
		else runs.push([page]);
	});
	return runs;
}

function hasCorrection(line: TranscriptionLine): boolean {
	return line.items.some(
		item =>
			'marks' in item &&
			(item.marks as TextMark[] | undefined)?.some(mark => mark.type === 'correction')
	);
}
