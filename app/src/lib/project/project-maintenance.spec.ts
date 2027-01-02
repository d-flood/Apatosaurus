import { expect, it, vi } from 'vitest';

import { convertProjectToTei, refreshChangedDocumentFiles } from '$lib/db/client';
import { notificationCenter } from '$lib/shell/notification-center.svelte';
import { maintainProject } from './project-maintenance';

vi.mock('$lib/db/client', () => ({
	convertProjectToTei: vi.fn(),
	refreshChangedDocumentFiles: vi.fn(async () => undefined),
}));

it('requests the changed-file refresh behind TEI conversion and reports a failed conversion', async () => {
	vi.mocked(convertProjectToTei).mockResolvedValue({
		status: 'failed',
		files: 1,
		failure: { entity: 'P46', path: 'transcriptions/a.json', difference: 'Text differs.' },
	} as Awaited<ReturnType<typeof convertProjectToTei>>);

	maintainProject('project-a');

	expect(vi.mocked(convertProjectToTei).mock.invocationCallOrder[0]).toBeLessThan(
		vi.mocked(refreshChangedDocumentFiles).mock.invocationCallOrder[0]
	);
	await vi.waitFor(() =>
		expect(notificationCenter.items).toContainEqual(
			expect.objectContaining({ id: 'tei-conversion:project-a', tone: 'warning' })
		)
	);
});
