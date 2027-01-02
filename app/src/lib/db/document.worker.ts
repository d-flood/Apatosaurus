import { runDocumentJob, type DocumentJob, type DocumentJobResponse } from './document-jobs';

self.onmessage = async ({ data }: MessageEvent<DocumentJob>) => {
	let response: DocumentJobResponse;
	try {
		response = { ok: true, result: await runDocumentJob(data) };
	} catch (error) {
		response = { ok: false, error: error instanceof Error ? error.message : String(error) };
	}
	postMessage(response);
};
