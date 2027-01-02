import { beforeEach, describe, expect, it, vi } from 'vitest';

import { load as loadCollationList } from './collation/+page';
import { load as loadProjectWorkspace } from './projects/[id]/+layout';
import { load as loadProjectRoot } from './projects/[id]/+page';
import { load as loadTranscriptionIgntp } from './transcription/(library)/igntp/+page';
import { load as loadTranscriptionList } from './transcription/(library)/+page';
import { getProject, listProjects } from '$lib/db/client';
import { databaseStart } from '$lib/shell/database-start';

vi.mock('$lib/db/client', () => ({
	getProject: vi.fn(),
	listProjects: vi.fn(),
}));

vi.mock('$lib/db/runtime', () => ({ ensureLocalDbRuntime: vi.fn(async () => {}) }));

type TestLoad = (event: {
	params?: { id: string };
	url: URL;
	depends: (key: string) => void;
}) => unknown;

async function expectRedirect(
	load: TestLoad,
	location: string,
	path = '/',
	params?: { id: string }
) {
	try {
		await load({
			params,
			url: new URL(`https://apatosaurus.test${path}`),
			depends: vi.fn(),
		});
	} catch (error) {
		expect(error).toMatchObject({ status: 302, location });
		return;
	}
	throw new Error(`Expected redirect to ${location}`);
}

beforeEach(() => {
	vi.mocked(getProject).mockReset();
	vi.mocked(listProjects).mockReset();
	databaseStart.settled = true;
	vi.unstubAllGlobals();
});

describe('project-first navigation redirects', () => {
	it('redirects the legacy transcription library to the project transcriptions section', async () => {
		stubLastOpenedProject('project-a');
		vi.mocked(listProjects).mockResolvedValue([projectOption('project-a')]);

		await expectRedirect(
			loadTranscriptionList as TestLoad,
			'/projects/project-a/transcriptions',
			'/transcription'
		);
	});

	it('opens the IGNTP library inside the import page', async () => {
		await expectRedirect(
			loadTranscriptionIgntp as unknown as TestLoad,
			'/transcription/import?projectId=p1&source=igntp',
			'/transcription/igntp?projectId=p1'
		);
	});

	it('redirects the legacy collation list to the project collations section', async () => {
		stubLastOpenedProject('project-a');
		vi.mocked(listProjects).mockResolvedValue([projectOption('project-a')]);

		await expectRedirect(
			loadCollationList as TestLoad,
			'/projects/project-a/collations',
			'/collation'
		);
	});

	it.each([
		['transcription', loadTranscriptionList],
		['collation', loadCollationList],
	] as const)(
		'redirects the legacy %s list to the picker when no projects exist',
		async (route, load) => {
			stubLastOpenedProject('deleted-project');
			vi.mocked(listProjects).mockResolvedValue([]);

			await expectRedirect(load as TestLoad, '/projects', `/${route}`);
		}
	);

	it('redirects a project root to its transcription library', async () => {
		await expectRedirect(
			loadProjectRoot as TestLoad,
			'/projects/project-a/transcriptions',
			'/projects/project-a',
			{ id: 'project-a' }
		);
	});

	it('loads a project workspace and records it as last-opened', async () => {
		const values = new Map<string, string>();
		vi.stubGlobal('localStorage', {
			getItem: (key: string) => values.get(key) ?? null,
			setItem: (key: string, value: string) => values.set(key, value),
		});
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
		vi.mocked(getProject).mockResolvedValue(project);

		await expect(
			(loadProjectWorkspace as TestLoad)({
				params: { id: 'project-a' },
				url: new URL('https://apatosaurus.test/projects/project-a/settings'),
				depends: vi.fn(),
			})
		).resolves.toEqual({ project });
		expect(values.get('lastOpenedProjectId')).toBe('project-a');
	});

	it('renders the project workspace without waiting for the database to start', async () => {
		databaseStart.settled = false;
		const depends = vi.fn();

		await expect(
			(loadProjectWorkspace as TestLoad)({
				params: { id: 'project-a' },
				url: new URL('https://apatosaurus.test/projects/project-a/transcriptions'),
				depends,
			})
		).resolves.toEqual({ project: null });
		expect(getProject).not.toHaveBeenCalled();
		expect(depends).toHaveBeenCalledWith('app:database-start');
	});

	it.each(['project-a', 'also-deleted', null])(
		'shows the missing-project chooser with last opened %s',
		async stored => {
			vi.stubGlobal('localStorage', { getItem: () => stored, setItem: vi.fn() });
			vi.mocked(getProject).mockResolvedValue(null);
			await expectRedirect(
				loadProjectWorkspace as TestLoad,
				'/projects?missing=deleted-project',
				'/projects/deleted-project/collations',
				{ id: 'deleted-project' }
			);
			expect(localStorage.setItem).not.toHaveBeenCalled();
		}
	);
});

function stubLastOpenedProject(projectId: string): void {
	vi.stubGlobal('localStorage', {
		getItem: () => projectId,
		setItem: vi.fn(),
	});
}

function projectOption(id: string) {
	return {
		id,
		storageSlug: id,
		name: id,
		description: '',
		createdAt: '2026-01-01T00:00:00.000Z',
		updatedAt: '2026-01-01T00:00:00.000Z',
	};
}
