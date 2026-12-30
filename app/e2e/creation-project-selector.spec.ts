import { expect, test, type Browser, type Page } from '@playwright/test';
import { SharedFolderServer } from './shared-folder-server';
import { startTranscribing } from './editor-helpers';

test.setTimeout(120_000);

test('bare creation pages use the last-opened project and honor a changed destination', async ({
	page,
}) => {
	await createProject(page, 'Creation Project One');
	const lastOpenedProjectId = await createProject(page, 'Creation Project Two');
	const switchedProjectId = await createProject(page, 'Creation Project Three');
	await page.evaluate(projectId => {
		localStorage.setItem('lastOpenedProjectId', projectId);
	}, lastOpenedProjectId);

	await page.goto('/transcription/new');
	const transcriptionProject = page.getByRole('combobox', { name: 'Project' });
	await expect(transcriptionProject).toHaveValue(lastOpenedProjectId);
	await transcriptionProject.selectOption(switchedProjectId);
	await startTranscribing(page, 'Switched Project Witness', 'SPW');

	await page.goto(`/projects/${switchedProjectId}/transcriptions`);
	await expect(page.getByText('Switched Project Witness', { exact: true }).first()).toBeVisible();
	await page.evaluate(projectId => {
		localStorage.setItem('lastOpenedProjectId', projectId);
	}, lastOpenedProjectId);

	await page.goto('/collation/new');
	await expect(page.getByRole('combobox', { name: 'Project' })).toHaveValue(lastOpenedProjectId);
});

test('opening a form never creates a project or silently redirects a missing project', async ({
	page,
}) => {
	const projectId = await createProject(page, 'Chosen project');
	await createProject(page, 'Other project');
	await page.goto(`/transcription/new?projectId=${projectId}`);
	const destination = page.getByRole('combobox', { name: 'Project' });
	await expect(destination).toHaveValue(projectId);
	await page.goto('/transcription/new?projectId=removed');
	await expect(page.getByText(/That project is unavailable/)).toBeVisible();
	await expect(destination).toHaveValue('');
	await page.getByRole('textbox', { name: 'Manuscript' }).fill('OW');
	const submit = page.getByRole('button', { name: 'Start transcribing' });
	await expect(submit).toBeDisabled();
	await destination.selectOption(projectId);
	await expect(submit).toBeEnabled();
	await page.goto('/projects');
	await expect(page.getByRole('heading', { name: 'Chosen project' })).toBeVisible();
	await expect(page.getByRole('heading', { name: 'My work' })).toHaveCount(0);
});

test('imports freeze the destination and check for duplicates within that project', async ({
	page,
}) => {
	const first = await createProject(page, 'First destination');
	const second = await createProject(page, 'Second destination');
	await page.goto(`/transcription/import?projectId=${first}&source=igntp`);
	const destination = page.getByRole('combobox', { name: 'Add to project' });
	await expect(destination).toHaveValue(first);
	const file = 'NT_GRC_P118_Rom.xml';
	await page.getByRole('searchbox', { name: 'Search the IGNTP library' }).fill(file);
	const witness = page.getByRole('checkbox', { name: file });
	await witness.check();
	const pending = page.waitForRequest('**/' + file);
	const gate = Promise.withResolvers<void>();
	await page.route('**/' + file, async route => {
		await gate.promise;
		await route.continue();
	});
	await page.getByRole('button', { name: 'Add 1 transcription' }).click();
	try {
		await pending;
		await expect(destination).toBeDisabled();
	} finally {
		gate.resolve();
	}
	await expect(page.getByRole('link', { name: 'See all transcriptions' })).toHaveAttribute(
		'href',
		`/projects/${first}/transcriptions`,
		{ timeout: 30_000 }
	);
	await expect(witness).toBeDisabled();
	await destination.selectOption(second);
	await expect(witness).toBeEnabled();
	await destination.selectOption(first);
	await expect(witness).toBeDisabled();
});

test('first creation with no projects uses My work', async ({ page }) => {
	await page.goto('/transcription/new');
	await expect(page.getByRole('combobox', { name: 'Project' })).toHaveCount(0);
	await startTranscribing(page, 'First Run Witness', 'FRW');

	await page.goto('/projects');
	await expect(page.getByRole('heading', { name: 'My work' })).toBeVisible();
	await page.getByRole('link', { name: 'Open', exact: true }).click();
	await expect(page.getByText('First Run Witness', { exact: true }).first()).toBeVisible();
});

test('creating a project keeps the browser option alongside a computer folder', async ({
	browser,
	baseURL,
}) => {
	const sharedFolder = new SharedFolderServer();
	const page = await newFolderContextPage(browser, sharedFolder, baseURL);

	await page.goto('/projects');
	await expect(page.getByPlaceholder('New project name')).toBeVisible();
	const location = page.getByRole('combobox', { name: 'Location', exact: true });
	await expect(location).toHaveValue('');
	await expect(page.getByText(/Clearing site data/).first()).toBeVisible();
	await createProject(page, 'Browser Only Project');

	await addFolderLocation(page, 'Desk Folder');
	await page.goto('/projects');
	await expect(page.getByPlaceholder('New project name')).toBeVisible();
	await expect(location).toHaveValue('');
	await location.selectOption({ label: 'Desk Folder · This computer' });
	await page.getByPlaceholder('New project name').fill('Desk Project');
	await page.getByRole('button', { name: 'Create', exact: true }).click();
	await expect(page).toHaveURL(/\/projects\/[^/]+\/transcriptions$/);
	await expect(page.getByRole('heading', { name: 'Desk Project', level: 1 })).toBeVisible();
	await expect(page.getByRole('link', { name: /Desk Folder · This computer/ })).toBeVisible();
	await page.goto('/projects');
	await expect(
		page
			.getByRole('region', { name: 'This browser only' })
			.getByRole('heading', { name: 'Browser Only Project' })
	).toBeVisible();
	await expect(
		page
			.getByRole('region', { name: 'Desk Folder' })
			.getByRole('heading', { name: 'Desk Project' })
	).toBeVisible();
});

test('two eligible folders require a choice before remembering the last used', async ({
	browser,
	baseURL,
}) => {
	const sharedFolder = new SharedFolderServer();
	const page = await newFolderContextPage(browser, sharedFolder, baseURL);
	await addFolderLocation(page, 'Desk Folder');
	sharedFolder.forgetLocationMarker();
	await addFolderLocation(page, 'Lab Folder');

	await page.goto('/projects');
	const location = page.getByRole('combobox', { name: 'Location', exact: true });
	await expect(location).toHaveValue('');
	await location.selectOption({ label: 'Lab Folder · This computer' });
	await expect(location.locator('option:checked')).toHaveText('Lab Folder · This computer');
	await page.getByPlaceholder('New project name').fill('Lab Project');
	await page.getByRole('button', { name: 'Create' }).click();
	await expect(page).toHaveURL(/\/projects\/[^/]+\/transcriptions$/);
	await expect(page.getByRole('heading', { name: 'Lab Project' })).toBeVisible();

	await page.goto('/projects');
	await expect(location.locator('option:checked')).toHaveText('Lab Folder · This computer');
	await expect(
		page
			.getByRole('region', { name: 'Lab Folder' })
			.getByRole('heading', { name: 'Lab Project' })
	).toBeVisible();
});

async function newFolderContextPage(
	browser: Browser,
	sharedFolder: SharedFolderServer,
	baseURL: string | undefined
): Promise<Page> {
	const context = await browser.newContext({ baseURL });
	await context.addInitScript(() => {
		Object.defineProperty(window, 'showDirectoryPicker', {
			configurable: true,
			value: async () => ({
				kind: 'directory',
				name: (window as Window & { e2eFolderName?: string }).e2eFolderName,
				queryPermission: async () => 'granted',
				requestPermission: async () => 'granted',
			}),
		});
	});
	await context.route('**/__e2e-shared-folder', route => sharedFolder.handle(route));
	return context.newPage();
}

async function addFolderLocation(page: Page, name: string): Promise<void> {
	await page.goto('/data#advanced');
	await page.evaluate(folderName => {
		(window as Window & { e2eFolderName?: string }).e2eFolderName = folderName;
	}, name);
	await page.getByRole('button', { name: 'Add folder on this computer' }).click();
	await expect(page.getByRole('listitem').filter({ hasText: name })).toBeVisible({
		timeout: 30_000,
	});
}

async function createProject(page: Page, name: string): Promise<string> {
	await page.goto('/projects');
	await expect(page.getByRole('heading', { name: 'Projects' })).toBeVisible();
	const input = page.getByPlaceholder('New project name');
	await input.fill(name);
	await input.press('Enter');
	await expect(page).toHaveURL(/\/projects\/[^/]+\/transcriptions$/);
	await expect(page.getByRole('heading', { name })).toBeVisible();
	const href = await page.getByRole('link', { name: 'New transcription' }).getAttribute('href');
	const projectId = new URL(href!, page.url()).searchParams.get('projectId');
	if (!projectId) throw new Error(`New transcription link did not identify ${name}`);
	return projectId;
}
