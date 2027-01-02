import type { Insertable, Selectable, Transaction } from 'kysely';

import { serializeNewTranscriptionTei, splitTranscriptionTeiIiif } from '$lib/storage/formats';
import { documentCanonicalPath, documentVersionPath } from '$lib/storage/document-files';
import type { JsonValue } from '$lib/storage/envelope';
import type { StoreOperationOptions } from '$lib/storage/opfs-store';
import {
	coerceTranscriptionDocument,
	EMPTY_TRANSCRIPTION_DOC,
	TRANSCRIPTION_FORMAT,
} from '$lib/transcription/content';

import type {
	Database,
	ProjectTranscriptions,
	TranscriptionCheckpoints,
	Transcriptions,
} from '../types.generated';
import {
	assertNoDocumentFileProblem,
	upsertDocumentFingerprint,
	writeTeiFile,
	type TeiFileWrite,
} from './document-fingerprints';
import { createId, requireId } from './id';
import { transcriptionIndexRowsFromPrimary } from './index-documents';
import {
	insertTranscriptionContentRows,
	transcriptionContentRows,
	type CreateTranscriptionInput,
	type TranscriptionContentRows,
} from './transcriptions';

type TeiFile = Omit<TeiFileWrite, 'projectSlug'>;

export interface PreparedTranscription {
	transcription: Selectable<Transcriptions>;
	projectTranscription: Selectable<ProjectTranscriptions>;
	checkpoint: Insertable<TranscriptionCheckpoints>;
	content: TranscriptionContentRows;
	version: TeiFile;
	current: TeiFile;
}

/**
 * Computes the files and index rows of a new transcription without a database. Returns null for a
 * TEI file that carries IIIF data, whose row ids the database assigns.
 */
export async function prepareNewTranscription(
	input: CreateTranscriptionInput & { projectId: string }
): Promise<PreparedTranscription | null> {
	const document = coerceTranscriptionDocument(
		input.document
			? JSON.stringify(input.document)
			: input.contentJson || EMPTY_TRANSCRIPTION_DOC
	);
	if (!document) throw new Error('Transcription content is missing or invalid');
	if (splitTranscriptionTeiIiif(document).iiif.iiif_manifest_sources.length > 0) return null;

	const createdAt = input.createdAt ?? new Date().toISOString();
	const updatedAt = input.updatedAt ?? createdAt;
	const transcriptionId = input.id ?? createId();
	const projectTranscriptionId = input.projectTranscriptionId ?? createId();
	const checkpointId = createId();
	const label = 'Version 1';
	const { version, current } = await serializeNewTranscriptionTei(
		{
			project_transcription_id: projectTranscriptionId,
			id: transcriptionId,
			canonical_transcription_id: input.canonicalTranscriptionId ?? null,
			based_on_checkpoint: null,
			draft: { saved_at: updatedAt, author_name: null },
			origin: {
				source_type: '',
				source_project_id: null,
				source_transcription_id: null,
				source_revision_id: null,
				source_content_hash: null,
			},
			title: input.title.trim(),
			siglum: input.siglum.trim(),
			description: input.description?.trim() || '',
			content_json: document as unknown as JsonValue,
			content_format: input.format ?? TRANSCRIPTION_FORMAT,
			created_at: createdAt,
			updated_at: updatedAt,
			owner: input.owner ?? null,
			is_public: input.isPublic ?? false,
			tags: input.tags ?? [],
			transcriber: input.transcriber.trim(),
			repository: input.repository.trim(),
			settlement: input.settlement.trim(),
			language: input.language.trim(),
			iiif_manifest_sources: [],
			page_canvas_links: [],
			canvas_annotations: [],
		},
		{
			id: checkpointId,
			label,
			note: null,
			author_name: '',
			created_at: createdAt,
			parent_id: null,
		}
	);
	const { record, ...currentFile } = current;
	const { transcription, contentJson } = transcriptionIndexRowsFromPrimary(
		input.projectId,
		record
	);
	return {
		transcription: { ...transcription, current_content_hash: current.contentHash },
		projectTranscription: {
			id: projectTranscriptionId,
			project_id: input.projectId,
			transcription_id: transcriptionId,
			canonical_transcription_id: input.canonicalTranscriptionId ?? null,
			added_at: createdAt,
		},
		checkpoint: {
			id: checkpointId,
			transcription_id: transcriptionId,
			parent_checkpoint_id: null,
			format: transcription.format,
			content_hash: current.contentHash,
			is_committed: 1,
			label,
			commit_message: null,
			author_name: '',
			created_at: createdAt,
		},
		content: await transcriptionContentRows(transcriptionId, contentJson),
		version: {
			path: documentVersionPath('transcription', projectTranscriptionId, checkpointId),
			entityType: 'version',
			entityId: checkpointId,
			...version,
		},
		current: {
			path: documentCanonicalPath('transcription', projectTranscriptionId),
			entityType: 'transcription',
			entityId: projectTranscriptionId,
			...currentFile,
		},
	};
}

export async function insertPreparedTranscription(
	trx: Transaction<Database>,
	prepared: PreparedTranscription,
	storeOptions: StoreOperationOptions
): Promise<string> {
	const { transcription, projectTranscription, checkpoint, content } = prepared;
	const project = await trx
		.selectFrom('projects')
		.select('storage_slug')
		.where('id', '=', transcription.project_id)
		.executeTakeFirst();
	if (!project) throw new Error(`Project ${transcription.project_id} was not found.`);
	const projectSlug = requireId(project.storage_slug, 'project storage slug');
	await assertNoDocumentFileProblem(trx, prepared.current.path);
	await trx.insertInto('transcriptions').values(transcription).execute();
	await trx.insertInto('project_transcriptions').values(projectTranscription).execute();
	await insertTranscriptionContentRows(trx, content);
	await trx.insertInto('transcription_checkpoints').values(checkpoint).execute();
	const version = await writeTeiFile({ projectSlug, ...prepared.version }, storeOptions);
	const current = await writeTeiFile({ projectSlug, ...prepared.current }, storeOptions);
	await upsertDocumentFingerprint(trx, version);
	await upsertDocumentFingerprint(trx, { ...current, rows_verified: 0 });
	await trx
		.updateTable('projects')
		.set({ updated_at: new Date().toISOString() })
		.where('id', '=', transcription.project_id)
		.execute();
	return requireId(transcription.id, 'transcription');
}
