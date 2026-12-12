import type { Kysely } from 'kysely';
import {
	createProjectTranscriptionConflictCopy,
	createCollationConflictCopy,
} from '$lib/backup/conflicts';
import type { StoreOperationOptions } from '$lib/storage/opfs-store';
import type { Database } from './types.generated';
import { getCollationContentHash } from './repositories/document-fingerprints';
import { withProjectWriteLock } from './repositories/project-locks';
import { saveWorkingTranscriptionContent } from './repositories/transcription-files';
import {
	loadCollationWithWorkingFile,
	saveWorkingCollationArtifact,
} from './repositories/collation-files';
import type { UpdateTranscriptionContentInput } from './repositories/transcriptions';
import type { SaveCollationArtifactInput } from './repositories/collations';

export async function saveEditorTranscription(
	db: Kysely<Database>,
	input: UpdateTranscriptionContentInput,
	options: StoreOperationOptions = {}
) {
	const link = await db
		.selectFrom('project_transcriptions')
		.select(['project_id', 'id'])
		.where('transcription_id', '=', input.id)
		.executeTakeFirstOrThrow();
	const projectId = link.project_id;
	return withProjectWriteLock(
		projectId,
		async () => {
			const storeOptions = { ...options, projectLockId: projectId };
			const hash = async (id: string) =>
				(
					await db
						.selectFrom('transcription_verse_index_state')
						.select('indexed_content_hash')
						.where('transcription_id', '=', id)
						.executeTakeFirst()
				)?.indexed_content_hash;
			if (input.expectedHash !== undefined && input.expectedHash !== (await hash(input.id))) {
				const copy = await createProjectTranscriptionConflictCopy(
					db,
					{ projectTranscriptionId: link.id!, edits: input, now: input.updatedAt },
					storeOptions
				);
				return {
					verseSetChanged: copy.verseSetChanged,
					projectId,
					savedId: copy.transcriptionId,
					workingHash: await hash(copy.transcriptionId),
				};
			}
			const result = await saveWorkingTranscriptionContent(db, input, storeOptions);
			return { ...result, projectId, savedId: input.id, workingHash: await hash(input.id) };
		},
		options
	);
}

export async function loadEditorCollation(
	db: Kysely<Database>,
	id: string,
	options: StoreOperationOptions = {}
) {
	return db.transaction().execute(async trx => {
		const loaded = await loadCollationWithWorkingFile(trx, id, options);
		if (loaded) loaded.workingHash = (await getCollationContentHash(trx, id)) ?? undefined;
		return loaded;
	});
}

export async function saveEditorCollation(
	db: Kysely<Database>,
	input: SaveCollationArtifactInput,
	options: StoreOperationOptions = {}
) {
	const { project_id: projectId } = await db
		.selectFrom('collations')
		.select('project_id')
		.where('id', '=', input.collationId)
		.executeTakeFirstOrThrow();
	return withProjectWriteLock(
		projectId,
		async () => {
			const storeOptions = { ...options, projectLockId: projectId };
			if (
				input.expectedHash !== undefined &&
				input.expectedHash !== (await getCollationContentHash(db, input.collationId))
			) {
				const copy = await createCollationConflictCopy(
					db,
					{ collationId: input.collationId, edits: input, now: input.now },
					storeOptions
				);
				return {
					artifactId: copy.artifactId,
					projectId,
					savedId: copy.collationId,
					workingHash: copy.currentContentHash,
				};
			}
			const artifactId = await saveWorkingCollationArtifact(db, input, storeOptions);
			return {
				artifactId,
				projectId,
				savedId: input.collationId,
				workingHash: (await getCollationContentHash(db, input.collationId)) ?? undefined,
			};
		},
		options
	);
}
