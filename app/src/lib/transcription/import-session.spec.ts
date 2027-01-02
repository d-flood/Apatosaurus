import { beforeEach, expect, it, vi } from 'vitest';

const { createTranscriptions } = vi.hoisted(() => ({ createTranscriptions: vi.fn() }));

vi.mock('svelte', async original => ({ ...(await original<object>()), onMount: vi.fn() }));
vi.mock('$lib/db/client', () => ({
	createTranscriptions,
	listProjectTranscriptionOptions: async () => [],
}));
vi.mock('$lib/db/runtime', () => ({ checkpointLocalDb: async () => {} }));
vi.mock('$lib/project/destination', () => ({
	openDestination: async (project: object) => project,
}));

import { ImportSession, type ImportSource } from './import-session.svelte';
import type { PreparedTeiImport } from './tei-import';

const source = (fileName: string, key: string): ImportSource => ({
	fileName,
	read: async () =>
		({
			document: { type: 'transcriptionDocument', pages: [] },
			metadata: { siglum: key, title: fileName },
			matchKeys: [key],
		}) as unknown as PreparedTeiImport,
});

async function importAll(sources: ImportSource[]) {
	const session = new ImportSession();
	session.choose({ id: 'p', name: 'P' } as never);
	await vi.waitFor(() => expect(session.existing).not.toBeNull());
	await session.run(sources);
	return session;
}

beforeEach(() => {
	createTranscriptions
		.mockReset()
		.mockImplementation(async (records: { title: string }[]) =>
			records.map(record => `tx-${record.title}`)
		);
});

it('imports the first of two files for the same manuscript', async () => {
	const session = await importAll([source('a', '01'), source('b', '01'), source('c', '02')]);
	expect(session.results.map(result => [result.status, result.id])).toEqual([
		['created', 'tx-a'],
		['repeated', undefined],
		['created', 'tx-c'],
	]);
	expect(session.progress).toEqual({ done: 3, total: 3 });
});

it('imports the second file for a manuscript when the first could not be stored', async () => {
	createTranscriptions.mockRejectedValueOnce(new Error('Storage full'));
	const session = await importAll([source('a', '01'), source('b', '01')]);
	expect(session.results.map(result => [result.status, result.error])).toEqual([
		['failed', 'Storage full'],
		['created', undefined],
	]);
});
