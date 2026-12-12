import type { Kysely, Transaction } from 'kysely';
import type { Database } from '../types.generated';
import { withProjectWriteLock } from './project-locks';
import {
	PROJECT_MANIFEST_FORMAT,
	projectManifestSchemaVersion,
	readCanonicalDocument,
	type ProjectManifestCollationHead,
	type ProjectManifestForkProvenance,
	type ProjectManifestPayload,
	type ProjectManifestRevisionHead,
	type ProjectManifestTombstoneHead,
	type ProjectManifestTranscriptionHead,
} from '$lib/storage/formats';
import { projectManifestFile, tombstoneRelativeFile } from '$lib/storage/layout';
import { documentCanonicalPath } from '$lib/storage/document-files';
import {
	deleteFile,
	moveFile,
	isMissingStoreEntryError,
	readTextFile,
	writeTextFileAtomic,
	type StoreOperationOptions,
} from '$lib/storage/opfs-store';
import { sealDocument, serializeSealedDocument, type JsonValue } from '$lib/storage/envelope';
import { hashCanonicalPayload } from '$lib/storage/canonical-json';
import { requireId } from './id';
import type { DbExecutor } from '../worker-kysely';

export interface ProjectManifestHeadOverrides {
	transcriptions?: Record<string, ProjectManifestRevisionHead | null>;
	collations?: Record<string, ProjectManifestRevisionHead | null>;
	forkedFrom?: ProjectManifestForkProvenance | null;
}

export interface ProjectManifestProjectRecord {
	id: string;
	storageSlug: string;
	name: string;
	description: string;
	charter: string;
	collationSettings: unknown;
	createdAt: string;
	updatedAt: string;
}

export async function writeProjectManifestFile(
	db: DbExecutor,
	projectId: string,
	overrides: ProjectManifestHeadOverrides = {},
	storeOptions: StoreOperationOptions = {},
	projectOverride?: ProjectManifestProjectRecord
): Promise<ProjectManifestPayload> {
	const project = projectOverride ?? (await loadProjectManifestRecord(db, projectId));
	if (!project) throw new Error(`Project ${projectId} was not found.`);

	const [transcriptions, collations, tombstones, existing] = await Promise.all([
		listProjectManifestTranscriptionHeads(db, projectId, overrides.transcriptions ?? {}),
		listProjectManifestCollationHeads(db, projectId, overrides.collations ?? {}),
		listProjectManifestTombstoneHeads(db, projectId),
		readExistingManifest(project.storageSlug, storeOptions),
	]);
	const forkedFrom =
		'forkedFrom' in overrides
			? (overrides.forkedFrom ?? null)
			: (existing?.forked_from ?? null);
	return writeProjectManifestFromRows(
		project,
		withUnindexedHeads(
			transcriptions,
			existing?.transcriptions ?? [],
			head => head.project_transcription_id,
			tombstones,
			'project-transcription'
		),
		withUnindexedHeads(
			collations,
			existing?.collations ?? [],
			head => head.collation_id,
			tombstones,
			'collation'
		),
		tombstones,
		forkedFrom,
		storeOptions
	);
}

// A failed parse can leave a live document out of the index.
function withUnindexedHeads<THead>(
	indexed: THead[],
	existing: THead[],
	idOf: (head: THead) => string,
	tombstones: ProjectManifestTombstoneHead[],
	type: 'project-transcription' | 'collation'
): THead[] {
	const ids = new Set(indexed.map(idOf));
	for (const entry of tombstones) if (entry.entity_type === type) ids.add(entry.entity_id);
	const missing = existing.filter(head => !ids.has(idOf(head)));
	return missing.length
		? [...indexed, ...missing].sort((left, right) =>
				idOf(left) < idOf(right) ? -1 : idOf(left) > idOf(right) ? 1 : 0
			)
		: indexed;
}

export function withNewProjectDocuments<T>(
	db: Kysely<Database>,
	projects: string[],
	storeOptions: StoreOperationOptions,
	write: (trx: Transaction<Database>, options: StoreOperationOptions) => Promise<T>,
	overrides: ProjectManifestHeadOverrides = {}
): Promise<T> {
	const projectIds = [...new Set(projects)].sort();
	const run = async (index: number): Promise<T> => {
		const id = projectIds[index];
		if (id) return withProjectWriteLock(id, () => run(index + 1), storeOptions);
		return db.transaction().execute(async trx => {
			const stagedTei = new Map<string, string>();
			const moved: string[] = [];
			const published = new Map<string, string>();
			try {
				const result = await write(trx, {
					...storeOptions,
					stagedTei,
					projectLockId: projectIds[0],
				});
				for (const [target, source] of stagedTei) {
					await moveFile(source, target, storeOptions);
					moved.push(target);
					stagedTei.delete(target);
				}
				for (const projectId of projectIds) {
					let prior;
					if (projectIds.length > 1) {
						const project = await loadProjectManifestRecord(trx, projectId);
						if (!project) throw new Error(`Project ${projectId} was not found.`);
						const path = projectManifestFile(project.storageSlug);
						prior = { path, text: await readTextFile(path, storeOptions) };
					}
					await writeProjectManifestFile(trx, projectId, overrides, storeOptions);
					if (prior) published.set(prior.path, prior.text);
				}
				return result;
			} catch (error) {
				for (const [path, text] of published)
					await writeTextFileAtomic(path, text, storeOptions);
				await Promise.allSettled(
					[...moved, ...stagedTei.values()].map(path => deleteFile(path, storeOptions))
				);
				throw error;
			}
		});
	};
	return run(0);
}

async function readExistingManifest(
	storageSlug: string,
	storeOptions: StoreOperationOptions
): Promise<ProjectManifestPayload | null> {
	try {
		const read = await readCanonicalDocument<ProjectManifestPayload>(
			PROJECT_MANIFEST_FORMAT,
			await readTextFile(projectManifestFile(storageSlug), storeOptions)
		);
		if (!read.ok) throw new Error(`Invalid project manifest for ${storageSlug}.`);
		return read.payload;
	} catch (error) {
		if (isMissingStoreEntryError(error)) return null;
		throw error;
	}
}

async function loadProjectManifestRecord(
	db: DbExecutor,
	projectId: string
): Promise<ProjectManifestProjectRecord | null> {
	const row = await db
		.selectFrom('projects')
		.selectAll()
		.where('id', '=', projectId)
		.executeTakeFirst();
	return row
		? {
				id: requireId(row.id, 'project'),
				storageSlug: requireId(row.storage_slug, 'project storage slug'),
				name: row.name,
				description: row.description,
				charter: row.charter,
				collationSettings: JSON.parse(row.collation_settings),
				createdAt: row.created_at,
				updatedAt: row.updated_at,
			}
		: null;
}

export async function writeEmptyProjectManifestFile(
	project: ProjectManifestProjectRecord,
	storeOptions: StoreOperationOptions = {},
	forkedFrom: ProjectManifestForkProvenance | null = null
): Promise<ProjectManifestPayload> {
	return writeProjectManifestFromRows(project, [], [], [], forkedFrom, storeOptions);
}

async function writeProjectManifestFromRows(
	project: ProjectManifestProjectRecord,
	transcriptions: ProjectManifestTranscriptionHead[],
	collations: ProjectManifestCollationHead[],
	tombstones: ProjectManifestTombstoneHead[],
	forkedFrom: ProjectManifestForkProvenance | null,
	storeOptions: StoreOperationOptions
): Promise<ProjectManifestPayload> {
	return writeProjectManifestPayloadFile(
		project.storageSlug,
		{
			id: project.id,
			name: project.name,
			description: project.description,
			charter: project.charter,
			collation_settings: project.collationSettings as JsonValue,
			forked_from: forkedFrom,
			manifest_content_hash: '',
			transcriptions,
			collations,
			tombstones,
			created_at: project.createdAt,
			updated_at: project.updatedAt,
		},
		storeOptions
	);
}

export async function writeProjectManifestPayloadFile(
	projectSlug: string,
	payload: ProjectManifestPayload,
	storeOptions: StoreOperationOptions = {}
): Promise<ProjectManifestPayload> {
	const manifestContentHash = await hashCanonicalPayload({
		project_id: payload.id,
		transcriptions: payload.transcriptions,
		collations: payload.collations,
		tombstones: payload.tombstones,
	});
	const updatedPayload: ProjectManifestPayload = {
		...payload,
		manifest_content_hash: manifestContentHash,
	};
	const document = await sealDocument(
		PROJECT_MANIFEST_FORMAT,
		projectManifestSchemaVersion(updatedPayload),
		updatedPayload
	);
	await writeTextFileAtomic(
		projectManifestFile(projectSlug),
		serializeSealedDocument(document),
		storeOptions
	);
	return updatedPayload;
}

async function listProjectManifestTranscriptionHeads(
	db: DbExecutor,
	projectId: string,
	overrides: Record<string, ProjectManifestRevisionHead | null>
): Promise<ProjectManifestTranscriptionHead[]> {
	const rows = await db
		.selectFrom('project_transcriptions')
		.innerJoin('transcriptions', 'transcriptions.id', 'project_transcriptions.transcription_id')
		.select([
			'project_transcriptions.id as project_transcription_id',
			'project_transcriptions.transcription_id as transcription_id',
			'transcriptions.current_revision_id as current_revision_id',
			'transcriptions.current_content_hash as current_content_hash',
			'transcriptions.title as title',
			'transcriptions.siglum as siglum',
		])
		.where('project_transcriptions.project_id', '=', projectId)
		.orderBy('project_transcriptions.id', 'asc')
		.execute();
	return rows.map(row => {
		const projectTranscriptionId = requireId(
			row.project_transcription_id,
			'project transcription'
		);
		return {
			project_transcription_id: projectTranscriptionId,
			transcription_id: row.transcription_id,
			current_revision:
				projectTranscriptionId in overrides
					? overrides[projectTranscriptionId]
					: revisionHead(row.current_revision_id, row.current_content_hash),
			title: row.title,
			siglum: row.siglum,
			primary_path: documentCanonicalPath('transcription', projectTranscriptionId),
		};
	});
}

async function listProjectManifestCollationHeads(
	db: DbExecutor,
	projectId: string,
	overrides: Record<string, ProjectManifestRevisionHead | null>
): Promise<ProjectManifestCollationHead[]> {
	const rows = await db
		.selectFrom('collations')
		.select(['id', 'current_revision_id', 'current_content_hash', 'title', 'verse_identifier'])
		.where('project_id', '=', projectId)
		.orderBy('id', 'asc')
		.execute();
	return rows.map(row => {
		const collationId = requireId(row.id, 'collation');
		return {
			collation_id: collationId,
			current_revision:
				collationId in overrides
					? overrides[collationId]
					: revisionHead(row.current_revision_id, row.current_content_hash),
			title: row.title,
			verse_identifier: row.verse_identifier,
			primary_path: documentCanonicalPath('collation', collationId),
		};
	});
}

async function listProjectManifestTombstoneHeads(
	db: DbExecutor,
	projectId: string
): Promise<ProjectManifestTombstoneHead[]> {
	const rows = await db
		.selectFrom('sync_tombstones')
		.selectAll()
		.where('project_id', '=', projectId)
		.orderBy('id', 'asc')
		.execute();
	return Promise.all(
		rows.map(async row => {
			const tombstoneId = requireId(row.id, 'tombstone');
			return {
				tombstone_id: tombstoneId,
				entity_type: row.entity_type,
				entity_id: row.entity_id,
				deletion_revision_id: row.deletion_revision_id,
				content_hash: await hashCanonicalPayload({
					id: tombstoneId,
					project_id: row.project_id,
					entity_type: row.entity_type,
					entity_id: row.entity_id,
					cloud_path: row.cloud_path,
					deletion_revision_id: row.deletion_revision_id,
					deleted_by: row.deleted_by,
					deleted_at: row.deleted_at,
				}),
				primary_path: tombstoneRelativeFile(row.entity_type, row.entity_id),
				deleted_at: row.deleted_at,
			};
		})
	);
}

function revisionHead(
	revisionId: string | null,
	contentHash: string | null
): ProjectManifestRevisionHead | null {
	return revisionId && contentHash ? { id: revisionId, content_hash: contentHash } : null;
}
