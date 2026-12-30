import { describe, expect, it } from 'vitest';
import {
	adjacentCollations,
	flattenCollationGroups,
	groupProjectCollations,
} from './collation-groups';

describe('collation-groups', () => {
	it('places ungrouped collations first, then groups by lowest sortKey, keeping stable within-group order', () => {
		const groups = groupProjectCollations([
			{
				id: 'c',
				title: 'Rom 2:1',
				groupPath: 'Chapter 2',
				sortKey: 4,
				createdAt: '2026-01-04',
			},
			{ id: 'a', title: 'Loose 1', groupPath: '', sortKey: 0, createdAt: '2026-01-01' },
			{
				id: 'e',
				title: 'Rom 1:2',
				groupPath: 'Chapter 1',
				sortKey: 2,
				createdAt: '2026-01-03',
			},
			{ id: 'b', title: 'Loose 2', groupPath: '', sortKey: 1, createdAt: '2026-01-02' },
			{
				id: 'd',
				title: 'Rom 1:1',
				groupPath: 'Chapter 1',
				sortKey: 1,
				createdAt: '2026-01-02',
			},
		]);

		expect(groups.map(g => g.path)).toEqual(['', 'Chapter 1', 'Chapter 2']);
		expect(flattenCollationGroups(groups).map(item => item.id)).toEqual([
			'a',
			'b',
			'd',
			'e',
			'c',
		]);
	});

	it('preserves input order for ungrouped ties on sortKey', () => {
		const groups = groupProjectCollations([
			{ id: 'first', title: 'Zed', groupPath: '', sortKey: 0 },
			{ id: 'second', title: 'Alpha', groupPath: '', sortKey: 0 },
		]);
		expect(groups[0].items.map(item => item.id)).toEqual(['first', 'second']);
	});

	it('computes previous and next neighbors in flattened order', () => {
		const ordered = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
		expect(adjacentCollations(ordered, 'a')).toEqual({
			index: 0,
			prev: null,
			next: { id: 'b' },
		});
		expect(adjacentCollations(ordered, 'b')).toEqual({
			index: 1,
			prev: { id: 'a' },
			next: { id: 'c' },
		});
		expect(adjacentCollations(ordered, 'c')).toEqual({
			index: 2,
			prev: { id: 'b' },
			next: null,
		});
		expect(adjacentCollations(ordered, 'missing')).toEqual({
			index: -1,
			prev: null,
			next: null,
		});
	});

	it('skips settled neighbors when skip predicate is provided', () => {
		const ordered = [
			{ id: 'v1', unconfirmed: 2 },
			{ id: 'v2', unconfirmed: 0 },
			{ id: 'v3', unconfirmed: 1 },
			{ id: 'v4', unconfirmed: 0 },
			{ id: 'v5', unconfirmed: 3 },
		];
		expect(adjacentCollations(ordered, 'v3', { skip: item => item.unconfirmed === 0 })).toEqual(
			{
				index: 2,
				prev: { id: 'v1', unconfirmed: 2 },
				next: { id: 'v5', unconfirmed: 3 },
			}
		);
	});
});
