import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { DocumentJob, DocumentJobResponse } from './document-jobs';

const { runDocumentJob } = vi.hoisted(() => ({ runDocumentJob: vi.fn() }));
vi.mock('./document-jobs', () => ({ runDocumentJob }));

class FakeWorker {
	static all: FakeWorker[] = [];
	onmessage?: (event: { data: DocumentJobResponse }) => void;
	onerror?: (event: { preventDefault: () => void }) => void;
	postMessage = vi.fn<(job: DocumentJob) => void>();
	terminate = vi.fn();
	constructor() {
		FakeWorker.all.push(this);
	}
}

let run: (xml: string) => Promise<unknown>;

beforeEach(async () => {
	vi.useFakeTimers();
	vi.resetModules();
	FakeWorker.all = [];
	runDocumentJob.mockReset().mockResolvedValue('inline');
	vi.stubGlobal('Worker', FakeWorker);
	vi.stubGlobal('navigator', { hardwareConcurrency: 4 });
	const { runInDocumentPool } = await import('./document-pool');
	run = xml => runInDocumentPool('readTranscriptionRows', 'p', xml);
});

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

describe('document pool', () => {
	it('shares a few workers between the jobs in order and stops them when idle', async () => {
		const jobs = [run('a'), run('b'), run('c')];
		const [first, second] = FakeWorker.all;
		expect(FakeWorker.all).toHaveLength(2);
		second.onmessage!({ data: { ok: true, result: 'B' } });
		expect(second.postMessage).toHaveBeenLastCalledWith({
			name: 'readTranscriptionRows',
			args: ['p', 'c'],
		});
		first.onmessage!({ data: { ok: true, result: 'A' } });
		second.onmessage!({ data: { ok: true, result: 'C' } });
		expect(await Promise.all(jobs)).toEqual(['A', 'B', 'C']);

		await vi.advanceTimersByTimeAsync(10_000);
		expect(first.terminate).toHaveBeenCalledOnce();
		expect(second.terminate).toHaveBeenCalledOnce();
		void run('d');
		expect(FakeWorker.all).toHaveLength(3);
	});

	it('starts more workers for an index rebuild', async () => {
		const { runInDocumentPool } = await import('./document-pool');
		for (let i = 0; i < 5; i++) void runInDocumentPool('readIndexDocument', {} as never);
		expect(FakeWorker.all).toHaveLength(4);
	});

	it('passes on the error of a failed job and keeps the worker', async () => {
		const failed = run('a');
		FakeWorker.all[0].onmessage!({ data: { ok: false, error: 'Invalid TEI' } });
		await expect(failed).rejects.toThrow('Invalid TEI');
		void run('b');
		expect(FakeWorker.all).toHaveLength(1);
	});

	it('runs the job in this thread when a worker cannot load', async () => {
		const job = run('a');
		FakeWorker.all[0].onerror!({ preventDefault: vi.fn() });
		expect(await job).toBe('inline');
		expect(FakeWorker.all[0].terminate).toHaveBeenCalledOnce();
	});

	it('runs the job in this thread where there are no workers', async () => {
		vi.stubGlobal('Worker', undefined);
		expect(await run('a')).toBe('inline');
		expect(runDocumentJob).toHaveBeenCalledWith({
			name: 'readTranscriptionRows',
			args: ['p', 'a'],
		});
	});
});
