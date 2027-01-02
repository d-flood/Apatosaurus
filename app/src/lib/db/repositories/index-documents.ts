import type { Insertable } from 'kysely';

import {
	parseCollationPayloadTei,
	parseCollationTeiVersionHeader,
	parseTranscriptionTei,
	parseTranscriptionTeiVersion,
	type CollationPayload,
	type ProjectTranscriptionPayload,
} from '$lib/storage/formats';
import { teiContentHash } from '$lib/storage/tei-content';
import {
	collationHistoryFolder,
	joinStorePath,
	projectFolder,
	transcriptionHistoryFolder,
} from '$lib/storage/layout';
import { classifyDocumentPath, documentStorageOfPath } from '$lib/storage/document-files';
import { hashContent } from '$lib/storage/content-hash';
import {
	listDirectory,
	readTextFile,
	statFile,
	type StoreDirectoryEntry,
	type StoreOperationOptions,
} from '$lib/storage/opfs-store';
import {
	quarantineFromError,
	type StoreQuarantineReason,
	type StoreQuarantineRecord,
} from '$lib/storage/quarantine';

import type {
	CbgmAnalyses,
	CollationArtifacts,
	CollationCheckpoints,
	CollationReadingWitnesses,
	CollationReadings,
	CollationTokens,
	CollationVariationUnits,
	CollationWitnesses,
	Collations,
	DocumentFileFingerprints,
	IiifCanvasAnnotations,
	IiifManifestSources,
	ProjectTranscriptions,
	Projects,
	SyncTombstones,
	TranscriptionCheckpoints,
	TranscriptionPageCanvasLinks,
	Transcriptions,
} from '../types.generated';
import { transcriptionContentRows, type TranscriptionContentRows } from './transcriptions';
import { buildSerializedCollationProjectionRows } from '$lib/collation/collation-projection';
import { collationIndexRowsFromPayload } from './collations';
import {
	documentFingerprintRow,
	type DocumentFingerprintEntityType,
} from './document-fingerprints';

export interface RebuildRows {
	projects: Insertable<Projects>[];
	transcriptions: Insertable<Transcriptions>[];
	projectTranscriptions: Insertable<ProjectTranscriptions>[];
	iiifManifestSources: Insertable<IiifManifestSources>[];
	pageCanvasLinks: Insertable<TranscriptionPageCanvasLinks>[];
	canvasAnnotations: Insertable<IiifCanvasAnnotations>[];
	transcriptionCheckpoints: Insertable<TranscriptionCheckpoints>[];
	transcriptionContents: TranscriptionContentRows[];
	collations: Insertable<Collations>[];
	collationArtifacts: Insertable<CollationArtifacts>[];
	collationWitnesses: Insertable<CollationWitnesses>[];
	collationTokens: Insertable<CollationTokens>[];
	collationVariationUnits: Insertable<CollationVariationUnits>[];
	collationReadings: Insertable<CollationReadings>[];
	collationReadingWitnesses: Insertable<CollationReadingWitnesses>[];
	collationCheckpoints: Insertable<CollationCheckpoints>[];
	cbgmAnalyses: Insertable<CbgmAnalyses>[];
	tombstones: Insertable<SyncTombstones>[];
	documentFingerprints: Insertable<DocumentFileFingerprints>[];
}

export type IndexDocumentRequest = {
	projectSlug: string;
	projectId: string;
	primaryPath: string;
} & (
	{ kind: 'transcription' } | { kind: 'collation'; projectTranscriptionIds: Map<string, string> }
);

/** The index rows of one document and its Versions. */
export interface IndexDocument {
	rows: RebuildRows;
	quarantinedFiles: StoreQuarantineRecord[];
	versionCount: number;
}

export async function readIndexDocument(
	request: IndexDocumentRequest,
	storeOptions: StoreOperationOptions = {}
): Promise<IndexDocument> {
	const document: IndexDocument = {
		rows: createEmptyRows(),
		quarantinedFiles: [],
		versionCount: 0,
	};
	if (request.kind === 'transcription')
		await collectTranscriptionRows(request, document, storeOptions);
	else await collectCollationRows(request, document, storeOptions);
	return document;
}

async function collectTranscriptionRows(
	{ projectSlug, projectId, primaryPath: primaryRelativePath }: IndexDocumentRequest,
	document: IndexDocument,
	storeOptions: StoreOperationOptions
): Promise<void> {
	const primaryPath = joinStorePath(projectFolder(projectSlug), primaryRelativePath);
	const entityId = classifyDocumentPath(primaryRelativePath)?.entityId;
	try {
		const xml = await readTextFile(primaryPath, storeOptions);
		const payload = parseTranscriptionTei(xml);
		if (payload.project_transcription_id !== entityId) {
			recordQuarantine(document, primaryPath, {
				code: 'invalid_shape',
				message: `Transcription TEI identity ${payload.project_transcription_id} does not match ${primaryRelativePath}.`,
			});
			return;
		}
		document.rows.documentFingerprints.push(
			await readFingerprint(
				primaryPath,
				primaryRelativePath,
				'transcription',
				entityId,
				xml,
				storeOptions
			)
		);
		await pushTranscriptionRows(document.rows, projectId, payload);
	} catch (error) {
		recordQuarantine(document, primaryPath, quarantineFromError(error));
		return;
	}
	await collectTranscriptionCheckpointRows(projectSlug, entityId, document, storeOptions);
}

async function readFingerprint(
	storePath: string,
	path: string,
	entityType: DocumentFingerprintEntityType,
	entityId: string,
	xml: string,
	storeOptions: StoreOperationOptions
): Promise<Insertable<DocumentFileFingerprints>> {
	const [fileHash, contentHash, stat] = await Promise.all([
		hashContent(xml),
		teiContentHash(xml),
		statFile(storePath, storeOptions),
	]);
	return documentFingerprintRow(
		{ path, entityType, entityId, xml, fileHash, contentHash },
		stat.lastModified
	);
}

async function pushTranscriptionRows(
	rows: RebuildRows,
	projectId: string,
	payload: ProjectTranscriptionPayload
): Promise<void> {
	const indexRows = transcriptionIndexRowsFromPrimary(projectId, payload);
	const content = await transcriptionContentRows(payload.id, indexRows.contentJson);
	rows.transcriptions.push(indexRows.transcription);
	rows.projectTranscriptions.push(indexRows.projectTranscription);
	rows.transcriptionContents.push(content);
	rows.iiifManifestSources.push(...indexRows.iiifManifestSources);
	rows.pageCanvasLinks.push(...indexRows.pageCanvasLinks);
	rows.canvasAnnotations.push(...indexRows.canvasAnnotations);
}

export function transcriptionIndexRowsFromPrimary(
	projectId: string,
	payload: ProjectTranscriptionPayload,
	indexPayload: ProjectTranscriptionPayload = payload
) {
	const contentJson = JSON.stringify(indexPayload.content_json);
	const transcription = {
		id: payload.id,
		project_id: projectId,
		origin_type: indexPayload.origin.source_type,
		origin_project_id: indexPayload.origin.source_project_id,
		origin_transcription_id: indexPayload.origin.source_transcription_id,
		origin_revision_id: indexPayload.origin.source_revision_id ?? '',
		origin_content_hash: indexPayload.origin.source_content_hash ?? '',
		origin_captured_at: indexPayload.origin.source_captured_at ?? '',
		current_revision_id: payload.based_on_checkpoint?.id ?? '',
		current_content_hash: payload.based_on_checkpoint?.content_hash ?? '',
		title: indexPayload.title,
		siglum: indexPayload.siglum,
		description: indexPayload.description,
		format: indexPayload.content_format,
		created_at: indexPayload.created_at,
		updated_at: indexPayload.updated_at,
		owner: indexPayload.owner,
		is_public: indexPayload.is_public ? 1 : 0,
		tags: JSON.stringify(indexPayload.tags),
		transcriber: indexPayload.transcriber,
		repository: indexPayload.repository,
		settlement: indexPayload.settlement,
		language: indexPayload.language,
	};
	const projectTranscription = {
		id: payload.project_transcription_id,
		project_id: projectId,
		transcription_id: payload.id,
		canonical_transcription_id: payload.canonical_transcription_id,
		added_at: payload.created_at,
	};

	const iiifManifestSources = indexPayload.iiif_manifest_sources.map(source => ({
		id: source.id,
		transcription_id: payload.id,
		manifest_url: source.manifest_url,
		label: source.label,
		source_kind: source.source_kind,
		default_canvas_id: source.default_canvas_id,
		default_image_service_url: source.default_image_service_url,
		synthetic_canvases_json: JSON.stringify(source.synthetic_canvases),
		created_at: indexPayload.created_at,
		updated_at: indexPayload.updated_at,
	}));
	const pageCanvasLinks = indexPayload.page_canvas_links.map(link => ({
		id: link.id,
		transcription_id: payload.id,
		page_id: link.page_id,
		page_name_snapshot: link.page_name_snapshot,
		page_order: link.page_order,
		manifest_source_id: link.manifest_source_id,
		manifest_url_snapshot: link.manifest_url_snapshot,
		canvas_id: link.canvas_id,
		canvas_order: link.canvas_order,
		canvas_label: link.canvas_label,
		image_service_url: link.image_service_url,
		thumbnail_url: link.thumbnail_url,
		link_role: link.link_role,
		created_at: indexPayload.created_at,
		updated_at: indexPayload.updated_at,
	}));
	const canvasAnnotations = indexPayload.canvas_annotations.map(annotation => ({
		id: annotation.id,
		transcription_id: payload.id,
		manifest_source_id: annotation.manifest_source_id,
		canvas_id: annotation.canvas_id,
		page_id: annotation.page_id,
		annotation_id: annotation.annotation_id,
		annotation_kind: annotation.annotation_kind,
		body_json: JSON.stringify(annotation.body_json),
		target_json: JSON.stringify(annotation.target_json),
		anchor_json: JSON.stringify(annotation.anchor_json),
		motivation: annotation.motivation,
		created_by: annotation.created_by,
		created_at: indexPayload.created_at,
		updated_at: indexPayload.updated_at,
	}));
	return {
		transcription,
		contentJson,
		projectTranscription,
		iiifManifestSources,
		pageCanvasLinks,
		canvasAnnotations,
	};
}

async function collectCollationRows(
	{
		projectSlug,
		projectId,
		primaryPath: primaryRelativePath,
		projectTranscriptionIds,
	}: Extract<IndexDocumentRequest, { kind: 'collation' }>,
	document: IndexDocument,
	storeOptions: StoreOperationOptions
): Promise<void> {
	const { rows } = document;
	const primaryPath = joinStorePath(projectFolder(projectSlug), primaryRelativePath);
	const entityId = classifyDocumentPath(primaryRelativePath)?.entityId ?? '';
	try {
		const xml = await readTextFile(primaryPath, storeOptions);
		const payload = parseCollationPayloadTei(xml);
		if (payload.id !== entityId || payload.project_id !== projectId) {
			recordQuarantine(document, primaryPath, {
				code: 'invalid_shape',
				message: `Collation TEI identity ${payload.id} does not match ${primaryRelativePath} in project ${projectId}.`,
			});
			return;
		}
		rows.documentFingerprints.push(
			await readFingerprint(
				primaryPath,
				primaryRelativePath,
				'collation',
				entityId,
				xml,
				storeOptions
			)
		);
		const indexRows = collationIndexRowsFromPayload(projectId, payload);
		rows.collations.push(indexRows.collation);
		rows.collationArtifacts.push(indexRows.artifact);
		pushCollationProjectionRows(rows, projectTranscriptionIds, payload.id, payload);
	} catch (error) {
		recordQuarantine(document, primaryPath, quarantineFromError(error));
		return;
	}
	await collectCollationCheckpointRows(projectSlug, entityId, document, storeOptions);
}

function pushCollationProjectionRows(
	rows: RebuildRows,
	projectTranscriptionIds: Map<string, string>,
	collationId: string,
	payload: CollationPayload
): void {
	const projection = buildSerializedCollationProjectionRows(
		collationId,
		payload.document,
		projectTranscriptionIds
	);
	for (const witness of projection.witnesses) {
		rows.collationWitnesses.push({
			...witness,
			collation_id: collationId,
		});
	}
	for (const token of projection.tokens) {
		rows.collationTokens.push({
			...token,
			collation_id: collationId,
		});
	}
	for (const unit of projection.variation_units) {
		rows.collationVariationUnits.push({
			...unit,
			collation_id: collationId,
		});
	}
	for (const reading of projection.readings) {
		rows.collationReadings.push({
			...reading,
			is_lacuna: reading.is_lacuna ? 1 : 0,
			is_omission: reading.is_omission ? 1 : 0,
		});
	}
	const witnessIndexByReading = new Map<string, number>();
	for (const witness of projection.reading_witnesses) {
		const index = witnessIndexByReading.get(witness.reading_id) ?? 0;
		witnessIndexByReading.set(witness.reading_id, index + 1);
		rows.collationReadingWitnesses.push({
			id: `${witness.reading_id}:witness:${index}`,
			...witness,
		});
	}
}

async function collectTranscriptionCheckpointRows(
	projectSlug: string,
	projectTranscriptionId: string,
	document: IndexDocument,
	storeOptions: StoreOperationOptions
): Promise<void> {
	const folder = transcriptionHistoryFolder(projectSlug, projectTranscriptionId);
	const documentRows: Insertable<TranscriptionCheckpoints>[] = [];
	const entries = await listDirectoryIfExists(folder, storeOptions);
	// JSON Version files are strays from an unfinished conversion.
	const teiEntries = entries.filter(isTeiFile);
	document.versionCount = teiEntries.length;
	for (const entry of teiEntries) {
		const row = await readTeiTranscriptionVersionRow(
			projectSlug,
			projectTranscriptionId,
			entry,
			document,
			storeOptions
		);
		if (row) documentRows.push(row);
	}
	document.rows.transcriptionCheckpoints.push(...numberUnlabelledVersions(documentRows));
}

async function readTeiTranscriptionVersionRow(
	projectSlug: string,
	projectTranscriptionId: string,
	entry: StoreDirectoryEntry,
	document: IndexDocument,
	storeOptions: StoreOperationOptions
): Promise<Insertable<TranscriptionCheckpoints> | null> {
	const relativePath = entry.path.slice(projectFolder(projectSlug).length + 1);
	const versionId = classifyDocumentPath(relativePath)?.versionId;
	try {
		const xml = await readTextFile(entry.path, storeOptions);
		const header = parseTranscriptionTeiVersion(xml);
		const version = header.version;
		if (
			!version ||
			version.id !== versionId ||
			header.projectTranscriptionId !== projectTranscriptionId
		) {
			recordQuarantine(document, entry.path, {
				code: 'invalid_shape',
				message: `Transcription Version file does not record Version ${versionId} of ${projectTranscriptionId}.`,
			});
			return null;
		}
		const fingerprint = await readFingerprint(
			entry.path,
			relativePath,
			'version',
			version.id,
			xml,
			storeOptions
		);
		document.rows.documentFingerprints.push(fingerprint);
		return {
			id: version.id,
			transcription_id: header.transcriptionId,
			parent_checkpoint_id: version.parent_id,
			format: header.contentFormat,
			content_hash: fingerprint.content_hash,
			is_committed: 1,
			label: version.label,
			commit_message: version.note,
			author_name: version.author_name,
			created_at: version.created_at,
		};
	} catch (error) {
		recordQuarantine(document, entry.path, quarantineFromError(error));
		return null;
	}
}

async function collectCollationCheckpointRows(
	projectSlug: string,
	collationId: string,
	document: IndexDocument,
	storeOptions: StoreOperationOptions
): Promise<void> {
	const folder = collationHistoryFolder(projectSlug, collationId);
	const documentRows: Insertable<CollationCheckpoints>[] = [];
	const entries = await listDirectoryIfExists(folder, storeOptions);
	const teiEntries = entries.filter(isTeiFile);
	document.versionCount = teiEntries.length;
	for (const entry of teiEntries) {
		const row = await readTeiCollationVersionRow(
			projectSlug,
			collationId,
			entry,
			document,
			storeOptions
		);
		if (row) documentRows.push(row);
	}
	document.rows.collationCheckpoints.push(...numberUnlabelledVersions(documentRows));
}

async function readTeiCollationVersionRow(
	projectSlug: string,
	collationId: string,
	entry: StoreDirectoryEntry,
	document: IndexDocument,
	storeOptions: StoreOperationOptions
): Promise<Insertable<CollationCheckpoints> | null> {
	const relativePath = entry.path.slice(projectFolder(projectSlug).length + 1);
	const versionId = classifyDocumentPath(relativePath)?.versionId;
	try {
		const xml = await readTextFile(entry.path, storeOptions);
		const version = parseCollationTeiVersionHeader(xml);
		if (!version || version.id !== versionId) {
			recordQuarantine(document, entry.path, {
				code: 'invalid_shape',
				message: `Collation Version file does not record Version ${versionId} of ${collationId}.`,
			});
			return null;
		}
		const fingerprint = await readFingerprint(
			entry.path,
			relativePath,
			'version',
			version.id,
			xml,
			storeOptions
		);
		document.rows.documentFingerprints.push(fingerprint);
		return {
			id: version.id,
			collation_id: collationId,
			parent_checkpoint_id: version.parent_id,
			content_hash: fingerprint.content_hash,
			is_committed: 1,
			label: version.label,
			commit_message: version.note,
			author_name: version.author_name,
			created_at: version.created_at,
		};
	} catch (error) {
		recordQuarantine(document, entry.path, quarantineFromError(error));
		return null;
	}
}

export function numberUnlabelledVersions<
	TRow extends { id?: string | null; label?: string; created_at: string },
>(rows: TRow[]): TRow[] {
	const byDate = [...rows].sort(
		(left, right) =>
			left.created_at.localeCompare(right.created_at) ||
			(left.id ?? '').localeCompare(right.id ?? '')
	);
	return byDate.map((row, index) =>
		row.label ? row : { ...row, label: `Version ${index + 1}` }
	);
}

export async function listDirectoryIfExists(
	path: string,
	storeOptions: StoreOperationOptions
): Promise<StoreDirectoryEntry[]> {
	try {
		return await listDirectory(path, storeOptions);
	} catch (error) {
		if (isMissingStoreEntryError(error)) return [];
		throw error;
	}
}

export function recordQuarantine(
	report: Pick<IndexDocument, 'quarantinedFiles'>,
	path: string,
	quarantine: StoreQuarantineReason
): void {
	report.quarantinedFiles.push({ path, timestamp: new Date().toISOString(), ...quarantine });
}

function isTeiFile(entry: StoreDirectoryEntry): boolean {
	return entry.kind === 'file' && documentStorageOfPath(entry.name) === 'tei';
}

export function isMissingStoreEntryError(error: unknown): boolean {
	if (typeof DOMException !== 'undefined' && error instanceof DOMException) {
		return error.name === 'NotFoundError';
	}
	return error instanceof Error && /not found/i.test(error.message);
}

export function createEmptyRows(): RebuildRows {
	return {
		projects: [],
		transcriptions: [],
		projectTranscriptions: [],
		iiifManifestSources: [],
		pageCanvasLinks: [],
		canvasAnnotations: [],
		transcriptionCheckpoints: [],
		transcriptionContents: [],
		collations: [],
		collationArtifacts: [],
		collationWitnesses: [],
		collationTokens: [],
		collationVariationUnits: [],
		collationReadings: [],
		collationReadingWitnesses: [],
		collationCheckpoints: [],
		cbgmAnalyses: [],
		tombstones: [],
		documentFingerprints: [],
	};
}
