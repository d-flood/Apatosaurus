import { createHash } from 'node:crypto';
import { expect, test } from '@playwright/test';

const CSNTM = 'https://collections.csntm.org';
const SERVICE = `${CSNTM}/image-service/iiif/GA1/default/1r/1.jpg`;
const SIGNED_IN_AT_CSNTM = {
	name: 'sessionid',
	value: 'csntm',
	domain: 'collections.csntm.org',
	path: '/',
	secure: true,
	sameSite: 'None',
} as const;
const TILE = Buffer.from(
	'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
	'base64'
);

const manifest = {
	'@context': 'http://iiif.io/api/presentation/3/context.json',
	id: `${CSNTM}/image-service/iiif/artifacts/GA1/default/manifest/`,
	type: 'Manifest',
	label: { en: ['GA 1'] },
	items: [
		{
			id: `${CSNTM}/canvas/1`,
			type: 'Canvas',
			label: { en: ['1r'] },
			thumbnail: [{ id: `${CSNTM}/thumbnail/1r.jpg`, type: 'Image' }],
			width: 8192,
			height: 8192,
			items: [
				{
					id: `${CSNTM}/canvas/1/page`,
					type: 'AnnotationPage',
					items: [
						{
							id: `${CSNTM}/canvas/1/image`,
							type: 'Annotation',
							motivation: 'painting',
							target: `${CSNTM}/canvas/1`,
							body: {
								id: `${SERVICE}/full/max/0/default.jpg`,
								type: 'Image',
								format: 'image/jpeg',
								width: 8192,
								height: 8192,
								service: [
									{ id: SERVICE, type: 'ImageService3', profile: 'level0' },
								],
							},
						},
					],
				},
			],
		},
	],
};

test('opens a restricted CSNTM image after signing in there, without third-party cookies', async ({
	page,
	context,
}) => {
	test.setTimeout(120_000);
	const signed = () => `/image-service/t/v2.${signature}.abc/ptif/1`;
	const tiles: string[] = [];
	const cookies = new Map<string, string | undefined>();
	let signature = 1;
	let challenge = '';
	await context.addCookies([SIGNED_IN_AT_CSNTM]);
	await context.route(`${CSNTM}/**`, async route => {
		const request = route.request();
		const url = new URL(request.url());
		cookies.set(url.pathname, (await request.allHeaders()).cookie);
		const headers = {
			'access-control-allow-origin': '*',
			'access-control-allow-headers': 'authorization',
		};
		if (request.method() === 'OPTIONS') return route.fulfill({ headers });
		if (url.pathname.endsWith('/manifest/')) return route.fulfill({ headers, json: manifest });
		if (url.pathname.startsWith('/thumbnail/'))
			return route.fulfill({ headers, contentType: 'image/png', body: TILE });
		if (url.pathname === '/oauth/authorize/') {
			challenge = url.searchParams.get('code_challenge')!;
			const back = new URL(url.searchParams.get('redirect_uri')!);
			back.searchParams.set('code', 'one-time');
			back.searchParams.set('state', url.searchParams.get('state')!);
			return route.fulfill({
				headers: { 'cross-origin-opener-policy': 'same-origin' },
				contentType: 'text/html',
				body: `<a href="${back.href.replaceAll('&', '&amp;')}">Allow</a>`,
			});
		}
		if (url.pathname === '/oauth/token/') {
			const form = new URLSearchParams(request.postData()!);
			const verifier = form.get('code_verifier')!;
			const matches =
				form.get('code') === 'one-time' &&
				createHash('sha256').update(verifier).digest('base64url') === challenge;
			return route.fulfill({
				headers,
				status: matches ? 200 : 400,
				json: matches ? { access_token: 'granted', expires_in: 3600 } : {},
			});
		}
		if (url.pathname.endsWith('/info.json')) {
			if (request.headers().authorization !== 'Bearer granted')
				return route.fulfill({ headers, status: 401, json: {} });
			return route.fulfill({
				headers,
				json: {
					'@context': 'http://iiif.io/api/image/3/context.json',
					id: CSNTM + signed(),
					type: 'ImageService3',
					protocol: 'http://iiif.io/api/image',
					profile: 'level0',
					width: 8192,
					height: 8192,
					tiles: [{ width: 512, scaleFactors: [1, 4, 16] }],
				},
			});
		}
		if (url.pathname.startsWith(`${signed()}/`)) {
			tiles.push(url.pathname);
			return route.fulfill({ headers, contentType: 'image/png', body: TILE });
		}
		return route.fulfill({ headers, status: 401 });
	});

	const sentToRead: (Buffer | null)[] = [];
	await context.route('https://htr.apatosaurus.io/**', route => {
		const headers = {
			'access-control-allow-origin': '*',
			'access-control-allow-headers': 'authorization, content-type',
		};
		const request = route.request();
		if (request.method() === 'POST') sentToRead.push(request.postDataBuffer());
		return route.fulfill({
			headers,
			json: { id: 'job', transcriptions: [], status: 'queued' },
		});
	});

	await page.addInitScript(() => localStorage.setItem('htrToken', 'reader'));
	await page.goto('/transcription/harness');
	await expect(page.getByTestId('harness-ready')).toBeVisible();
	await page.goto('/transcription/11111111-1111-4111-8111-111111111111');
	await page.getByRole('button', { name: 'Manuscript images', exact: true }).click();
	await page.getByLabel('Where are the images?').fill(manifest.id);
	await page.getByRole('button', { name: 'Add images', exact: true }).click();

	const prompt = page.getByRole('region', { name: 'Restricted image' });
	await expect(prompt).toContainText('approved researchers');
	const popupOpened = page.waitForEvent('popup');
	await prompt.getByRole('button', { name: 'Sign in to CSNTM' }).click();
	const popup = await popupOpened;
	await popup.getByRole('link', { name: 'Allow' }).click();

	await expect(prompt).toBeHidden();
	await expect.poll(() => tiles.length).toBeGreaterThan(0);
	await expect(popup.getByText('Signed in to CSNTM.'))
		.toBeVisible()
		.catch(() => {
			expect(popup.isClosed()).toBe(true);
		});

	signature = 2;
	tiles.length = 0;
	const zoomIn = page.getByRole('button', { name: 'Zoom In', exact: true });
	for (let step = 0; step < 8; step++) await zoomIn.click();
	await expect.poll(() => tiles.length).toBeGreaterThan(0);
	await expect(prompt).toBeHidden();

	tiles.length = 0;
	await page.getByRole('button', { name: 'HTR this image' }).click();
	await expect.poll(() => sentToRead).toEqual([TILE]);
	expect(tiles).toContain(`${signed()}/full/max/0/default.jpg`);

	expect(cookies.get('/oauth/authorize/')).toContain('sessionid');
	const fromApatosaurus = [...cookies].filter(([path]) =>
		/^\/(image-service|oauth\/token)\//.test(path)
	);
	expect(fromApatosaurus.length).toBeGreaterThan(3);
	expect(fromApatosaurus.filter(([, cookie]) => cookie)).toEqual([]);
});
