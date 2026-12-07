import { describe, expect, it } from 'vitest';

import {
	FakeDirectoryHandle,
	type FakeFileHandle,
} from '$lib/backup/providers/fake-file-system-access.spec-support';

import { cleanupStaleIndexFiles, removeCurrentIndexFiles } from './index-files';
import { INDEX_DATABASE_FILENAME } from './schema-version';

describe('cleanupStaleIndexFiles', () => {
	it('removes legacy and old versioned index files after a successful rebuild', async () => {
		const root = new FakeDirectoryHandle('');
		await root.getFileHandle('apatosaurus-index-v3.db', { create: true });
		await root.getFileHandle('apatosaurus-local-v1.db', { create: true });
		await root.getFileHandle('user-file.txt', { create: true });
		const indexDirectory = await nestedDirectory(root, 'apatosaurus/v1/index');
		await indexDirectory.getFileHandle(INDEX_DATABASE_FILENAME, { create: true });
		await indexDirectory.getFileHandle(`${INDEX_DATABASE_FILENAME}-wal`, { create: true });
		await indexDirectory.getFileHandle('apatosaurus-index-v3.db', { create: true });
		await indexDirectory.getFileHandle('apatosaurus-index-v3.db-wal', { create: true });
		await indexDirectory.getFileHandle('notes.txt', { create: true });

		const report = await cleanupStaleIndexFiles(root as unknown as FileSystemDirectoryHandle);

		expect(report.failedPaths).toEqual([]);
		expect(report.removedPaths.sort()).toEqual([
			'apatosaurus-index-v3.db',
			'apatosaurus-local-v1.db',
			'apatosaurus/v1/index/apatosaurus-index-v3.db',
			'apatosaurus/v1/index/apatosaurus-index-v3.db-wal',
		]);
		expect(await entryNames(root)).toEqual(['apatosaurus', 'user-file.txt']);
		expect(await entryNames(indexDirectory)).toEqual([
			INDEX_DATABASE_FILENAME,
			`${INDEX_DATABASE_FILENAME}-wal`,
			'notes.txt',
		]);
	});
});

describe('removeCurrentIndexFiles', () => {
	it('removes only the current nested index database and companions', async () => {
		const root = new FakeDirectoryHandle('');
		await root.getFileHandle(INDEX_DATABASE_FILENAME, { create: true });
		const indexDirectory = await nestedDirectory(root, 'apatosaurus/v1/index');
		await indexDirectory.getFileHandle(INDEX_DATABASE_FILENAME, { create: true });
		await indexDirectory.getFileHandle(`${INDEX_DATABASE_FILENAME}-wal`, { create: true });
		await indexDirectory.getFileHandle(`${INDEX_DATABASE_FILENAME}-shm`, { create: true });
		await indexDirectory.getFileHandle('apatosaurus-index-v3.db', { create: true });
		await indexDirectory.getFileHandle('notes.txt', { create: true });

		const report = await removeCurrentIndexFiles(root as unknown as FileSystemDirectoryHandle);

		expect(report.failedPaths).toEqual([]);
		expect(report.removedPaths.sort()).toEqual([
			`apatosaurus/v1/index/${INDEX_DATABASE_FILENAME}`,
			`apatosaurus/v1/index/${INDEX_DATABASE_FILENAME}-shm`,
			`apatosaurus/v1/index/${INDEX_DATABASE_FILENAME}-wal`,
		]);
		expect(await entryNames(root)).toEqual(['apatosaurus', INDEX_DATABASE_FILENAME]);
		expect(await entryNames(indexDirectory)).toEqual(['apatosaurus-index-v3.db', 'notes.txt']);
	});
});

async function nestedDirectory(
	root: FakeDirectoryHandle,
	path: string
): Promise<FakeDirectoryHandle> {
	let current = root;
	for (const segment of path.split('/').filter(Boolean)) {
		current = await current.getDirectoryHandle(segment, { create: true });
	}
	return current;
}

async function entryNames(directory: FakeDirectoryHandle): Promise<string[]> {
	const names: string[] = [];
	for await (const [name] of directory.entries() as AsyncIterableIterator<
		[string, FakeDirectoryHandle | FakeFileHandle]
	>) {
		names.push(name);
	}
	return names.sort();
}
