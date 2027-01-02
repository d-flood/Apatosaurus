import { page } from '@vitest/browser/context';
import { createRawSnippet } from 'svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';

import Layout from './+layout.svelte';

const mocks = vi.hoisted(() => ({
	requests: [] as string[],
	invalidate: vi.fn(async () => {}),
	startDatabase: vi.fn(),
}));

vi.mock('$app/state', () => ({
	navigating: { complete: null },
	page: { url: new URL('https://apatosaurus.test/projects/project-a/transcriptions') },
}));
vi.mock('$app/navigation', () => ({ invalidate: mocks.invalidate }));
vi.mock('$lib/shell/database-start', () => ({ startDatabase: mocks.startDatabase }));
vi.mock('$lib/db/client', () => ({
	listDocumentFileProblems: vi.fn(async () => []),
	subscribeLocalDbInvalidations: vi.fn(() => () => {}),
	convertProjectToTei: vi.fn(async (id: string) => {
		mocks.requests.push(`convert:${id}`);
		return { status: 'not-needed', files: 0 };
	}),
	refreshChangedDocumentFiles: vi.fn(async (id: string) => {
		mocks.requests.push(`refresh:${id}`);
	}),
}));
vi.mock('$lib/backup/components/ProjectStorageStatus.svelte', async () => ({
	default: (await import('$lib/shell/components/OfflineNotice.svelte')).default,
}));

const project = {
	id: 'project-a',
	storageSlug: 'project-a',
	name: 'Project A',
	description: '',
	charter: '',
	collationSettings: {},
	createdAt: '2026-01-01T00:00:00.000Z',
	updatedAt: '2026-01-01T00:00:00.000Z',
};

const children = createRawSnippet(() => ({
	render: () => '<p>Open page</p>',
	setup: () => {
		mocks.requests.push('page');
	},
}));

beforeEach(() => {
	mocks.requests.length = 0;
	mocks.invalidate.mockClear();
});

describe('project layout', () => {
	it('converts and refreshes the project after the open page requests its data', async () => {
		render(Layout, { data: { project }, children });

		await expect.element(page.getByText('Open page')).toBeVisible();
		expect(mocks.requests).toEqual(['page', 'convert:project-a', 'refresh:project-a']);
	});

	it('loads the project once the database has started', async () => {
		let started = () => {};
		mocks.startDatabase.mockReturnValue(new Promise<void>(resolve => (started = resolve)));
		const { rerender } = render(Layout, { data: { project: null }, children });

		expect(page.getByText('Open page').query()).toBeNull();
		expect(mocks.invalidate).not.toHaveBeenCalled();
		started();
		await vi.waitFor(() => expect(mocks.invalidate).toHaveBeenCalledWith('app:database-start'));

		await rerender({ data: { project } });
		await expect.element(page.getByRole('heading', { name: 'Project A' })).toBeVisible();
	});
});
