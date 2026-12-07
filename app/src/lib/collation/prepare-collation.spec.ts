import { describe, expect, it } from 'vitest';
import { collateToAlignmentSnapshot } from './collation-adapter';
import type { PreparedWitness } from './collation-runner';
import type { ProjectCollationSettings } from './collation-types';
import {
	buildPreparedCollationDocument,
	buildWitnessConfigsForProject,
	runCollationAlignment,
} from './prepare-collation';

function makePreparedWitness(
	id: string,
	content: string,
	overrides: Partial<PreparedWitness> = {}
): PreparedWitness {
	const tokens = content
		.split(/\s+/)
		.filter(Boolean)
		.map(token => ({
			kind: 'text' as const,
			original: token,
			segments: [
				{ text: token, hasUnclear: false, isPunctuation: false, isSupplied: false },
			],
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
		...overrides,
	};
}

const syncAlign = async (payload: Parameters<typeof collateToAlignmentSnapshot>[0]) =>
	collateToAlignmentSnapshot(payload);

describe('prepare-collation', () => {
	it('filters excluded hands and manual sigla and selects preferred base text', () => {
		const settings: ProjectCollationSettings = {
			transcriptionWitnessExcludedHands: { 'B-tx': ['corrector1'] },
			manualWitnesses: [
				{ id: 'mw-1', siglum: 'vg', treatment: 'fragmentary', includeInCbgm: false },
			],
		};
		const configs = buildWitnessConfigsForProject(
			[
				makePreparedWitness('A', 'λογος'),
				makePreparedWitness('B', 'λογος'),
				makePreparedWitness('B*', 'θεος', {
					transcriptionUid: 'B-tx',
					kind: 'corrector',
					handId: 'corrector1',
				}),
				makePreparedWitness('vg', 'λογος'),
			],
			settings,
			{ preferredBaseTranscriptionId: 'B-tx' }
		);

		expect(configs.map(c => c.witnessId)).toEqual(['A', 'B']);
		expect(configs.find(c => c.witnessId === 'B')?.isBaseText).toBe(true);
		expect(configs.find(c => c.witnessId === 'A')?.isBaseText).toBe(false);
	});

	it('marks unconfirmed attestations only on variation units with >1 main reading (ADR 0010)', async () => {
		const settings: ProjectCollationSettings = {
			regularizationRules: [
				{
					id: 'r-ortho',
					pattern: 'θς',
					replacement: 'θεος',
					scope: 'project',
					description: 'nomen sacrum',
					enabled: true,
					type: 'ns',
				},
			],
			segmentation: false,
		};
		const witnesses = buildWitnessConfigsForProject(
			[
				makePreparedWitness('A', 'εν αρχη θεος λογος'),
				makePreparedWitness('B', 'εν αρχη θς πνευμα'),
			],
			settings
		);

		const alignmentSnapshot = await runCollationAlignment({
			witnesses,
			rules: settings.regularizationRules ?? [],
			settings: {
				lowercase: false,
				ignoreTokenWhitespace: true,
				ignorePunctuation: false,
				suppliedTextMode: 'clear',
				segmentation: false,
			},
			align: syncAlign,
		});

		const { document, summary } = buildPreparedCollationDocument({
			collationId: 'col-1',
			projectId: 'proj-1',
			projectName: 'John',
			segment: { id: 'seg-1', name: 'John 1:1', members: ['John 1:1'] },
			witnesses,
			settings,
			alignmentSnapshot,
		});

		expect(summary).toEqual({
			witnessCount: 2,
			variantUnitCount: 1,
			unconfirmedUnitCount: 1,
		});
		expect(document.apparatus?.units).toHaveLength(1);
		expect(document.apparatus?.units[0]?.decisions.unconfirmedWitnessIds).toEqual(['A', 'B']);
	});

	it('leaves spelling-only verses settled with zero unconfirmed units', async () => {
		const settings: ProjectCollationSettings = {
			regularizationRules: [
				{
					id: 'r-ortho',
					pattern: 'θς',
					replacement: 'θεος',
					scope: 'project',
					description: 'nomen sacrum',
					enabled: true,
					type: 'ns',
				},
			],
			segmentation: false,
		};
		const witnesses = buildWitnessConfigsForProject(
			[makePreparedWitness('A', 'θεος'), makePreparedWitness('B', 'θς')],
			settings
		);
		const alignmentSnapshot = await runCollationAlignment({
			witnesses,
			rules: settings.regularizationRules ?? [],
			settings: {
				lowercase: false,
				ignoreTokenWhitespace: true,
				ignorePunctuation: false,
				suppliedTextMode: 'clear',
				segmentation: false,
			},
			align: syncAlign,
		});
		const { summary } = buildPreparedCollationDocument({
			collationId: 'col-2',
			projectId: 'proj-1',
			projectName: 'John',
			segment: { id: 'seg-2', name: 'John 1:2', members: ['John 1:2'] },
			witnesses,
			settings,
			alignmentSnapshot,
		});

		expect(summary).toEqual({
			witnessCount: 2,
			variantUnitCount: 0,
			unconfirmedUnitCount: 0,
		});
	});

	it('handles a single-witness verse without failing', async () => {
		const settings: ProjectCollationSettings = { segmentation: false };
		const witnesses = buildWitnessConfigsForProject(
			[makePreparedWitness('A', 'εν αρχη')],
			settings
		);
		const alignmentSnapshot = await runCollationAlignment({
			witnesses,
			rules: [],
			settings: {
				lowercase: false,
				ignoreTokenWhitespace: true,
				ignorePunctuation: false,
				suppliedTextMode: 'clear',
				segmentation: false,
			},
			align: syncAlign,
		});
		const { summary } = buildPreparedCollationDocument({
			collationId: 'col-3',
			projectId: 'proj-1',
			projectName: 'John',
			segment: { id: 'seg-3', name: 'John 1:3', members: ['John 1:3'] },
			witnesses,
			settings,
			alignmentSnapshot,
		});

		expect(summary).toEqual({
			witnessCount: 1,
			variantUnitCount: 0,
			unconfirmedUnitCount: 0,
		});
	});
});
