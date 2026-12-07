import { beforeEach, describe, expect, it, vi } from 'vitest';
import { collateToAlignmentSnapshot } from './collation-adapter';
import type { PreparedWitness } from './collation-runner';

const {
	getProject,
	getProjectTranscriptionIds,
	listProjectCollationNavItems,
	getNextCollationSortKey,
	createCollation,
	saveCollationArtifact,
	gatherWitnessesForSegment,
} = vi.hoisted(() => ({
	getProject: vi.fn(),
	getProjectTranscriptionIds: vi.fn(),
	listProjectCollationNavItems: vi.fn(),
	getNextCollationSortKey: vi.fn(),
	createCollation: vi.fn(),
	saveCollationArtifact: vi.fn(),
	gatherWitnessesForSegment: vi.fn(),
}));

vi.mock('$lib/db/client', () => ({
	getProject,
	getProjectTranscriptionIds,
	listProjectCollationNavItems,
	getNextCollationSortKey,
	createCollation,
	saveCollationArtifact,
}));

vi.mock('./collation-runner', () => ({
	gatherWitnessesForSegment,
}));

import { prepareCollationGroup } from './prepare-collation-group';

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

describe('prepareCollationGroup', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		getProject.mockResolvedValue({
			id: 'proj-1',
			name: 'Romans',
			collationSettings: { segmentation: false },
		});
		getProjectTranscriptionIds.mockResolvedValue(['A-tx', 'B-tx']);
		listProjectCollationNavItems.mockResolvedValue([
			{
				id: 'existing-1',
				title: 'Rom 1:1',
				verseIdentifier: 'Rom 1:1',
				groupPath: 'Romans 1',
				sortKey: 0,
				witnessCount: 2,
				variantUnitCount: 0,
				unconfirmedUnitCount: 0,
				createdAt: '2026-01-01T00:00:00.000Z',
			},
		]);
		getNextCollationSortKey.mockResolvedValue(5);
		createCollation.mockImplementation(async input => input.id ?? 'col-id');
		saveCollationArtifact.mockResolvedValue({ artifactId: 'art-1', versionStatus: null });
		gatherWitnessesForSegment.mockResolvedValue({
			witnesses: [makePreparedWitness('A', 'παυλος δουλος'), makePreparedWitness('B', 'παυλος αποστολος')],
			orphanedMembers: [],
			error: null,
		});
	});

	it('skips existing verses, saves each new verse independently in order, and supports cancellation without rollback', async () => {
		const controller = new AbortController();
		const progressUpdates: number[] = [];

		createCollation.mockImplementation(async input => {
			if (input.verseIdentifier === 'Rom 1:2') controller.abort();
			return input.id ?? 'col-id';
		});

		const result = await prepareCollationGroup({
			projectId: 'proj-1',
			groupName: 'Romans 1',
			verses: [
				{ verseIdentifier: 'Rom 1:1', segmentName: 'Rom 1:1' },
				{ verseIdentifier: 'Rom 1:2', segmentName: 'Romans 1:2' },
				{ verseIdentifier: 'Rom 1:3', segmentName: 'Romans 1:3' },
			],
			signal: controller.signal,
			onProgress: progress => progressUpdates.push(progress.completed),
			align: async payload => collateToAlignmentSnapshot(payload),
		});

		expect(result.cancelled).toBe(true);
		expect(result.skippedVerses).toEqual(['Rom 1:1']);
		expect(result.createdIds).toHaveLength(1);
		expect(result.failures).toEqual([]);
		expect(createCollation).toHaveBeenCalledTimes(1);
		expect(createCollation).toHaveBeenCalledWith(
			expect.objectContaining({
				projectId: 'proj-1',
				title: 'Romans 1:2',
				verseIdentifier: 'Rom 1:2',
				groupPath: 'Romans 1',
				sortKey: 5,
			})
		);
		expect(saveCollationArtifact).toHaveBeenCalledTimes(1);
		expect(progressUpdates.at(-1)).toBe(2);
	});
});
