import { expect, test, type Page } from '@playwright/test';
import { FakeDropboxApi } from '../src/lib/backup/providers/dropbox-fake.spec-support';
import { DropboxStorageProvider } from '../src/lib/backup/providers/dropbox-provider';
import { FakeGoogleSignIn } from './fake-google-sign-in';

test.use({ serviceWorkers: 'block', viewport: { width: 1500, height: 900 } });
test.setTimeout(120_000);

const files = ['10', '2'];

async function chooseGoogle(page: Page, images: Buffer[], downloads: string[]) {
	const google = new FakeGoogleSignIn();
	await google.install(page);

	await page.route('https://apis.google.com/js/api.js', route =>
		route.fulfill({
			contentType: 'text/javascript',
			body: `
                window.gapi = { load(_, options) { options.callback(); } };
                class Builder {
                    views = [];
                    setEnableDrives(value) { this.shared = value; return this; }
                    addView(view) { this.views.push(view); return this; }
                    setCallback(callback) { this.callback = callback; return this; }
                    setOAuthToken(token) { if (!token) throw Error('No token'); return this; }
                    enableFeature(feature) { this.multi = feature; return this; }
                    setVisible() {
                        if (this.views.length !== 2 || this.views[0].shared || !this.views[1].shared)
                            throw Error('Missing personal or shared files');
                        if (!this.multi) throw Error('Expected multi-select');
                        const docs = ${JSON.stringify(files.map(id => ({ id, name: id + 'r.png', mimeType: 'image/png' })))};
                        this.callback({ action: 'picked', docs });
                    }
                }
                for (const name of ['setSelectableMimeTypes', 'setDeveloperKey', 'setAppId', 'setTitle', 'setIncludeFolders', 'setMimeTypes', 'build'])
                    Builder.prototype[name] = function() { return this; };
                window.google = { picker: {
                    ViewId: { DOCS: 'docs' }, Feature: { MULTISELECT_ENABLED: 'multi' },
                    Action: { PICKED: 'picked', CANCEL: 'cancel' }, DocsView: Builder, PickerBuilder: Builder
                }};
             `,
		})
	);

	let expired = true;
	await page.route(/^https:\/\/www\.googleapis\.com\/drive\/v3\/files\/(2|10)\?/, async route => {
		const url = new URL(route.request().url());
		const id = url.pathname.split('/').at(-1)!;
		expect(await route.request().headerValue('authorization')).toBe(
			'Bearer ' + (await google.drive.tokens.getAccessToken())
		);
		if (!url.searchParams.has('alt'))
			return route.fulfill({ json: { imageMediaMetadata: { width: 300, height: 400 } } });
		if (expired) {
			expired = false;
			return route.fulfill({ status: 401 });
		}
		downloads.push(id);
		return route.fulfill({ contentType: 'image/png', body: images[files.indexOf(id)] });
	});
	await page.goto('/data');
	await page.getByRole('button', { name: 'Sign in with Google' }).click();
	await expect(page.getByText('Google Drive/Apatosaurus', { exact: true })).toBeVisible();
	await page.goto('/transcription/new');
	await page.getByRole('textbox', { name: 'Manuscript' }).fill('My scans');
	await page.getByRole('button', { name: 'Start transcribing' }).click();
	await page.getByRole('button', { name: 'Choose from Google Drive' }).click();
}

async function chooseDropbox(page: Page, images: Buffer[], downloads: string[]) {
	const dropbox = new FakeDropboxApi({ rootNamespaceId: '123' });
	const provider = new DropboxStorageProvider({
		rootPath: '',
		tokens: dropbox.tokens,
		fetch: dropbox.fetch,
		rootNamespaceId: '123',
	});
	for (const [index, id] of files.entries())
		await provider.createFile('.', 'Scans/' + id + 'r.png', images[index]);
	await provider.createFile('.', 'Scans/notes.txt', 'notes');
	await provider.createFile('.', 'Scans/More/3r.png', images[0]);
	await page.route('**/auth/dropbox/start?*', route =>
		route.fulfill({
			status: 302,
			headers: {
				Location:
					new URL(route.request().url()).searchParams.get('return_to') +
					'#account=dropbox%3Ae2e-user&provider=dropbox',
			},
		})
	);
	await page.route('**/auth/dropbox/token*', async route =>
		route.fulfill({
			json: {
				accessToken: await dropbox.tokens.getAccessToken(),
				expiresAt: new Date(Date.now() + 3600000).toISOString(),
				scopes: ['files.metadata.read', 'files.content.read', 'files.content.write'],
			},
		})
	);
	await page.route('https://api.dropboxapi.com/2/users/get_current_account', route =>
		route.fulfill({
			json: {
				name: { display_name: 'Scholar' },
				email: 'scholar@example.com',
				root_info: { '.tag': 'team', root_namespace_id: '123', home_path: '/Scholar' },
			},
		})
	);
	await page.route(/^https:\/\/(api|content)\.dropboxapi\.com\/2\/files\//, async route => {
		const req = route.request();
		const response = await dropbox.fetch(req.url(), {
			method: req.method(),
			headers: await req.allHeaders(),
			body: req.postDataBuffer() ?? undefined,
		});
		const body = Buffer.from(await response.arrayBuffer());
		if (req.url().endsWith('/files/download') && response.ok) {
			const index = images.findIndex(image => image.equals(body));
			if (index >= 0) downloads.push(files[index]);
		}
		return route.fulfill({
			status: response.status,
			headers: Object.fromEntries(response.headers),
			body,
		});
	});
	await page.goto('/transcription/new');
	await page.getByRole('textbox', { name: 'Manuscript' }).fill('My scans');
	await page.getByRole('button', { name: 'Start transcribing' }).click();
	await page.getByRole('button', { name: 'Sign in to Dropbox' }).click();
	await page
		.getByRole('dialog', { name: 'Sync projects' })
		.getByRole('button', { name: 'Not now' })
		.click();
	await page.getByRole('button', { name: 'Choose from Dropbox' }).click();
	const scans = page.getByRole('button', { name: 'Scans', exact: true });
	await expect(scans).toBeVisible();
	dropbox.failNext('files/list_folder', 429);
	await scans.click();
	await page.getByRole('button', { name: 'Retry', exact: true }).click();
	await page.getByRole('button', { name: 'More', exact: true }).click();
	await expect(page.getByLabel('3r.png', { exact: true })).toBeVisible();
	await page.getByRole('button', { name: 'Up', exact: true }).click();
	await expect(page.getByText('notes.txt')).toHaveCount(0);
	await page.getByLabel('2r.png', { exact: true }).check();
	await page.getByRole('button', { name: /Review order/ }).click();
	await expect(page.locator('ol li')).toHaveText(['2r.png']);
	await page.getByRole('button', { name: 'Back', exact: true }).click();
	await page.getByLabel(/Select all images/).check();
	await page.getByRole('button', { name: /Review order/ }).click();
	expect(dropbox.calls).toContain('files/list_folder/continue');
	expect(dropbox.missingPathRoot).toEqual([]);
	return dropbox;
}

test('choose private Drive images, reopen the transcription and read them in filename order', async ({
	page,
}) => exerciseImages(page, 'google'));
test('choose Dropbox images and read them after a move and rename', async ({ page }) =>
	exerciseImages(page, 'dropbox'));

async function exerciseImages(page: Page, provider: 'google' | 'dropbox') {
	const images: Buffer[] = [];
	for (const color of ['#c5894a', '#ac4231']) {
		await page.setContent(`<body style="background:${color}">`);
		images.push(await page.screenshot({ clip: { x: 0, y: 0, width: 300, height: 400 } }));
	}
	const downloads: string[] = [];
	const uploads: string[] = [];
	let reading = true;
	await page.route('https://htr.apatosaurus.io/v1/**', async route => {
		const req = route.request();
		const url = new URL(req.url());
		expect(await req.headerValue('authorization')).toBe('Bearer reader');
		if (url.pathname.endsWith('/me'))
			return route.fulfill({ json: { pages: { remaining: 10 } } });
		if (req.method() === 'POST') {
			const id = files[images.findIndex(image => image.equals(req.postDataBuffer()!))];
			uploads.push(id);
			return route.fulfill({ json: { id } });
		}
		if (url.pathname.endsWith('/transcriptions'))
			return route.fulfill({ json: { transcriptions: [] } });
		const id = url.pathname.split('/').at(-1)!;
		if (reading) return route.fulfill({ json: { id, status: 'reading' } });
		const line = {
			id: 'l1',
			column: 1,
			margin: false,
			text: id === '2' ? 'αρχη' : 'λογος',
			box: [0, 0, 200, 40],
			polygon: [],
		};
		const region = {
			id: 'r1',
			type: 'lemma',
			box: [0, 0, 200, 40],
			polygon: [],
			lines: ['l1'],
		};
		return route.fulfill({
			json: {
				id,
				status: 'done',
				result: {
					gramma: '3.1.7',
					image: { width: 300, height: 400 },
					pages: [{ regions: [region], lines: [line] }],
				},
			},
		});
	});
	const dropbox =
		provider === 'dropbox'
			? await chooseDropbox(page, images, downloads)
			: await chooseGoogle(page, images, downloads);
	await expect(page.locator('ol li')).toHaveText(['2r.png', '10r.png']);
	await page.getByLabel('Reverse order').check();
	await expect(page.locator('ol li')).toHaveText(['10r.png', '2r.png']);
	await page.getByLabel('Reverse order').uncheck();
	await page.getByRole('button', { name: 'Add images', exact: true }).click();
	await expect.poll(() => downloads).toEqual(['2', '10']);
	await expect(page.getByRole('button', { name: 'HTR this image' })).toBeEnabled();
	const viewer = page.getByRole('region', { name: 'Manuscript images' });
	const renderedColor = () =>
		viewer.locator('canvas').evaluateAll(canvases =>
			canvases.map(node => {
				const canvas = node as HTMLCanvasElement;
				return Array.from(
					canvas.getContext('2d')?.getImageData(canvas.width / 2, canvas.height / 2, 1, 1)
						.data ?? []
				);
			})
		);
	await expect.poll(renderedColor).toContainEqual([172, 66, 49, 255]);
	await page.getByRole('button', { name: 'Next image', exact: true }).click();
	await expect.poll(renderedColor).toContainEqual([197, 137, 74, 255]);
	await expect(page.getByRole('button', { name: /^Go to image/ })).toHaveText('2 / 2');
	dropbox?.moveFile('/Scans/2r.png', '/Archive/Renamed.png');
	dropbox?.moveFile('/Scans/10r.png', '/Archive/Another.png');
	await page.reload();
	await expect.poll(() => downloads.length).toBeGreaterThan(2);
	await page.getByRole('button', { name: /HTR 2 unpaired images/ }).click();
	await page
		.getByLabel('Access token', { exact: true })
		.filter({ visible: true })
		.locator('input')
		.fill('reader');
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page.getByText(/10 pages left on your token/)).toBeVisible();
	expect(uploads).toEqual([]);
	await page.getByRole('button', { name: 'Start HTR' }).click();
	await expect(page.getByText(/Reading image 2r/)).toBeVisible();
	expect(uploads).toEqual(['2']);
	const pending = await page.evaluate(() => localStorage.getItem('htrReads'));
	expect(pending).toContain(
		dropbox ? 'urn:apatopwa:dropbox:id:' : 'https://drive.google.com/file/d/10/view'
	);
	expect(pending).not.toMatch(/blob:|Bearer|e2e-user|Scans/);
	reading = false;
	await page.reload();
	await expect(page.locator('.ProseMirror .page .line')).toHaveText(['αρχη', 'λογος'], {
		timeout: 30000,
	});
	await expect.poll(() => page.evaluate(() => localStorage.getItem('htrReads'))).toBe('[]');
	await page.reload();
	await expect(page.locator('.ProseMirror .page .line')).toHaveText(['αρχη', 'λογος']);
	await expect(page.getByRole('button', { name: /HTR .*unpaired/ })).toHaveCount(0);
	expect(uploads).toEqual(['2', '10']);

	if (dropbox) {
		expect(dropbox.missingPathRoot).toEqual([]);
		return;
	}
	const lines = page.locator('.ProseMirror .page .line');
	const readAgain = page.getByRole('button', { name: 'HTR this image' });
	await page.getByRole('button', { name: 'Manuscript images', exact: true }).click();
	await lines.first().click();
	await page.getByRole('button', { name: 'Image options', exact: true }).click();
	await page.getByRole('button', { name: 'Unpair from 2r', exact: true }).click();
	await readAgain.click();
	await expect(lines).toHaveText(['αρχη', 'αρχη', 'λογος']);
	await expect(readAgain).toHaveCount(0);

	page.on('dialog', dialog => dialog.accept());
	await page.getByLabel('Open transcription metadata modal').click();
	const metadata = page.locator('#transcription-metadata-modal');
	await metadata.getByText('Page Metadata (3 pages)').click();
	await metadata.getByRole('button', { name: 'Remove page 2' }).click();
	await expect(lines).toHaveText(['αρχη', 'λογος']);
	await page.keyboard.press('Escape');
	await page.getByRole('button', { name: 'Previous image', exact: true }).click();
	await readAgain.click();
	await expect(lines).toHaveText(['αρχη', 'αρχη', 'λογος']);
	expect(uploads).toEqual(['2', '10', '2', '2']);
}
