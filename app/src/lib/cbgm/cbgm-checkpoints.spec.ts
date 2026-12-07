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

	it.each([
		['the current build', CBGM_ENGINE_BUILD, ['A']],
		['another build', 'sha256:other', []],
		['no recorded build', undefined, []],
	])('resumes witness results computed by %s', async (_label, engine, expected) => {
		const backend = new MemoryStoreBackend();
		const checkpoints = cbgmCheckpoints(backend);
		await checkpoints.save({ order: 1, request });
		await checkpoints.saveResult(request, 'A', new Uint8Array([1]));
		const stored = JSON.parse(await readTextFile(requestPath, { backend }));
		await writeTextFileAtomic(requestPath, JSON.stringify({ ...stored, engine }), { backend });

		await checkpoints.list();

		expect([...(await checkpoints.loadResults(request)).keys()]).toEqual(expected);
		expect(JSON.parse(await readTextFile(requestPath, { backend })).engine).toBe(
			CBGM_ENGINE_BUILD
		);
	});
});
