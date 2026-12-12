import { expect, it, vi } from 'vitest';
import type { DbApiContext } from './api';
import { checkTranscriptionRows } from './transcription-read-back';

vi.mock('./repositories/transcription-files', () => ({
	verifyTranscriptionIndexRows: async (_db: unknown, id: string) => ({
		status: 'corrected',
		projectId: 'project-' + id,
		warnings: [],
	}),
}));

function context(): DbApiContext {
	return {
		db: {} as DbApiContext['db'],
		scope: vi.fn(),
		invalidate: vi.fn(),
		warn: vi.fn(),
		exclusive: work => work(),
		defer: (_label, work) => work({} as DbApiContext['db']),
	};
}

it('reports queued index corrections to the affected project and document', async () => {
	const first = context();
	const second = context();
	checkTranscriptionRows(first, ['a']);
	checkTranscriptionRows(second, ['b']);
	await vi.waitFor(() => expect(second.invalidate).toHaveBeenCalledOnce());
	expect(first.scope).toHaveBeenCalledExactlyOnceWith({ projectId: 'project-a', entityId: 'a' });
	expect(second.scope).toHaveBeenCalledExactlyOnceWith({ projectId: 'project-b', entityId: 'b' });
});
