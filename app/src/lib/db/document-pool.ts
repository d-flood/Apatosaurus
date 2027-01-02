import {
	runDocumentJob,
	type documentJobs,
	type DocumentJob,
	type DocumentJobResponse,
	type DocumentJobResult,
} from './document-jobs';

const MAX_WORKERS = 4;
const IDLE_MS = 10_000;

interface Task {
	job: DocumentJob;
	resolve: (result: unknown) => void;
	reject: (error: unknown) => void;
}

const waiting: Task[] = [];
const idle = new Set<Worker>();
let started = 0;
let idleTimer: ReturnType<typeof setTimeout> | undefined;

/** Runs a job in a pool worker, or in this thread where workers cannot start. */
export function runInDocumentPool<K extends keyof typeof documentJobs>(
	name: K,
	...args: Parameters<(typeof documentJobs)[K]>
): Promise<DocumentJobResult<K>> {
	const job = { name, args } as DocumentJob;
	if (typeof Worker === 'undefined') return runDocumentJob(job) as Promise<DocumentJobResult<K>>;
	return new Promise((resolve, reject) => {
		waiting.push({ job, resolve: resolve as Task['resolve'], reject });
		pump();
	});
}

function pump(): void {
	clearTimeout(idleTimer);
	while (waiting.length > 0) {
		const worker = idle.values().next().value ?? startWorker(waiting[0].job);
		if (!worker) return;
		idle.delete(worker);
		run(worker, waiting.shift()!);
	}
	if (idle.size === started) idleTimer = setTimeout(stopWorkers, IDLE_MS);
}

function startWorker({ name }: DocumentJob): Worker | null {
	// An index rebuild keeps the page and the database waiting; other jobs run beside them.
	const reserved = name === 'readIndexDocument' ? 0 : 2;
	if (started >= Math.min(MAX_WORKERS, Math.max(1, navigator.hardwareConcurrency - reserved)))
		return null;
	started += 1;
	return new Worker(new URL('./document.worker.ts', import.meta.url), { type: 'module' });
}

function run(worker: Worker, { job, resolve, reject }: Task): void {
	worker.onmessage = ({ data }: MessageEvent<DocumentJobResponse>) => {
		if (data.ok) resolve(data.result);
		else reject(new Error(data.error));
		idle.add(worker);
		pump();
	};
	const runHere = (event: Event) => {
		event.preventDefault();
		console.warn('[local-db] document worker failed', event);
		worker.terminate();
		started -= 1;
		runDocumentJob(job).then(resolve, reject).finally(pump);
	};
	worker.onerror = runHere;
	worker.onmessageerror = runHere;
	worker.postMessage(job);
}

function stopWorkers(): void {
	for (const worker of idle) worker.terminate();
	started -= idle.size;
	idle.clear();
}
