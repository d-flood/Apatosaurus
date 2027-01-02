import { afterEach, beforeEach, expect, it } from 'vitest';

import { createLocalDbTestHarness, type LocalDbTestHarness } from '$lib/testing/local-db-harness';
import { insertRows } from './insert-rows';

let harness: LocalDbTestHarness;

beforeEach(() => {
	harness = createLocalDbTestHarness();
});

afterEach(async () => {
	await harness.destroy();
});

it('inserts more rows than one statement can bind, in order', async () => {
	const rows = Array.from({ length: 5000 }, (_, index) => ({
		path: `transcriptions/${index}.tei.xml`,
		entity_type: 'transcription',
		entity_id: String(index),
		size: index,
		last_modified: 0,
		file_hash: 'sha256:file',
		content_hash: 'sha256:content',
		rows_verified: 1,
	}));

	await insertRows(harness.db, 'document_file_fingerprints', rows);

	expect(
		await harness.db
			.selectFrom('document_file_fingerprints')
			.selectAll()
			.orderBy('rowid' as 'path')
			.execute()
	).toEqual(rows);
});

it('inserts nothing for no rows', async () => {
	await insertRows(harness.db, 'document_file_fingerprints', []);

	expect(await harness.db.selectFrom('document_file_fingerprints').selectAll().execute()).toEqual(
		[]
	);
});
