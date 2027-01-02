import { beforeEach, describe, expect, it, vi } from 'vitest';

const { createTranscription, createTranscriptions } = vi.hoisted(() => ({
	createTranscription: vi.fn(),
	createTranscriptions: vi.fn(),
}));

vi.mock('$lib/db/client', () => ({
	createTranscription,
	createTranscriptions,
}));

import { createTranscriptionRecord, createTranscriptionBatch } from './create-transcription';

const baseInput = {
	projectId: 'p1',
	title: 'Romans Witness',
	siglum: 'P46',
	transcriber: 'Editor',
	repository: 'Library',
	settlement: 'City',
	language: 'grc',
};

describe('create-transcription storage calls', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		createTranscription.mockResolvedValue('tx-single');
		createTranscriptions.mockImplementation(async (records: { title: string }[]) =>
			records.map(record => `tx-${record.title}`)
		);
	});

	it('creates a single transcription through the local DB client', async () => {
		const transcriptionId = await createTranscriptionRecord(baseInput);

		expect(transcriptionId).toBe('tx-single');
		expect(createTranscription).toHaveBeenCalledWith(
			expect.objectContaining({
				title: 'Romans Witness',
				siglum: 'P46',
				format: 'normalized_ast_v3',
				isPublic: false,
				tags: [],
			})
		);
	});

	it('needs only a name for the manuscript', async () => {
		await createTranscriptionRecord({ projectId: 'p1', siglum: ' Lavra B 64 ' });
		expect(createTranscription).toHaveBeenCalledWith(
			expect.objectContaining({ siglum: 'Lavra B 64', title: 'Lavra B 64', repository: '' })
		);
		await expect(createTranscriptionRecord({ projectId: 'p1', siglum: ' ' })).rejects.toThrow(
			'Name the manuscript'
		);
	});

	it('rejects an unresolved destination before writing', async () => {
		await expect(createTranscriptionRecord({ ...baseInput, projectId: ' ' })).rejects.toThrow(
			'Choose a project'
		);
		expect(createTranscription).not.toHaveBeenCalled();
	});

	it('publishes small records together and drains the last partial batch', async () => {
		const batch = createTranscriptionBatch();
		const settled = vi.fn();
		for (let i = 0; i < 9; i++) await batch.add({ ...baseInput, title: String(i) }, settled);
		expect(createTranscriptions).toHaveBeenCalledOnce();
		expect(createTranscriptions.mock.calls[0][0]).toHaveLength(8);
		await batch.flush();
		expect(createTranscriptions.mock.calls[1][0]).toHaveLength(1);
		expect(settled).toHaveBeenCalledTimes(9);
		expect(settled).toHaveBeenLastCalledWith({ id: 'tx-8' });
	});

	it('keeps at most four requests under way and waits for all of them on flush', async () => {
		const answers: (() => void)[] = [];
		createTranscriptions.mockImplementation(
			(records: object[]) =>
				new Promise(resolve => answers.push(() => resolve(records.map(() => 'tx'))))
		);
		const batch = createTranscriptionBatch();
		const settled = vi.fn();
		for (let i = 0; i < 31; i++) await batch.add(baseInput, settled);
		const fourth = batch.add(baseInput, settled);
		const waited = vi.fn();
		void fourth.then(waited);
		await new Promise(resolve => setTimeout(resolve));
		expect(createTranscriptions).toHaveBeenCalledTimes(4);
		expect(waited).not.toHaveBeenCalled();

		answers[2]();
		await fourth;
		expect(batch.unsettled()).toBe(24);
		const flushed = batch.flush();
		for (const answer of answers) answer();
		await flushed;
		expect(batch.unsettled()).toBe(0);
		expect(settled).toHaveBeenCalledTimes(32);
	});

	it('reports each affected record once when a batch fails and accepts the next batch', async () => {
		createTranscriptions.mockRejectedValueOnce(new Error('Storage full'));
		const batch = createTranscriptionBatch();
		const settled = vi.fn();
		await batch.add(baseInput, settled);
		await batch.add(baseInput, settled);
		await batch.flush();
		await batch.add(baseInput, settled);
		await batch.flush();
		expect(settled.mock.calls).toEqual([
			[{ error: new Error('Storage full') }],
			[{ error: new Error('Storage full') }],
			[{ id: 'tx-Romans Witness' }],
		]);
		expect(createTranscriptions).toHaveBeenCalledTimes(2);
	});
});
