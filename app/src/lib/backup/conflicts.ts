import type { SaveCollationArtifactInput } from '$lib/db/repositories/collations';
import {
	replaceTranscriptionVerseIndexRows,
	type UpdateTranscriptionContentInput,
} from '$lib/db/repositories/transcriptions';
import { loadIndexedTranscriptionContent } from '$lib/db/repositories/transcription-content';
import { withNewProjectDocuments } from '$lib/db/repositories/project-files';
import type { Kysely, Selectable } from 'kysely';

import type {
	Database,
	IiifCanvasAnnotations,
	IiifManifestSources,
	ProjectTranscriptions,
	TranscriptionPageCanvasLinks,
	Transcriptions,
} from '$lib/db/types.generated';
import { createId, requireId } from '$lib/db/repositories/id';
import {
	loadCollationVersionDocument,
	createCommittedCollationCheckpointWithFiles,
	loadCommittedCollationPayloadWithFiles,
	saveWorkingCollationArtifact,
} from '$lib/db/repositories/collation-files';
import {
	deleteCollationWithFiles,
	deleteTranscriptionWithFiles,
} from '$lib/db/repositories/entity-deletion';
import {
	loadTranscriptionContentWithFiles,
	createCommittedTranscriptionCheckpointWithFiles,
	saveWorkingTranscriptionContent,
} from '$lib/db/repositories/transcription-files';
import type { DbExecutor } from '$lib/db/worker-kysely';
import { COLLATION_DOCUMENT_ARTIFACT_TYPE } from '$lib/collation/collation-document';
import {
	mergeCollations,
	mergeTranscriptions,
	type CompareChoices,
} from '$lib/shell/version-compare';
import type { StoreOperationOptions } from '$lib/storage/opfs-store';

export interface SyncEntityHead {
	revisionId: string;
	contentHash: string;
}

export interface CreateProjectTranscriptionConflictCopyInput {
	projectTranscriptionId: string;
	conflictProjectTranscriptionId?: string;
	edits?: UpdateTranscriptionContentInput;
	conflictTranscriptionId?: string;
	checkpointId?: string;
	actorName?: string;
	now?: string;
}

export interface ProjectTranscriptionConflictCopyResult {
	verseSetChanged: boolean;
	projectTranscriptionId: string;
	transcriptionId: string;
	currentRevisionId: string;
	currentContentHash: string;
	title: string;
	siglum: string;
}

export interface CreateCollationConflictCopyInput {
	collationId: string;
	conflictCollationId?: string;
	edits?: SaveCollationArtifactInput;
	checkpointId?: string;
	actorName?: string;
	now?: string;
}

export interface CollationConflictCopyResult {
	artifactId: string;
	collationId: string;
	currentRevisionId: string;
	currentContentHash: string;
	title: string;
}

export async function createProjectTranscriptionConflictCopy(
	db: Kysely<Database>,
	input: CreateProjectTranscriptionConflictCopyInput,
	storeOptions: StoreOperationOptions = {}
): Promise<ProjectTranscriptionConflictCopyResult> {
	const { project_id } = await db
		.selectFrom('project_transcriptions')
		.select('project_id')
		.where('id', '=', input.projectTranscriptionId)
		.executeTakeFirstOrThrow();
	return withNewProjectDocuments(db, [project_id], storeOptions, async (trx, options) => {
		const entity = await loadProjectTranscriptionEntity(trx, input.projectTranscriptionId);
		if (!entity)
			throw new Error(`Project transcription ${input.projectTranscriptionId} was not found.`);

		const now = input.now ?? new Date().toISOString();
		const conflictTranscriptionId = input.conflictTranscriptionId ?? createId();
		const conflictProjectTranscriptionId = input.conflictProjectTranscriptionId ?? createId();
		const suffix = conflictSuffix(input.actorName);
		const title = appendConflictSuffix(entity.transcription.title, suffix);
		const siglum = appendConflictSuffix(
			entity.transcription.siglum || entity.transcription.title,
			suffix
		);
		await trx
			.insertInto('transcriptions')
			.values({
				...entity.transcription,
				id: conflictTranscriptionId,
				project_id: entity.link.project_id,
				origin_type: 'conflict_copy',
				origin_project_id: entity.link.project_id,
				origin_transcription_id: entity.transcription.id,
				origin_revision_id: entity.transcription.current_revision_id,
				origin_content_hash: entity.transcription.current_content_hash,
				origin_captured_at: '',
				current_revision_id: '',
				current_content_hash: '',
				title,
				siglum,
				created_at: now,
				updated_at: now,
			})
			.execute();
		await trx
			.insertInto('project_transcriptions')
			.values({
				id: conflictProjectTranscriptionId,
				project_id: entity.link.project_id,
				transcription_id: conflictTranscriptionId,
				canonical_transcription_id: entity.link.canonical_transcription_id,
				added_at: now,
			})
			.execute();
		await copyTranscriptionChildRows(trx, entity.transcription.id, conflictTranscriptionId);
		const result = input.edits
			? await saveWorkingTranscriptionContent(
					trx,
					{ ...input.edits, id: conflictTranscriptionId },
					options
				)
			: null;
		if (!input.edits)
			await replaceTranscriptionVerseIndexRows(
				trx,
				conflictTranscriptionId,
				(await loadIndexedTranscriptionContent(trx, entity.transcription.id)).contentJson
			);
		const checkpoint = await createCommittedTranscriptionCheckpointWithFiles(
			trx,
			{
				projectTranscriptionId: conflictProjectTranscriptionId,
				checkpointId: input.checkpointId,
				authorName: input.actorName,
				createdAt: now,
				commitMessage: 'Conflicted copy',
			},
			options
		);
		return {
			verseSetChanged: result?.verseSetChanged ?? false,
			projectTranscriptionId: conflictProjectTranscriptionId,
			transcriptionId: conflictTranscriptionId,
			currentRevisionId: checkpoint.id,
			currentContentHash: checkpoint.contentHash,
			title,
			siglum,
		};
	});
}

export async function createCollationConflictCopy(
	db: Kysely<Database>,
	input: CreateCollationConflictCopyInput,
	storeOptions: StoreOperationOptions = {}
): Promise<CollationConflictCopyResult> {
	const { project_id } = await db
		.selectFrom('collations')
		.select('project_id')
		.where('id', '=', input.collationId)
		.executeTakeFirstOrThrow();
	return withNewProjectDocuments(db, [project_id], storeOptions, async (trx, options) => {
		const source = await trx
			.selectFrom('collations')
			.selectAll()
			.where('id', '=', input.collationId)
			.executeTakeFirst();
		if (!source) throw new Error(`Collation ${input.collationId} was not found.`);

		const now = input.now ?? new Date().toISOString();
		const conflictCollationId = input.conflictCollationId ?? createId();
		const title = appendConflictSuffix(
			input.edits?.metadata?.title ?? source.title,
			conflictSuffix(input.actorName)
		);
		await trx
			.insertInto('collations')
			.values({
				...source,
				id: conflictCollationId,
				conflict_of_collation_id: requireId(source.id, 'collation'),
				current_revision_id: '',
				current_content_hash: '',
				title,
				created_at: now,
				updated_at: now,
			})
			.execute();
		const edits = input.edits ?? {
			artifactType: COLLATION_DOCUMENT_ARTIFACT_TYPE,
			payload: JSON.stringify(
				(await loadCommittedCollationPayloadWithFiles(trx, input.collationId, options))
					.document
			),
		};
		const artifactId = await saveWorkingCollationArtifact(
			trx,
			{
				...edits,
				collationId: conflictCollationId,
				now,
				metadata: { ...input.edits?.metadata, title },
			},
			options
		);
		const checkpoint = await createCommittedCollationCheckpointWithFiles(
			trx,
			{
				collationId: conflictCollationId,
				checkpointId: input.checkpointId,
				authorName: input.actorName,
				createdAt: now,
				commitMessage: 'Conflicted copy',
			},
			options
		);
		return {
			artifactId,
			collationId: conflictCollationId,
			currentRevisionId: checkpoint.id,
			currentContentHash: checkpoint.contentHash,
			title,
		};
	});
}

export interface ConflictCopy {
	kind: 'transcription' | 'collation';
	copyId: string;
	originId: string;
	projectId: string;
	title: string;
	author: string;
	createdAt: string;
}

export interface ConflictCopyContents {
	copy: ConflictCopy;
	mine: unknown;
	theirs: unknown;
}

export async function listConflictCopies(
	db: DbExecutor,
	projectId?: string
): Promise<ConflictCopy[]> {
	let transcriptions = db
		.selectFrom('transcriptions as copy')
		.innerJoin('transcriptions as origin', 'origin.id', 'copy.origin_transcription_id')
		.select([
			'copy.id as copy_id',
			'origin.id as origin_id',
			'copy.project_id as project_id',
			'origin.title as title',
			'copy.created_at as created_at',
			eb =>
				eb
					.selectFrom('transcription_checkpoints')
					.select('author_name')
					.whereRef('transcription_id', '=', 'copy.id')
					.orderBy('created_at')
					.limit(1)
					.as('author'),
		])
		.where('copy.origin_type', '=', 'conflict_copy');
	let collations = db
		.selectFrom('collations as copy')
		.innerJoin('collations as origin', 'origin.id', 'copy.conflict_of_collation_id')
		.select([
			'copy.id as copy_id',
			'origin.id as origin_id',
			'copy.project_id as project_id',
			'origin.title as title',
			'copy.created_at as created_at',
			eb =>
				eb
					.selectFrom('collation_checkpoints')
					.select('author_name')
					.whereRef('collation_id', '=', 'copy.id')
					.orderBy('created_at')
					.limit(1)
					.as('author'),
		]);
	if (projectId) {
		transcriptions = transcriptions.where('copy.project_id', '=', projectId);
		collations = collations.where('copy.project_id', '=', projectId);
	}
	const toCopy =
		(kind: ConflictCopy['kind']) =>
		(row: Awaited<ReturnType<typeof transcriptions.execute>>[number]): ConflictCopy => ({
			kind,
			copyId: requireId(row.copy_id, 'conflict copy'),
			originId: requireId(row.origin_id, 'conflict copy origin'),
			projectId: row.project_id,
			title: row.title,
			author: row.author ?? '',
			createdAt: row.created_at,
		});
	const [transcriptionRows, collationRows] = await Promise.all([
		transcriptions.execute(),
		collations.execute(),
	]);
	return [
		...transcriptionRows.map(toCopy('transcription')),
		...collationRows.map(toCopy('collation')),
	].sort((left, right) => left.createdAt.localeCompare(right.createdAt));
}

async function findConflictCopy(db: DbExecutor, copyId: string): Promise<ConflictCopy> {
	const copy = (await listConflictCopies(db)).find(candidate => candidate.copyId === copyId);
	if (!copy) throw new Error(`Conflict copy ${copyId} was not found.`);
	return copy;
}

export async function loadConflictCopyContents(
	db: Kysely<Database>,
	copyId: string,
	storeOptions: StoreOperationOptions = {}
): Promise<ConflictCopyContents> {
	const copy = await findConflictCopy(db, copyId);
	const load =
		copy.kind === 'transcription'
			? async (id: string) => {
					const content = await loadTranscriptionContentWithFiles(db, id, storeOptions);
					if (content === null)
						throw new Error(`Canonical transcription file for ${id} was not found.`);
					return content;
				}
			: (id: string) => loadCollationVersionDocument(db, id, null, storeOptions);
	const [mine, theirs] = await Promise.all([load(copy.originId), load(copy.copyId)]);
	return { copy, mine, theirs };
}

export async function reconcileConflictCopy(
	db: Kysely<Database>,
	copyId: string,
	choices: CompareChoices,
	storeOptions: StoreOperationOptions = {}
): Promise<ConflictCopy> {
	const { copy, mine, theirs } = await loadConflictCopyContents(db, copyId, storeOptions);
	if (copy.kind === 'transcription') {
		await saveWorkingTranscriptionContent(
			db,
			{ id: copy.originId, document: mergeTranscriptions(mine, theirs, choices) },
			storeOptions
		);
		await deleteTranscriptionWithFiles(db, copy.copyId, {}, storeOptions);
		return copy;
	}
	const [left, right] = [mine, theirs] as Awaited<
		ReturnType<typeof loadCollationVersionDocument>
	>[];
	await saveWorkingCollationArtifact(
		db,
		{
			collationId: copy.originId,
			artifactType: COLLATION_DOCUMENT_ARTIFACT_TYPE,
			payload: JSON.stringify(mergeCollations(left, right, choices)),
		},
		storeOptions
	);
	await deleteCollationWithFiles(db, copy.copyId, {}, storeOptions);
	return copy;
}

interface ProjectTranscriptionEntity {
	link: Selectable<ProjectTranscriptions> & { id: string };
	transcription: Selectable<Transcriptions> & { id: string };
}

async function loadProjectTranscriptionEntity(
	db: DbExecutor,
	projectTranscriptionId: string
): Promise<ProjectTranscriptionEntity | null> {
	const link = await db
		.selectFrom('project_transcriptions')
		.selectAll()
		.where('id', '=', projectTranscriptionId)
		.executeTakeFirst();
	if (!link) return null;
	const transcription = await db
		.selectFrom('transcriptions')
		.selectAll()
		.where('id', '=', link.transcription_id)
		.executeTakeFirst();
	if (!transcription) return null;
	return {
		link: { ...link, id: requireId(link.id, 'project transcription') },
		transcription: { ...transcription, id: requireId(transcription.id, 'transcription') },
	};
}

async function copyTranscriptionChildRows(
	db: DbExecutor,
	sourceTranscriptionId: string,
	targetTranscriptionId: string
): Promise<void> {
	const manifestRows = await db
		.selectFrom('iiif_manifest_sources')
		.selectAll()
		.where('transcription_id', '=', sourceTranscriptionId)
		.execute();
	const manifestIdMap = new Map<string, string>();
	const copiedManifestRows: Selectable<IiifManifestSources>[] = manifestRows.map(row => {
		const nextId = createId();
		manifestIdMap.set(requireId(row.id, 'manifest source'), nextId);
		return { ...row, id: nextId, transcription_id: targetTranscriptionId };
	});
	if (copiedManifestRows.length > 0)
		await db.insertInto('iiif_manifest_sources').values(copiedManifestRows).execute();

	const pageLinkRows = await db
		.selectFrom('transcription_page_canvas_links')
		.selectAll()
		.where('transcription_id', '=', sourceTranscriptionId)
		.execute();
	const copiedPageLinkRows: Selectable<TranscriptionPageCanvasLinks>[] = pageLinkRows.flatMap(
		row => {
			const manifestSourceId = manifestIdMap.get(row.manifest_source_id);
			return manifestSourceId
				? [
						{
							...row,
							id: createId(),
							transcription_id: targetTranscriptionId,
							manifest_source_id: manifestSourceId,
						},
					]
				: [];
		}
	);
	if (copiedPageLinkRows.length > 0)
		await db.insertInto('transcription_page_canvas_links').values(copiedPageLinkRows).execute();

	const annotationRows = await db
		.selectFrom('iiif_canvas_annotations')
		.selectAll()
		.where('transcription_id', '=', sourceTranscriptionId)
		.execute();
	const copiedAnnotationRows: Selectable<IiifCanvasAnnotations>[] = annotationRows.flatMap(
		row => {
			const manifestSourceId = manifestIdMap.get(row.manifest_source_id);
			return manifestSourceId
				? [
						{
							...row,
							id: createId(),
							transcription_id: targetTranscriptionId,
							manifest_source_id: manifestSourceId,
						},
					]
				: [];
		}
	);
	if (copiedAnnotationRows.length > 0)
		await db.insertInto('iiif_canvas_annotations').values(copiedAnnotationRows).execute();
}

function appendConflictSuffix(value: string, suffix: string): string {
	return `${value.trim() || 'Untitled'} ${suffix}`;
}

function conflictSuffix(actorName: string | undefined): string {
	const actor = actorName?.trim();
	return actor ? `(Conflicted Copy from ${actor})` : '(Conflicted Copy)';
}
