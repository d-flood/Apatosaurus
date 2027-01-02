import { beforeEach, describe, expect, it, vi } from 'vitest';
import { collateToAlignmentSnapshot } from './collation-adapter';
import type { PreparedWitness } from './collation-runner';
import type { CollationAlignmentRunner } from './prepare-collation';

const {
	getProject,
	getProjectTranscriptionIds,
	getNextCollationSortKey,
	createCollation,
	gatherWitnessesForSegment,
} = vi.hoisted(() => ({
	getProject: vi.fn(),
	getProjectTranscriptionIds: vi.fn(),
	getNextCollationSortKey: vi.fn(),
	createCollation: vi.fn(),
	gatherWitnessesForSegment: vi.fn(),
}));

vi.mock('$lib/db/client', () => ({
	getProject,
	getProjectTranscriptionIds,
	getNextCollationSortKey,
	createCollation,
}));

vi.mock('./collation-runner', () => ({
	gatherWitnessesForSegment,
}));

import { prepareCollations } from './prepare-collations';

function makePreparedWitness(id: string, content: string): PreparedWitness {
	const tokens = content.split(/\s+/).map(token => ({
		kind: 'text' as const,
		original: token,
		segments: [{ text: token, hasUnclear: false, isPunctuation: false, isSupplied: false }],
		gap: null,
	}));
	return {
		id,
		siglum: id,
		kind: 'firsthand',
		handId: 'firsthand',
		content,
		tokens,
		fullContent: content,
		fullTokens: tokens,
		transcriptionUid: `${id}-tx`,
		source: {
			kind: 'current',
			transcriptionId: `${id}-tx`,
			capturedAt: '2026-01-01T00:00:00.000Z',
			contentHash: `sha256:${id}`,
		},
	};
}

describe('prepareCollations', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		getProject.mockResolvedValue({
			id: 'proj-1',
			name: 'Romans',
			collationSettings: { segmentation: false },
		});
		getProjectTranscriptionIds.mockResolvedValue(['A-tx', 'B-tx']);
		getNextCollationSortKey.mockResolvedValue(5);
		createCollation.mockImplementation(async input => input.id ?? 'col-id');
		gatherWitnessesForSegment.mockResolvedValue({
			witnesses: [
				makePreparedWitness('A', 'παυλος δουλος'),
				makePreparedWitness('B', 'παυλος αποστολος'),
			],
			orphanedMembers: [],
			error: null,
		});
	});

	const verse = (verseIdentifier: string) => ({ verseIdentifier, groupPath: 'Rom 1' });
	const align: CollationAlignmentRunner = async payload => collateToAlignmentSnapshot(payload);

	it('saves each verse on its own and keeps the saved ones when stopped', async () => {
		const controller = new AbortController();
		createCollation.mockImplementationOnce(async input => {
			controller.abort();
			return input.id;
		});

		const result = await prepareCollations({
			projectId: 'proj-1',
			verses: [verse('Rom 1:2'), verse('Rom 1:3')],
			signal: controller.signal,
			align,
		});

		expect(result).toEqual({ createdIds: [expect.any(String)], failures: [] });
		expect(createCollation).toHaveBeenCalledExactlyOnceWith(
			expect.objectContaining({
				projectId: 'proj-1',
				title: 'Rom 1:2',
				verseIdentifier: 'Rom 1:2',
				groupPath: 'Rom 1',
				sortKey: 5,
			})
		);
		const { document } = createCollation.mock.calls[0][0];
		expect(document.setup.segment).toMatchObject({ name: 'Rom 1:2', members: ['Rom 1:2'] });
		expect(document.alignment.columns.length).toBeGreaterThan(0);
	});

	it('aligns the next verse while one saves, keeping order, progress and failures per verse', async () => {
		const verses = ['Rom 1:1', 'Rom 1:2', 'Rom 1:3', 'Rom 1:4'];
		const log: string[] = [];
		gatherWitnessesForSegment.mockImplementation(async ({ members: [member] }) => {
			log.push(`gather ${member}`);
			if (member === 'Rom 1:2') throw new Error('Unreadable file.');
			return {
				witnesses: [makePreparedWitness('A', 'παυλος'), makePreparedWitness('B', member)],
				orphanedMembers: [],
				error: null,
			};
		});
		createCollation.mockImplementation(async input => {
			await new Promise(resolve => setTimeout(resolve, 5));
			log.push(`saved ${input.verseIdentifier}`);
			return input.id;
		});
		const progress: unknown[] = [];

		const result = await prepareCollations({
			projectId: 'proj-1',
			verses: verses.map(verse),
			align,
			onProgress: next => progress.push(next),
		});

		expect(log.indexOf('gather Rom 1:4')).toBeLessThan(log.indexOf('saved Rom 1:3'));
		const saved = createCollation.mock.calls.map(([input]) => input);
		expect(saved.map(input => [input.verseIdentifier, input.sortKey])).toEqual([
			['Rom 1:1', 5],
			['Rom 1:3', 6],
			['Rom 1:4', 7],
		]);
		expect(result).toEqual({
			createdIds: saved.map(input => input.id),
			failures: [{ verseIdentifier: 'Rom 1:2', message: 'Unreadable file.' }],
		});
		expect(progress).toEqual(
			verses.map((currentVerse, completed) => ({ completed, total: 4, currentVerse }))
		);
	});

	it('does not save a verse whose alignment finishes after stopping', async () => {
		const controller = new AbortController();
		const result = await prepareCollations({
			projectId: 'proj-1',
			verses: [verse('Rom 1:1'), verse('Rom 1:2')],
			signal: controller.signal,
			align: async payload => {
				controller.abort();
				return align(payload);
			},
		});
		expect(result).toEqual({ createdIds: [], failures: [] });
		expect(createCollation).not.toHaveBeenCalled();
	});

	it('leaves attestations to confirm only when collating several verses', async () => {
		const unconfirmed = async (verses: string[]) => {
			createCollation.mockClear();
			await prepareCollations({ projectId: 'proj-1', verses: verses.map(verse), align });
			return JSON.stringify(createCollation.mock.calls[0][0].document).includes(
				'unconfirmedWitnessIds'
			);
		};
		expect(await unconfirmed(['Rom 1:1'])).toBe(false);
		expect(await unconfirmed(['Rom 1:1', 'Rom 1:2'])).toBe(true);
	});

	it('leaves out excluded transcriptions and reports verses without two witnesses', async () => {
		gatherWitnessesForSegment.mockResolvedValue({
			witnesses: [makePreparedWitness('A', 'παυλος')],
			orphanedMembers: [],
			error: null,
		});
		const result = await prepareCollations({
			projectId: 'proj-1',
			verses: [verse('Rom 1:1')],
			excludedTranscriptionIds: ['B-tx'],
			align,
		});
		expect(gatherWitnessesForSegment.mock.calls[0][1]).toEqual(['A-tx']);
		expect(result.createdIds).toEqual([]);
		expect(result.failures).toEqual([
			{ verseIdentifier: 'Rom 1:1', message: 'Fewer than two witnesses have this verse.' },
		]);
	});
});
