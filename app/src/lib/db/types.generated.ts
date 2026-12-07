export interface Database {
	cbgm_analyses: CbgmAnalyses;
	collation_artifacts: CollationArtifacts;
	collation_checkpoints: CollationCheckpoints;
	collation_reading_witnesses: CollationReadingWitnesses;
	collation_readings: CollationReadings;
	collation_tokens: CollationTokens;
	collation_variation_units: CollationVariationUnits;
	collation_witnesses: CollationWitnesses;
	collations: Collations;
	document_file_fingerprints: DocumentFileFingerprints;
	document_file_problems: DocumentFileProblems;
	iiif_canvas_annotations: IiifCanvasAnnotations;
	iiif_manifest_cache: IiifManifestCache;
	iiif_manifest_sources: IiifManifestSources;
	project_transcriptions: ProjectTranscriptions;
	projects: Projects;
	sync_file_fingerprints: SyncFileFingerprints;
	sync_tombstones: SyncTombstones;
	transcription_checkpoints: TranscriptionCheckpoints;
	transcription_page_canvas_links: TranscriptionPageCanvasLinks;
	transcription_slice_chunks: TranscriptionSliceChunks;
	transcription_verse_index: TranscriptionVerseIndex;
	transcription_verse_index_state: TranscriptionVerseIndexState;
	transcriptions: Transcriptions;
}

export interface CbgmAnalyses {
	id: string | null;
	project_id: string;
	name: string;
	inputs_frozen_at: string;
	completed_at: string | null;
	coherence: string;
	global_stemma: string;
	collation_ids: string;
	witness_count: number;
}

export interface CollationArtifacts {
	id: string | null;
	collation_id: string;
	artifact_type: string;
	payload: string;
	created_at: string;
}

export interface CollationCheckpoints {
	id: string | null;
	collation_id: string;
	parent_checkpoint_id: string | null;
	content_hash: string;
	is_committed: number;
	label: string;
	commit_message: string | null;
	author_name: string;
	created_at: string;
}

export interface CollationReadingWitnesses {
	id: string | null;
	reading_id: string;
	witness_id: string;
}

export interface CollationReadings {
	id: string | null;
	variation_unit_id: string;
	reading_order: number;
	reading_text: string;
	is_lacuna: number;
	is_omission: number;
}

export interface CollationTokens {
	id: string | null;
	collation_id: string;
	witness_id: string;
	token_index: number;
	token_text: string;
}

export interface CollationVariationUnits {
	id: string | null;
	collation_id: string;
	start_index: number;
	end_index: number;
	unit_type: string;
	base_text: string;
}

export interface CollationWitnesses {
	id: string | null;
	collation_id: string;
	witness_id: string;
	content: string;
	position: number;
	project_transcription_id: string | null;
	transcription_id: string | null;
	source_kind: string;
	source_revision_id: string;
	source_content_hash: string;
	source_captured_at: string;
}

export interface Collations {
	id: string | null;
	project_id: string;
	current_revision_id: string;
	current_content_hash: string;
	title: string;
	verse_identifier: string;
	status: string;
	group_path: string;
	notes: string;
	sort_key: number;
	witness_count: number;
	variant_unit_count: number;
	unconfirmed_unit_count: number;
	conflict_of_collation_id: string;
	created_at: string;
	updated_at: string;
}

export interface DocumentFileFingerprints {
	path: string | null;
	entity_type: string;
	entity_id: string;
	size: number;
	last_modified: number;
	file_hash: string;
	content_hash: string;
	rows_verified: number;
}

export interface DocumentFileProblems {
	path: string | null;
	project_id: string;
	entity_type: string;
	entity_id: string;
	code: string;
	message: string;
	size: number;
	last_modified: number;
	detected_at: string;
}

export interface IiifCanvasAnnotations {
	id: string | null;
	transcription_id: string;
	manifest_source_id: string;
	canvas_id: string;
	page_id: string | null;
	annotation_id: string;
	annotation_kind: string | null;
	body_json: string;
	target_json: string;
	anchor_json: string;
	motivation: string;
	created_by: string | null;
	created_at: string;
	updated_at: string;
}

export interface IiifManifestCache {
	manifest_url: string | null;
	metadata_json: string;
	fetched_at: string;
}

export interface IiifManifestSources {
	id: string | null;
	transcription_id: string;
	manifest_url: string;
	label: string;
	source_kind: string;
	default_canvas_id: string | null;
	default_image_service_url: string | null;
	synthetic_canvases_json: string;
	created_at: string;
	updated_at: string;
}

export interface ProjectTranscriptions {
	id: string | null;
	project_id: string;
	transcription_id: string;
	canonical_transcription_id: string | null;
	added_at: string;
}

export interface Projects {
	id: string | null;
	storage_slug: string;
	name: string;
	description: string;
	charter: string;
	collation_settings: string;
	created_at: string;
	updated_at: string;
}

export interface SyncFileFingerprints {
	target_id: string;
	project_id: string;
	file_path: string;
	local_content_hash: string;
	local_size: number;
	local_modified_at: string;
	remote_file_id: string;
	remote_revision: string;
	remote_content_hash: string;
	remote_size: number;
	remote_modified_at: string;
	synced_at: string;
	entity_type: string;
	entity_id: string;
	revision_id: string;
	entity_content_hash: string;
}

export interface SyncTombstones {
	id: string | null;
	project_id: string | null;
	entity_type: string;
	entity_id: string;
	cloud_path: string;
	deletion_revision_id: string;
	deleted_by: string;
	deleted_at: string;
}

export interface TranscriptionCheckpoints {
	id: string | null;
	transcription_id: string;
	parent_checkpoint_id: string | null;
	format: string;
	content_hash: string;
	is_committed: number;
	label: string;
	commit_message: string | null;
	author_name: string;
	created_at: string;
}

export interface TranscriptionPageCanvasLinks {
	id: string | null;
	transcription_id: string;
	page_id: string;
	page_name_snapshot: string;
	page_order: number;
	manifest_source_id: string;
	manifest_url_snapshot: string;
	canvas_id: string;
	canvas_order: number;
	canvas_label: string;
	image_service_url: string | null;
	thumbnail_url: string | null;
	link_role: string;
	created_at: string;
	updated_at: string;
}

export interface TranscriptionSliceChunks {
	transcription_id: string;
	chunk_index: number;
	chunk_hash: string;
	chunk_deflated: Uint8Array;
}

export interface TranscriptionVerseIndex {
	id: string | null;
	transcription_id: string;
	verse_identifier: string;
	book: string;
	chapter: string;
	verse: string;
	last_indexed_at: string;
	slice_first_chunk: number | null;
	slice_last_chunk: number | null;
}

export interface TranscriptionVerseIndexState {
	transcription_id: string | null;
	indexed_content_hash: string;
	verse_count: number;
	last_indexed_at: string;
	document_shell_json: string;
	hands_json: string;
}

export interface Transcriptions {
	id: string | null;
	project_id: string;
	origin_type: string;
	origin_project_id: string | null;
	origin_transcription_id: string | null;
	origin_revision_id: string;
	origin_content_hash: string;
	origin_captured_at: string;
	current_revision_id: string;
	current_content_hash: string;
	title: string;
	siglum: string;
	description: string;
	content_json: string;
	format: string;
	created_at: string;
	updated_at: string;
	owner: string | null;
	is_public: number;
	tags: string;
	transcriber: string;
	repository: string;
	settlement: string;
	language: string;
}

