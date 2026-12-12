import type { Kysely, Transaction } from 'kysely';

import {
	CBGM_ANALYSIS_ENTITY_TYPE,
	TOMBSTONE_CURRENT_VERSION,
	TOMBSTONE_FORMAT,
	readCanonicalDocument,
	type TombstonePayload,
} from '$lib/storage/formats';
import {
	cbgmAnalysisFiles,
	cbgmAnalysisRelativeFiles,
	joinStorePath,
	projectFolder,
	tombstoneFile,
} from '$lib/storage/layout';
import { documentCanonicalPath, documentDeletionPaths } from '$lib/storage/document-files';
import {
	deleteDirectory,
	deleteFile,
	readTextFile,
	writeTextFileAtomic,
	type StoreOperationOptions,
} from '$lib/storage/opfs-store';
import { sealDocument, serializeSealedDocument } from '$lib/storage/envelope';

import type { Database } from '../types.generated';
import { createId } from './id';
import { writeProjectManifestFile } from './project-files';
import { withProjectWriteLock } from './project-locks';
import type { PersistenceWarning } from './revisions';

type EntityType = 'project-transcription' | 'collation' | typeof CBGM_ANALYSIS_ENTITY_TYPE;
type DbTransaction = Transaction<Database>;

export interface DeleteEntityWithFilesInput {
	deletedAt?: string;
	deletedBy?: string;
	tombstoneId?: string;
}

interface EntityDeletionContext {
	entityType: EntityType;
	entityId: string;
	indexEntityId: string;
	projectId: string;
	currentRevisionId: string;
	cloudPath: string;
	filePaths: string[];
	tombstonePath: string;
}

export async function deleteTranscriptionWithFiles(
	db: Kysely<Database>,
	transcriptionId: string,
	input: DeleteEntityWithFilesInput = {},
	storeOptions: StoreOperationOptions = {}
): Promise<PersistenceWarning[]> {
	const lockContext = await loadTranscriptionDeletionContext(db, transcriptionId);
	return withProjectWriteLock(lockContext.projectId, async () =>
		deleteEntityWithFiles(
			db,
			await loadTranscriptionDeletionContext(db, transcriptionId),
			input,
			storeOptions
		)
	);
}

export async function deleteCollationWithFiles(
	db: Kysely<Database>,
	collationId: string,
	input: DeleteEntityWithFilesInput = {},
	storeOptions: StoreOperationOptions = {}
): Promise<PersistenceWarning[]> {
	const lockContext = await loadCollationDeletionContext(db, collationId);
	return withProjectWriteLock(lockContext.projectId, async () =>
		deleteEntityWithFiles(
			db,
			await loadCollationDeletionContext(db, collationId),
			input,
			storeOptions
		)
	);
}

export async function deleteCbgmAnalysisWithFiles(
	db: Kysely<Database>,
	projectId: string,
	analysisId: string,
	input: DeleteEntityWithFilesInput = {},
	storeOptions: StoreOperationOptions = {}
): Promise<PersistenceWarning[]> {
	return withProjectWriteLock(projectId, async () =>
		deleteEntityWithFiles(
			db,
			await loadCbgmAnalysisDeletionContext(db, projectId, analysisId),
			input,
			storeOptions
		)
	);
}

async function deleteEntityWithFiles(
	db: Kysely<Database>,
	context: EntityDeletionContext,
	input: DeleteEntityWithFilesInput,
	storeOptions: StoreOperationOptions
): Promise<PersistenceWarning[]> {
	const tombstone = await ensureTombstoneFile(context, input, storeOptions);
	await db.transaction().execute(async trx => {
		await upsertTombstoneRow(trx, tombstone);
		await deleteEntityIndexRows(trx, context);
		await trx
			.updateTable('projects')
			.set({ updated_at: tombstone.deleted_at })
			.where('id', '=', context.projectId)
			.execute();
		await writeProjectManifestFile(trx, context.projectId, {}, storeOptions);
	});
	return deleteEntityFilesBestEffort(context, storeOptions);
}

async function loadTranscriptionDeletionContext(
	db: Kysely<Database>,
	transcriptionId: string
): Promise<EntityDeletionContext> {
	const row = await db
		.selectFrom('transcriptions')
		.innerJoin('project_transcriptions', join =>
			join
				.onRef('project_transcriptions.transcription_id', '=', 'transcriptions.id')
				.onRef('project_transcriptions.project_id', '=', 'transcriptions.project_id')
		)
		.innerJoin('projects', 'projects.id', 'transcriptions.project_id')
		.select([
			'project_transcriptions.id as project_transcription_id',
			'transcriptions.project_id as project_id',
			'projects.storage_slug as project_storage_slug',
			'transcriptions.current_revision_id as current_revision_id',
		])
		.where('transcriptions.id', '=', transcriptionId)
		.executeTakeFirst();
	if (!row) throw new Error(`Transcription ${transcriptionId} was not found.`);
	const projectTranscriptionId = requireString(
		row.project_transcription_id,
		'project transcription id'
	);
	const projectStorageSlug = requireString(row.project_storage_slug, 'project storage slug');
	return {
		entityType: 'project-transcription',
		entityId: projectTranscriptionId,
		indexEntityId: transcriptionId,
		projectId: row.project_id,
		currentRevisionId: row.current_revision_id || '',
		cloudPath: documentCanonicalPath('transcription', projectTranscriptionId),
		filePaths: documentDeletionPaths('transcription', projectTranscriptionId).map(path =>
			projectStorePath(projectStorageSlug, path)
		),
		tombstonePath: tombstoneFile(
			projectStorageSlug,
			'project-transcription',
			projectTranscriptionId
		),
	};
}

async function loadCollationDeletionContext(
	db: Kysely<Database>,
	collationId: string
): Promise<EntityDeletionContext> {
	const row = await db
		.selectFrom('collations')
		.innerJoin('projects', 'projects.id', 'collations.project_id')
		.select([
			'collations.project_id as project_id',
			'projects.storage_slug as project_storage_slug',
			'collations.current_revision_id as current_revision_id',
		])
		.where('collations.id', '=', collationId)
		.executeTakeFirst();
	if (!row) throw new Error(`Collation ${collationId} was not found.`);
	const projectStorageSlug = requireString(row.project_storage_slug, 'project storage slug');
	return {
		entityType: 'collation',
		entityId: collationId,
		indexEntityId: collationId,
		projectId: row.project_id,
		currentRevisionId: row.current_revision_id || '',
		cloudPath: documentCanonicalPath('collation', collationId),
		filePaths: documentDeletionPaths('collation', collationId).map(path =>
			projectStorePath(projectStorageSlug, path)
		),
		tombstonePath: tombstoneFile(projectStorageSlug, 'collation', collationId),
	};
}

async function loadCbgmAnalysisDeletionContext(
	db: Kysely<Database>,
	projectId: string,
	analysisId: string
): Promise<EntityDeletionContext> {
	const row = await db
		.selectFrom('cbgm_analyses')
		.innerJoin('projects', 'projects.id', 'cbgm_analyses.project_id')
		.select('projects.storage_slug as project_storage_slug')
		.where('cbgm_analyses.id', '=', analysisId)
		.where('cbgm_analyses.project_id', '=', projectId)
		.executeTakeFirst();
	if (!row) throw new Error(`CBGM analysis ${analysisId} was not found.`);
	const projectStorageSlug = requireString(row.project_storage_slug, 'project storage slug');
	return {
		entityType: CBGM_ANALYSIS_ENTITY_TYPE,
		entityId: analysisId,
		indexEntityId: analysisId,
		projectId,
		currentRevisionId: '',
		cloudPath: cbgmAnalysisRelativeFiles(analysisId).metadata,
		filePaths: Object.values(cbgmAnalysisFiles(projectStorageSlug, analysisId)),
		tombstonePath: tombstoneFile(projectStorageSlug, CBGM_ANALYSIS_ENTITY_TYPE, analysisId),
	};
}

async function ensureTombstoneFile(
	context: EntityDeletionContext,
	input: DeleteEntityWithFilesInput,
	storeOptions: StoreOperationOptions
): Promise<TombstonePayload> {
	try {
		const raw = await readTextFile(context.tombstonePath, storeOptions);
		const result = await readCanonicalDocument<TombstonePayload>(TOMBSTONE_FORMAT, raw);
		if (result.ok && tombstoneMatchesContext(result.payload, context)) return result.payload;
		throw new Error(`Refusing to overwrite existing tombstone file ${context.tombstonePath}.`);
	} catch (error) {
		if (!isMissingFileError(error)) throw error;
	}

	const payload: TombstonePayload = {
		id: input.tombstoneId ?? createId(),
		project_id: context.projectId,
		entity_type: context.entityType,
		entity_id: context.entityId,
		cloud_path: context.cloudPath,
		deletion_revision_id: context.currentRevisionId,
		deleted_by: input.deletedBy ?? '',
		deleted_at: input.deletedAt ?? new Date().toISOString(),
	};
	await writeSealedJsonFile(context.tombstonePath, payload, storeOptions);
	return payload;
}

async function writeSealedJsonFile(
	path: string,
	payload: TombstonePayload,
	storeOptions: StoreOperationOptions
): Promise<void> {
	const document = await sealDocument(TOMBSTONE_FORMAT, TOMBSTONE_CURRENT_VERSION, payload);
	await writeTextFileAtomic(path, serializeSealedDocument(document), storeOptions);
}

function tombstoneMatchesContext(
	payload: TombstonePayload,
	context: EntityDeletionContext
): boolean {
	return (
		payload.project_id === context.projectId &&
		payload.entity_type === context.entityType &&
		payload.entity_id === context.entityId &&
		payload.cloud_path === context.cloudPath
	);
}

async function upsertTombstoneRow(trx: DbTransaction, tombstone: TombstonePayload): Promise<void> {
	await trx
		.insertInto('sync_tombstones')
		.values({
			id: tombstone.id,
			project_id: tombstone.project_id,
			entity_type: tombstone.entity_type,
			entity_id: tombstone.entity_id,
			cloud_path: tombstone.cloud_path,
			deletion_revision_id: tombstone.deletion_revision_id,
			deleted_by: tombstone.deleted_by,
			deleted_at: tombstone.deleted_at,
		})
		.onConflict(oc =>
			oc.columns(['project_id', 'entity_type', 'entity_id']).doUpdateSet({
				id: tombstone.id,
				cloud_path: tombstone.cloud_path,
				deletion_revision_id: tombstone.deletion_revision_id,
				deleted_by: tombstone.deleted_by,
				deleted_at: tombstone.deleted_at,
			})
		)
		.execute();
}

export async function applySyncedTombstones(
	db: Kysely<Database>,
	projectId: string,
	tombstones: TombstonePayload[],
	storeOptions: StoreOperationOptions
): Promise<void> {
	await db.transaction().execute(async trx => {
		for (const tombstone of tombstones) {
			const entityType = tombstone.entity_type;
			const entityId = tombstone.entity_id;
			await upsertTombstoneRow(trx, tombstone);
			if (entityType === 'project-transcription') {
				const row = await trx
					.selectFrom('project_transcriptions')
					.select('transcription_id')
					.where('project_id', '=', projectId)
					.where('id', '=', entityId)
					.executeTakeFirst();
				if (row)
					await deleteEntityIndexRows(trx, {
						entityType,
						entityId,
						indexEntityId: row.transcription_id,
					});
			} else if (entityType === 'collation' || entityType === CBGM_ANALYSIS_ENTITY_TYPE) {
				const table = entityType === 'collation' ? 'collations' : 'cbgm_analyses';
				const row = await trx
					.selectFrom(table)
					.select('id')
					.where('project_id', '=', projectId)
					.where('id', '=', entityId)
					.executeTakeFirst();
				if (row)
					await deleteEntityIndexRows(trx, {
						entityType,
						entityId,
						indexEntityId: entityId,
					});
			}
		}
		await writeProjectManifestFile(trx, projectId, {}, storeOptions);
	});
}

async function deleteEntityIndexRows(
	trx: DbTransaction,
	context: Pick<EntityDeletionContext, 'entityType' | 'entityId' | 'indexEntityId'>
): Promise<void> {
	if (context.entityType === 'project-transcription') {
		await trx
			.deleteFrom('document_file_fingerprints')
			.where(eb =>
				eb.or([
					eb.and([
						eb('entity_type', '=', 'transcription'),
						eb('entity_id', '=', context.entityId),
					]),
					eb.and([
						eb('entity_type', '=', 'version'),
						eb(
							'entity_id',
							'in',
							eb
								.selectFrom('transcription_checkpoints')
								.select('id')
								.where('transcription_id', '=', context.indexEntityId)
						),
					]),
				])
			)
			.execute();
		await trx
			.deleteFrom('document_file_problems')
			.where(eb =>
				eb.or([
					eb('path', '=', documentCanonicalPath('transcription', context.entityId)),
					eb('path', 'like', `history/transcriptions/${context.entityId}/%`),
				])
			)
			.execute();
		const result = await trx
			.deleteFrom('transcriptions')
			.where('id', '=', context.indexEntityId)
			.executeTakeFirst();
		if (Number(result.numDeletedRows) === 0)
			throw new Error(`Transcription ${context.indexEntityId} was not found.`);
		return;
	}
	if (context.entityType === CBGM_ANALYSIS_ENTITY_TYPE) {
		await trx.deleteFrom('cbgm_analyses').where('id', '=', context.indexEntityId).execute();
		return;
	}
	await trx
		.deleteFrom('document_file_fingerprints')
		.where(eb =>
			eb.or([
				eb.and([
					eb('entity_type', '=', 'collation'),
					eb('entity_id', '=', context.entityId),
				]),
				eb('path', 'like', `history/collations/${context.entityId}/%`),
			])
		)
		.execute();
	await trx
		.deleteFrom('document_file_problems')
		.where(eb =>
			eb.or([
				eb('path', '=', documentCanonicalPath('collation', context.entityId)),
				eb('path', 'like', `history/collations/${context.entityId}/%`),
			])
		)
		.execute();
	const result = await trx
		.deleteFrom('collations')
		.where('id', '=', context.indexEntityId)
		.executeTakeFirst();
	if (Number(result.numDeletedRows) === 0)
		throw new Error(`Collation ${context.indexEntityId} was not found.`);
}

async function deleteEntityFilesBestEffort(
	context: EntityDeletionContext,
	storeOptions: StoreOperationOptions
): Promise<PersistenceWarning[]> {
	const warnings: PersistenceWarning[] = [];
	for (const path of context.filePaths) {
		try {
			if (path.endsWith('/'))
				await deleteDirectory(path, { ...storeOptions, recursive: true });
			else await deleteFile(path, storeOptions);
		} catch (error) {
			if (isMissingFileError(error)) continue;
			const message = errorMessage(error);
			console.warn('[document-store] Could not remove deleted entity primary file.', {
				entityType: context.entityType,
				entityId: context.entityId,
				path,
				error: message,
			});
			warnings.push({
				code: 'primary_cleanup_failed',
				entityType:
					context.entityType === 'project-transcription'
						? 'transcription'
						: context.entityType,
				entityId: context.entityId,
				message: `Deletion was recorded, but the old primary file could not be removed: ${message}`,
				recoverable: true,
			});
		}
	}
	return warnings;
}

function projectStorePath(projectStorageSlug: string, relativePath: string): string {
	const path = joinStorePath(projectFolder(projectStorageSlug), relativePath);
	return relativePath.endsWith('/') ? `${path}/` : path;
}

function requireString(value: string | null, label: string): string {
	if (!value) throw new Error(`Missing ${label}.`);
	return value;
}

function isMissingFileError(error: unknown): boolean {
	if (typeof DOMException !== 'undefined' && error instanceof DOMException) {
		return error.name === 'NotFoundError';
	}
	return /not found/i.test(errorMessage(error));
}

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}
