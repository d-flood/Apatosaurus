import { createCbgmEngine, type CbgmEngine } from '@apatosaurus/open-cbgm-wasm';
import wasmUrl from '@apatosaurus/open-cbgm-wasm/open-cbgm.wasm?url';

import { nativeCacheMismatch } from './cbgm-native';
import type { CbgmWorkerRequest, CbgmWorkerResponse } from './cbgm-worker-types';

const engine = createCbgmEngine({ locateFile: () => wasmUrl });
let opened: Uint8Array | null = null;

self.onmessage = async (event: MessageEvent<CbgmWorkerRequest>) => {
	try {
		const result = handle(await engine, event.data);
		emit(
			{ ok: true, result },
			result instanceof Uint8Array ? [result.buffer as ArrayBuffer] : []
		);
	} catch (error) {
		emit({ ok: false, error: error instanceof Error ? error.message : String(error) });
	}
};

function handle(engine: CbgmEngine, request: CbgmWorkerRequest) {
	switch (request.type) {
		case 'prepare':
			return engine.prepare(request.inputTei, request.settings).witnesses;
		case 'open':
			engine.open(request.cache, request.settings);
			opened = request.cache;
			return engine.witnesses();
		case 'compute-witness':
			return engine.computeWitness(request.siglum);
		case 'read-substemma-candidates':
			return engine.substemmaCandidates(request.siglum);
		case 'optimize-substemma':
			return engine.optimizeSubstemma(request.candidates) ?? [];
		case 'assemble':
			return engine.assemble(request.rows);
		case 'write-substemmata':
			if (!opened) throw new Error('No cache is open.');
			return engine.writeSubstemmata(opened, request.rows);
		case 'check-native-cache':
			return nativeCacheMismatch(engine, request.inputTei, request.settings, request.cache);
	}
}

function emit(response: CbgmWorkerResponse, transfer: Transferable[] = []): void {
	self.postMessage(response, { transfer });
}
