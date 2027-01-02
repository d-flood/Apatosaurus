import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';

import { createCbgmEngine, type CbgmEngine } from '../src/index';
import { defaults, unfiltered } from './support';

const completeTei = readFileSync(
	new URL('../vendor/open-cbgm/examples/3_john_collation_complete.xml', import.meta.url),
	'utf8'
);

describe('substemma enumeration over complete local stemmata', () => {
	let engine: CbgmEngine;

	function table(witness: string, maxCost?: number) {
		const result = engine.optimizeSubstemmata(witness, maxCost);
		return 'rows' in result ? result.rows : [];
	}

	beforeAll(async () => {
		engine = await createCbgmEngine();
		const { witnesses } = engine.prepare(completeTei, defaults);
		engine.open(
			engine.assemble(
				new Map(witnesses.map(siglum => [siglum, engine.computeWitness(siglum)]))
			),
			unfiltered
		);
	}, 120_000);

	it('lists the substemma the global stemma uses among the minimum-cost ones', () => {
		for (const witness of engine.witnesses()) {
			const chosen = engine.optimizeSubstemma(engine.substemmaCandidates(witness)) ?? [];
			const rows = table(witness);
			expect(rows.map(row => row.ancestors).filter(ancestors => ancestors.length)).toEqual(
				chosen.length ? expect.arrayContaining([chosen]) : []
			);
			expect(new Set(rows.map(row => row.cost)).size).toBe(rows.length ? 1 : 0);
		}
	});

	it('lists the minimum-cost substemmata first within a higher maximum cost', () => {
		for (const witness of engine.witnesses()) {
			const minimum = table(witness);
			if (minimum.length === 0) continue;
			const within = table(witness, minimum[0].cost + 1);
			expect(within.slice(0, minimum.length)).toEqual(minimum);
			expect(within.every(row => row.cost <= minimum[0].cost + 1)).toBe(true);
		}
	});
});
