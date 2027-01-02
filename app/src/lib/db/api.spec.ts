import { describe, expect, it, vi } from 'vitest';

vi.mock('$lib/backup/provider-factory', () => ({ createProviderForLocation: async () => ({}) }));
vi.mock('$lib/backup/version-author', () => ({ effectiveAuthorName: async () => null }));
vi.mock('$lib/backup/sync-manager', async importOriginal => ({
	...(await importOriginal<typeof import('$lib/backup/sync-manager')>()),
	backupProject: async () => ({
		uiState: 'synced',
		uploadedPaths: [],
		downloadedPaths: ['cbgm/analysis-1.json'],
		deletedPaths: [],
		quarantines: [],
	}),
}));
vi.mock('$lib/backup/location-discovery', () => ({
	discoverLocationProjects: async () => ({
		locationId: 'location-1',
		projects: [{ projectId: 'project-1', folderName: 'romans', imported: true }],
	}),
}));

import { dbApi, type DbApiContext } from './api';
import * as pool from './document-pool';

function apiContext() {
	const invalidated: string[] = [];
	const context: DbApiContext = {
		db: {} as DbApiContext['db'],
		invalidate: (...domains) => invalidated.push(...domains),
		warn: () => undefined,
		exclusive: work => work(),
		defer: (_label, work) => work({} as DbApiContext['db']),
	};
	return { context, invalidated };
}

describe('database api invalidation', () => {
	it('rejects empty destinations before writing any part of a batch', async () => {
		const { context, invalidated } = apiContext();
		const record = {
			title: 'A',
			siglum: 'A',
			transcriber: 'A',
			repository: 'Library',
			settlement: 'Rome',
			language: 'grc',
			projectId: ' ',
		};
		await expect(dbApi.createTranscription(context, record)).rejects.toThrow(
			'Choose a project'
		);
		await expect(
			dbApi.createTranscriptions(context, [{ ...record, projectId: 'other' }, record])
		).rejects.toThrow('Choose a project');
		expect(invalidated).toEqual([]);
	});

	it('stores new transcriptions in request order, one request at a time', async () => {
		const prepared: (() => void)[] = [];
		vi.spyOn(pool, 'runInDocumentPool').mockImplementation(
			() => new Promise(resolve => prepared.push(() => resolve(null as never)))
		);
		const stored: ((id: string) => void)[] = [];
		const context = {
			...apiContext().context,
			exclusive: vi.fn(() => new Promise<string[]>(done => stored.push(id => done([id])))),
		} as unknown as DbApiContext;
		const record = { projectId: 'p' } as Parameters<typeof dbApi.createTranscription>[1];
		const first = dbApi.createTranscription(context, record);
		const second = dbApi.createTranscription(context, record);
		const settle = () => new Promise(resolve => setTimeout(resolve));

		prepared[1]();
		await settle();
		expect(stored).toHaveLength(0);
		prepared[0]();
		await settle();
		expect(stored).toHaveLength(1);
		stored[0]('first');
		expect(await first).toBe('first');
		await settle();
		stored[1]('second');
		expect(await second).toBe('second');
	});

	it('invalidates analyses when a sync downloads files', async () => {
		const { context, invalidated } = apiContext();

		await dbApi.backupProject(context, {
			connectionId: 'location-1',
			projectId: 'project-1',
			cloudFolderId: 'folder-1',
		});

		expect(invalidated).toContain('cbgm-analyses');
	});

	it('invalidates analyses when discovery imports a project', async () => {
		const { context, invalidated } = apiContext();

		await dbApi.discoverLocationProjects(context, 'location-1');

		expect(invalidated).toContain('cbgm-analyses');
	});
});
