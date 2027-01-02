import type { DbApiContext } from './api';
import { verifyTranscriptionIndexRows } from './repositories/transcription-files';
import { runInDocumentPool } from './document-pool';

export const SAVE_QUIET_MS = 10_000;

const timers = new Map<string, ReturnType<typeof setTimeout>>();
const queued = new Map<string, DbApiContext>();
let draining = false;

/** Checks the transcription once `SAVE_QUIET_MS` passes without another save of it. */
export function checkTranscriptionRowsLater(context: DbApiContext, transcriptionId: string): void {
	queued.delete(transcriptionId);
	clearTimeout(timers.get(transcriptionId));
	timers.set(
		transcriptionId,
		setTimeout(() => checkTranscriptionRows(context, [transcriptionId]), SAVE_QUIET_MS)
	);
}

export function checkTranscriptionRows(context: DbApiContext, transcriptionIds: string[]): void {
	for (const id of transcriptionIds) {
		clearTimeout(timers.get(id));
		timers.delete(id);
		queued.set(id, context);
	}
	if (!draining) drain();
}

// Queues one background section at a time, so a backlog never ages ahead of user requests at once.
function drain(): void {
	const entry = queued.entries().next().value;
	draining = !!entry;
	if (!entry) return;
	const [transcriptionId, context] = entry;
	queued.delete(transcriptionId);
	verifyTranscriptionIndexRows(
		context.db,
		transcriptionId,
		{},
		run => context.defer('verifyTranscriptionRows', run),
		(projectId, xml) => runInDocumentPool('readTranscriptionRows', projectId, xml)
	)
		.then(result => {
			if (result.status !== 'corrected') return;
			context.scope?.({ projectId: result.projectId, entityId: transcriptionId });
			context.invalidate('transcriptions', 'iiif');
			context.warn(result.warnings);
		})
		.catch(error =>
			console.warn('[local-db] transcription read-back check failed', {
				transcriptionId,
				error: error instanceof Error ? error.message : String(error),
			})
		)
		.finally(drain);
}
