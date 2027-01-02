import type { CoherenceSettings } from '@apatosaurus/open-cbgm-wasm';

import { isMissingStoreEntryError } from '$lib/backup/project-archive';
import { cbgmCheckpointFolder, cbgmCheckpointsFolder, joinStorePath } from '$lib/storage/layout';
import {
	deleteDirectory,
	listDirectory,
	readFileBytes,
	readTextFile,
	writeFileBytesAtomic,
	writeTextFileAtomic,
	type StoreBackend,
	type StoreDirectoryEntry,
} from '$lib/storage/opfs-store';
import type { CbgmComputationRequest, ComputationPhase } from './cbgm-scheduler.svelte';
import type { SubstemmaRow } from './cbgm-worker-types';

export type CbgmQueueEntry = { request: CbgmComputationRequest; order: number };
export type WitnessResult = Uint8Array | SubstemmaRow;
type CheckpointKey = { analysisId: string; phase: ComputationPhase };

export const CBGM_ENGINE_BUILD =
	'sha256:dc9dc56d01d3a20ac836146282c226ad6e33e196f7a3a534cfff9429d0204e94';

type StoredRequest = {
	analysisId: string;
	projectId: string;
	phase: ComputationPhase;
	settings: CoherenceSettings;
	notifyOs: boolean;
	order: number;
	engine?: string;
};

const REQUEST_FILE = 'request.json';
const INPUT_FILE = 'input.xml';
const CACHE_FILE = 'cache.sqlite';
const WITNESSES_FOLDER = 'witnesses';
const ROWS_SUFFIX = '.batch';
const SUBSTEMMATA_SUFFIX = '.batch.json';

function packRows(batch: [string, Uint8Array][]): Uint8Array {
	const index = new TextEncoder().encode(
		JSON.stringify(batch.map(([siglum, rows]) => [siglum, rows.byteLength]))
	);
	const size = batch.reduce((total, [, rows]) => total + rows.byteLength, 4 + index.byteLength);
	const packed = new Uint8Array(size);
	new DataView(packed.buffer).setUint32(0, index.byteLength);
	packed.set(index, 4);
	let offset = 4 + index.byteLength;
	for (const [, rows] of batch) {
		packed.set(rows, offset);
		offset += rows.byteLength;
	}
	return packed;
}

function unpackRows(packed: Uint8Array): [string, Uint8Array][] {
	let offset = 4 + new DataView(packed.buffer, packed.byteOffset).getUint32(0);
	const index: [string, number][] = JSON.parse(
		new TextDecoder().decode(packed.subarray(4, offset))
	);
	return index.map(([siglum, size]) => [siglum, packed.slice(offset, (offset += size))]);
}

export type CbgmCheckpoints = ReturnType<typeof cbgmCheckpoints>;

export function cbgmCheckpoints(backend?: StoreBackend) {
	const options = backend ? { backend } : {};
	const file = ({ analysisId, phase }: CheckpointKey, ...path: string[]) =>
		joinStorePath(cbgmCheckpointFolder(analysisId, phase), ...path);

	async function list(path: string): Promise<StoreDirectoryEntry[]> {
		try {
			return await listDirectory(path, options);
		} catch (error) {
			if (isMissingStoreEntryError(error)) return [];
			throw error;
		}
	}

	async function remove(path: string): Promise<void> {
		try {
			await deleteDirectory(path, { ...options, recursive: true });
		} catch (error) {
			if (!isMissingStoreEntryError(error)) throw error;
		}
	}

	async function load(folder: string): Promise<CbgmQueueEntry | null> {
		let stored: StoredRequest;
		try {
			stored = JSON.parse(await readTextFile(joinStorePath(folder, REQUEST_FILE), options));
		} catch (error) {
			if (isMissingStoreEntryError(error)) return null;
			throw error;
		}
		// Rows from another engine build can disagree with this one's, so recompute them all.
		if (stored.engine !== CBGM_ENGINE_BUILD) {
			await remove(joinStorePath(folder, WITNESSES_FOLDER));
			stored = { ...stored, engine: CBGM_ENGINE_BUILD };
			await writeTextFileAtomic(
				joinStorePath(folder, REQUEST_FILE),
				JSON.stringify(stored),
				options
			);
		}
		const { order, phase, settings, engine: _engine, ...rest } = stored;
		// Checkpoints saved before trivial reading types existed lack the setting.
		const request = {
			...rest,
			settings: { ...settings, trivialReadingTypes: settings.trivialReadingTypes ?? [] },
		};
		return {
			order,
			request:
				phase === 'coherence'
					? {
							...request,
							phase,
							inputTei: await readTextFile(
								joinStorePath(folder, INPUT_FILE),
								options
							),
						}
					: {
							...request,
							phase,
							cache: await readFileBytes(joinStorePath(folder, CACHE_FILE), options),
						},
		};
	}

	return {
		async list(): Promise<CbgmQueueEntry[]> {
			const folders = await list(cbgmCheckpointsFolder());
			const entries = await Promise.all(
				folders
					.filter(folder => folder.kind === 'directory')
					.map(folder => load(folder.path))
			);
			return entries
				.filter(entry => entry !== null)
				.sort((left, right) => left.order - right.order);
		},

		async save({ request, order }: CbgmQueueEntry): Promise<void> {
			const { analysisId, projectId, phase, settings, notifyOs } = request;
			if (request.phase === 'coherence')
				await writeTextFileAtomic(file(request, INPUT_FILE), request.inputTei, options);
			else await writeFileBytesAtomic(file(request, CACHE_FILE), request.cache, options);
			const stored: StoredRequest = {
				analysisId,
				projectId,
				phase,
				settings,
				notifyOs,
				order,
				engine: CBGM_ENGINE_BUILD,
			};
			await writeTextFileAtomic(file(request, REQUEST_FILE), JSON.stringify(stored), options);
		},

		async loadResults(key: CheckpointKey): Promise<Map<string, WitnessResult>> {
			const results = new Map<string, WitnessResult>();
			for (const entry of await list(file(key, WITNESSES_FOLDER))) {
				if (entry.name.endsWith(ROWS_SUFFIX)) {
					for (const [siglum, rows] of unpackRows(
						await readFileBytes(entry.path, options)
					))
						results.set(siglum, rows);
				} else if (entry.name.endsWith(SUBSTEMMATA_SUFFIX)) {
					const rows: SubstemmaRow[] = JSON.parse(
						await readTextFile(entry.path, options)
					);
					for (const row of rows) results.set(row.witness, row);
				}
			}
			return results;
		},

		saveResults(
			{ analysisId, phase }: CheckpointKey,
			results: ReadonlyMap<string, WitnessResult>
		): Promise<void> {
			const batch = [...results];
			const stem = encodeURIComponent(batch[0][0]);
			return phase === 'coherence'
				? writeFileBytesAtomic(
						file({ analysisId, phase }, WITNESSES_FOLDER, `${stem}${ROWS_SUFFIX}`),
						packRows(batch as [string, Uint8Array][]),
						options
					)
				: writeTextFileAtomic(
						file(
							{ analysisId, phase },
							WITNESSES_FOLDER,
							`${stem}${SUBSTEMMATA_SUFFIX}`
						),
						JSON.stringify(batch.map(([, row]) => row)),
						options
					);
		},

		clear(key: CheckpointKey): Promise<void> {
			return remove(file(key));
		},
	};
}
