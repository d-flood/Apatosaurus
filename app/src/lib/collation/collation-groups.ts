export interface CollationOrderable {
	title: string;
	groupPath: string;
	sortKey: number;
	createdAt?: string;
	verseIdentifier?: string;
}

export interface CollationGroup<T extends CollationOrderable> {
	path: string;
	items: T[];
}

function compareGroupItems(a: CollationOrderable, b: CollationOrderable): number {
	return (
		(a.verseIdentifier ?? '').localeCompare(b.verseIdentifier ?? '', undefined, {
			numeric: true,
		}) ||
		a.sortKey - b.sortKey ||
		(a.createdAt && b.createdAt ? a.createdAt.localeCompare(b.createdAt) : 0) ||
		a.title.localeCompare(b.title)
	);
}

/** Groups project collations by groupPath, ungrouped first, with stable order within each group. */
export function groupProjectCollations<T extends CollationOrderable>(
	items: readonly T[]
): CollationGroup<T>[] {
	const byPath = new Map<string, T[]>();
	for (const item of items) {
		const bucket = byPath.get(item.groupPath);
		if (bucket) bucket.push(item);
		else byPath.set(item.groupPath, [item]);
	}
	return [...byPath]
		.map(([path, bucket]) => ({
			path,
			items: path
				? bucket.toSorted(compareGroupItems)
				: bucket.toSorted((a, b) => a.sortKey - b.sortKey),
		}))
		.sort(
			(a, b) =>
				Number(Boolean(a.path)) - Number(Boolean(b.path)) ||
				a.items[0].sortKey - b.items[0].sortKey ||
				a.path.localeCompare(b.path)
		);
}

export function flattenCollationGroups<T extends CollationOrderable>(
	groups: readonly CollationGroup<T>[]
): T[] {
	return groups.flatMap(group => group.items);
}

export function adjacentCollations<T extends { id: string }>(
	ordered: readonly T[],
	currentId: string | null,
	options: { skip?: (item: T) => boolean } = {}
): { index: number; prev: T | null; next: T | null } {
	if (!currentId) return { index: -1, prev: null, next: null };
	const index = ordered.findIndex(item => item.id === currentId);
	if (index === -1) return { index: -1, prev: null, next: null };
	const skip = options.skip;
	let prev: T | null = null;
	for (let i = index - 1; i >= 0; i--) {
		if (!skip || !skip(ordered[i])) {
			prev = ordered[i];
			break;
		}
	}
	let next: T | null = null;
	for (let i = index + 1; i < ordered.length; i++) {
		if (!skip || !skip(ordered[i])) {
			next = ordered[i];
			break;
		}
	}
	return { index, prev, next };
}
