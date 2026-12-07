import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from 'playwright';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const APP_DIR = path.resolve(SCRIPT_DIR, '..');
const OUTPUT_DIR = path.join(APP_DIR, 'static', 'tutorials', 'transcription');
const WELCOME_SKIPPED_KEY = 'apatosaurus:welcome-skipped';

const VIEWPORT = { width: 1280, height: 720 };

interface SceneContext {
	page: Page;
	origin: string;
	director: Director;
	capturePoster: () => Promise<void>;
	markVideoStart: () => void;
}

interface SceneDefinition {
	slug: string;
	title: string;
	record: (ctx: SceneContext) => Promise<void>;
}

function findPlaywrightFfmpeg(): string {
	const cacheRoot = path.join(os.homedir(), '.cache', 'ms-playwright');
	if (fs.existsSync(cacheRoot)) {
		const entries = fs
			.readdirSync(cacheRoot)
			.filter(name => name.startsWith('ffmpeg-'))
			.sort()
			.reverse();
		for (const entry of entries) {
			const candidate = path.join(cacheRoot, entry, 'ffmpeg-linux');
			if (fs.existsSync(candidate)) return candidate;
		}
	}
	return 'ffmpeg';
}

async function waitForServer(url: string, timeoutMs = 60_000): Promise<void> {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		try {
			const response = await fetch(url);
			if (response.ok) return;
		} catch {
			// Server still starting.
		}
		await new Promise(resolve => setTimeout(resolve, 400));
	}
	throw new Error(`Timed out waiting for dev server at ${url}`);
}

async function startDevServer(port: number): Promise<{ origin: string; stop: () => void }> {
	const origin = `http://127.0.0.1:${port}`;
	const child = spawn(
		'pnpm',
		['exec', 'vite', 'dev', '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
		{
			cwd: APP_DIR,
			env: { ...process.env, DEV_PORT: String(port), DEV_BIND_HOST: '127.0.0.1' },
			stdio: ['ignore', 'pipe', 'pipe'],
		}
	);
	child.stderr?.on('data', chunk => {
		const text = String(chunk);
		if (text.includes('Error') || text.includes('EADDRINUSE')) {
			process.stderr.write(`[vite] ${text}`);
		}
	});
	await waitForServer(`${origin}/about`);
	return {
		origin,
		stop: () => {
			child.kill('SIGTERM');
		},
	};
}

class Director {
	private page: Page;

	constructor(page: Page) {
		this.page = page;
	}

	async installOverlay(): Promise<void> {
		await this.page.evaluate(() => {
			if (document.getElementById('tutorial-director-root')) return;
			const style = document.createElement('style');
			style.id = 'tutorial-director-style';
			style.textContent = `
				#tutorial-director-root {
					position: fixed;
					inset: 0;
					pointer-events: none;
					z-index: 2147483647;
				}
				#tutorial-cursor {
					position: fixed;
					left: 0;
					top: 0;
					width: 24px;
					height: 24px;
					transform: translate3d(-100px, -100px, 0);
					transition: transform 320ms cubic-bezier(0.22, 1, 0.36, 1);
					filter: drop-shadow(0 2px 4px rgba(0, 0, 0, 0.35));
				}
				#tutorial-ripple {
					position: fixed;
					left: 0;
					top: 0;
					width: 34px;
					height: 34px;
					margin-left: -17px;
					margin-top: -17px;
					border-radius: 9999px;
					border: 3px solid #c25128;
					background: rgba(194, 81, 40, 0.2);
					opacity: 0;
					transform: translate3d(-100px, -100px, 0) scale(0.4);
				}
				#tutorial-ripple.pulse {
					animation: tutorial-click-ripple 420ms ease-out forwards;
				}
				@keyframes tutorial-click-ripple {
					0% { opacity: 0.95; transform: translate3d(var(--rx), var(--ry), 0) scale(0.35); }
					100% { opacity: 0; transform: translate3d(var(--rx), var(--ry), 0) scale(1.45); }
				}
				#tutorial-caption {
					position: fixed;
					bottom: 68px;
					left: 50%;
					transform: translateX(-50%);
					max-width: 760px;
					padding: 8px 18px;
					border-radius: 9999px;
					background: rgba(38, 25, 19, 0.94);
					color: #fdf8f1;
					font-family: ui-sans-serif, system-ui, -apple-system, sans-serif;
					font-size: 14px;
					font-weight: 500;
					letter-spacing: 0.01em;
					box-shadow: 0 8px 24px rgba(0, 0, 0, 0.24);
					border: 1px solid rgba(255, 240, 224, 0.22);
					display: inline-flex;
					align-items: center;
					gap: 10px;
					opacity: 0;
					transition: opacity 200ms ease, top 200ms ease, bottom 200ms ease;
					white-space: nowrap;
				}
				body:has(.inspector-host-open, dialog[open], #layers:popover-open) #tutorial-caption {
					bottom: auto;
					top: 72px;
				}
				#tutorial-caption.visible {
					opacity: 1;
				}
				#tutorial-caption-step {
					display: inline-flex;
					align-items: center;
					justify-content: center;
					padding: 2px 8px;
					border-radius: 9999px;
					background: #c25128;
					color: #fff;
					font-size: 11px;
					font-weight: 700;
					letter-spacing: 0.06em;
					text-transform: uppercase;
				}
			`;
			document.head.appendChild(style);

			const root = document.createElement('div');
			root.id = 'tutorial-director-root';
			root.innerHTML = `
				<div id="tutorial-caption"><span id="tutorial-caption-step"></span><span id="tutorial-caption-text"></span></div>
				<div id="tutorial-ripple"></div>
				<svg id="tutorial-cursor" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
					<path d="M4 2.5L19.5 12.2L12.6 13.7L9.5 20.5L4 2.5Z" fill="#261913" stroke="#FDF8F1" stroke-width="1.8" stroke-linejoin="round"/>
				</svg>
			`;
			document.body.appendChild(root);
		});
	}

	async setCaption(stepLabel: string, text: string): Promise<void> {
		await this.installOverlay();
		await this.page.evaluate(
			({ stepLabel, text }) => {
				const caption = document.getElementById('tutorial-caption');
				const stepEl = document.getElementById('tutorial-caption-step');
				const textEl = document.getElementById('tutorial-caption-text');
				if (!caption || !stepEl || !textEl) return;
				stepEl.textContent = stepLabel;
				textEl.textContent = text;
				caption.classList.add('visible');
			},
			{ stepLabel, text }
		);
	}

	async hideCaption(): Promise<void> {
		await this.page.evaluate(() => {
			document.getElementById('tutorial-caption')?.classList.remove('visible');
		});
	}

	async moveToPoint(x: number, y: number, dwellMs = 260): Promise<void> {
		await this.installOverlay();
		await this.page.evaluate(
			({ x, y }) => {
				const cursor = document.getElementById('tutorial-cursor');
				if (cursor) cursor.style.transform = `translate3d(${x}px, ${y}px, 0)`;
			},
			{ x, y }
		);
		await this.page.mouse.move(x, y, { steps: 10 });
		await this.pause(dwellMs);
	}

	async pulseAt(x: number, y: number): Promise<void> {
		await this.page.evaluate(
			({ x, y }) => {
				const ripple = document.getElementById('tutorial-ripple');
				if (!ripple) return;
				ripple.style.setProperty('--rx', `${x}px`);
				ripple.style.setProperty('--ry', `${y}px`);
				ripple.classList.remove('pulse');
				void ripple.offsetWidth;
				ripple.classList.add('pulse');
			},
			{ x, y }
		);
	}

	async click(locator: Locator, options?: { dwellMs?: number; afterMs?: number }): Promise<void> {
		await locator.waitFor({ state: 'visible', timeout: 15_000 });
		await locator.scrollIntoViewIfNeeded();
		const box = await locator.boundingBox();
		if (!box) throw new Error('Target element has no bounding box');
		const x = box.x + box.width / 2;
		const y = box.y + box.height / 2;
		await this.moveToPoint(x, y, options?.dwellMs ?? 240);
		await this.pulseAt(x, y);
		await locator.click();
		await this.pause(options?.afterMs ?? 450);
	}

	async fill(locator: Locator, value: string, options?: { delay?: number }): Promise<void> {
		await this.click(locator, { dwellMs: 180, afterMs: 150 });
		await locator.fill('');
		await locator.pressSequentially(value, { delay: options?.delay ?? 42 });
		await this.pause(300);
	}

	async typeIntoFocused(text: string, delay = 40): Promise<void> {
		await this.page.keyboard.type(text, { delay });
		await this.pause(280);
	}

	async placeCaretAtLineEnd(line: Locator): Promise<void> {
		await line.waitFor({ state: 'visible', timeout: 15_000 });
		await line.scrollIntoViewIfNeeded();
		const box = await line.boundingBox();
		if (!box) throw new Error('Line bounding box unavailable');
		const x = Math.max(box.x + 8, box.x + box.width - 8);
		const y = box.y + box.height / 2;
		await this.moveToPoint(x, y, 200);
		await this.pulseAt(x, y);
		await line.click({
			position: {
				x: Math.max(4, box.width - 8),
				y: box.height / 2,
			},
		});
		await this.pause(260);
	}

	async selectSubstringInLine(line: Locator, targetText: string): Promise<void> {
		await line.waitFor({ state: 'visible', timeout: 15_000 });
		await line.scrollIntoViewIfNeeded();
		const rect = await line.evaluate((el, needle) => {
			const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
			const segments: Array<{ node: Text; start: number; end: number }> = [];
			let fullText = '';
			let node: Text | null;
			while ((node = walker.nextNode() as Text | null)) {
				const content = node.textContent || '';
				if (!content) continue;
				const start = fullText.length;
				fullText += content;
				segments.push({ node, start, end: fullText.length });
			}
			const idx = fullText.indexOf(needle);
			if (idx === -1) return null;
			const endIdx = idx + needle.length;
			const startSeg = segments.find(seg => idx >= seg.start && idx < seg.end);
			const endSeg = segments.find(seg => endIdx > seg.start && endIdx <= seg.end);
			if (!startSeg || !endSeg) return null;

			const range = document.createRange();
			range.setStart(startSeg.node, idx - startSeg.start);
			range.setEnd(endSeg.node, endIdx - endSeg.start);
			const bounds = range.getBoundingClientRect();
			return {
				x1: bounds.left + 2,
				y1: bounds.top + bounds.height / 2,
				x2: bounds.right - 2,
				y2: bounds.top + bounds.height / 2,
			};
		}, targetText);
		if (!rect) throw new Error(`Could not locate text "${targetText}" inside line`);

		await this.moveToPoint(rect.x1, rect.y1, 200);
		await this.page.mouse.down();
		await this.moveToPoint(rect.x2, rect.y2, 220);
		await this.page.mouse.up();
		// Ensure browser selection & TipTap BubbleMenu sync cleanly
		await line.evaluate((el, needle) => {
			const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
			const segments: Array<{ node: Text; start: number; end: number }> = [];
			let fullText = '';
			let node: Text | null;
			while ((node = walker.nextNode() as Text | null)) {
				const content = node.textContent || '';
				if (!content) continue;
				const start = fullText.length;
				fullText += content;
				segments.push({ node, start, end: fullText.length });
			}
			const idx = fullText.indexOf(needle);
			if (idx === -1) return;
			const endIdx = idx + needle.length;
			const startSeg = segments.find(seg => idx >= seg.start && idx < seg.end);
			const endSeg = segments.find(seg => endIdx > seg.start && endIdx <= seg.end);
			if (!startSeg || !endSeg) return;
			const range = document.createRange();
			range.setStart(startSeg.node, idx - startSeg.start);
			range.setEnd(endSeg.node, endIdx - endSeg.start);
			const selection = window.getSelection();
			selection?.removeAllRanges();
			selection?.addRange(range);
			document.dispatchEvent(new Event('selectionchange'));
		}, targetText);
		await this.pause(550);
	}

	async pause(ms: number): Promise<void> {
		await this.page.waitForTimeout(ms);
	}
}

async function createTranscription(
	page: Page,
	origin: string,
	options: {
		title: string;
		siglum: string;
		teiXml?: string;
	}
): Promise<void> {
	await page.goto(`${origin}/transcription/new`);
	await page.getByRole('combobox', { name: 'Project*' }).waitFor({ state: 'visible' });
	await page.waitForFunction(() => {
		const select = document.querySelector<HTMLSelectElement>('select');
		return Boolean(select && select.value);
	});

	if (options.teiXml) {
		await page.getByRole('button', { name: 'Import TEI' }).click();
		await page.locator('input[type="file"][accept*="xml"]').setInputFiles({
			name: 'tutorial-sample.xml',
			mimeType: 'application/xml',
			buffer: Buffer.from(options.teiXml, 'utf-8'),
		});
		await page.getByText(/Imported tutorial-sample\.xml/).waitFor({ state: 'visible' });
	}

	await page.locator('input[name="title"]').fill(options.title);
	await page.locator('input[name="siglum"]').fill(options.siglum);
	await page.locator('input[name="transcriber"]').fill('Tutorial Editor');
	await page.locator('input[name="repository"]').fill('Sample Collection');
	await page.locator('input[name="settlement"]').fill('Cambridge');
	await page.locator('input[name="language"]').fill('Greek');
	await page.getByRole('button', { name: 'Create Transcription' }).click();
	await page.locator('.tiptap').waitFor({ state: 'visible', timeout: 20_000 });
	// Dismiss the non-backed-up storage banner if visible so tutorial frames stay clean
	const dismissBanner = page.getByRole('button', { name: /Dismiss|Close/i }).first();
	if (await dismissBanner.isVisible().catch(() => false)) {
		await dismissBanner.click().catch(() => {});
	}
	await page.waitForTimeout(450);
}

function buildSampleTeiXml(bodyInnerXml: string, title = 'Codex Tutorial (Romans 1)'): string {
	return `<?xml version="1.0" encoding="utf-8"?>
<TEI xmlns="http://www.tei-c.org/ns/1.0">
  <teiHeader>
    <fileDesc>
      <titleStmt>
        <title>${title}</title>
        <respStmt>
          <resp>Transcribed by</resp>
          <name type="person">Tutorial Editor</name>
        </respStmt>
      </titleStmt>
      <publicationStmt><p>Tutorial fixture</p></publicationStmt>
      <sourceDesc>
        <msDesc>
          <msIdentifier>
            <settlement>Cambridge</settlement>
            <repository>Sample Collection</repository>
            <idno>GA-Tut</idno>
          </msIdentifier>
        </msDesc>
      </sourceDesc>
    </fileDesc>
  </teiHeader>
  <text xml:lang="grc">
    <body>
${bodyInnerXml}
    </body>
  </text>
</TEI>`;
}

function buildManuscriptSvg(folio: string, lines: string[], marginNote: string): string {
	const lineNodes = lines
		.map(
			(line, idx) =>
				`<line x1="72" y1="${156 + idx * 54}" x2="528" y2="${156 + idx * 54}" stroke="#c9b493" stroke-width="1" stroke-dasharray="3 3" opacity="0.65"/>
				<text x="84" y="${148 + idx * 54}" font-family="Georgia, serif" font-size="23" fill="#3a281d" letter-spacing="1.2">${line}</text>`
		)
		.join('\n');

	return `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="840" viewBox="0 0 640 840">
  <defs>
    <linearGradient id="parchment" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#f3e6cc"/>
      <stop offset="55%" stop-color="#ead7b3"/>
      <stop offset="100%" stop-color="#dfc79b"/>
    </linearGradient>
    <radialGradient id="vignette" cx="50%" cy="50%" r="65%">
      <stop offset="70%" stop-color="rgba(85,55,25,0)"/>
      <stop offset="100%" stop-color="rgba(85,55,25,0.22)"/>
    </radialGradient>
  </defs>
  <rect width="640" height="840" fill="url(#parchment)"/>
  <rect width="640" height="840" fill="url(#vignette)"/>
  <rect x="44" y="42" width="552" height="756" fill="none" stroke="#b99c72" stroke-width="1.5" opacity="0.75"/>
  <rect x="66" y="102" width="468" height="638" fill="none" stroke="#c4aa82" stroke-width="1" opacity="0.7"/>
  <text x="536" y="80" text-anchor="end" font-family="Georgia, serif" font-size="18" font-weight="bold" fill="#8b3b24">${folio}</text>
  <text x="300" y="80" text-anchor="middle" font-family="Georgia, serif" font-size="16" fill="#8b3b24" letter-spacing="3">ΠΡΟΣ ΡΩΜΑΙΟΥΣ</text>
  ${lineNodes}
  <text x="546" y="210" font-family="Georgia, serif" font-size="14" font-style="italic" fill="#8b3b24">${marginNote}</text>
</svg>`;
}

const SCENES: SceneDefinition[] = [
	{
		slug: 'pages-columns-lines',
		title: 'Pages, Columns, and Line Layout',
		async record({ page, origin, director, capturePoster, markVideoStart }) {
			await createTranscription(page, origin, {
				title: 'Codex Tutorial — Romans 1',
				siglum: 'Tut-1',
			});
			await director.installOverlay();
			markVideoStart();

			await director.setCaption(
				'Step 1',
				'Open Insert Page, name folio 1r, and add a Standard Page'
			);
			await director.click(page.getByRole('button', { name: 'Insert Page' }));
			await director.fill(
				page.locator('#main-editor-toolbar-popover-insert-page input'),
				'1r'
			);
			await director.click(page.getByRole('button', { name: 'Standard Page' }));

			await director.setCaption('Step 2', 'Type lines of manuscript text in Column 1');
			const firstLine = page
				.locator('.page .column')
				.first()
				.locator('.line-content')
				.first();
			await director.placeCaretAtLineEnd(firstLine);
			await director.typeIntoFocused('Παυλος δουλος ΙΥ ΧΥ κλητος απο');
			await page.keyboard.press('Enter');
			await director.typeIntoFocused('στολος αφορισμενος εις ευαγγελιον');

			await director.setCaption('Step 3', 'Mark a wrapped word continuation on line 2');
			await director.click(
				page.getByRole('button', { name: 'Toggle word wrap continuation' })
			);
			await director.pause(350);

			await director.setCaption('Step 4', 'Mark line 1 as a paragraph start');
			await director.placeCaretAtLineEnd(
				page.locator('.page .column').first().locator('.line-content').first()
			);
			await director.click(page.getByRole('button', { name: 'Toggle paragraph start' }));

			await director.setCaption('Step 5', 'Add a second column and type into Column 2');
			await director.placeCaretAtLineEnd(
				page.locator('.page .column').first().locator('.line-content').nth(1)
			);
			await director.click(page.getByRole('button', { name: 'Insert Column' }));
			const col2Line = page.locator('.page .column').nth(1).locator('.line-content').first();
			await director.placeCaretAtLineEnd(col2Line);
			await director.typeIntoFocused('ΘΥ ο προεπηγγειλατο δια των');
			await capturePoster();

			await director.setCaption(
				'Step 6',
				'Toggle stacked vs. inline columns in the Status Bar'
			);
			await director.click(
				page.getByRole('button', { name: 'Stack transcription columns' }),
				{
					afterMs: 850,
				}
			);
			await director.click(page.getByRole('button', { name: 'Show columns inline' }), {
				afterMs: 550,
			});

			await director.setCaption(
				'Step 7',
				'Add a Framed Page (Catena) for commentary manuscripts'
			);
			await director.click(page.getByRole('button', { name: 'Insert Page' }));
			await director.fill(
				page.locator('#main-editor-toolbar-popover-insert-page input'),
				'1v'
			);
			await director.click(page.getByRole('button', { name: 'Framed Page (Catena)' }), {
				afterMs: 900,
			});
			await page.locator('[data-page-name="1v"]').scrollIntoViewIfNeeded();
			await director.pause(1200);
		},
	},
	{
		slug: 'verses-and-seeding',
		title: 'Reference Markers, Seeding, and Verse Review',
		async record({ page, origin, director, capturePoster, markVideoStart }) {
			await createTranscription(page, origin, {
				title: 'Romans 1 — Reference Seeding',
				siglum: 'Tut-2',
				teiXml: buildSampleTeiXml(`
      <pb n="1r" type="folio"/>
      <cb n="1"/>
      <lb n="1"/>`),
			});
			await director.installOverlay();
			markVideoStart();

			await director.setCaption(
				'Step 1',
				'Insert Book, Chapter, and Verse milestones manually'
			);
			const firstLine = page.locator('.line-content').first();
			await director.placeCaretAtLineEnd(firstLine);
			const milestoneTrigger = page.getByRole('button', {
				name: 'Insert Book, Chapter, or Verse',
			});
			const milestonePopover = page.locator('#main-editor-toolbar-popover-milestone');
			const ensureMilestoneOpen = async () => {
				if (!(await milestonePopover.isVisible())) {
					await director.click(milestoneTrigger, { afterMs: 300 });
				}
			};
			await ensureMilestoneOpen();
			await director.fill(page.locator('#main-editor-toolbar-book-input'), 'Romans');
			await director.click(milestonePopover.locator('button', { hasText: 'Insert' }).nth(0));
			await ensureMilestoneOpen();
			await director.fill(page.locator('#main-editor-toolbar-chapter-input'), '1');
			await director.click(milestonePopover.locator('button', { hasText: 'Insert' }).nth(1));
			await ensureMilestoneOpen();
			await director.fill(page.locator('#main-editor-toolbar-verse-input'), '1');
			await director.click(milestonePopover.locator('button', { hasText: 'Insert' }).nth(2));
			await page.keyboard.press('Escape');
			await director.pause(350);
			// Start a fresh line so seeding inserts at a clean collapsed caret
			await director.placeCaretAtLineEnd(firstLine);
			await page.keyboard.press('Enter');
			await director.pause(250);

			await director.setCaption(
				'Step 2',
				'Open Seed from a Reference Edition on the toolbar'
			);
			await director.click(page.getByRole('button', { name: 'Seed', exact: true }), {
				afterMs: 900,
			});

			const bookSelect = page.getByTestId('reference-edition-level-book');
			await bookSelect.waitFor({ state: 'visible', timeout: 25_000 });
			await director.setCaption('Step 3', 'Pick a book, chapter, and verse range to insert');
			const romOption = await bookSelect.evaluate(select => {
				const el = select as HTMLSelectElement;
				const match = Array.from(el.options).find(
					opt => /rom|B06/i.test(opt.value) || /rom/i.test(opt.textContent || '')
				);
				return match?.value ?? el.options[0]?.value ?? '';
			});
			if (romOption) {
				await bookSelect.selectOption(romOption);
				await director.pause(400);
			}
			const startSelect = page.getByTestId('reference-edition-start');
			const endSelect = page.getByTestId('reference-edition-end');
			await page.waitForFunction(() => {
				const sel = document.querySelector<HTMLSelectElement>(
					'[data-testid="reference-edition-start"]'
				);
				return Boolean(sel && sel.options.length > 3);
			});
			const unitValues = await startSelect.evaluate(select =>
				Array.from((select as HTMLSelectElement).options)
					.map(opt => opt.value)
					.filter(Boolean)
			);
			await startSelect.selectOption(unitValues[0]);
			await director.pause(250);
			await endSelect.selectOption(unitValues[Math.min(2, unitValues.length - 1)]);
			await director.pause(600);
			await director.click(page.getByTestId('insert-reference-edition'), { afterMs: 1000 });
			await page
				.locator('.unconfirmed')
				.first()
				.waitFor({ state: 'visible', timeout: 10_000 });
			await capturePoster();

			await director.setCaption(
				'Step 4',
				'Seeded text is highlighted unconfirmed until you review each verse'
			);
			await director.pause(950);

			await director.setCaption('Step 5', 'Click Review current verse to confirm the verse');
			const seededSpan = page.locator('.unconfirmed').first();
			await director.click(seededSpan, { afterMs: 300 });
			await director.click(page.getByRole('button', { name: 'Review current verse' }), {
				afterMs: 950,
			});

			await director.setCaption(
				'Step 6',
				'Jump straight to any indexed verse with Go To Verse'
			);
			const options = page.locator('#transcription-verse-index option');
			const count = await options.count();
			if (count > 0) {
				const targetVerse = await options.nth(Math.min(count - 1, 2)).getAttribute('value');
				if (targetVerse) {
					await director.fill(
						page.getByPlaceholder('Select or type a verse'),
						targetVerse
					);
					await director.click(page.getByRole('button', { name: 'Go To', exact: true }), {
						afterMs: 900,
					});
				}
			}
			await director.pause(900);
		},
	},
	{
		slug: 'inline-markup',
		title: 'Supplied Text, Unclear Readings, Abbreviations, and Punctuation',
		async record({ page, origin, director, capturePoster, markVideoStart }) {
			await createTranscription(page, origin, {
				title: 'Romans 1:1 — Inline Markup',
				siglum: 'Tut-3',
				teiXml: buildSampleTeiXml(`
      <pb n="1r" type="folio"/>
      <cb n="1"/>
      <div type="book" n="B06">
        <div type="chapter" n="B06K1">
          <ab n="B06K1V1">
            <lb n="1"/><w>Παυλος</w> <w>δουλος</w> <w>ΙΥ</w> <w>ΧΥ</w> <w>κλητος</w> <w>αποστολος</w>
            <lb n="2"/><w>αφορισμενος</w> <w>εις</w> <w>ευαγγελιον</w> <w>ΘΥ</w><pc>·</pc>
          </ab>
        </div>
      </div>`),
			});
			await director.installOverlay();
			markVideoStart();

			const line1 = page.locator('.line-content', { hasText: 'Παυλος' }).first();
			const line2 = page.locator('.line-content', { hasText: 'αφορισμενος' }).first();

			await director.setCaption(
				'Step 1',
				'Select a nomen sacrum to open the Bubble Menu and mark an Abbreviation'
			);
			await director.selectSubstringInLine(line1, 'ΙΥ');
			await director.click(
				page.getByRole('button', { name: 'Mark Selection as Abbreviation' }),
				{
					afterMs: 500,
				}
			);
			await director.fill(page.getByPlaceholder('e.g. and'), 'Ιησου');
			await director.click(page.getByRole('button', { name: 'Apply', exact: true }), {
				afterMs: 650,
			});

			await director.setCaption(
				'Step 2',
				'Mark reconstructed lacunose letters as Supplied Text'
			);
			await director.selectSubstringInLine(line1, 'κλητος');
			await director.click(page.getByRole('button', { name: 'Mark as Supplied Text' }), {
				afterMs: 700,
			});

			await director.setCaption(
				'Step 3',
				'Mark damaged or faint letters as an Uncertain Reading'
			);
			await director.selectSubstringInLine(line1, 'αποστολος');
			await director.click(page.getByRole('button', { name: 'Mark as Uncertain Reading' }), {
				afterMs: 700,
			});

			await director.setCaption(
				'Step 4',
				'Mark manuscript punctuation using the Bubble Menu'
			);
			await director.selectSubstringInLine(line2, '·');
			await director.click(
				page.getByRole('button', { name: 'Mark Selection as Punctuation' }),
				{
					afterMs: 800,
				}
			);
			await capturePoster();

			await director.setCaption(
				'Step 5',
				'Re-select any nomen sacrum to add or edit another abbreviation'
			);
			await director.selectSubstringInLine(line2, 'ΘΥ');
			await director.click(
				page.getByRole('button', { name: 'Mark Selection as Abbreviation' }),
				{
					afterMs: 450,
				}
			);
			await director.fill(page.getByPlaceholder('e.g. and'), 'Θεου');
			await director.click(page.getByRole('button', { name: 'Apply', exact: true }), {
				afterMs: 1100,
			});
		},
	},
	{
		slug: 'scribal-corrections',
		title: 'Encoding Scribal Corrections',
		async record({ page, origin, director, capturePoster, markVideoStart }) {
			await createTranscription(page, origin, {
				title: 'Romans 1:1 — Scribal Corrections',
				siglum: 'Tut-4',
				teiXml: buildSampleTeiXml(`
      <pb n="1r" type="folio"/>
      <cb n="1"/>
      <div type="book" n="B06">
        <div type="chapter" n="B06K1">
          <ab n="B06K1V1">
            <lb n="1"/><w>Παυλος</w> <w>δουλος</w> <w>ΧΥ</w> <w>ΙΥ</w> <w>κλητος</w> <w>αποστολος</w>
            <lb n="2"/><w>αφορισμενος</w> <w>εις</w> <w>ευαγγελιον</w> <w>ΘΥ</w>
          </ab>
        </div>
      </div>`),
			});
			await director.installOverlay();
			markVideoStart();

			const line1 = page.locator('.line-content', { hasText: 'Παυλος' }).first();
			const line2 = page.locator('.line-content', { hasText: 'αφορισμενος' }).first();

			await director.setCaption(
				'Step 1',
				'Select corrected text and click Mark Selection as Corrected'
			);
			await director.selectSubstringInLine(line1, 'ΧΥ ΙΥ');
			await director.click(
				page.getByRole('button', { name: 'Mark Selection as Corrected' }),
				{
					afterMs: 650,
				}
			);

			await director.setCaption(
				'Step 2',
				'Enter the corrector hand, type, position, and reading'
			);
			const handInput = page.locator('input[placeholder="corrector"]').first();
			const typeInput = page.locator('input[placeholder="correction"]').first();
			const positionInput = page.locator('input[placeholder="above"]').first();
			await director.fill(handInput, 'C1');
			await director.fill(typeInput, 'transposition');
			await director.fill(positionInput, 'above');

			const nestedEditorLine = page
				.locator('.inspector-host [data-testid="inline-carrier-editor"] .line-content')
				.first();
			await director.placeCaretAtLineEnd(nestedEditorLine);
			await director.typeIntoFocused('ΙΥ ΧΥ');
			await director.click(page.getByRole('button', { name: 'Add Reading' }).first(), {
				afterMs: 650,
			});

			await director.setCaption(
				'Step 3',
				'Apply the correction reading to the transcription'
			);
			await director.click(page.getByRole('button', { name: 'Apply', exact: true }).first(), {
				afterMs: 850,
			});
			await capturePoster();

			await director.setCaption(
				'Step 4',
				'Insert a standalone Scribal Correction node from the toolbar for additions'
			);
			await director.placeCaretAtLineEnd(line2);
			await director.click(page.getByRole('button', { name: 'Insert Scribal Correction' }), {
				afterMs: 700,
			});

			const inspectorHand = page.locator('.inspector-host input[placeholder="corrector"]');
			const inspectorType = page.locator('.inspector-host input[placeholder="correction"]');
			const inspectorPos = page.locator('.inspector-host input[placeholder="above"]');
			await director.fill(inspectorHand, 'C2');
			await director.fill(inspectorType, 'addition');
			await director.fill(inspectorPos, 'above');
			const inspectorNestedLine = page
				.locator('.inspector-host [data-testid="inline-carrier-editor"] .line-content')
				.first();
			await director.placeCaretAtLineEnd(inspectorNestedLine);
			await director.typeIntoFocused('του');
			await director.click(
				page.locator('.inspector-host').getByRole('button', { name: 'Add Reading' }),
				{ afterMs: 550 }
			);
			await director.click(
				page
					.locator('.inspector-host')
					.getByRole('button', { name: /^Apply|Save/ })
					.first(),
				{ afterMs: 700 }
			);
			const openInspectorClose = page
				.locator('.inspector-host.inspector-host-open')
				.getByRole('button', { name: 'Close inspector' })
				.first();
			if (await openInspectorClose.isVisible().catch(() => false)) {
				await director.click(openInspectorClose, { afterMs: 650 });
			}
			await director.pause(600);
		},
	},
	{
		slug: 'manuscript-features',
		title: 'Gaps, Marginalia, Scribe Changes, and Notes',
		async record({ page, origin, director, capturePoster, markVideoStart }) {
			await createTranscription(page, origin, {
				title: 'Romans 1:1–2 — Manuscript Features',
				siglum: 'Tut-5',
				teiXml: buildSampleTeiXml(`
      <pb n="1r" type="folio"/>
      <cb n="1"/>
      <div type="book" n="B06">
        <div type="chapter" n="B06K1">
          <ab n="B06K1V1">
            <lb n="1"/><w>Παυλος</w> <w>δουλος</w> <w>ΙΥ</w> <w>ΧΥ</w> <w>κλητος</w>
            <lb n="2"/><w>αποστολος</w> <w>αφορισμενος</w> <w>εις</w> <w>ευαγγελιον</w>
            <lb n="3"/><w>ΘΥ</w> <w>ο</w> <w>προεπηγγειλατο</w> <w>δια</w> <w>των</w>
          </ab>
        </div>
      </div>`),
			});
			await director.installOverlay();
			markVideoStart();

			const line1 = page.locator('.line-content', { hasText: 'Παυλος' }).first();
			const line2 = page.locator('.line-content', { hasText: 'αφορισμενος' }).first();
			const line3 = page.locator('.line-content', { hasText: 'προεπηγγειλατο' }).first();

			await director.setCaption(
				'Step 1',
				'Insert a Lacuna (gap) with reason, unit, and extent'
			);
			await director.placeCaretAtLineEnd(line1);
			await director.click(
				page.locator('#main-editor-toolbar [data-toolbar-item-key="gap"] > button')
			);
			await director.fill(page.locator('#main-editor-toolbar-gap-unit-input'), 'chars');
			await director.fill(page.locator('#main-editor-toolbar-gap-extent-input'), '4');
			await director.click(
				page
					.locator('#main-editor-toolbar-popover-gap')
					.getByRole('button', { name: 'Insert Lacuna' }),
				{ afterMs: 600 }
			);

			await director.setCaption('Step 2', 'Mark a Change of Scribe (hand shift) and medium');
			await director.placeCaretAtLineEnd(line2);
			await director.click(
				page.locator('#main-editor-toolbar [data-toolbar-item-key="hand-shift"] > button')
			);
			await director.fill(
				page.locator('#main-editor-toolbar-hand-shift-target-input'),
				'Scribe B'
			);
			await director.fill(
				page.locator('#main-editor-toolbar-hand-shift-medium-input'),
				'brown ink'
			);
			await director.click(
				page
					.locator('#main-editor-toolbar-popover-hand-shift')
					.getByRole('button', { name: 'Change of Scribe' }),
				{ afterMs: 650 }
			);

			await director.setCaption(
				'Step 3',
				'Insert Marginalia and configure placement in the FormWork Inspector'
			);
			await director.placeCaretAtLineEnd(line1);
			await director.click(page.getByRole('button', { name: 'Insert Marginalia' }), {
				afterMs: 650,
			});
			const marginaliaEditable = page
				.locator('.inspector-host [data-testid="inline-carrier-editor"] .tiptap')
				.first();
			if (await marginaliaEditable.isVisible().catch(() => false)) {
				await director.click(marginaliaEditable, { afterMs: 200 });
				await director.typeIntoFocused('αρχη');
			}
			await capturePoster();
			const openMarginaliaClose = page
				.locator('.inspector-host.inspector-host-open')
				.getByRole('button', { name: 'Close inspector' })
				.first();
			if (await openMarginaliaClose.isVisible().catch(() => false)) {
				await director.click(openMarginaliaClose, { afterMs: 450 });
			}

			await director.setCaption(
				'Step 4',
				'Attach a Scribal Mark (metamark) to selected text'
			);
			await director.selectSubstringInLine(line2, 'αφορισμενος');
			await director.click(page.getByRole('button', { name: 'Insert Scribal Mark' }));
			await page
				.locator('#main-editor-toolbar-metamark-function-input')
				.selectOption('insertion');
			await director.pause(350);
			await director.click(
				page
					.locator('#main-editor-toolbar-popover-metamark')
					.getByRole('button', { name: /^Apply Mark$|^Insert Mark$/ }),
				{ afterMs: 650 }
			);

			await director.setCaption(
				'Step 5',
				'Add an editorial note or mark an untranscribed region'
			);
			await director.placeCaretAtLineEnd(line3);
			await director.click(page.getByRole('button', { name: 'Insert Editor Note' }));
			await director.fill(
				page.locator('#main-editor-toolbar-note-text-input'),
				'Rubricated initial in outer margin'
			);
			await director.click(page.getByRole('button', { name: 'Insert Note' }), {
				afterMs: 650,
			});
			const openNoteClose = page
				.locator('.inspector-host.inspector-host-open')
				.getByRole('button', { name: 'Close inspector' })
				.first();
			if (await openNoteClose.isVisible().catch(() => false)) {
				await director.click(openNoteClose, { afterMs: 650 });
			}
			await director.pause(550);
		},
	},
	{
		slug: 'image-workspace',
		title: 'Working with Manuscript Images (IIIF & URLs)',
		async record({ page, origin, director, capturePoster, markVideoStart }) {
			await page.context().route('**/__tutorial-iiif/*', async route => {
				const url = route.request().url();
				if (url.endsWith('folio-1r.svg')) {
					await route.fulfill({
						contentType: 'image/svg+xml',
						body: buildManuscriptSvg(
							'1r',
							[
								'ΠΑΥΛΟΣ ΔΟΥΛΟΣ ΙΥ ΧΥ',
								'ΚΛΗΤΟΣ ΑΠΟΣΤΟΛΟΣ',
								'ΑΦΟΡΙΣΜΕΝΟΣ ΕΙΣ',
								'ΕΥΑΓΓΕΛΙΟΝ ΘΥ Ο',
								'ΠΡΟΕΠΗΓΓΕΙΛΑΤΟ ΔΙΑ',
								'ΤΩΝ ΠΡΟΦΗΤΩΝ ΑΥΤΟΥ',
							],
							'αρχη'
						),
					});
					return;
				}
				if (url.endsWith('folio-1v.svg')) {
					await route.fulfill({
						contentType: 'image/svg+xml',
						body: buildManuscriptSvg(
							'1v',
							[
								'ΕΝ ΓΡΑΦΑΙΣ ΑΓΙΑΙΣ',
								'ΠΕΡΙ ΤΟΥ ΥΙΟΥ ΑΥΤΟΥ',
								'ΤΟΥ ΓΕΝΟΜΕΝΟΥ ΕΚ',
								'ΣΠΕΡΜΑΤΟΣ ΔΑΥΙΔ',
								'ΚΑΤΑ ΣΑΡΚΑ ΤΟΥ',
								'ΟΡΙΣΘΕΝΤΟΣ ΥΙΟΥ ΘΥ',
							],
							'κεφ. α'
						),
					});
					return;
				}
				await route.fulfill({
					json: {
						'@context': 'http://iiif.io/api/presentation/3/context.json',
						id: url,
						type: 'Manifest',
						label: { en: ['Codex Tutorial (Folios 1r–1v)'] },
						items: [
							{ folio: '1r', img: 'folio-1r.svg' },
							{ folio: '1v', img: 'folio-1v.svg' },
						].map((item, idx) => ({
							id: `${url}/canvas/${idx + 1}`,
							type: 'Canvas',
							width: 640,
							height: 840,
							label: { en: [`Folio ${item.folio}`] },
							items: [
								{
									id: `${url}/page/${idx + 1}`,
									type: 'AnnotationPage',
									items: [
										{
											id: `${url}/annotation/${idx + 1}`,
											type: 'Annotation',
											motivation: 'painting',
											target: `${url}/canvas/${idx + 1}`,
											body: {
												id: `${origin}/__tutorial-iiif/${item.img}`,
												type: 'Image',
												format: 'image/svg+xml',
												width: 640,
												height: 840,
											},
										},
									],
								},
							],
						})),
					},
				});
			});

			await createTranscription(page, origin, {
				title: 'Codex Tutorial — Romans 1 (IIIF)',
				siglum: 'Tut-6',
				teiXml: buildSampleTeiXml(`
      <pb n="1r" type="folio"/>
      <cb n="1"/>
      <div type="book" n="B06">
        <div type="chapter" n="B06K1">
          <ab n="B06K1V1">
            <lb n="1"/><w>Παυλος</w> <w>δουλος</w> <w>ΙΥ</w> <w>ΧΥ</w>
            <lb n="2"/><w>κλητος</w> <w>αποστολος</w>
            <lb n="3"/><w>αφορισμενος</w> <w>εις</w> <w>ευαγγελιον</w> <w>ΘΥ</w>
          </ab>
        </div>
      </div>
      <pb n="1v" type="folio"/>
      <cb n="1"/>
      <div type="book" n="B06">
        <div type="chapter" n="B06K1">
          <ab n="B06K1V2">
            <lb n="1"/><w>εν</w> <w>γραφαις</w> <w>αγιαις</w>
            <lb n="2"/><w>περι</w> <w>του</w> <w>υιου</w> <w>αυτου</w>
          </ab>
        </div>
      </div>`),
			});
			await director.installOverlay();
			markVideoStart();

			await director.setCaption(
				'Step 1',
				'Open the side-by-side Image Workspace from the toolbar'
			);
			const page1Line = page.locator('[data-page-name="1r"] .line-content').first();
			const page2Line = page.locator('[data-page-name="1v"] .line-content').first();
			await director.placeCaretAtLineEnd(page1Line);
			await director.click(
				page.getByRole('button', { name: 'Image Workspace', exact: true }),
				{
					afterMs: 700,
				}
			);

			await director.setCaption(
				'Step 2',
				'Load images from a IIIF Manifest URL, Image URLs, or INTF JSON'
			);
			await director.fill(
				page.getByPlaceholder('https://example.org/iiif/manifest.json'),
				`${origin}/__tutorial-iiif/manifest.json`,
				{ delay: 18 }
			);
			await director.click(page.getByRole('button', { name: 'Load manifest', exact: true }), {
				afterMs: 1200,
			});

			await director.setCaption('Step 3', 'Link active transcription page 1r to Canvas 1');
			await director.click(
				page.getByRole('button', { name: 'Link active page to current canvas' }),
				{
					afterMs: 800,
				}
			);

			await director.setCaption('Step 4', 'Advance to Folio 1v and link page 1v to Canvas 2');
			await page.getByRole('button', { name: 'Next Canvas', exact: true }).press('Enter');
			await director.pause(700);
			await director.placeCaretAtLineEnd(page2Line);
			await director.click(
				page.getByRole('button', { name: 'Link active page to current canvas' }),
				{
					afterMs: 850,
				}
			);

			await director.setCaption(
				'Step 5',
				'Collapse the sidebar and click between pages to navigate images in sync'
			);
			const collapseSidebar = page.locator('button[title="Collapse sidebar"]').first();
			if (await collapseSidebar.isVisible().catch(() => false)) {
				await director.click(collapseSidebar, { afterMs: 700 });
			}
			await director.placeCaretAtLineEnd(page1Line);
			await director.pause(950);
			await capturePoster();
			await director.placeCaretAtLineEnd(page2Line);
			await director.pause(1100);
		},
	},
	{
		slug: 'layers-versions-export',
		title: 'Display Layers, Metadata, Versions, and TEI Export',
		async record({ page, origin, director, capturePoster, markVideoStart }) {
			await createTranscription(page, origin, {
				title: 'Codex Tutorial — Final Review',
				siglum: 'Tut-7',
				teiXml: buildSampleTeiXml(`
      <pb n="1r" type="folio"/>
      <cb n="1"/>
      <div type="book" n="B06">
        <div type="chapter" n="B06K1">
          <ab n="B06K1V1">
            <lb n="1"/><w>Παυλος</w> <w>δουλος</w> <w><abbr type="nomSac"><hi rend="overline">ΙΥ</hi></abbr></w> <app><rdg type="orig" hand="firsthand"><w>ΧΥ</w></rdg><rdg type="corr" hand="C1"><w>ΧΥ</w> <w>ΙΥ</w></rdg></app> <w><supplied reason="illegible">κλητος</supplied></w>
            <lb n="2"/><w><unclear>αποστολος</unclear></w> <w>αφορισμενος</w> <w>εις</w> <w>ευαγγελιον</w> <w><abbr type="nomSac"><hi rend="overline">ΘΥ</hi></abbr></w><pc>·</pc>
          </ab>
        </div>
      </div>`),
			});
			await director.installOverlay();
			markVideoStart();

			await director.setCaption(
				'Step 1',
				'Open Layers in the Status Bar to toggle visual annotation overlays'
			);
			await director.click(page.getByRole('button', { name: 'Layers' }), { afterMs: 550 });
			await director.click(page.locator('#layers').getByRole('button', { name: 'None' }), {
				afterMs: 950,
			});
			await director.click(page.locator('#layers').getByRole('button', { name: 'All' }), {
				afterMs: 850,
			});
			await capturePoster();
			await page.keyboard.press('Escape');
			await director.pause(350);

			await director.setCaption(
				'Step 2',
				'Open Transcription Metadata to manage folio labels and page formwork'
			);
			await director.click(
				page.getByRole('button', { name: 'Open transcription metadata modal' }),
				{
					afterMs: 900,
				}
			);
			const runningTitleInput = page
				.locator(
					'#transcription-metadata-modal input[placeholder*="Running title" i], #transcription-metadata-modal input'
				)
				.nth(1);
			if (await runningTitleInput.isVisible().catch(() => false)) {
				await director.fill(runningTitleInput, 'ΠΡΟΣ ΡΩΜΑΙΟΥΣ');
				await director.pause(450);
			}
			await page.keyboard.press('Escape');
			await director.pause(450);

			await director.setCaption(
				'Step 3',
				'Save a named version checkpoint to compare or restore later'
			);
			await director.click(page.getByRole('button', { name: 'Name this version' }), {
				afterMs: 600,
			});
			const versionDialog = page.locator('dialog[open]');
			const nameInput = versionDialog.locator('input[type="text"]').first();
			if (await nameInput.isVisible().catch(() => false)) {
				await director.fill(nameInput, 'First pass complete');
			}
			await director.click(versionDialog.locator('button[type="submit"]').first(), {
				afterMs: 900,
			});

			await director.setCaption('Step 4', 'Export your manuscript as round-trip TEI XML');
			const downloadPromise = page
				.waitForEvent('download', { timeout: 10_000 })
				.catch(() => null);
			await director.click(page.getByRole('button', { name: 'Export as TEI XML' }), {
				afterMs: 1100,
			});
			await downloadPromise;
			await director.pause(600);
		},
	},
];

function trimAndEncodeVideo(
	ffmpegBin: string,
	rawPath: string,
	outputPath: string,
	trimSeconds: number
): void {
	const args = [
		'-y',
		'-ss',
		Math.max(0, trimSeconds).toFixed(2),
		'-i',
		rawPath,
		'-c',
		'copy',
		outputPath,
	];
	const result = spawnSync(ffmpegBin, args, { stdio: 'pipe' });
	if (result.status !== 0) {
		throw new Error(`ffmpeg failed (${result.status}): ${result.stderr.toString()}`);
	}
}

async function recordScene(
	browser: Browser,
	origin: string,
	ffmpegBin: string,
	tempDir: string,
	scene: SceneDefinition
): Promise<void> {
	console.log(`\n▶ Recording [${scene.slug}] — ${scene.title}`);
	const context: BrowserContext = await browser.newContext({
		viewport: VIEWPORT,
		deviceScaleFactor: 1,
		serviceWorkers: 'block',
		recordVideo: {
			dir: tempDir,
			size: VIEWPORT,
		},
	});
	await context.addInitScript((welcomeKey: string) => {
		window.localStorage.setItem(welcomeKey, 'true');
		window.localStorage.setItem('theme', 'majuscule');
		document.documentElement.setAttribute('data-theme', 'majuscule');
	}, WELCOME_SKIPPED_KEY);

	const page = await context.newPage();
	const videoStartEpoch = Date.now();
	let actionStartEpoch = videoStartEpoch;
	const posterPath = path.join(OUTPUT_DIR, `${scene.slug}.png`);
	let posterCaptured = false;

	const director = new Director(page);
	const ctx: SceneContext = {
		page,
		origin,
		director,
		markVideoStart: () => {
			actionStartEpoch = Date.now();
		},
		capturePoster: async () => {
			await page.screenshot({ path: posterPath });
			posterCaptured = true;
		},
	};

	const video = page.video();
	try {
		await scene.record(ctx);
		if (!posterCaptured) {
			await page.screenshot({ path: posterPath });
		}
	} finally {
		await context.close();
	}

	if (!video) throw new Error(`Playwright did not create a video for ${scene.slug}`);
	const rawVideoPath = await video.path();
	const trimSeconds = Math.max(0, (actionStartEpoch - videoStartEpoch) / 1000 - 0.15);
	const finalVideoPath = path.join(OUTPUT_DIR, `${scene.slug}.webm`);
	trimAndEncodeVideo(ffmpegBin, rawVideoPath, finalVideoPath, trimSeconds);
	const sizeKb = Math.round(fs.statSync(finalVideoPath).size / 1024);
	console.log(
		`✓ Saved ${path.relative(APP_DIR, finalVideoPath)} (${sizeKb} KB, trimmed ${trimSeconds.toFixed(1)}s)`
	);
}

async function main(): Promise<void> {
	const onlyArg = process.argv.find(arg => arg.startsWith('--only='));
	const onlySlugs = onlyArg ? new Set(onlyArg.slice('--only='.length).split(',')) : null;
	const selectedScenes = onlySlugs ? SCENES.filter(s => onlySlugs.has(s.slug)) : SCENES;
	if (selectedScenes.length === 0) {
		throw new Error(`No scenes matched filter: ${onlyArg}`);
	}

	fs.mkdirSync(OUTPUT_DIR, { recursive: true });
	const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'apato-tutorials-'));
	const ffmpegBin = findPlaywrightFfmpeg();
	console.log(`Using ffmpeg: ${ffmpegBin}`);

	const externalUrl = process.env.TUTORIAL_BASE_URL;
	const server = externalUrl ? null : await startDevServer(4183);
	const origin = externalUrl ?? server!.origin;

	const browser = await chromium.launch({ headless: true });
	try {
		for (const scene of selectedScenes) {
			await recordScene(browser, origin, ffmpegBin, tempDir, scene);
		}
	} finally {
		await browser.close();
		server?.stop();
		fs.rmSync(tempDir, { recursive: true, force: true });
	}
}

main().catch(error => {
	console.error(error);
	process.exit(1);
});
