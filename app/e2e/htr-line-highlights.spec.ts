import { expect, test, type Locator, type Page } from '@playwright/test';

test.setTimeout(120_000);

const LINES = [
	'εν αρχη ην ο λογος και ο λογος',
	'ην προς τον θεον και θεος ην ο',
	'λογος ουτος ην εν αρχη προς τον',
	'θεον παντα δι αυτου εγενετο και',
];
const [WIDTH, HEIGHT] = [900, 1200];

/** Draws a manuscript page, and measures where its lines and words are. */
async function drawManuscript(page: Page) {
	await page.setViewportSize({ width: WIDTH, height: HEIGHT });
	await page.setContent(
		`<body style="margin:0;background:#e9dcc0;font:34px serif;color:#4a2c14">${LINES.map(
			(line, index) =>
				`<p style="position:absolute;margin:0;left:120px;top:${200 + index * 90}px;white-space:nowrap">${line
					.split(' ')
					.map(word => `<span>${word}</span>`)
					.join(' ')}</p>`
		).join('')}</body>`
	);
	const lines = await page.locator('p').evaluateAll(elements =>
		elements.map((element, index) => {
			const boxOf = (node: Element) => {
				const { x, y, width, height } = node.getBoundingClientRect();
				return [x, y, width, height].map(Math.round);
			};
			const [x, y, width, height] = boxOf(element);
			return {
				id: `c1-l${index + 1}`,
				column: 1,
				margin: false,
				text: element.textContent,
				box: [x, y, width, height],
				polygon: [
					[x - 8, y + 6],
					[x + width / 2, y - 6],
					[x + width + 8, y + 6],
					[x + width + 8, y + height],
					[x - 8, y + height],
				],
				words: [...element.children].map(word => ({
					text: word.textContent,
					box: boxOf(word),
				})),
			};
		})
	);
	const image = await page.screenshot();
	const region = { id: 'r1', type: 'lemma', box: [100, 180, 700, 400], polygon: [] };
	return {
		image,
		reading: {
			gramma: '3.1.7',
			image: { width: WIDTH, height: HEIGHT },
			pages: [{ regions: [{ ...region, lines: lines.map(({ id }) => id) }], lines }],
		},
	};
}

/** Finds a shape's center once it has stopped moving. */
async function centerOf(shape: Locator) {
	let box = await shape.boundingBox();
	await expect(async () => {
		const before = box;
		box = await shape.boundingBox();
		expect(box).not.toBeNull();
		expect(box).toEqual(before);
	}).toPass({ intervals: [300] });
	return { x: box!.x + box!.width / 2, y: box!.y + box!.height / 2 };
}

test('read lines and words are highlighted in the text and on the image together', async ({
	page,
	context,
	baseURL,
}, testInfo) => {
	page.setDefaultTimeout(10_000);
	const { image, reading } = await drawManuscript(page);
	await page.setViewportSize({ width: 1600, height: 1000 });

	const manifest = `${baseURL}/__iiif/a.json`;
	await context.route('**/__iiif/*', route =>
		route.request().url().endsWith('.png')
			? route.fulfill({ contentType: 'image/png', body: image })
			: route.fulfill({
					json: {
						'@context': 'http://iiif.io/api/presentation/3/context.json',
						id: manifest,
						type: 'Manifest',
						label: { en: ['Drawn manuscript'] },
						items: [1, 2].map(index => ({
							id: `${manifest}/canvas/${index}`,
							type: 'Canvas',
							// Half the size of the image, as many libraries publish.
							width: WIDTH / 2,
							height: HEIGHT / 2,
							label: { en: [`${index}r`] },
							items: [
								{
									id: `${manifest}/page/${index}`,
									type: 'AnnotationPage',
									items: [
										{
											id: `${manifest}/annotation/${index}`,
											type: 'Annotation',
											motivation: 'painting',
											target: `${manifest}/canvas/${index}`,
											body: {
												id: `${baseURL}/__iiif/image.png`,
												type: 'Image',
												format: 'image/png',
												width: WIDTH,
												height: HEIGHT,
											},
										},
									],
								},
							],
						})),
					},
				})
	);
	await context.route('https://htr.apatosaurus.io/v1/**', route => {
		const { pathname } = new URL(route.request().url());
		const job = { id: 'job', status: 'done', query: '' };
		const answers: Record<string, unknown> = {
			'/v1/me': { pages: { remaining: 9 } },
			'/v1/transcriptions':
				route.request().method() === 'POST' ? job : { transcriptions: [] },
			'/v1/transcriptions/job': { ...job, result: reading },
		};
		return route.fulfill({
			headers: {
				'access-control-allow-origin': '*',
				'access-control-allow-headers': '*, authorization',
			},
			json: answers[pathname],
		});
	});

	await page.goto('/transcription/harness');
	await expect(page.getByTestId('harness-ready')).toBeVisible();
	await page.evaluate(() => localStorage.setItem('htrToken', 'token'));
	await page.goto('/transcription/11111111-1111-4111-8111-111111111111');
	await page.getByRole('button', { name: 'Manuscript images', exact: true }).click();
	await page.getByLabel('Where are the images?').fill(manifest);
	await page.getByRole('button', { name: 'Add images', exact: true }).click();
	await page.getByRole('button', { name: 'HTR this image', exact: true }).click();

	const lines = page.locator('.ProseMirror .page', { hasText: 'αρχη' }).locator('.line');
	await expect(lines).toHaveCount(4);
	const outline = page.locator('[data-read-line]');
	const word = page.locator('[data-read-word]');
	const linked = page.locator('.linked-line');

	await expect(outline).toHaveAttribute('data-read-line', /-c1-l1$/);
	await centerOf(lines.nth(1));
	await lines.nth(1).getByText('προς').click();
	await expect(outline).toHaveAttribute('data-read-line', /-c1-l2$/);
	await expect(linked).toHaveText(/προς τον θεον και θεος/);
	await expect(word).toHaveCount(0);
	const second = await centerOf(outline);

	await page.mouse.move(second.x, second.y);
	await lines.nth(3).getByText('παντα').click();
	await expect(outline).toHaveAttribute('data-read-line', /-c1-l4$/);
	await page.mouse.move(second.x, second.y);
	await expect(outline).toHaveAttribute('data-read-line', /-c1-l2$/);
	await expect(linked).toHaveText(/προς τον θεον και θεος/);
	await page.mouse.move(second.x, second.y - 200);
	await expect(outline).toHaveAttribute('data-read-line', /-c1-l4$/);

	await page.mouse.click(second.x, second.y);
	await expect
		.poll(() =>
			lines.nth(1).evaluate(line => line.contains(getSelection()?.anchorNode ?? null))
		)
		.toBe(true);

	const options = page.getByRole('button', { name: 'Image options', exact: true });
	await options.click();
	await page.getByRole('button', { name: 'Highlight words', exact: true }).click();
	await lines
		.nth(2)
		.getByText('ουτος')
		.click({ position: { x: 20, y: 8 } });
	await expect(word).toHaveCount(1);
	await expect(page.locator('.linked-word')).toHaveText(/^\S+$/);
	const picked = await centerOf(word);
	await page.screenshot({ path: testInfo.outputPath('words.png') });
	const highlighted = await page.locator('.linked-word').textContent();
	await lines.nth(0).click();
	await page.mouse.move(picked.x, picked.y);
	await expect(page.locator('.linked-word')).toHaveText(highlighted!);

	const popupPromise = page.waitForEvent('popup');
	await options.click();
	await page.getByRole('button', { name: 'Open in a second window', exact: true }).click();
	const popup = await popupPromise;
	await popup.setViewportSize({ width: 1000, height: 900 });
	const popupOutline = popup.locator('[data-read-line]');
	await lines.nth(3).getByText('παντα').click();
	await expect(popupOutline).toHaveAttribute('data-read-line', /-c1-l4$/);
	const fourth = await centerOf(popupOutline);
	await lines.nth(0).click();
	await expect(popupOutline).toHaveAttribute('data-read-line', /-c1-l1$/);
	await popup.mouse.move(fourth.x, fourth.y);
	await expect(linked).toHaveText(/παντα/);
	await popup.mouse.click(fourth.x, fourth.y);
	await expect
		.poll(() =>
			lines.nth(3).evaluate(line => line.contains(getSelection()?.anchorNode ?? null))
		)
		.toBe(true);
	await popup.getByRole('button', { name: 'Next image', exact: true }).click();
	await expect(popup.getByRole('button', { name: /^Go to image/ })).toHaveText('2 / 2');
	await expect(popupOutline).toHaveCount(0);
	await expect(linked).toHaveCount(0);
	await popup.close();
	await expect(page.getByRole('button', { name: /^Go to image/ })).toHaveText('2 / 2');

	await lines.nth(1).getByText('προς').click();
	await expect(linked).toHaveCount(1);
	for (const highlight of ['lines', 'words']) {
		await options.click();
		await page
			.getByRole('button', { name: `Stop highlighting ${highlight}`, exact: true })
			.click();
	}
	await expect(outline).toHaveCount(0);
	await expect(word).toHaveCount(0);
	await expect(linked).toHaveCount(0);
	await page.mouse.move(second.x, second.y);
	await expect(linked).toHaveCount(0);
});
