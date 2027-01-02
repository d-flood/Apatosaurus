import { hashContent } from '$lib/storage/content-hash';
import { parseTranscriptionTei } from '$lib/storage/formats';
import {
	readIndexDocument,
	transcriptionIndexRowsFromPrimary,
} from './repositories/index-documents';
import { prepareNewTranscription } from './repositories/new-transcription';

/** Work on one document that needs no database, so it can run in any worker. */
export const documentJobs = {
	prepareNewTranscription,
	async readTranscriptionRows(projectId: string, xml: string) {
		const rows = transcriptionIndexRowsFromPrimary(projectId, parseTranscriptionTei(xml));
		return { rows, contentHash: await hashContent(rows.contentJson) };
	},
	readIndexDocument: (request: Parameters<typeof readIndexDocument>[0]) =>
		readIndexDocument(request),
};

type Jobs = typeof documentJobs;
export type DocumentJob = {
	[K in keyof Jobs]: { name: K; args: Parameters<Jobs[K]> };
}[keyof Jobs];
export type DocumentJobResult<K extends keyof Jobs> = Awaited<ReturnType<Jobs[K]>>;
export type DocumentJobResponse = { ok: true; result: unknown } | { ok: false; error: string };

export function runDocumentJob({ name, args }: DocumentJob): Promise<unknown> {
	return (documentJobs[name] as (...args: unknown[]) => Promise<unknown>)(...args);
}
