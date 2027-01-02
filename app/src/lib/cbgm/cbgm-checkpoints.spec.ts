import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MemoryStoreBackend } from '$lib/storage/memory-store-backend.spec-support';
import { cbgmCheckpointFolder, joinStorePath } from '$lib/storage/layout';
import { readTextFile, writeTextFileAtomic } from '$lib/storage/opfs-store';
import { CBGM_ENGINE_BUILD, cbgmCheckpoints } from './cbgm-checkpoints';
import type { CbgmComputationRequest } from './cbgm-scheduler.svelte';

const request: CbgmComputationRequest = {
	analysisId: 'analysis',
	projectId: 'project',
	phase: 'coherence',
	inputTei: '<TEI/>',
	notifyOs: false,
	settings: {
		minExtantUnits: null,
		minExtantProportion: null,
		excludedWitnesses: [],
		classicRules: false,
		mergeSplitReadings: false,
		droppedReadingTypes: [],
		trivialReadingTypes: ['orthographic'],
		includedCorrectors: [],
	},
};
const requestPath = joinStorePath(cbgmCheckpointFolder('analysis', 'coherence'), 'request.json');

describe('cbgm checkpoints', () => {
	it('resumes a checkpoint saved without trivial reading types', async () => {
		const backend = new MemoryStoreBackend();
		const checkpoints = cbgmCheckpoints(backend);
		await checkpoints.save({ order: 1, request });
		const stored = JSON.parse(await readTextFile(requestPath, { backend }));
		delete stored.settings.trivialReadingTypes;
		await writeTextFileAtomic(requestPath, JSON.stringify(stored), { backend });
		const [entry] = await checkpoints.list();
		expect(entry.request.settings.trivialReadingTypes).toEqual([]);
		expect(entry.request.settings.classicRules).toBe(false);
	});

	it('names the bundled open-cbgm WASM build', () => {
		const wasm = readFileSync(
			new URL('../../../../packages/open-cbgm-wasm/dist/open-cbgm.wasm', import.meta.url)
		);
		expect(CBGM_ENGINE_BUILD).toBe(`sha256:${createHash('sha256').update(wasm).digest('hex')}`);
	});

	it('reads back every witness of every saved batch', async () => {
		const checkpoints = cbgmCheckpoints(new MemoryStoreBackend());
		const rows = new Map([
			['P46', new Uint8Array([1, 2, 3])],
			['ℓ 844*', new Uint8Array()],
			['03', new Uint8Array([4])],
		]);
		await checkpoints.saveResults(request, new Map([...rows].slice(0, 2)));
		await checkpoints.saveResults(request, new Map([...rows].slice(2)));
		expect(await checkpoints.loadResults(request)).toEqual(rows);

		const stemma = { analysisId: 'analysis', phase: 'global-stemma' as const };
		const substemmata = new Map(
			['P46', '03'].map(witness => [
				witness,
				{ witness, ancestors: ['A'], completedAt: '2026-01-01T00:00:00.000Z' },
			])
		);
		await checkpoints.saveResults(stemma, substemmata);
		expect(await checkpoints.loadResults(stemma)).toEqual(substemmata);
	});

	it.each([
		['the current build', CBGM_ENGINE_BUILD, ['A']],
		['another build', 'sha256:other', []],
		['no recorded build', undefined, []],
	])('resumes witness results computed by %s', async (_label, engine, expected) => {
		const backend = new MemoryStoreBackend();
		const checkpoints = cbgmCheckpoints(backend);
		await checkpoints.save({ order: 1, request });
		await checkpoints.saveResults(request, new Map([['A', new Uint8Array([1])]]));
		const stored = JSON.parse(await readTextFile(requestPath, { backend }));
		await writeTextFileAtomic(requestPath, JSON.stringify({ ...stored, engine }), { backend });

		await checkpoints.list();

		expect([...(await checkpoints.loadResults(request)).keys()]).toEqual(expected);
		expect(JSON.parse(await readTextFile(requestPath, { backend })).engine).toBe(
			CBGM_ENGINE_BUILD
		);
	});
});
