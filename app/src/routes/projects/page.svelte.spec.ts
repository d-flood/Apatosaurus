import { page } from '@vitest/browser/context';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';

const mocks = vi.hoisted(() => ({
	createProjectRecord: vi.fn(),
	importProjectZip: vi.fn(),
	placeProjectInLocation: vi.fn(),
}));

function project(id: string, name: string) {
	return {
		id,
		storageSlug: id,
		name,
		description: '',
		createdAt: '2026-07-01T00:00:00.000Z',
		updatedAt: '2026-07-18T00:00:00.000Z',
	};
}

vi.mock('$lib/db/client', () => ({
	backupProject: vi.fn(),
	deleteProject: vi.fn(),
	emitLocalDbInvalidation: vi.fn(),
	moveProject: vi.fn(),

	listProjects: vi.fn(async () => [
		project('loose', 'Loose Notes'),
		project('romans', 'Romans'),
		project('galatians', 'Galatians'),
		project('acts', 'Acts'),
	]),
	importProjectZip: mocks.importProjectZip,
	subscribeLocalDbInvalidations: vi.fn(() => vi.fn()),
}));

vi.mock('$lib/project/projects', () => ({ createProjectRecord: mocks.createProjectRecord }));

vi.mock('$app/navigation', () => ({ goto: vi.fn() }));

vi.mock('$lib/db/runtime', () => ({ ensureLocalDbRuntime: vi.fn(async () => {}) }));

vi.mock('$lib/storage/project-locations', async importOriginal => ({
	...(await importOriginal<typeof import('$lib/storage/project-locations')>()),
	listProjectPlacements: vi.fn(async () => [
		{
			projectId: 'romans',
			locationId: 'desk',
			folderName: 'romans',
			needsLocationChoice: false,
		},
		{
			projectId: 'galatians',
			locationId: 'lab',
			folderName: 'galatians',
			needsLocationChoice: false,
		},
		{ projectId: 'acts', locationId: 'lab', folderName: 'acts', needsLocationChoice: false },
	]),
	listProjectLocations: vi.fn(async () => [
		{ id: 'desk', accountId: null, kind: 'device', rootFolderId: '.', displayPath: 'Desk' },
		{
			id: 'lab',
			accountId: 'account-1',
			kind: 'team',
			rootFolderId: 'root',
			displayPath: 'Lab/Apatosaurus',
		},
	]),
	listStorageAccounts: vi.fn(async () => [
		{
			id: 'account-1',
			provider: 'dropbox',
			displayName: 'Ada',
			email: 'ada@example.org',
			grantedScopes: [],
			signedIn: true,
		},
	]),
}));

vi.mock('$lib/backup/project-backup-overview', () => ({
	loadProjectBackupOverviews: vi.fn(async () => ({})),
}));

vi.mock('$lib/backup/location-connections', () => ({
	placeDiscoveredProjects: vi.fn(),
	addDeviceLocation: vi.fn(),
	reconnectDeviceLocation: vi.fn(),

	completeAccountSignIn: vi.fn(),
	placeProjectInLocation: mocks.placeProjectInLocation,
}));

vi.mock('$app/state', async () => {
	const { SvelteURL } = await import('svelte/reactivity');
	return { page: { url: new SvelteURL('http://localhost/projects') } };
});
import { page as route } from '$app/state';
vi.mock('$lib/backup/local-folder-handles', () => ({
	deleteLocalFolderHandle: vi.fn(),

	loadLocalFolderHandle: vi.fn(async () => ({})),
	hasLocalFolderReadWritePermission: vi.fn(async () => true),
}));
import { syncService } from '$lib/backup/sync-service.svelte';
async function renderPage() {
	await syncService.refreshStorage();
	return render(Page);
}

import {
	listProjectLocations,
	listStorageAccounts,
	type StorageAccount,
} from '$lib/storage/project-locations';
import { signInCompletion } from '$lib/backup/sign-in-completion.svelte';
import Page from './+page.svelte';

const deskLocation = {
	id: 'desk',
	accountId: null,
	kind: 'device' as const,
	rootFolderId: '.',
	displayPath: 'Desk',
};

const driveLocation = {
	id: 'drive',
	accountId: 'account-1',
	kind: 'personal' as const,
	rootFolderId: 'root',
	displayPath: 'Google Drive/Apatosaurus',
};

function chooseZip() {
	const input = document.querySelector('input[type="file"]') as HTMLInputElement;
	Object.defineProperty(input, 'files', {
		configurable: true,
		value: [new File(['zip'], 'project.zip', { type: 'application/zip' })],
	});
	input.dispatchEvent(new Event('change', { bubbles: true }));
}

describe('/projects grouped by location', () => {
	it('sorts projects into location groups and names individual sync issues', async () => {
		vi.spyOn(syncService, 'projectStatus').mockImplementation((projectId: string) =>
			projectId === 'acts'
				? { state: 'needs-attention', reason: 'reconnect' }
				: projectId === 'loose'
					? { state: 'saved-on-device', reason: 'browser-only' }
					: projectId === 'galatians'
						? { state: 'saved-on-device', reason: 'pending' }
						: { state: 'synced' }
		);

		await renderPage();

		const browserOnly = page.getByRole('region', { name: 'This browser only' });
		const desk = page.getByRole('region', { name: 'Desk' });
		const lab = page.getByRole('region', { name: 'Lab/Apatosaurus' });

		await expect
			.element(browserOnly.getByRole('heading', { name: 'Loose Notes' }))
			.toBeVisible();
		await expect.element(desk.getByRole('heading', { name: 'Romans' })).toBeVisible();
		await expect.element(desk.getByText('This computer')).toBeVisible();
		await expect.element(desk.getByText('Synced', { exact: true }).first()).toBeVisible();
		await expect.element(lab.getByRole('heading', { name: 'Galatians' })).toBeVisible();
		await expect.element(lab.getByRole('heading', { name: 'Acts' })).toBeVisible();
		await expect.element(lab.getByText('ada@example.org')).toBeVisible();
		await expect.element(lab.getByText('Reconnect storage')).toBeVisible();
		await expect.element(lab.getByText('Sync pending', { exact: true })).toBeVisible();
		await expect
			.element(browserOnly.getByText(/Synced|Needs attention/))
			.not.toBeInTheDocument();
		await expect
			.element(browserOnly.getByRole('heading', { name: 'This browser only' }))
			.toBeVisible();
		await expect
			.element(browserOnly.getByText('This browser only', { exact: true }).last())
			.toBeVisible();
		await expect.element(browserOnly.getByText('Saved on this device')).not.toBeInTheDocument();
		await expect
			.element(page.getByRole('combobox', { name: 'Location' }).first())
			.toHaveValue('desk');
	});
});

describe('/projects destination', () => {
	beforeEach(() => {
		vi.restoreAllMocks();
		mocks.placeProjectInLocation.mockClear();
		mocks.createProjectRecord.mockClear();
		localStorage.clear();
		sessionStorage.clear();
		route.url.hash = '';
		signInCompletion.lastCompleted = null;
	});

	const account: StorageAccount = {
		id: 'account-1',
		provider: 'google',
		displayName: 'Ada',
		email: 'ada@example.org',
		grantedScopes: [],
		signedIn: true,
	};

	it('offers a browser-only choice without an account', async () => {
		vi.mocked(listProjectLocations).mockResolvedValueOnce([]);
		vi.mocked(listStorageAccounts).mockResolvedValueOnce([]);
		await renderPage();
		await expect
			.element(page.getByRole('combobox', { name: 'Location', exact: true }))
			.toHaveValue('');
		route.url.hash = '#restore';
		await expect
			.element(page.getByRole('combobox', { name: 'Import location' }))
			.toHaveValue('');
	});

	it('identifies signed-out folders but disables them for both create and restore', async () => {
		localStorage.setItem('lastUsedLocationId', 'drive');
		vi.mocked(listProjectLocations).mockResolvedValueOnce([driveLocation]);
		vi.mocked(listStorageAccounts).mockResolvedValueOnce([{ ...account, signedIn: false }]);
		await renderPage();
		for (const label of ['Location', 'Import location']) {
			if (label === 'Import location') route.url.hash = '#restore';
			const picker = page.getByRole('combobox', { name: label, exact: true });
			await expect.element(picker).toHaveValue('');
			const option = picker
				.element()
				.querySelector('option[value="drive"]') as HTMLOptionElement;
			expect(option.disabled).toBe(true);
			expect(option.textContent).toContain('ada@example.org · Personal · Signed out');
		}
	});

	it('distinguishes identically named personal folders and asks which account to use', async () => {
		vi.mocked(listProjectLocations).mockResolvedValueOnce([
			driveLocation,
			{ ...driveLocation, id: 'drive-2', accountId: 'account-2' },
		]);
		vi.mocked(listStorageAccounts).mockResolvedValueOnce([
			account,
			{ ...account, id: 'account-2', email: 'bea@example.org' },
		]);
		await renderPage();
		const picker = page.getByRole('combobox', { name: 'Location', exact: true });
		await expect.element(picker).toHaveValue('');
		await expect.element(picker).toHaveTextContent('ada@example.org');
		await expect.element(picker).toHaveTextContent('bea@example.org');
	});

	it('keeps separate choices for create and ZIP import', async () => {
		vi.mocked(listProjectLocations).mockResolvedValue([driveLocation]);
		mocks.createProjectRecord.mockResolvedValueOnce('created');
		mocks.importProjectZip.mockResolvedValueOnce({
			ok: true,
			projectId: 'imported',
			mode: 'created',
			quarantinedFiles: [],
		});

		await renderPage();

		await expect
			.element(page.getByRole('combobox', { name: 'Location', exact: true }))
			.toHaveValue('drive');
		route.url.hash = '#restore';
		await expect
			.element(page.getByRole('combobox', { name: 'Import location' }))
			.toHaveValue('');
		route.url.hash = '#create';

		await page.getByPlaceholder('New project name').fill('Philemon');
		await page.getByRole('button', { name: 'Create', exact: true }).click();
		await vi.waitFor(() =>
			expect(mocks.placeProjectInLocation).toHaveBeenCalledWith('created', 'drive')
		);

		route.url.hash = '#restore';
		await expect.element(page.getByRole('combobox', { name: 'Import location' })).toBeVisible();
		chooseZip();
		await vi.waitFor(() => expect(localStorage.getItem('lastUsedLocationId')).toBe(''));
		expect(mocks.placeProjectInLocation).toHaveBeenCalledOnce();
	});

	it('creates a browser-only project with a note when there is no location', async () => {
		vi.mocked(listProjectLocations).mockResolvedValue([]);
		mocks.createProjectRecord.mockResolvedValueOnce('created');

		await renderPage();

		await expect
			.element(page.getByText(/Clearing site data deletes this copy/).first())
			.toBeVisible();
		await page.getByPlaceholder('New project name').fill('Philemon');
		await page.getByRole('button', { name: 'Create', exact: true }).click();
		await vi.waitFor(() => expect(mocks.createProjectRecord).toHaveBeenCalled());
		expect(mocks.placeProjectInLocation).not.toHaveBeenCalled();
	});

	it('keeps the existing placement when an import replaces a project', async () => {
		vi.mocked(listProjectLocations).mockResolvedValue([deskLocation, driveLocation]);
		mocks.importProjectZip
			.mockResolvedValueOnce({
				ok: false,
				projectId: 'romans',
				mode: 'created',
				quarantinedFiles: [],
				collision: {
					projectId: 'romans',
					localUpdatedAt: '2026-07-08T00:00:00.000Z',
					importedUpdatedAt: '2026-07-07T00:00:00.000Z',
				},
			})
			.mockResolvedValueOnce({
				ok: true,
				projectId: 'romans',
				mode: 'replaced',
				quarantinedFiles: [],
			});

		await renderPage();

		await expect
			.element(page.getByRole('combobox', { name: 'Location', exact: true }))
			.toHaveValue('');
		route.url.hash = '#restore';
		await expect.element(page.getByRole('combobox', { name: 'Import location' })).toBeVisible();
		chooseZip();
		await expect.element(page.getByText(/Romans · Desk · This computer/)).toBeInTheDocument();
		await page.getByRole('button', { name: 'Replace local project' }).click();
		await expect
			.element(page.getByText('Imported the project successfully.'))
			.toBeInTheDocument();
		expect(mocks.importProjectZip).toHaveBeenLastCalledWith(expect.any(Uint8Array), 'replace');
		expect(mocks.placeProjectInLocation).not.toHaveBeenCalled();
	});

	it('requires consent to share and never defaults to the last shared folder', async () => {
		localStorage.setItem('lastUsedLocationId', 'team');
		vi.mocked(listProjectLocations).mockResolvedValue([
			driveLocation,
			{ ...driveLocation, id: 'team', kind: 'team' },
		]);
		mocks.createProjectRecord.mockResolvedValueOnce('created');
		await renderPage();
		const picker = page.getByRole('combobox', { name: 'Location', exact: true });
		await expect.element(picker).toHaveValue('');
		await page.getByPlaceholder('New project name').fill('Philemon');
		await picker.selectOptions('team');
		const submit = page.getByRole('button', { name: 'Create', exact: true });
		await expect.element(submit).toBeDisabled();
		await page.getByRole('checkbox', { name: /Share with this folder/ }).click();
		await expect.element(submit).toBeEnabled();
		await picker.selectOptions('');
		await picker.selectOptions('team');
		await expect.element(submit).toBeDisabled();
		await page.getByRole('checkbox', { name: /Share with this folder/ }).click();
		await submit.click();
		await vi.waitFor(() =>
			expect(mocks.placeProjectInLocation).toHaveBeenCalledWith('created', 'team')
		);
	});

	it('keeps a selected account when it becomes unavailable and requires a new choice', async () => {
		vi.mocked(listProjectLocations).mockResolvedValue([driveLocation, deskLocation]);
		await renderPage();
		const picker = page.getByRole('combobox', { name: 'Location', exact: true });
		await expect.element(picker).toHaveValue('');
		await page.getByPlaceholder('New project name').fill('Philemon');
		await picker.selectOptions('drive');
		vi.mocked(listProjectLocations).mockResolvedValue([deskLocation]);
		await syncService.refreshStorage();
		await expect
			.element(page.getByRole('button', { name: 'Create', exact: true }))
			.toBeDisabled();
		await expect.element(page.getByRole('alert')).toHaveTextContent('Folder unavailable');
	});

	it('retries the failed placement without creating a second project', async () => {
		vi.mocked(listProjectLocations).mockResolvedValue([driveLocation]);
		mocks.createProjectRecord.mockResolvedValueOnce('created');
		mocks.placeProjectInLocation.mockRejectedValueOnce(new Error('Connection interrupted'));
		await renderPage();
		await page.getByPlaceholder('New project name').fill('Philemon');
		await page.getByRole('button', { name: 'Create', exact: true }).click();
		await expect.element(page.getByRole('alert')).toHaveTextContent('Connection interrupted');
		await page.getByRole('button', { name: 'Retry connection' }).click();
		await vi.waitFor(() => expect(mocks.placeProjectInLocation).toHaveBeenCalledTimes(2));
		expect(mocks.placeProjectInLocation).toHaveBeenLastCalledWith('created', 'drive');
		expect(mocks.createProjectRecord).toHaveBeenCalledOnce();
	});

	it('switches the destination to the location of a sign-in completed here', async () => {
		localStorage.setItem('lastUsedLocationId', 'desk');
		vi.mocked(listProjectLocations).mockResolvedValue([deskLocation, driveLocation]);

		await renderPage();

		const picker = page.getByRole('combobox', { name: 'Location' }).first();
		await expect.element(picker).toHaveValue('desk');
		signInCompletion.lastCompleted = {
			accountId: 'account-1',
			provider: 'google',
			location: driveLocation,
			driveAccess: false,
		};
		await expect.element(picker).toHaveValue('drive');
	});
});
