import type { StoreOperationOptions } from '$lib/storage/opfs-store';
import { runInDocumentPool } from './document-pool';
import {
	readIndexDocument,
	type IndexDocument,
	type IndexDocumentRequest,
} from './repositories/index-documents';

/** Reads documents in parallel; resolves to one document per request, in request order. */
export async function readIndexDocuments(
	requests: IndexDocumentRequest[],
	onRead: (document: IndexDocument) => void,
	storeOptions: StoreOperationOptions = {}
): Promise<IndexDocument[]> {
	const readHere = (request: IndexDocumentRequest) => readIndexDocument(request, storeOptions);
	const read = async (
		request: IndexDocumentRequest,
		reader: (request: IndexDocumentRequest) => Promise<IndexDocument>
	) => {
		const document = await reader(request);
		onRead(document);
		return document;
	};
	// Only the default store can be opened from another worker.
	if (storeOptions.backend || typeof Worker === 'undefined' || requests.length < 2) {
		const documents: IndexDocument[] = [];
		for (const request of requests) documents.push(await read(request, readHere));
		return documents;
	}
	return Promise.all(
		requests.map(request =>
			read(request, () =>
				// A read in this thread reports the error itself.
				runInDocumentPool('readIndexDocument', request).catch(() => readHere(request))
			)
		)
	);
}
