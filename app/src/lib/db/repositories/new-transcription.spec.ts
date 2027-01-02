import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { MemoryStoreBackend } from '$lib/storage/memory-store-backend.spec-support';
import { createLocalDbTestHarness } from '$lib/testing/local-db-harness';

import { prepareNewTranscription } from './new-transcription';
import { createProject } from './projects';
import { insertNewTranscriptions } from './transcription-files';
import type { CreateTranscriptionInput } from './transcriptions';
import { verseMilestones } from './verse-milestones.spec-support';

const input = {
	id: 't',
	projectTranscriptionId: 'pt',
	projectId: 'p',
	title: ' Witness ',
	siglum: 'W',
	transcriber: 'A',
	repository: 'B',
	settlement: 'C',
	language: 'grc',
	tags: ['x'],
	createdAt: '2026-01-01T00:00:00.000Z',
	document: {
		type: 'transcriptionDocument',
		pages: [
			{
				type: 'page',
				id: 'page-1',
				pageName: '1r',
				columns: [
					{
						type: 'column',
						number: 1,
						lines: [
							{
								type: 'line',
								number: 1,
								items: [
									...verseMilestones(['Romans 1:1']),
									{ type: 'text', text: 'παῦλος', marks: [] },
								],
							},
						],
					},
				],
			},
		],
	},
} as unknown as CreateTranscriptionInput & { projectId: string };

async function stored(prepare: boolean) {
	const harness = createLocalDbTestHarness();
	const backend = new MemoryStoreBackend();
	const randomUUID = vi.spyOn(crypto, 'randomUUID');
	try {
		await createProject(harness.db, { id: 'p', storageSlug: 'p', name: 'P' }, { backend });
		randomUUID.mockImplementation(() => 'generated' as never);
		await insertNewTranscriptions(
			harness.db,
			[input],
			[prepare ? await prepareNewTranscription(input) : null],
			{ backend }
		);
		const rows = await Promise.all(
			(
				[
					'transcriptions',
					'project_transcriptions',
					'transcription_verse_index',
					'transcription_slice_chunks',
					'transcription_verse_index_state',
					'transcription_checkpoints',
				] as const
			).map(table => harness.db.selectFrom(table).selectAll().execute())
		);
		const files = [...backend.files].filter(([path]) => path.endsWith('.xml'));
		return { files, rows };
	} finally {
		randomUUID.mockRestore();
		await harness.destroy();
	}
}

beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }));
afterEach(() => vi.useRealTimers());

it('stores a prepared transcription as the database would', async () => {
	const prepared = await stored(true);
	const direct = await stored(false);
	expect(prepared.files).toHaveLength(2);
	expect(prepared).toEqual(direct);
});
