/** After a failure, starts nothing more and lets running items settle before rejecting. */
export async function mapConcurrently<T, R>(
	items: readonly T[],
	map: (item: T) => Promise<R>,
	limit: number
): Promise<R[]> {
	const results = new Array<R>(items.length);
	let next = 0;
	let failure: { error: unknown } | undefined;
	const run = async () => {
		while (next < items.length && !failure) {
			const index = next++;
			try {
				results[index] = await map(items[index]!);
			} catch (error) {
				failure ??= { error };
			}
		}
	};
	await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
	if (failure) throw failure.error;
	return results;
}
