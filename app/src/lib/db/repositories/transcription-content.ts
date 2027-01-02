import { hashContent } from '$lib/storage/content-hash';
import { decompressVerseSliceChunk, documentJsonFromChunks } from '$lib/transcription/verse-slices';
import type { DbExecutor } from '../worker-kysely';

export interface IndexedTranscriptionContent {
	contentJson: string;
	contentHash: string;
}

export async function loadIndexedTranscriptionContent(
	db: DbExecutor,
	transcriptionId: string
): Promise<IndexedTranscriptionContent> {
	const state = await db
		.selectFrom('transcription_verse_index_state')
		.select(['document_shell_json', 'indexed_content_hash'])
		.where('transcription_id', '=', transcriptionId)
		.executeTakeFirst();
	if (!state) throw new Error(`Transcription ${transcriptionId} has no indexed content.`);
	const chunks = await db
		.selectFrom('transcription_slice_chunks')
		.select('chunk_deflated')
		.where('transcription_id', '=', transcriptionId)
		.orderBy('chunk_index')
		.execute();
	const contentJson = documentJsonFromChunks(
		state.document_shell_json,
		chunks.map(chunk => decompressVerseSliceChunk(chunk.chunk_deflated))
	);
	const contentHash = await hashContent(contentJson);
	if (contentHash !== state.indexed_content_hash)
		throw new Error(`Indexed content of transcription ${transcriptionId} is damaged.`);
	return { contentJson, contentHash };
}
