import { sql, type Kysely, type Transaction } from 'kysely';

import {
	CBGM_ANALYSIS_ENTITY_TYPE,
	CBGM_ANALYSIS_FORMAT,
	PROJECT_MANIFEST_FORMAT,
	TOMBSTONE_FORMAT,
	parseCollationPayloadTei,
	parseTranscriptionTei,
	readCanonicalDocument,
	type CbgmAnalysisMetadata,
	type CollationPayload,
	type ProjectManifestPayload,
	type ProjectTranscriptionPayload,
	type TombstonePayload,
} from '$lib/storage/formats';
import {
	cbgmFolder,
	collationHistoryFolder,
	joinStorePath,
	projectFolder,
	projectManifestFile,
	projectsFolder,
	transcriptionHistoryFolder,
} from '$lib/storage/layout';
import {
	classifyDocumentPath,
	documentCanonicalPath,
	documentStorageOfPath,
	legacyDocumentPaths,
	type DocumentKind,
} from '$lib/storage/document-files';
import {
	readTextFile,
	type StoreDirectoryEntry,
	type StoreOperationOptions,
} from '$lib/storage/opfs-store';
import { quarantineFromError, type StoreQuarantineRecord } from '$lib/storage/quarantine';
import type { JsonObject } from '$lib/storage/envelope';

import type { Database } from '../types.generated';
import { insertRows } from './insert-rows';
import { insertTranscriptionContentRows } from './transcriptions';
import { writeProjectManifestPayloadFile } from './project-files';
import { cbgmAnalysisIndexRow } from './cbgm-analyses';
import { readIndexDocuments } from '../index-document-reader';
import {
	createEmptyRows,
	isMissingStoreEntryError,
	listDirectoryIfExists,
	recordQuarantine,
	type IndexDocument,
	type IndexDocumentRequest,
	type RebuildRows,
} from './index-documents';

type DbTransaction = Transaction<Database>;

export interface IndexRebuildReport {
	projectsRestored: number;
	transcriptionsRestored: number;
	collationsRestored: number;
	transcriptionCheckpointsRestored: number;
	collationCheckpointsRestored: number;
	tombstonesRestored: number;
	quarantinedFiles: StoreQuarantineRecord[];
	orphanedFiles: OrphanedFileRecord[];
}

type OrphanedFileCode =
	| 'missing_project_manifest'
	| 'invalid_project_manifest'
	| 'unreferenced_primary'
	| 'unreferenced_working'
	| 'unreferenced_history'
	| 'unreferenced_tombstone'
	| 'unreferenced_tei'
	| 'stale_working';

interface OrphanedFileRecord {
	path: string;
	code: OrphanedFileCode;
	message: string;
	recoverable: boolean;
	projectSlug: string;
	entityType?: 'transcription' | 'collation';
	entityId?: string;
}

const INDEX_TABLE_DELETE_ORDER = [
	'sync_file_fingerprints',
	'document_file_problems',
	'document_file_fingerprints',
	'cbgm_analyses',
	'collation_reading_witnesses',
	'collation_readings',
	'collation_variation_units',
	'collation_tokens',
	'collation_witnesses',
	'collation_artifacts',
	'collation_checkpoints',
	'collations',
	'iiif_canvas_annotations',
	'transcription_page_canvas_links',
	'iiif_manifest_sources',
	'transcription_slice_chunks',
	'transcription_verse_index',
	'transcription_verse_index_state',
	'transcription_checkpoints',
	'project_transcriptions',
	'transcriptions',
	'sync_tombstones',
	'projects',
] as const satisfies ReadonlyArray<keyof Database>;

export interface IndexRebuildProgress {
	done: number;
	total: number;
	phase?: 'conversion';
}

class RebuildProgress {
	done = 0;
	total = 0;
	constructor(private readonly onProgress?: (progress: IndexRebuildProgress) => void) {}

	add(count: number) {
		this.total += count;
		this.onProgress?.({ done: this.done, total: this.total });
	}

	step(count = 1) {
		this.done += count;
		this.onProgress?.({ done: this.done, total: this.total });
	}

	finish() {
		this.onProgress?.({ done: this.total, total: this.total });
	}
}

export async function rebuildIndexFromStore(
	db: Kysely<Database>,
	storeOptions: StoreOperationOptions = {},
	onProgress?: (progress: IndexRebuildProgress) => void
): Promise<IndexRebuildReport> {
	const report = createEmptyReport();
	const progress = new RebuildProgress(onProgress);
	const rows = await collectIndexRowsFromStore(report, storeOptions, progress);

	await db.transaction().execute(async trx => {
		await clearIndexTables(trx);
		await insertIndexRows(trx, rows, progress);
		await sql`PRAGMA user_version = 0`.execute(trx);
	});
	progress.finish();

	report.projectsRestored = rows.projects.length;
	report.transcriptionsRestored = rows.transcriptions.length;
	report.collationsRestored = rows.collations.length;
	report.transcriptionCheckpointsRestored = rows.transcriptionCheckpoints.length;
	report.collationCheckpointsRestored = rows.collationCheckpoints.length;
	report.tombstonesRestored = rows.tombstones.length;
	return report;
}

export async function restoreOrphanPrimaryToProject(
	db: Kysely<Database>,
	path: string,
	storeOptions: StoreOperationOptions = {}
): Promise<IndexRebuildReport> {
	await addOrphanPrimariesToManifest([path], storeOptions);
	return rebuildIndexFromStore(db, storeOptions);
}

export async function addOrphanPrimariesToManifest(
	paths: string[],
	storeOptions: StoreOperationOptions = {}
): Promise<void> {
	if (!paths.length) return;
	const projectSlug = /^projects\/([^/]+)\//.exec(paths[0])?.[1];
	if (!projectSlug) throw new Error('Only canonical orphan primary paths can be restored.');
	const root = `${projectFolder(projectSlug)}/`;
	const manifestRead = await readCanonicalDocument<ProjectManifestPayload>(
		PROJECT_MANIFEST_FORMAT,
		await readTextFile(projectManifestFile(projectSlug), storeOptions)
	);
	if (!manifestRead.ok)
		throw new Error(`Project manifest is invalid: ${manifestRead.quarantine.message}`);
	const manifest = manifestRead.payload;
	const transcriptions = new Set(
		manifest.transcriptions.map(head => head.project_transcription_id)
	);
	const collations = new Set(manifest.collations.map(head => head.collation_id));
	for (const path of paths) {
		const relativePath = path.startsWith(root) ? path.slice(root.length) : '';
		const file = classifyDocumentPath(relativePath);
		if (!file || !(await isTeiDocumentPrimary(projectSlug, relativePath, storeOptions)))
			throw new Error('Only canonical orphan primary paths can be restored.');
		const fileId = file.entityId;

		if (file.kind === 'transcription') {
			const payload = parseTranscriptionTei(await readTextFile(path, storeOptions));
			if (payload.project_transcription_id !== fileId) {
				throw new Error('Orphan transcription identity does not match its canonical path.');
			}
			if (transcriptions.has(fileId)) {
				throw new Error(
					`Transcription ${fileId} is already present in the project manifest.`
				);
			}
			transcriptions.add(fileId);
			manifest.transcriptions.push({
				project_transcription_id: payload.project_transcription_id,
				transcription_id: payload.id,
				current_revision: payload.based_on_checkpoint && {
					id: payload.based_on_checkpoint.id,
					content_hash: payload.based_on_checkpoint.content_hash,
				},
				title: payload.title,
				siglum: payload.siglum,
				primary_path: documentCanonicalPath('transcription', fileId),
			});
		} else {
			const payload = parseCollationPayloadTei(await readTextFile(path, storeOptions));
			if (payload.id !== fileId || payload.project_id !== manifest.id) {
				throw new Error(
					'Orphan collation identity does not match its project and canonical path.'
				);
			}
			if (collations.has(fileId)) {
				throw new Error(`Collation ${fileId} is already present in the project manifest.`);
			}
			collations.add(fileId);
			manifest.collations.push({
				collation_id: payload.id,
				current_revision: payload.based_on_checkpoint && {
					id: payload.based_on_checkpoint.id,
					content_hash: payload.based_on_checkpoint.content_hash,
				},
				title: payload.title,
				verse_identifier: payload.verse_identifier,
				primary_path: documentCanonicalPath('collation', fileId),
			});
		}
	}
	manifest.transcriptions.sort((left, right) =>
		left.project_transcription_id.localeCompare(right.project_transcription_id)
	);
	manifest.collations.sort((left, right) => left.collation_id.localeCompare(right.collation_id));

	await writeProjectManifestPayloadFile(projectSlug, manifest, storeOptions);
}

// Beside a JSON document awaiting conversion, a TEI file is an older build's export.
async function isTeiDocumentPrimary(
	projectSlug: string,
	relativePath: string,
	storeOptions: StoreOperationOptions
): Promise<boolean> {
	const file = classifyDocumentPath(relativePath);
	return (
		file?.role === 'unlisted' &&
		!(await storeFileExists(
			joinStorePath(
				projectFolder(projectSlug),
				legacyDocumentPaths(file.kind, file.entityId).primary
			),
			storeOptions
		))
	);
}

async function collectIndexRowsFromStore(
	report: IndexRebuildReport,
	storeOptions: StoreOperationOptions,
	progress: RebuildProgress
): Promise<RebuildRows> {
	const rows = createEmptyRows();
	const projectEntries = await listDirectoryIfExists(projectsFolder(), storeOptions);
	for (const entry of projectEntries) {
		if (entry.kind !== 'directory') continue;
		await collectProjectRows(entry.name, rows, report, storeOptions, progress);
	}
	return rows;
}

async function collectProjectRows(
	projectSlug: string,
	rows: RebuildRows,
	report: IndexRebuildReport,
	storeOptions: StoreOperationOptions,
	progress: RebuildProgress
): Promise<void> {
	const manifestPath = projectManifestFile(projectSlug);
	const manifestExists = await storeFileExists(manifestPath, storeOptions);
	const manifest = await readCanonicalFile<ProjectManifestPayload>(
		PROJECT_MANIFEST_FORMAT,
		manifestPath,
		report,
		storeOptions
	);
	if (!manifest) {
		report.orphanedFiles.push({
			path: projectFolder(projectSlug),
			code: manifestExists ? 'invalid_project_manifest' : 'missing_project_manifest',
			message: manifestExists
				? 'Project directory has an invalid manifest. Repair the manifest before restoring its files.'
				: 'Project directory has no project.json manifest. Its files were left unchanged.',
			recoverable: false,
			projectSlug,
		});
		await recordProjectOrphans(projectSlug, null, report, storeOptions);
		return;
	}

	rows.projects.push({
		id: manifest.id,
		storage_slug: projectSlug,
		name: manifest.name,
		description: manifest.description,
		charter: manifest.charter,
		collation_settings: JSON.stringify(manifest.collation_settings),
		created_at: manifest.created_at,
		updated_at: manifest.updated_at,
	});

	// Count transcriptions twice: once when read, once when verse-indexed.
	progress.add(manifest.transcriptions.length * 2 + manifest.collations.length);
	// A JSON head awaits conversion to TEI, which indexes it when its project is opened.
	const teiPaths = (heads: Array<{ primary_path: string }>) =>
		heads.map(head => head.primary_path).filter(path => documentStorageOfPath(path) === 'tei');
	const addDocuments = async (requests: IndexDocumentRequest[]) => {
		const countRead = ({ versionCount }: IndexDocument) => {
			progress.add(versionCount);
			progress.step(versionCount + 1);
		};
		const documents = await readIndexDocuments(requests, countRead, storeOptions);
		for (const document of documents) {
			for (const table of Object.keys(rows) as Array<keyof RebuildRows>)
				for (const row of document.rows[table]) (rows[table] as unknown[]).push(row);
			report.quarantinedFiles.push(...document.quarantinedFiles);
		}
	};
	const project = { projectSlug, projectId: manifest.id };
	await addDocuments(
		teiPaths(manifest.transcriptions).map(primaryPath => ({
			...project,
			kind: 'transcription',
			primaryPath,
		}))
	);
	const projectTranscriptionIds = new Map(
		rows.projectTranscriptions
			.filter(row => row.project_id === manifest.id)
			.flatMap(row => (row.id ? [[row.transcription_id, row.id] as const] : []))
	);
	await addDocuments(
		teiPaths(manifest.collations).map(primaryPath => ({
			...project,
			kind: 'collation',
			primaryPath,
			projectTranscriptionIds,
		}))
	);

	for (const head of manifest.tombstones) {
		await collectTombstoneRow(projectSlug, head.primary_path, rows, report, storeOptions);
	}
	await collectCbgmAnalysisRows(projectSlug, manifest, rows, report, storeOptions);
	await recordProjectOrphans(projectSlug, manifest, report, storeOptions);
}

async function collectCbgmAnalysisRows(
	projectSlug: string,
	manifest: ProjectManifestPayload,
	rows: RebuildRows,
	report: IndexRebuildReport,
	storeOptions: StoreOperationOptions
): Promise<void> {
	const deleted = new Set(
		manifest.tombstones
			.filter(head => head.entity_type === CBGM_ANALYSIS_ENTITY_TYPE)
			.map(head => head.entity_id)
	);
	for (const entry of await listDirectoryIfExists(cbgmFolder(projectSlug), storeOptions)) {
		if (!isJsonFile(entry)) continue;
		const path = joinStorePath(cbgmFolder(projectSlug), entry.name);
		try {
			const result = await readCanonicalDocument<CbgmAnalysisMetadata>(
				CBGM_ANALYSIS_FORMAT,
				await readTextFile(path, storeOptions),
				{ projectPath: `cbgm/${entry.name}`, projectId: manifest.id }
			);
			if (!result.ok) recordQuarantine(report, path, result.quarantine);
			else if (!deleted.has(result.payload.id))
				rows.cbgmAnalyses.push(cbgmAnalysisIndexRow(result.payload));
		} catch (error) {
			recordQuarantine(report, path, quarantineFromError(error));
		}
	}
}

async function collectTombstoneRow(
	projectSlug: string,
	primaryRelativePath: string,
	rows: RebuildRows,
	report: IndexRebuildReport,
	storeOptions: StoreOperationOptions
): Promise<void> {
	const path = joinStorePath(projectFolder(projectSlug), primaryRelativePath);
	const payload = await readCanonicalFile<TombstonePayload>(
		TOMBSTONE_FORMAT,
		path,
		report,
		storeOptions
	);
	if (!payload) return;
	rows.tombstones.push({
		id: payload.id,
		project_id: payload.project_id,
		entity_type: payload.entity_type,
		entity_id: payload.entity_id,
		cloud_path: payload.cloud_path,
		deletion_revision_id: payload.deletion_revision_id,
		deleted_by: payload.deleted_by,
		deleted_at: payload.deleted_at,
	});
}

async function insertIndexRows(
	trx: DbTransaction,
	rows: RebuildRows,
	progress: RebuildProgress
): Promise<void> {
	await insertRows(trx, 'projects', rows.projects);
	await insertRows(trx, 'transcriptions', rows.transcriptions);
	await insertRows(trx, 'project_transcriptions', rows.projectTranscriptions);
	await insertRows(trx, 'iiif_manifest_sources', rows.iiifManifestSources);
	await insertRows(trx, 'transcription_page_canvas_links', rows.pageCanvasLinks);
	await insertRows(trx, 'iiif_canvas_annotations', rows.canvasAnnotations);
	await insertRows(trx, 'document_file_fingerprints', rows.documentFingerprints);
	await insertRows(
		trx,
		'transcription_checkpoints',
		sortCheckpointRowsByParent(rows.transcriptionCheckpoints)
	);
	for (const content of rows.transcriptionContents) {
		await insertTranscriptionContentRows(trx, content);
		progress.step();
	}
	await insertRows(trx, 'collations', rows.collations);
	await insertRows(trx, 'collation_artifacts', rows.collationArtifacts);
	await insertRows(trx, 'collation_witnesses', rows.collationWitnesses);
	await insertRows(trx, 'collation_tokens', rows.collationTokens);
	await insertRows(trx, 'collation_variation_units', rows.collationVariationUnits);
	await insertRows(trx, 'collation_readings', rows.collationReadings);
	await insertRows(trx, 'collation_reading_witnesses', rows.collationReadingWitnesses);
	await insertRows(
		trx,
		'collation_checkpoints',
		sortCheckpointRowsByParent(rows.collationCheckpoints)
	);
	await insertRows(trx, 'cbgm_analyses', rows.cbgmAnalyses);
	await insertRows(trx, 'sync_tombstones', rows.tombstones);
}

function sortCheckpointRowsByParent<
	TRow extends { id?: string | null; parent_checkpoint_id?: string | null },
>(rows: TRow[]): TRow[] {
	const byId = new Map(rows.flatMap(row => (row.id ? [[row.id, row] as const] : [])));
	const sorted: TRow[] = [];
	const visited = new Set<string>();
	const visiting = new Set<string>();

	for (const row of rows) visit(row);
	return sorted;

	function visit(row: TRow): void {
		const id = row.id;
		if (!id || visited.has(id)) return;
		if (visiting.has(id)) return;
		visiting.add(id);
		const parent = row.parent_checkpoint_id ? byId.get(row.parent_checkpoint_id) : null;
		if (parent) visit(parent);
		visiting.delete(id);
		visited.add(id);
		sorted.push(row);
	}
}

async function clearIndexTables(trx: DbTransaction): Promise<void> {
	for (const tableName of INDEX_TABLE_DELETE_ORDER) {
		await sql.raw(`DELETE FROM ${quoteIdent(tableName)}`).execute(trx);
	}
}

async function recordProjectOrphans(
	projectSlug: string,
	manifest: ProjectManifestPayload | null,
	report: IndexRebuildReport,
	storeOptions: StoreOperationOptions
): Promise<void> {
	const referencedFiles = new Set<string>([projectManifestFile(projectSlug)]);
	const referencedHistoryFolders = new Set<string>();
	const referenceDocument = (kind: DocumentKind, id: string, primaryPath: string) => {
		for (const path of [
			primaryPath,
			documentCanonicalPath(kind, id),
			legacyDocumentPaths(kind, id).working,
		])
			referencedFiles.add(joinStorePath(projectFolder(projectSlug), path));
	};
	for (const head of manifest?.transcriptions ?? []) {
		referenceDocument('transcription', head.project_transcription_id, head.primary_path);
		referencedHistoryFolders.add(
			transcriptionHistoryFolder(projectSlug, head.project_transcription_id)
		);
	}
	for (const head of manifest?.collations ?? []) {
		referenceDocument('collation', head.collation_id, head.primary_path);
		referencedHistoryFolders.add(collationHistoryFolder(projectSlug, head.collation_id));
	}
	for (const head of manifest?.tombstones ?? []) {
		referencedFiles.add(joinStorePath(projectFolder(projectSlug), head.primary_path));
	}

	for (const path of await listFilesRecursively(projectFolder(projectSlug), storeOptions)) {
		if (referencedFiles.has(path)) continue;
		if ([...referencedHistoryFolders].some(folder => path.startsWith(`${folder}/`))) continue;
		const orphan = await classifyOrphan(path, projectSlug, manifest, report, storeOptions);
		if (orphan) report.orphanedFiles.push(orphan);
	}
}

async function classifyOrphan(
	path: string,
	projectSlug: string,
	manifest: ProjectManifestPayload | null,
	report: IndexRebuildReport,
	storeOptions: StoreOperationOptions
): Promise<OrphanedFileRecord | null> {
	const relativePath = path.slice(`${projectFolder(projectSlug)}/`.length);
	const file = classifyDocumentPath(relativePath);
	if (file?.role === 'legacy') {
		if (file.versionId)
			return orphanRecord(
				path,
				projectSlug,
				'unreferenced_history',
				'History file has no manifest entity.'
			);
		return relativePath === legacyDocumentPaths(file.kind, file.entityId).working
			? orphanRecord(
					path,
					projectSlug,
					'unreferenced_working',
					'Working file has no manifest entity.'
				)
			: {
					path,
					code: 'unreferenced_primary',
					message:
						'Unreferenced primary cannot be restored automatically. It is a JSON document from before TEI.',
					recoverable: false,
					projectSlug,
					entityType: file.kind,
					entityId: file.entityId,
				};
	}
	if (file && (await isTeiDocumentPrimary(projectSlug, relativePath, storeOptions))) {
		const entityType = file.kind;
		let entityId: string | undefined;
		let recoverable = false;
		let validationMessage = '';
		try {
			const raw = await readTextFile(path, storeOptions);
			const payload =
				entityType === 'transcription'
					? parseTranscriptionTei(raw)
					: parseCollationPayloadTei(raw);
			entityId =
				entityType === 'transcription'
					? (payload as ProjectTranscriptionPayload).project_transcription_id
					: (payload as CollationPayload).id;
			const ownsProject =
				entityType === 'transcription' ||
				(payload as CollationPayload).project_id === manifest?.id;
			recoverable = Boolean(manifest && entityId === file.entityId && ownsProject);
			if (!recoverable)
				validationMessage = ' The file identity does not match this project path.';
		} catch (error) {
			const quarantine = quarantineFromError(error);
			recordQuarantine(report, path, quarantine);
			validationMessage = ` ${quarantine.message}`;
		}
		return {
			path,
			code: 'unreferenced_primary',
			message: recoverable
				? 'Valid canonical primary is not referenced by the project manifest.'
				: `Unreferenced primary cannot be restored automatically.${validationMessage}`,
			recoverable,
			projectSlug,
			entityType,
			entityId,
		};
	}
	if (file?.role === 'version') {
		return orphanRecord(
			path,
			projectSlug,
			'unreferenced_history',
			'History file has no manifest entity.'
		);
	}
	if (/^tombstones\/.+\.json$/.test(relativePath)) {
		return orphanRecord(
			path,
			projectSlug,
			'unreferenced_tombstone',
			'Tombstone is not referenced by the project manifest.'
		);
	}
	if (file?.role === 'unlisted') {
		return orphanRecord(
			path,
			projectSlug,
			'unreferenced_tei',
			'TEI sibling has no manifest entity.'
		);
	}
	return null;
}

function orphanRecord(
	path: string,
	projectSlug: string,
	code: OrphanedFileCode,
	message: string
): OrphanedFileRecord {
	return { path, code, message, recoverable: false, projectSlug };
}

async function listFilesRecursively(
	folder: string,
	storeOptions: StoreOperationOptions
): Promise<string[]> {
	const files: string[] = [];
	for (const entry of await listDirectoryIfExists(folder, storeOptions)) {
		const path = joinStorePath(folder, entry.name);
		if (entry.kind === 'file') files.push(path);
		else files.push(...(await listFilesRecursively(path, storeOptions)));
	}
	return files;
}

async function storeFileExists(
	path: string,
	storeOptions: StoreOperationOptions
): Promise<boolean> {
	try {
		await readTextFile(path, storeOptions);
		return true;
	} catch (error) {
		if (isMissingStoreEntryError(error)) return false;
		throw error;
	}
}

async function readCanonicalFile<TPayload extends JsonObject>(
	format: string,
	path: string,
	report: IndexRebuildReport,
	storeOptions: StoreOperationOptions
): Promise<TPayload | null> {
	try {
		const raw = await readTextFile(path, storeOptions);
		const result = await readCanonicalDocument<TPayload>(format, raw);
		if (result.ok) return result.payload;
		recordQuarantine(report, path, result.quarantine);
	} catch (error) {
		recordQuarantine(report, path, quarantineFromError(error));
	}
	return null;
}

function isJsonFile(entry: StoreDirectoryEntry): boolean {
	return entry.kind === 'file' && entry.name.endsWith('.json');
}

function createEmptyReport(): IndexRebuildReport {
	return {
		projectsRestored: 0,
		transcriptionsRestored: 0,
		collationsRestored: 0,
		transcriptionCheckpointsRestored: 0,
		collationCheckpointsRestored: 0,
		tombstonesRestored: 0,
		quarantinedFiles: [],
		orphanedFiles: [],
	};
}

function quoteIdent(value: string): string {
	return `"${value.replace(/"/g, '""')}"`;
}
