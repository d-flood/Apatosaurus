import type { Kysely } from 'kysely';

import { backupProject, listPendingUploadPaths } from '$lib/backup/sync-manager';
import {
	listConflictCopies,
	loadConflictCopyContents,
	reconcileConflictCopy,
} from '$lib/backup/conflicts';
import type { CompareChoices } from '$lib/shell/version-compare';
import type { SyncProjectContext } from '$lib/backup/backup-status';
import type { MetadataResolution } from '$lib/backup/project-metadata-sync';
import {
	getProjectLocation,
	isPlacedProject,
	listProjectPlacements,
	type PlacedProject,
} from '$lib/storage/project-locations';
import { deleteProjectFromLocation, moveProject } from '$lib/backup/project-move';
import { exportAllProjectsZip, exportProjectZip } from '$lib/backup/project-zip-export';
import {
	importProjectZip,
	restoreReferenceEditionsZip,
	type ProjectZipImportCollisionMode,
} from '$lib/backup/project-zip-import';
import { createProviderForLocation } from '$lib/backup/provider-factory';
import { discoverLocationProjects } from '$lib/backup/location-discovery';
import { deleteProjectLocally, removeProjectsFromDevice } from '$lib/backup/project-removal';
import { LOCATION_ROOT_FOLDER_ID } from '$lib/backup/providers/provider';
import { effectiveAuthorName } from '$lib/backup/version-author';
import {
	clearEditingPresence,
	readEditingNotice,
	writeEditingPresence,
} from '$lib/backup/editing-presence';
import type { SavePageCanvasLinkInput } from '$lib/iiif/types';
import type { StoredTranscriptionDocument } from '$lib/transcription/content';
import type {
	CbgmGlobalStemmaState,
	CollationPayload,
	ProjectTranscriptionPayload,
} from '$lib/storage/formats';
import { saveEditorTranscription, saveEditorCollation, loadEditorCollation } from './editor-writes';
import type { DbInvalidationEvent, DbInvalidationDomain } from './rpc';
import type { Database } from './types.generated';
import { checkTranscriptionRows, checkTranscriptionRowsLater } from './transcription-read-back';
import { runInDocumentPool } from './document-pool';
import {
	createCollationWithFilesResult,
	createCommittedCollationCheckpointWithFiles,
	getCollationVersionStatusWithWorkingFile,
	listProjectCollationVersionStatusesWithWorkingFiles,
	loadCollationVersionDocument,
	replaceCollationCurrent,
	restoreCollationVersion,
	saveWorkingCollationMetadata,
	updateCollationVersionNote,
} from './repositories/collation-files';
import {
	getNextCollationSortKey,
	listCollationsWithProjectNames,
	listProjectCollationNavItems,
	listProjectSegmentMembers,
	type CollationVersionStatusOptions,
	type CreateCollationInput,
	type SaveCollationArtifactInput,
	type UpdateCollationMetadataInput,
} from './repositories/collations';
import {
	deleteCbgmAnalysisWithFiles,
	deleteCollationWithFiles,
	deleteTranscriptionWithFiles,
} from './repositories/entity-deletion';
import { applySiglumUpdates, listSiglumUpdates } from './repositories/siglum-updates';
import * as cbgmAnalyses from './repositories/cbgm-analyses';
import * as iiif from './repositories/iiif';
import * as iiifFiles from './repositories/iiif-files';
import * as iiifManifestCache from './repositories/iiif-manifest-cache';
import {
	rebuildIndexFromStore,
	restoreOrphanPrimaryToProject,
	type IndexRebuildProgress,
} from './repositories/index-rebuild';
import {
	listDocumentFileProblems,
	refreshChangedDocumentFiles,
} from './repositories/document-refresh';
import { convertProjectToTei } from './repositories/tei-conversion';
import {
	addProjectTranscriptionFromProject,
	createProject,
	ensureDefaultProject,
	forkProject,
	getProject,
	getProjectTranscriptionIds,
	getProjectTranscriptionStatusForOwnedTranscription,
	listProjectDocumentTitles,
	listProjectIdsWithContent,
	listProjects,
	listProjectTranscriptionOptions,
	listProjectTranscriptionSourceCandidates,
	listProjectTranscriptionStatuses,
	refreshProjectTranscription,
	updateProjectMetadata,
	type AddProjectTranscriptionFromProjectInput,
	type CreateProjectInput,
	type ForkProjectInput,
	type ProjectTranscriptionStatusOptions,
	type RefreshProjectTranscriptionInput,
	type UpdateProjectMetadataInput,
} from './repositories/projects';
import {
	getLatestProjectCommitTimestamp,
	getTranscriptionSourceOptions,
	listCollationVersions,
	listCommittedTranscriptionCheckpoints,
	listTranscriptionVersions,
	loadCommittedTranscriptionCheckpointPayload,
	type CommitCollationInput,
	type CommitTranscriptionInput,
	type PersistenceWarning,
} from './repositories/revisions';
import {
	createCommittedTranscriptionCheckpointWithFiles,
	exportTranscriptionTeiWithFiles,
	insertNewTranscriptions,
	listUnverifiedTranscriptionIds,
	loadTranscriptionContentWithFiles,
	loadTranscriptionWithWorkingFile,
	rebuildVerseIndexForTranscriptionsWithFiles,
	reimportTranscriptionContent,
	replaceTranscriptionCurrent,
	restoreTranscriptionVersion,
	saveWorkingTranscriptionMetadata,
	updateTranscriptionVersionNote,
} from './repositories/transcription-files';
import {
	getCurrentVerseSources,
	getTranscriptionSummary,
	getVerseIndexRowsForVerse,
	listTranscriptionSummaries,
	listVerseCountsForTranscriptions,
	listVerseIndexRows,
	listVerseIndexRowsForTranscription,
	type CreateTranscriptionInput,
	type UpdateTranscriptionContentInput,
	type UpdateTranscriptionMetadataInput,
} from './repositories/transcriptions';

export interface DbApiContext {
	db: Kysely<Database>;
	scope?: (
		details: Pick<DbInvalidationEvent, 'projectId' | 'entityId' | 'workingHash' | 'origin'>
	) => void;
	invalidate: (...domains: DbInvalidationDomain[]) => void;
	warn: (warnings: PersistenceWarning[]) => void;
	exclusive: <T>(work: () => Promise<T>) => Promise<T>;
	/** Queues work at background priority. */
	defer: <T>(label: string, work: (db: Kysely<Database>) => Promise<T>) => Promise<T>;
	progress?: (progress: IndexRebuildProgress) => void;
}

export type DbApi = typeof dbApi;

const lastBackups = new Map<string, { remoteCursor?: string; state: string }>();
const failedImports = new Map<string, string>();
const hashedProjects = new Set<string>();

async function scopeDocument(
	context: DbApiContext,
	table: 'transcriptions' | 'collations',
	entityId: string
) {
	if (!context.scope) return;
	const row = await context.db
		.selectFrom(table)
		.select('project_id')
		.where('id', '=', entityId)
		.executeTakeFirstOrThrow();
	context.scope({ projectId: row.project_id, entityId });
}

type ProjectTranscriptionInput = CreateTranscriptionInput & { projectId: string };

async function validateTargets({ db }: DbApiContext, inputs: ProjectTranscriptionInput[]) {
	const ids = [...new Set(inputs.map(input => input.projectId))];
	if (!ids.length) return;
	if (ids.some(id => !id?.trim())) throw new Error('Choose a project for this transcription.');
	const projects = await db.selectFrom('projects').select('id').where('id', 'in', ids).execute();
	if (projects.length !== ids.length)
		throw new Error('The selected project is no longer available.');
}

let lastCreation: Promise<unknown> = Promise.resolve();

/** Prepares side by side, then stores in request order, one at a time so other requests can cut in. */
function createProjectTranscriptions(
	context: DbApiContext,
	inputs: ProjectTranscriptionInput[]
): Promise<string[]> {
	const preparing = Promise.all(
		inputs.map(input => runInDocumentPool('prepareNewTranscription', input))
	);
	const creation = Promise.all([preparing, lastCreation]).then(([prepared]) =>
		context.exclusive(async () => {
			await validateTargets(context, inputs);
			const { value: ids, warnings } = await insertNewTranscriptions(
				context.db,
				inputs,
				prepared
			);
			if (inputs.every(input => input.projectId === inputs[0].projectId))
				context.scope?.({
					projectId: inputs[0]?.projectId,
					entityId: ids.length === 1 ? ids[0] : undefined,
				});
			context.invalidate('transcriptions', 'projects');
			context.warn(warnings);
			checkTranscriptionRows(context, ids);
			return ids;
		})
	);
	lastCreation = creation.catch(() => {});
	return creation;
}

export const dbApi = defineApi({
	listTranscriptionSummaries: ({ db }) => listTranscriptionSummaries(db),
	getTranscriptionSummary: ({ db }, id: string) => getTranscriptionSummary(db, id),
	getTranscription: ({ db }, id: string) => loadTranscriptionWithWorkingFile(db, id),
	exportTranscriptionTei: ({ db }, id: string, document: StoredTranscriptionDocument) =>
		exportTranscriptionTeiWithFiles(db, id, document),
	getCurrentVerseSources: ({ db }, verseIdentifier: string, transcriptionIds: string[]) =>
		getCurrentVerseSources(db, verseIdentifier, transcriptionIds),
	async createTranscription(context, input: ProjectTranscriptionInput) {
		const [id] = await createProjectTranscriptions(context, [input]);
		return id;
	},
	createTranscriptions: (context, inputs: ProjectTranscriptionInput[]) =>
		createProjectTranscriptions(context, inputs),
	async updateTranscriptionContent(context, input: UpdateTranscriptionContentInput) {
		const result = await saveEditorTranscription(context.db, input);
		context.scope?.({
			projectId: result.projectId,
			entityId: result.savedId,
			workingHash: result.workingHash,
		});
		context.invalidate('transcriptions');
		checkTranscriptionRowsLater(context, result.savedId);
		return result;
	},
	async updateTranscriptionMetadata(context, input: UpdateTranscriptionMetadataInput) {
		await scopeDocument(context, 'transcriptions', input.id);
		await saveWorkingTranscriptionMetadata(context.db, input);
		context.invalidate('transcriptions');
		checkTranscriptionRowsLater(context, input.id);
	},
	listSiglumUpdates: ({ db }, projectId: string) => listSiglumUpdates(db, projectId),
	async applySiglumUpdates(
		{ db, scope, invalidate },
		projectId: string,
		transcriptionIds: string[]
	) {
		scope?.({ projectId });
		await applySiglumUpdates(db, projectId, transcriptionIds);
		invalidate('transcriptions', 'collations');
	},
	async reimportTranscriptionContent(context, id: string, contentJson: string) {
		await scopeDocument(context, 'transcriptions', id);
		context.warn(await reimportTranscriptionContent(context.db, id, contentJson));
		context.invalidate('transcriptions', 'projects');
		checkTranscriptionRows(context, [id]);
	},
	listConflictCopies: ({ db }, projectId?: string) => listConflictCopies(db, projectId),
	loadConflictCopyContents: ({ db }, copyId: string) => loadConflictCopyContents(db, copyId),
	async reconcileConflictCopy({ db, invalidate }, copyId: string, choices: CompareChoices) {
		await reconcileConflictCopy(db, copyId, choices);
		invalidate('transcriptions', 'collations', 'projects');
	},
	async deleteTranscription(context, id: string) {
		await scopeDocument(context, 'transcriptions', id);
		const { db, invalidate, warn } = context;
		warn(await deleteTranscriptionWithFiles(db, id));
		invalidate('transcriptions', 'projects');
	},
	getVerseIndexRowsForVerse: ({ db }, verseIdentifier: string, transcriptionIds?: string[]) =>
		getVerseIndexRowsForVerse(db, verseIdentifier, transcriptionIds),
	listVerseIndexRows: ({ db }) => listVerseIndexRows(db),
	listVerseIndexRowsForTranscription: ({ db }, transcriptionId: string) =>
		listVerseIndexRowsForTranscription(db, transcriptionId),
	listVerseCountsForTranscriptions: ({ db }, transcriptionIds: string[]) =>
		listVerseCountsForTranscriptions(db, transcriptionIds),
	async rebuildVerseIndexForTranscriptions({ db, invalidate }, transcriptionIds: string[]) {
		const result = await rebuildVerseIndexForTranscriptionsWithFiles(db, transcriptionIds);
		invalidate('transcriptions');
		return result;
	},

	listProjects: ({ db }) => listProjects(db),
	async ensureDefaultProject({ db, scope, invalidate }) {
		const id = await ensureDefaultProject(db);
		scope?.({ projectId: id });
		invalidate('projects');
		return id;
	},
	getProject: ({ db }, projectId: string) => getProject(db, projectId),
	async createProject({ db, scope, invalidate }, input: CreateProjectInput) {
		const id = await createProject(db, input);
		scope?.({ projectId: id });
		invalidate('projects');
		return id;
	},
	async forkProject({ db, scope, invalidate, warn }, input: ForkProjectInput) {
		const result = await forkProject(db, input);
		scope?.({ projectId: result.projectId });
		invalidate('projects', 'transcriptions', 'collations', 'iiif');
		warn(result.warnings);
		return result;
	},
	async updateProjectMetadata({ db, invalidate, scope }, input: UpdateProjectMetadataInput) {
		scope?.({ projectId: input.projectId });
		await updateProjectMetadata(db, input);
		invalidate('projects');
	},
	listProjectTranscriptionOptions: ({ db }, projectId?: string) =>
		listProjectTranscriptionOptions(db, projectId),
	listProjectTranscriptionStatuses: (
		{ db },
		projectId: string,
		options?: ProjectTranscriptionStatusOptions
	) => listProjectTranscriptionStatuses(db, projectId, options),
	listProjectDocumentTitles: ({ db }, projectId: string) =>
		listProjectDocumentTitles(db, projectId),
	listProjectIdsWithContent: ({ db }) => listProjectIdsWithContent(db),
	getProjectTranscriptionStatusForOwnedTranscription: (
		{ db },
		projectOwnedTranscriptionId: string,
		options?: ProjectTranscriptionStatusOptions
	) =>
		getProjectTranscriptionStatusForOwnedTranscription(
			db,
			projectOwnedTranscriptionId,
			options
		),
	getProjectTranscriptionIds: ({ db }, projectId: string) =>
		getProjectTranscriptionIds(db, projectId),
	async refreshProjectTranscription(
		{ db, invalidate, warn },
		input: RefreshProjectTranscriptionInput
	) {
		const status = await refreshProjectTranscription(db, input);
		invalidate('projects', 'transcriptions', 'iiif');
		warn(status.warnings ?? []);
		return status;
	},
	async addProjectTranscriptionFromProject(
		{ db, scope, invalidate, warn },
		input: AddProjectTranscriptionFromProjectInput
	) {
		const result = await addProjectTranscriptionFromProject(db, input);
		scope?.({ projectId: input.targetProjectId });
		invalidate('projects', 'transcriptions', 'iiif');
		warn(result.warnings);
		return result;
	},
	listProjectTranscriptionSourceCandidates: ({ db }, targetProjectId: string) =>
		listProjectTranscriptionSourceCandidates(db, targetProjectId),

	listCollationsWithProjectNames: ({ db }) => listCollationsWithProjectNames(db),
	listProjectCollationNavItems: ({ db }, projectId: string) =>
		listProjectCollationNavItems(db, projectId),
	listProjectSegmentMembers: ({ db }, projectId: string) =>
		listProjectSegmentMembers(db, projectId),
	getNextCollationSortKey: ({ db }, projectId: string) => getNextCollationSortKey(db, projectId),
	async createCollation({ db, scope, invalidate, warn }, input: CreateCollationInput) {
		const result = await createCollationWithFilesResult(db, input);
		scope?.({ projectId: input.projectId, entityId: result.value });
		invalidate('collations');
		warn(result.warnings);
		return result.value;
	},
	loadCollation: ({ db }, id: string) => loadEditorCollation(db, id),
	listProjectCollationVersionStatuses: (
		{ db },
		projectId: string,
		options?: CollationVersionStatusOptions
	) => listProjectCollationVersionStatusesWithWorkingFiles(db, projectId, options),
	getCollationVersionStatus: (
		{ db },
		collationId: string,
		options?: CollationVersionStatusOptions
	) => getCollationVersionStatusWithWorkingFile(db, collationId, options),
	async saveCollationArtifact({ db, invalidate, scope }, input: SaveCollationArtifactInput) {
		const result = await saveEditorCollation(db, input);
		scope?.({
			projectId: result.projectId,
			entityId: result.savedId,
			workingHash: result.workingHash,
		});
		invalidate('collations');
		const versionStatus = await getCollationVersionStatusWithWorkingFile(
			db,
			result.savedId
		).catch(() => null);
		return { ...result, versionStatus };
	},
	async updateCollationMetadata(context, input: UpdateCollationMetadataInput) {
		await scopeDocument(context, 'collations', input.id);
		const { db, invalidate } = context;
		await saveWorkingCollationMetadata(db, input);
		invalidate('collations');
	},
	async deleteCollation(context, id: string) {
		await scopeDocument(context, 'collations', id);
		const { db, invalidate, warn } = context;
		warn(await deleteCollationWithFiles(db, id));
		invalidate('collations', 'projects');
	},

	async createCbgmAnalysis(
		{ db, scope, invalidate },
		projectId: string,
		input: cbgmAnalyses.CreateCbgmAnalysisInput
	) {
		const analysis = await cbgmAnalyses.createAnalysis(db, projectId, input);
		scope?.({ projectId });
		invalidate('cbgm-analyses');
		return analysis;
	},
	async completeCbgmCoherence(
		{ db, scope, invalidate },
		projectId: string,
		analysisId: string,
		cache: Uint8Array
	) {
		const analysis = await cbgmAnalyses.completeCoherence(db, projectId, analysisId, cache);
		scope?.({ projectId });
		invalidate('cbgm-analyses');
		return analysis;
	},
	async failCbgmCoherence(
		{ db, scope, invalidate },
		projectId: string,
		analysisId: string,
		failure: string
	) {
		const analysis = await cbgmAnalyses.failCoherence(db, projectId, analysisId, failure);
		scope?.({ projectId });
		invalidate('cbgm-analyses');
		return analysis;
	},
	async setCbgmGlobalStemmaState(
		{ db, scope, invalidate },
		projectId: string,
		analysisId: string,
		state: CbgmGlobalStemmaState,
		cache?: Uint8Array,
		dot?: string
	) {
		const analysis = await cbgmAnalyses.setGlobalStemmaState(
			db,
			projectId,
			analysisId,
			state,
			cache,
			dot
		);
		scope?.({ projectId });
		invalidate('cbgm-analyses');
		return analysis;
	},
	async failCbgmGlobalStemma(
		{ db, scope, invalidate },
		projectId: string,
		analysisId: string,
		failure: string
	) {
		const analysis = await cbgmAnalyses.failGlobalStemma(db, projectId, analysisId, failure);
		scope?.({ projectId });
		invalidate('cbgm-analyses');
		return analysis;
	},
	readCbgmAnalysis: ({ db }, analysisId: string) => cbgmAnalyses.readAnalysis(db, analysisId),
	findCbgmAnalysis: ({ db }, analysisId: string) => cbgmAnalyses.findAnalysis(db, analysisId),
	loadCbgmCollationSnapshots: ({ db }, projectId: string, collationIds?: string[]) =>
		cbgmAnalyses.loadCollationSnapshots(db, projectId, collationIds),
	readCbgmCollationHashes: ({ db }, projectId: string, collationIds: string[]) =>
		cbgmAnalyses.readCurrentCollationHashes(db, projectId, collationIds),
	readCbgmAnalysisCache: ({ db }, analysisId: string) => cbgmAnalyses.readCache(db, analysisId),
	readCbgmAnalysisInputTei: ({ db }, analysisId: string) =>
		cbgmAnalyses.readInputTei(db, analysisId),
	readCbgmImportedGlobalStemma: ({ db }, analysisId: string) =>
		cbgmAnalyses.readImportedGlobalStemma(db, analysisId),
	exportCbgmNativeInputs: ({ db }, analysisId: string) =>
		cbgmAnalyses.exportNativeInputs(db, analysisId),
	listCbgmAnalyses: ({ db }, projectId: string) => cbgmAnalyses.listAnalyses(db, projectId),
	async deleteCbgmAnalysis(
		{ db, scope, invalidate, warn },
		projectId: string,
		analysisId: string
	) {
		warn(await deleteCbgmAnalysisWithFiles(db, projectId, analysisId));
		scope?.({ projectId });
		invalidate('cbgm-analyses', 'projects');
	},

	listManifestSources: ({ db }, transcriptionId: string) =>
		iiif.listManifestSources(db, transcriptionId),
	async ensureManifestSource({ db, invalidate }, input: iiif.EnsureManifestSourceInput) {
		const row = await iiifFiles.ensureManifestSourceWithFiles(db, input);
		invalidate('iiif');
		return row;
	},
	async cacheManifest({ db, invalidate }, input: iiifManifestCache.CacheManifestInput) {
		await iiifManifestCache.cacheManifest(db, input);
		invalidate('iiif');
	},
	listPageCanvasLinks: ({ db }, transcriptionId: string) =>
		iiif.listPageCanvasLinks(db, transcriptionId),
	async upsertPageCanvasLink({ db, invalidate }, input: SavePageCanvasLinkInput) {
		const row = await iiifFiles.upsertPageCanvasLinkWithFiles(db, input);
		invalidate('iiif-pairings');
		return row;
	},
	async savePageCanvasLinks({ db, invalidate }, inputs: SavePageCanvasLinkInput[]) {
		const rows = await iiifFiles.savePageCanvasLinksWithFiles(db, inputs);
		invalidate('iiif-pairings');
		return rows;
	},
	async deletePageCanvasLink({ db, invalidate }, input: iiif.DeletePageCanvasLinkInput) {
		const count = await iiifFiles.deletePageCanvasLinkWithFiles(db, input);
		invalidate('iiif-pairings');
		return count;
	},
	async deletePageCanvasLinksForPage(
		{ db, invalidate },
		input: { transcriptionId: string; pageId: string }
	) {
		const count = await iiifFiles.deletePageCanvasLinksForPageWithFiles(db, input);
		invalidate('iiif-pairings');
		return count;
	},
	async deleteAllPageCanvasLinks({ db, invalidate }, transcriptionId: string) {
		const count = await iiifFiles.deleteAllPageCanvasLinksWithFiles(db, transcriptionId);
		invalidate('iiif-pairings');
		return count;
	},
	async deleteManifestSource({ db, invalidate }, input: iiif.ManifestSourceIdInput) {
		const deleted = await iiifFiles.deleteManifestSourceWithFiles(db, input);
		invalidate('iiif');
		return deleted;
	},
	findLinkedPageForCanvas: ({ db }, input: iiif.FindLinkedPageForCanvasInput) =>
		iiif.findLinkedPageForCanvas(db, input),
	listCanvasAnnotations: ({ db }, input: iiif.ListCanvasAnnotationsInput) =>
		iiif.listCanvasAnnotations(db, input),
	getCanvasAnnotation: ({ db }, input: iiif.CanvasAnnotationIdInput) =>
		iiif.getCanvasAnnotation(db, input),
	upsertCanvasAnnotation: ({ db }, input: iiif.UpsertCanvasAnnotationInput) =>
		iiifFiles.upsertCanvasAnnotationWithFiles(db, input),
	deleteCanvasAnnotation: ({ db }, input: iiif.CanvasAnnotationIdInput) =>
		iiifFiles.deleteCanvasAnnotationWithFiles(db, input),

	async createCommittedTranscriptionCheckpoint(context, input: CommitTranscriptionInput) {
		const { project_id, transcription_id } = await context.db
			.selectFrom('project_transcriptions')
			.select(['project_id', 'transcription_id'])
			.where('id', '=', input.projectTranscriptionId)
			.executeTakeFirstOrThrow();
		const checkpoint = await createCommittedTranscriptionCheckpointWithFiles(context.db, {
			...input,
			authorName: input.authorName ?? (await effectiveAuthorName(project_id)) ?? undefined,
		});
		context.scope?.({ projectId: project_id, entityId: transcription_id });
		context.invalidate('transcriptions');
		checkTranscriptionRows(context, [transcription_id]);
		return checkpoint;
	},
	async createCommittedCollationCheckpoint(
		{ db, invalidate, scope },
		input: CommitCollationInput
	) {
		const { project_id } = await db
			.selectFrom('collations')
			.select('project_id')
			.where('id', '=', input.collationId)
			.executeTakeFirstOrThrow();
		const checkpoint = await createCommittedCollationCheckpointWithFiles(db, {
			...input,
			authorName: input.authorName ?? (await effectiveAuthorName(project_id)) ?? undefined,
		});
		scope?.({ projectId: project_id, entityId: input.collationId });
		invalidate('collations');
		return checkpoint;
	},
	listCommittedTranscriptionCheckpoints: ({ db }, transcriptionId: string) =>
		listCommittedTranscriptionCheckpoints(db, transcriptionId),
	listTranscriptionVersions: ({ db }, transcriptionId: string) =>
		listTranscriptionVersions(db, transcriptionId),
	getTranscriptionSourceOptions: ({ db }, transcriptionId: string) =>
		getTranscriptionSourceOptions(db, transcriptionId),
	listCollationVersions: ({ db }, collationId: string) => listCollationVersions(db, collationId),
	async restoreTranscriptionVersion(context, transcriptionId: string, checkpointId: string) {
		await scopeDocument(context, 'transcriptions', transcriptionId);
		const previous = await restoreTranscriptionVersion(
			context.db,
			transcriptionId,
			checkpointId
		);
		context.invalidate('transcriptions', 'iiif');
		checkTranscriptionRowsLater(context, transcriptionId);
		return previous;
	},
	async replaceTranscriptionCurrent(
		context,
		transcriptionId: string,
		payload: ProjectTranscriptionPayload
	) {
		await scopeDocument(context, 'transcriptions', transcriptionId);
		await replaceTranscriptionCurrent(context.db, transcriptionId, payload);
		context.invalidate('transcriptions', 'iiif');
		checkTranscriptionRowsLater(context, transcriptionId);
	},
	async updateTranscriptionVersionNote(
		{ db, invalidate },
		transcriptionId: string,
		checkpointId: string,
		note: string | null
	) {
		await updateTranscriptionVersionNote(db, transcriptionId, checkpointId, note);
		invalidate('transcriptions');
	},
	async restoreCollationVersion(context, collationId: string, checkpointId: string) {
		await scopeDocument(context, 'collations', collationId);
		const { db, invalidate } = context;
		const previous = await restoreCollationVersion(db, collationId, checkpointId);
		invalidate('collations');
		return previous;
	},
	async replaceCollationCurrent(context, collationId: string, payload: CollationPayload) {
		await scopeDocument(context, 'collations', collationId);
		const { db, invalidate } = context;
		await replaceCollationCurrent(db, collationId, payload);
		invalidate('collations');
	},
	async updateCollationVersionNote(
		{ db, invalidate },
		collationId: string,
		checkpointId: string,
		note: string | null
	) {
		await updateCollationVersionNote(db, collationId, checkpointId, note);
		invalidate('collations');
	},
	async loadTranscriptionVersionContent(
		{ db },
		transcriptionId: string,
		checkpointId: string | null
	): Promise<unknown> {
		if (!checkpointId) return loadTranscriptionContentWithFiles(db, transcriptionId);
		const version = await loadCommittedTranscriptionCheckpointPayload(
			db,
			transcriptionId,
			checkpointId
		);
		return version.payload.content_json;
	},
	loadCollationVersionDocument: ({ db }, collationId: string, checkpointId: string | null) =>
		loadCollationVersionDocument(db, collationId, checkpointId),
	getLatestProjectCommitTimestamp: ({ db }, projectId: string) =>
		getLatestProjectCommitTimestamp(db, projectId),
	loadCommittedTranscriptionCheckpointPayload: (
		{ db },
		transcriptionId: string,
		checkpointId: string
	) => loadCommittedTranscriptionCheckpointPayload(db, transcriptionId, checkpointId),

	listPendingUploadPaths: ({ db }, context: SyncProjectContext) =>
		listPendingUploadPaths(db, context),
	async backupProject(
		{ db, invalidate, exclusive, progress, scope },
		context: SyncProjectContext,
		metadataResolution?: MetadataResolution
	) {
		scope?.({ projectId: context.projectId, origin: 'sync' });
		const provider = await createProviderForLocation(context.connectionId);
		const key = `${context.connectionId}/${context.projectId}/${context.cloudFolderId}`;
		const result = await backupProject(db, provider, context, {
			authorName: (await effectiveAuthorName(context.projectId)) ?? undefined,
			remoteCursor: lastBackups.get(key)?.remoteCursor,
			metadataResolution,
			exclusive,
			onIndexProgress: progress,
			hashedProjects,
		});
		const state = JSON.stringify([
			result.uiState,
			result.providerError ?? null,
			Boolean(result.hasConflictCopies),
		]);
		const changed =
			lastBackups.get(key)?.state !== state ||
			result.uploadedPaths.length > 0 ||
			result.downloadedPaths.length > 0 ||
			result.deletedPaths.length > 0;
		lastBackups.set(key, { remoteCursor: result.remoteCursor, state });
		if (changed) invalidate('sync-targets');
		if (result.downloadedPaths.length || result.deletedPaths.length || result.conflictCopyId) {
			invalidate('projects', 'transcriptions', 'collations', 'iiif', 'cbgm-analyses');
		}
		return result;
	},
	writeEditingPresence: (_context, projectId: string, documentId: string) =>
		writeEditingPresence(projectId, documentId),
	clearEditingPresence: (_context, projectId: string, documentId: string) =>
		clearEditingPresence(projectId, documentId),
	readEditingNotice: (_context, projectId: string, documentId: string) =>
		readEditingNotice(projectId, documentId),
	async discoverLocationProjects({ db, invalidate, exclusive, scope }, locationId: string) {
		scope?.({ origin: 'sync' });
		const provider = await createProviderForLocation(locationId);
		const result = await discoverLocationProjects(db, provider, LOCATION_ROOT_FOLDER_ID, {
			exclusive,
			failedImports,
		});
		if (result.projects.some(project => project.imported)) {
			invalidate('projects', 'transcriptions', 'collations', 'iiif', 'cbgm-analyses');
		}
		return result;
	},
	async moveProject({ db, scope, invalidate, exclusive }, projectId: string, locationId: string) {
		const placement = (await listProjectPlacements())
			.filter(isPlacedProject)
			.find(candidate => candidate.projectId === projectId);
		if (placement?.locationId === locationId) {
			throw new Error('The project already lives in this location.');
		}
		const location = await getProjectLocation(locationId);
		if (!location) throw new Error('Project location was not found.');
		const project = await exclusive(() =>
			db
				.selectFrom('projects')
				.select('storage_slug')
				.where('id', '=', projectId)
				.executeTakeFirstOrThrow()
		);
		const authorName = (await effectiveAuthorName(projectId)) ?? undefined;
		await moveProject(
			db,
			{
				projectId,
				source: placement
					? {
							provider: await createProviderForLocation(placement.locationId),
							rootFolderId: LOCATION_ROOT_FOLDER_ID,
							locationId: placement.locationId,
							folderName: placement.folderName,
						}
					: null,
				destination: {
					provider: await createProviderForLocation(location.id),
					rootFolderId: LOCATION_ROOT_FOLDER_ID,
					locationId: location.id,
					folderName: project.storage_slug,
					label: location.displayPath,
				},
				movedBy: authorName ?? 'A collaborator',
			},
			{ authorName, exclusive }
		);
		scope?.({ projectId });
		invalidate('sync-targets');
	},
	async deleteProject({ db, scope, invalidate, exclusive }, projectId: string) {
		const placement = (await listProjectPlacements())
			.filter(isPlacedProject)
			.find(candidate => candidate.projectId === projectId);
		if (placement) {
			await deleteProjectFromLocation(
				{
					provider: await createProviderForLocation(placement.locationId),
					rootFolderId: LOCATION_ROOT_FOLDER_ID,
					locationId: placement.locationId,
					folderName: placement.folderName,
				},
				{
					deletedAt: new Date().toISOString(),
					deletedBy: (await effectiveAuthorName(projectId)) ?? 'A collaborator',
				}
			);
		}
		await exclusive(() => deleteProjectLocally(db, projectId));
		scope?.({ projectId });
		invalidate(
			'projects',
			'transcriptions',
			'collations',
			'iiif',
			'cbgm-analyses',
			'sync-targets'
		);
	},
	async removeProjectsFromDevice({ db, invalidate }, placements: PlacedProject[]) {
		const result = await removeProjectsFromDevice(db, placements);
		if (result.ok)
			invalidate(
				'projects',
				'transcriptions',
				'collations',
				'iiif',
				'cbgm-analyses',
				'sync-targets'
			);
		return result;
	},
	exportProjectZip: ({ db }, projectId: string) => exportProjectZip(db, projectId),
	exportAllProjectsZip: ({ db }) => exportAllProjectsZip(db),
	async importProjectZip(
		{ db, scope, invalidate },
		bytes: Uint8Array,
		collisionMode?: ProjectZipImportCollisionMode
	) {
		const result = await importProjectZip(db, bytes, { collisionMode });
		if (result.ok) scope?.({ projectId: result.projectId });
		if (result.ok)
			invalidate('projects', 'transcriptions', 'collations', 'iiif', 'cbgm-analyses');
		return result;
	},
	async restoreReferenceEditionsArchive({ invalidate }, bytes: Uint8Array) {
		const result = await restoreReferenceEditionsZip(bytes);
		invalidate('reference-editions');
		return result;
	},

	async convertProjectToTei({ db, invalidate, progress }, projectId: string) {
		const report = await convertProjectToTei(db, projectId, {}, progress);
		if (report.status === 'converted') invalidate('all');
		return report;
	},
	async refreshChangedDocumentFiles(context, projectId: string) {
		const report = await refreshChangedDocumentFiles(
			context.db,
			projectId,
			{},
			context.progress
		);
		if (report.hashed > 0) context.invalidate('projects', 'transcriptions', 'iiif');
		for (const id of await listUnverifiedTranscriptionIds(context.db, projectId))
			checkTranscriptionRowsLater(context, id);
		return report;
	},
	listDocumentFileProblems: ({ db }, projectId: string) =>
		listDocumentFileProblems(db, projectId),

	async rebuildLocalIndex({ db, invalidate }) {
		const report = await rebuildIndexFromStore(db);
		invalidate('all');
		return report;
	},
	async restoreOrphanPrimary({ db, invalidate }, path: string) {
		const report = await restoreOrphanPrimaryToProject(db, path);
		invalidate('all');
		return report;
	},
});

/** Run outside the request queue; local database and store work goes through `exclusive`. */
export const unqueuedMethods = new Set<keyof DbApi>([
	'backupProject',
	'discoverLocationProjects',
	'moveProject',
	'deleteProject',
	'writeEditingPresence',
	'clearEditingPresence',
	'readEditingNotice',
	'createTranscription',
	'createTranscriptions',
]);

/** Unqueued methods whose `exclusive` sections yield to waiting user requests. */
export const backgroundMethods = new Set<keyof DbApi>([
	'backupProject',
	'discoverLocationProjects',
]);

function defineApi<T extends Record<string, (context: DbApiContext, ...args: never[]) => unknown>>(
	api: T
): T {
	return api;
}
