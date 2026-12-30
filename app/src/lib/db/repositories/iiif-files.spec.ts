import { afterEach, beforeEach, expect, it } from 'vitest';

import { saveEditorTranscription } from '$lib/db/editor-writes';
import { MemoryStoreBackend } from '$lib/storage/memory-store-backend.spec-support';
import { createLocalDbTestHarness, type LocalDbTestHarness } from '$lib/testing/local-db-harness';
import {
	EMPTY_TRANSCRIPTION_DOC,
	TRANSCRIPTION_FORMAT,
	serializeTranscriptionDocument,
} from '$lib/transcription/content';

import { ensureManifestSourceWithFiles } from './iiif-files';
import { createProject } from './projects';
import { createTranscriptionWithFilesResult } from './transcription-files';

let harness: LocalDbTestHarness;
let backend: MemoryStoreBackend;

beforeEach(async () => {
	harness = createLocalDbTestHarness();
	backend = new MemoryStoreBackend();
	await createProject(harness.db, { id: 'p', storageSlug: 'p', name: 'P' }, { backend });
	await createTranscriptionWithFilesResult(
		harness.db,
		{
			id: 't',
			projectId: 'p',
			title: 'Witness',
			siglum: 'W',
			transcriber: 'A',
			repository: 'B',
			settlement: 'C',
			language: 'grc',
			document: EMPTY_TRANSCRIPTION_DOC,
		},
		{ backend }
	);
});

afterEach(() => harness.destroy());

function save(expectedHash?: string) {
	return saveEditorTranscription(
		harness.db,
		{
			id: 't',
			contentJson: serializeTranscriptionDocument(EMPTY_TRANSCRIPTION_DOC),
			format: TRANSCRIPTION_FORMAT,
			updatedAt: new Date().toISOString(),
			expectedHash,
		},
		{ backend }
	);
}

it('lets an open editor keep saving after images are added', async () => {
	const { workingHash } = await save();
	await ensureManifestSourceWithFiles(
		harness.db,
		{ transcriptionId: 't', manifestUrl: 'https://example.org/m.json', label: 'Images' },
		{ backend }
	);

	expect((await save(workingHash)).savedId).toBe('t');
});
