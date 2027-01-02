import type { CoherenceSettings } from '@apatosaurus/open-cbgm-wasm';

import type { StoreBackend } from '$lib/storage/opfs-store';
import {
	cbgmCheckpoints,
	type CbgmCheckpoints,
	type CbgmQueueEntry,
	type WitnessResult,
} from './cbgm-checkpoints';
import type { CbgmWorkerRequest, CbgmWorkerResponse, SubstemmaRow } from './cbgm-worker-types';

export type ComputationPhase = 'coherence' | 'global-stemma';

const PHASES: ComputationPhase[] = ['coherence', 'global-stemma'];
export type ComputationState = 'queued' | 'running' | 'paused' | 'writing' | 'done' | 'failed';

export type CbgmComputationRequest =
	| {
			analysisId: string;
			projectId: string;
			phase: 'coherence';
			inputTei: string;
			settings: CoherenceSettings;
			notifyOs: boolean;
	  }
	| {
			analysisId: string;
			projectId: string;
			phase: 'global-stemma';
			cache: Uint8Array;
			settings: CoherenceSettings;
			notifyOs: boolean;
	  };

export type CbgmComputationProgress = {
	analysisId: string;
	projectId: string;
	phase: ComputationPhase;
	state: ComputationState;
	done: number;
	total: number;
	currentWitnesses: string[];
	failure: string | null;
};

export type CbgmCompletion = {
	analysisId: string;
	projectId: string;
	phase: ComputationPhase;
	cache: Uint8Array;
	notifyOs: boolean;
};

export type CbgmFailure = {
	analysisId: string;
	projectId: string;
	phase: ComputationPhase;
	message: string;
	notifyOs: boolean;
};

export interface CbgmWorkerPort {
	onmessage: ((event: MessageEvent<CbgmWorkerResponse>) => void) | null;
	onerror: ((event: ErrorEvent) => void) | null;
	postMessage(message: CbgmWorkerRequest, transfer?: Transferable[]): void;
	terminate(): void;
}

export type CbgmSchedulerOptions = {
	poolSize?: number;
	store?: StoreBackend;
	createWorker?: () => CbgmWorkerPort;
};

export class CbgmScheduler {
	#progress = $state.raw<CbgmComputationProgress | null>(null);
	#queue = $state.raw<CbgmQueueEntry[]>([]);
	#active: { entry: CbgmQueueEntry; run: Run; finished: Promise<void> } | null = null;
	#started = false;
	#starting: Promise<void> | null = null;
	#operations: Promise<unknown> = Promise.resolve();
	#lastOrder = 0;
	#completionHandler: ((result: CbgmCompletion) => Promise<void>) | null = null;
	#failureHandler: ((failure: CbgmFailure) => Promise<void>) | null = null;
	#wakeLock: Promise<WakeLockSentinel | null> | null = null;
	readonly #checkpoints: CbgmCheckpoints;
	readonly #poolSize: number | undefined;
	readonly #createWorker: () => CbgmWorkerPort;

	constructor(options: CbgmSchedulerOptions = {}) {
		this.#checkpoints = cbgmCheckpoints(options.store);
		this.#poolSize = options.poolSize;
		this.#createWorker =
			options.createWorker ??
			(() => new Worker(new URL('./cbgm.worker.ts', import.meta.url), { type: 'module' }));
	}

	get progress(): CbgmComputationProgress | null {
		return this.#progress;
	}

	get queue(): readonly { analysisId: string; phase: ComputationPhase }[] {
		return this.#queue.map(({ request }) => ({
			analysisId: request.analysisId,
			phase: request.phase,
		}));
	}

	onComplete(handler: (result: CbgmCompletion) => Promise<void>): void {
		this.#completionHandler = handler;
	}

	onFailure(handler: (failure: CbgmFailure) => Promise<void>): void {
		this.#failureHandler = handler;
	}

	start(): Promise<void> {
		this.#starting ??= this.#serially(async () => {
			const resumed = (await this.#checkpoints.list()).filter(
				entry => !this.#isKnown(entry.request)
			);
			this.#lastOrder = Math.max(this.#lastOrder, ...resumed.map(entry => entry.order));
			this.#queue = [...this.#queue, ...resumed].sort(
				(left, right) => left.order - right.order
			);
			this.#started = true;
			document.addEventListener('visibilitychange', () => void this.#syncWakeLock());
			this.#pump();
		});
		return this.#starting;
	}

	enqueue(request: CbgmComputationRequest): void {
		void this.#serially(async () => {
			if (this.#isKnown(request)) return;
			this.#lastOrder = Math.max(Date.now(), this.#lastOrder + 1);
			const entry = { request, order: this.#lastOrder };
			await this.#checkpoints.save(entry);
			this.#queue = [...this.#queue, entry];
			this.#pump();
		}).catch(error => this.#reportFailure(request, error));
	}

	cancel(analysisId: string): Promise<void> {
		return this.#serially(async () => {
			this.#queue = this.#queue.filter(entry => entry.request.analysisId !== analysisId);
			if (this.#active?.entry.request.analysisId === analysisId) {
				this.#active.run.cancel();
				await this.#active.finished;
			}
			for (const phase of PHASES) await this.#checkpoints.clear({ analysisId, phase });
			if (this.#progress?.analysisId === analysisId) this.#progress = null;
		});
	}

	#isKnown({ analysisId, phase }: CbgmComputationRequest): boolean {
		return [this.#active?.entry, ...this.#queue].some(
			entry => entry?.request.analysisId === analysisId && entry.request.phase === phase
		);
	}

	#serially<T>(operation: () => Promise<T>): Promise<T> {
		const result = this.#operations.then(operation);
		this.#operations = result.catch(() => undefined);
		return result;
	}

	#pump(): void {
		if (!this.#started || this.#active) return;
		const [entry, ...waiting] = this.#queue;
		if (entry) {
			this.#queue = waiting;
			const run = new Run();
			const finished = this.#run(entry, run).finally(() => {
				this.#active = null;
				this.#pump();
			});
			this.#active = { entry, run, finished };
		}
		void this.#syncWakeLock();
	}

	async #run({ request }: CbgmQueueEntry, run: Run): Promise<void> {
		const { analysisId, projectId, phase, notifyOs } = request;
		this.#progress = {
			analysisId,
			projectId,
			phase,
			state: 'queued',
			done: 0,
			total: 0,
			currentWitnesses: [],
			failure: null,
		};
		const update = (patch: Partial<CbgmComputationProgress>) => {
			if (!run.cancelled && this.#progress) this.#progress = { ...this.#progress, ...patch };
		};
		try {
			const results = await this.#checkpoints.loadResults(request);
			if (results.size) update({ state: 'paused', done: results.size });
			const cache = await this.#compute(request, results, run, update);
			if (!this.#completionHandler)
				throw new Error('No CBGM completion handler is registered.');
			await this.#completionHandler({ analysisId, projectId, phase, cache, notifyOs });
			if (run.cancelled) return;
			await this.#checkpoints.clear(request);
			update({ state: 'done' });
		} catch (error) {
			if (run.cancelled) return;
			const message = error instanceof Error ? error.message : String(error);
			update({ state: 'failed', currentWitnesses: [], failure: message });
			await this.#reportFailure(request, error);
		} finally {
			run.stop();
		}
	}

	async #compute(
		request: CbgmComputationRequest,
		results: Map<string, WitnessResult>,
		run: Run,
		update: (patch: Partial<CbgmComputationProgress>) => void
	): Promise<Uint8Array> {
		const size = this.#poolSize ?? Math.max(1, (navigator.hardwareConcurrency || 1) - 1);
		const addWorker = () => run.add(this.#createWorker());
		const addWorkers = () => Array.from({ length: size }, addWorker);
		const pool =
			request.phase === 'coherence'
				? coherencePool(request, addWorkers())
				: substemmaPool(request, addWorker(), addWorkers());
		const witnesses = await Promise.race(pool.workers.map(worker => worker.ready));
		const remaining = witnesses.filter(siglum => !results.has(siglum));
		const current = new Set<string>();
		update({ state: 'running', total: witnesses.length, done: results.size });

		let failure: unknown = null;
		const fail = (error: unknown) => {
			failure ??= error;
			run.stop();
		};
		// Saving a file can outlast many witnesses, so each save takes all that finished meanwhile.
		let unsaved = new Map<string, WitnessResult>();
		let saving: Promise<void> | null = null;
		const save = async () => {
			while (unsaved.size) {
				const batch = unsaved;
				unsaved = new Map();
				await this.#checkpoints.saveResults(request, batch);
				for (const [siglum, result] of batch) results.set(siglum, result);
				update({ done: results.size, currentWitnesses: [...current] });
			}
			saving = null;
		};
		const work = async ({ ready, compute }: PoolWorker) => {
			await ready;
			for (let siglum = remaining.shift(); siglum !== undefined; siglum = remaining.shift()) {
				current.add(siglum);
				update({ currentWitnesses: [...current] });
				const result = await compute(siglum);
				current.delete(siglum);
				unsaved.set(siglum, result);
				saving ??= save().catch(fail);
			}
		};
		await Promise.all(pool.workers.map(worker => work(worker).catch(fail)));
		await saving;
		if (failure) throw failure;

		update({ state: 'writing' });
		return pool.write(witnesses, results);
	}

	async #reportFailure(request: CbgmComputationRequest, error: unknown): Promise<void> {
		const message = error instanceof Error ? error.message : String(error);
		try {
			await this.#failureHandler?.({
				analysisId: request.analysisId,
				projectId: request.projectId,
				phase: request.phase,
				message,
				notifyOs: request.notifyOs,
			});
		} catch (handlerError) {
			console.error('[cbgm] failure handler failed', handlerError);
		}
	}

	async #syncWakeLock(): Promise<void> {
		const wanted = this.#active !== null && document.visibilityState === 'visible';
		if (wanted && !this.#wakeLock && 'wakeLock' in navigator) {
			this.#wakeLock = navigator.wakeLock.request('screen').catch(() => null);
		} else if (!wanted && this.#wakeLock) {
			const wakeLock = this.#wakeLock;
			this.#wakeLock = null;
			await (await wakeLock)?.release();
		}
	}
}

type PoolWorker = {
	ready: Promise<string[]>;
	compute: (siglum: string) => Promise<WitnessResult>;
};

type WitnessPool = {
	workers: PoolWorker[];
	write(witnesses: string[], results: Map<string, WitnessResult>): Promise<Uint8Array>;
};

function coherencePool(
	{ inputTei, settings }: Extract<CbgmComputationRequest, { phase: 'coherence' }>,
	clients: WorkerClient[]
): WitnessPool {
	return {
		workers: clients.map(client => ({
			ready: client.request<string[]>({ type: 'prepare', inputTei, settings }),
			compute: siglum => client.request<Uint8Array>({ type: 'compute-witness', siglum }),
		})),
		write: (witnesses, results) => {
			const rows = new Map(
				witnesses.map(siglum => [siglum, results.get(siglum) as Uint8Array])
			);
			return clients[0].request(
				{ type: 'assemble', rows },
				[...rows.values()].map(bytes => bytes.buffer as ArrayBuffer)
			);
		},
	};
}

// Only the reader holds the cache, which can be hundreds of megabytes for a whole book.
function substemmaPool(
	{ cache, settings }: Extract<CbgmComputationRequest, { phase: 'global-stemma' }>,
	reader: WorkerClient,
	clients: WorkerClient[]
): WitnessPool {
	const ready = reader.request<string[]>({ type: 'open', cache, settings });
	return {
		workers: clients.map(client => ({
			ready,
			compute: async siglum => {
				const candidates = await reader.request<Uint8Array>({
					type: 'read-substemma-candidates',
					siglum,
				});
				const ancestors = await client.request<string[]>(
					{ type: 'optimize-substemma', siglum, candidates },
					[candidates.buffer as ArrayBuffer]
				);
				return { witness: siglum, ancestors, completedAt: new Date().toISOString() };
			},
		})),
		write: (witnesses, results) =>
			reader.request({
				type: 'write-substemmata',
				rows: witnesses.map(siglum => results.get(siglum) as SubstemmaRow),
			}),
	};
}

class Run {
	cancelled = false;
	#workers: WorkerClient[] = [];

	add(port: CbgmWorkerPort): WorkerClient {
		const worker = new WorkerClient(port);
		this.#workers.push(worker);
		if (this.cancelled) worker.stop();
		return worker;
	}

	cancel(): void {
		this.cancelled = true;
		this.stop();
	}

	stop(): void {
		for (const worker of this.#workers) worker.stop();
	}
}

type PendingRequest = { resolve: (value: unknown) => void; reject: (error: Error) => void };

class WorkerClient {
	#port: CbgmWorkerPort;
	// Workers answer in the order they were asked.
	#pending: PendingRequest[] = [];
	#stopped = false;

	constructor(port: CbgmWorkerPort) {
		this.#port = port;
		port.onmessage = ({ data }) => {
			if (data.ok) this.#pending.shift()?.resolve(data.result);
			else this.#pending.shift()?.reject(new Error(data.error));
		};
		port.onerror = event => {
			this.#rejectAll(new Error(event.message || 'CBGM worker failed.'));
		};
	}

	request<T>(message: CbgmWorkerRequest, transfer: Transferable[] = []): Promise<T> {
		if (this.#stopped) return Promise.reject(new Error('CBGM worker stopped.'));
		return new Promise<T>((resolve, reject) => {
			this.#pending.push({ resolve: resolve as PendingRequest['resolve'], reject });
			this.#port.postMessage(message, transfer);
		});
	}

	stop(): void {
		if (this.#stopped) return;
		this.#stopped = true;
		this.#port.terminate();
		this.#rejectAll(new Error('CBGM worker stopped.'));
	}

	#rejectAll(error: Error): void {
		for (const { reject } of this.#pending.splice(0)) reject(error);
	}
}

export const cbgmScheduler = new CbgmScheduler();
