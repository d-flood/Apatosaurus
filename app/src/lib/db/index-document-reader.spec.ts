import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { MemoryStoreBackend } from '$lib/storage/memory-store-backend.spec-support';
import { runInDocumentPool } from './document-pool';
import { readIndexDocuments } from './index-document-reader';
import {
	readIndexDocument,
	type IndexDocument,
	type IndexDocumentRequest,
} from './repositories/index-documents';

vi.mock('./document-pool', () => ({ runInDocumentPool: vi.fn() }));
vi.mock('./repositories/index-documents', () => ({ readIndexDocument: vi.fn() }));

const requests = Array.from(
	{ length: 6 },
	(_, index) => ({ id: index }) as unknown as IndexDocumentRequest
);
const read = (request: IndexDocumentRequest, by: string) =>
	({ request, by }) as unknown as IndexDocument;

beforeEach(() => {
	vi.stubGlobal('Worker', class {});
	vi.mocked(runInDocumentPool)
		.mockReset()
		.mockImplementation(async (...[, request]) => {
			const index = requests.indexOf(request as IndexDocumentRequest);
			await new Promise(resolve => setTimeout(resolve, requests.length - index));
			return read(requests[index], 'worker') as never;
		});
	vi.mocked(readIndexDocument).mockImplementation(async request => read(request, 'here'));
});

afterEach(() => {
	vi.unstubAllGlobals();
});

it('returns documents in request order from workers that finish out of order', async () => {
	const onRead = vi.fn();

	const documents = await readIndexDocuments(requests, onRead);

	expect(documents).toEqual(requests.map(request => read(request, 'worker')));
	expect(onRead).toHaveBeenCalledTimes(requests.length);
});

it('reads a document itself when a worker cannot', async () => {
	vi.mocked(runInDocumentPool).mockRejectedValueOnce(new Error('No access'));

	const documents = await readIndexDocuments(requests, () => {});

	expect(documents).toEqual(
		requests.map((request, index) => read(request, index === 0 ? 'here' : 'worker'))
	);
});

it('rejects with the error of its own read', async () => {
	vi.mocked(runInDocumentPool).mockRejectedValue(new Error('No access'));
	vi.mocked(readIndexDocument).mockRejectedValue(new Error('Storage is unavailable.'));

	await expect(readIndexDocuments(requests, () => {})).rejects.toThrow('Storage is unavailable.');
});

it('uses no worker for a store that workers cannot open', async () => {
	const documents = await readIndexDocuments(requests, () => {}, {
		backend: new MemoryStoreBackend(),
	});

	expect(documents).toEqual(requests.map(request => read(request, 'here')));
	expect(runInDocumentPool).not.toHaveBeenCalled();
});
