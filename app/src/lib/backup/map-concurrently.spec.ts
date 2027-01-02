import { expect, it } from 'vitest';

import { mapConcurrently } from './map-concurrently';

it('keeps results in order and never exceeds the limit', async () => {
	let active = 0;
	let peak = 0;

	const results = await mapConcurrently(
		[30, 5, 20, 1, 10],
		async delay => {
			peak = Math.max(peak, ++active);
			await new Promise(resolve => setTimeout(resolve, delay));
			active--;
			return delay * 2;
		},
		3
	);

	expect(results).toEqual([60, 10, 40, 2, 20]);
	expect(peak).toBe(3);
});

it('rejects with the first failure only after running items settle', async () => {
	const started: number[] = [];
	const settled: number[] = [];

	await expect(
		mapConcurrently(
			[0, 1, 2, 3],
			async item => {
				started.push(item);
				await new Promise(resolve => setTimeout(resolve, item === 0 ? 1 : 20));
				settled.push(item);
				if (item < 2) throw new Error(`failed ${item}`);
			},
			2
		)
	).rejects.toThrow('failed 0');

	expect(started).toEqual([0, 1]);
	expect(settled).toEqual([0, 1]);
});
