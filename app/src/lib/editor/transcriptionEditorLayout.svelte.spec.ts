import type { Editor } from '@tiptap/core';
import { beforeAll, describe, expect, it } from 'vitest';

import {
	transcriptionDocument,
	transcriptionColumn,
	transcriptionFramedPage,
	transcriptionLine,
	transcriptionPlainPage,
} from '$lib/testing/editorFixtures';
import {
	control,
	mountTranscriptionEditor,
	nextAnimationFrame,
	type TranscriptionEditorHarness as Harness,
} from '$lib/testing/editorHarnesses.svelte';
import { createDefaultFormWorkAttrs } from './pageFormwork';

beforeAll(async () => {
	const css = (await import('../../app.css?inline')).default as string;
	const style = document.createElement('style');
	style.textContent = css;
	document.head.appendChild(style);
});

const BLANK_LINES = ['', '', '', ''];
const FRAMED_PAGE_DOCUMENT = transcriptionDocument({
	pages: [
		transcriptionFramedPage({
			id: '1r',
			pageId: 'framed-1',
			texts: Array.from({ length: 5 }, () => BLANK_LINES),
		}),
	],
});
const PLAIN_PAGE_DOCUMENT = transcriptionDocument({
	pages: [
		transcriptionPlainPage({
			id: '1r',
			pageId: 'plain-1',
			texts: [BLANK_LINES, BLANK_LINES],
		}),
	],
});

const PANE_WIDTHS = [1400, 1200, 1000, 900, 700, 600] as const;

function frameRows(harness: Harness): number {
	const grid = harness.container.querySelector('.frame-grid');
	if (!grid) throw new Error('no frame grid');
	const tops = new Set(
		Array.from(grid.children).map(child => Math.round(child.getBoundingClientRect().top))
	);
	return tops.size;
}

function zoneRow(harness: Harness, zone: string): number {
	const element = harness.container.querySelector<HTMLElement>(`.column[data-zone="${zone}"]`);
	if (!element) throw new Error(`no ${zone} zone`);
	return Math.round(element.getBoundingClientRect().top);
}

describe('page layout at a constrained pane width', () => {
	it('keeps a short toolbar with named secondary tools and restores editor focus on dismissal', async () => {
		const harness = await mountTranscriptionEditor({
			document: transcriptionDocument({
				pages: [transcriptionPlainPage({ texts: [['ἀρχὴ λόγος']] })],
			}),
			widthPx: 330,
			id: 'narrow-toolbar',
		});
		try {
			const { container } = harness;
			await expect
				.poll(() => container.querySelector('.compact-tools')?.clientWidth)
				.toBeGreaterThan(0);
			const tools = container.querySelector<HTMLElement>('.compact-tools')!;
			await expect.poll(() => tools.scrollWidth).toBeLessThanOrEqual(330);
			const editor = container.querySelector<HTMLElement & { editor: Editor }>(
				'.ProseMirror'
			)!.editor;
			const text = container.querySelector('.line-content')!.firstChild!;
			const from = editor.view.posAtDOM(text, 5);
			editor
				.chain()
				.setTextSelection({ from, to: from + 5 })
				.focus()
				.run();
			await expect.poll(() => window.getSelection()?.toString()).toBe('λόγος');
			const more = tools.querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"]')!;
			more.focus();
			more.click();
			const dialog = control(container, 'Transcription tools') as HTMLDialogElement;
			await expect.poll(() => dialog.open).toBe(true);
			expect(control(dialog, 'Mark line as untranscribed')).toBeVisible();
			control(dialog, 'Dismiss tools').click();
			await expect.poll(() => dialog.open).toBe(false);
			await expect
				.poll(() => document.activeElement)
				.toBe(container.querySelector('.ProseMirror'));
			await expect.poll(() => window.getSelection()?.toString()).toBe('λόγος');
		} finally {
			harness.dispose();
		}
	});

	it('keeps blank framed pages inside the pane with and without the IIIF workspace', async () => {
		for (const iiifWorkspaceOpen of [false, true]) {
			const harness = await mountTranscriptionEditor({
				document: FRAMED_PAGE_DOCUMENT,
				widthPx: PANE_WIDTHS[0],
				id: `layout-framed-${iiifWorkspaceOpen ? 'iiif' : 'editor'}`,
				props: { iiifWorkspaceOpen, toolbarTarget: document.body },
			});
			try {
				for (const widthPx of PANE_WIDTHS) {
					harness.viewport.style.width = `${widthPx}px`;
					await nextAnimationFrame();
					expect(harness.viewport.scrollWidth, `${widthPx}px pane`).toBe(
						harness.viewport.clientWidth
					);
				}
			} finally {
				harness.dispose();
			}
		}
	});

	it('uses the three-row frame where it fits and stacks every zone below that', async () => {
		const harness = await mountTranscriptionEditor({
			document: FRAMED_PAGE_DOCUMENT,
			widthPx: PANE_WIDTHS[0],
			id: 'layout-frame-rows',
		});
		try {
			for (const widthPx of PANE_WIDTHS) {
				harness.viewport.style.width = `${widthPx}px`;
				await nextAnimationFrame();
				const expectedRows = widthPx >= 900 ? 3 : 5;
				expect(frameRows(harness), `${widthPx}px pane`).toBe(expectedRows);
				if (expectedRows === 3) {
					expect(zoneRow(harness, 'left')).toBe(zoneRow(harness, 'center'));
					expect(zoneRow(harness, 'right')).toBe(zoneRow(harness, 'center'));
				}
			}
		} finally {
			harness.dispose();
		}
	});

	it('scrolls a long center line inside its column without widening the page or pane', async () => {
		const harness = await mountTranscriptionEditor({
			document: transcriptionDocument({
				pages: [
					transcriptionFramedPage({
						texts: [
							BLANK_LINES,
							BLANK_LINES,
							['x'.repeat(200)],
							BLANK_LINES,
							BLANK_LINES,
						],
					}),
				],
			}),
			widthPx: 1200,
			id: 'layout-long-center-line',
			props: { iiifWorkspaceOpen: true },
		});
		await nextAnimationFrame();
		try {
			const page = harness.container.querySelector<HTMLElement>('.page')!;
			const center = harness.container.querySelector<HTMLElement>(
				'.column[data-zone="center"]'
			)!;
			const line = center.querySelector<HTMLElement>('.line')!;
			expect(page.offsetWidth).toBe(harness.viewport.clientWidth);
			expect(harness.viewport.scrollWidth).toBe(harness.viewport.clientWidth);
			expect(line.scrollWidth).toBeGreaterThan(line.clientWidth);
		} finally {
			harness.dispose();
		}
	});

	it('keeps blank plain pages inside every pane width', async () => {
		const harness = await mountTranscriptionEditor({
			document: PLAIN_PAGE_DOCUMENT,
			widthPx: PANE_WIDTHS[0],
			id: 'layout-plain',
			props: { toolbarTarget: document.body },
		});
		try {
			for (const widthPx of PANE_WIDTHS) {
				harness.viewport.style.width = `${widthPx}px`;
				await nextAnimationFrame();
				expect(harness.viewport.scrollWidth).toBe(harness.viewport.clientWidth);
			}
		} finally {
			harness.dispose();
		}
	});

	it('can stack and unstack all columns from the status bar', async () => {
		const harness = await mountTranscriptionEditor({
			document: PLAIN_PAGE_DOCUMENT,
			widthPx: 1200,
			id: 'layout-column-toggle',
		});
		try {
			const frameGrid = harness.container.querySelector<HTMLElement>('.frame-grid')!;
			const columns = frameGrid.querySelectorAll<HTMLElement>(':scope > .column');
			const toggle = control(harness.container, 'Stack transcription columns');

			expect(getComputedStyle(frameGrid).flexDirection).toBe('row');
			expect(toggle.getAttribute('aria-pressed')).toBe('false');

			toggle.click();
			await nextAnimationFrame();

			expect(getComputedStyle(frameGrid).flexDirection).toBe('column');
			expect(columns[1].getBoundingClientRect().top).toBeGreaterThan(
				columns[0].getBoundingClientRect().top
			);
			expect(toggle.getAttribute('aria-pressed')).toBe('true');

			control(harness.container, 'Show columns inline').click();
			await nextAnimationFrame();
			expect(getComputedStyle(frameGrid).flexDirection).toBe('row');
		} finally {
			harness.dispose();
		}

		const framedHarness = await mountTranscriptionEditor({
			document: FRAMED_PAGE_DOCUMENT,
			widthPx: 1200,
			id: 'layout-framed-column-toggle',
		});
		try {
			const frameGrid = framedHarness.container.querySelector<HTMLElement>('.frame-grid')!;
			const toggle = control(framedHarness.container, 'Stack transcription columns');

			expect(getComputedStyle(frameGrid).display).toBe('grid');
			toggle.click();
			await nextAnimationFrame();

			expect(getComputedStyle(frameGrid).display).toBe('flex');
			expect(getComputedStyle(frameGrid).flexDirection).toBe('column');

			control(framedHarness.container, 'Show columns inline').click();
			await nextAnimationFrame();
			expect(getComputedStyle(frameGrid).display).toBe('grid');
		} finally {
			framedHarness.dispose();
		}
	});
});

describe('presentational numbering', () => {
	it('renders plain-page column and line ordinals with CSS counters', async () => {
		const harness = await mountTranscriptionEditor({
			document: transcriptionDocument({
				pages: [
					transcriptionPlainPage({
						texts: [
							['a1', 'a2', 'a3'],
							['b1', 'b2', 'b3'],
						],
					}),
				],
			}),
			id: 'numbering-plain',
		});
		await nextAnimationFrame();
		try {
			const page = harness.container.querySelector<HTMLElement>('.page')!;
			const columns = page.querySelectorAll<HTMLElement>('.column');
			const lines = columns[1].querySelectorAll<HTMLElement>('.line');

			expect(getComputedStyle(page).counterReset).toContain('transcription-column');
			expect(getComputedStyle(columns[1]).counterIncrement).toContain('transcription-column');
			expect(getComputedStyle(columns[1]).counterReset).toContain('transcription-line');
			expect(getComputedStyle(lines[2]).counterIncrement).toContain('transcription-line');
			expect(getComputedStyle(columns[1], '::before').content).toContain(
				'counter(transcription-column)'
			);
			expect(getComputedStyle(lines[2], '::before').content).toContain(
				'counter(transcription-line)'
			);
		} finally {
			harness.dispose();
		}
	});

	it('fills a short line with editable content and renders all editorial chrome', async () => {
		const formWork = (
			kind: 'pageLabel' | 'runningTitle' | 'catchword' | 'quireSignature',
			text: string
		) => {
			return {
				type: 'fw',
				attrs: createDefaultFormWorkAttrs(kind),
				content: [{ type: 'text', text }],
			};
		};
		const harness = await mountTranscriptionEditor({
			document: transcriptionDocument({
				pages: [
					transcriptionPlainPage({
						id: 'folio 1r',
						columns: [
							transcriptionColumn({
								lines: [
									transcriptionLine({
										items: [
											{ type: 'text', text: 'Alpha ' },
											formWork('pageLabel', 'Label I'),
											formWork('runningTitle', 'Romans'),
											formWork('catchword', 'logos'),
											formWork('quireSignature', 'XII'),
										],
										attrs: { wrapped: true },
									}),
								],
							}),
						],
					}),
				],
			}),
			id: 'editorial-chrome',
			widthPx: 600,
		});
		await nextAnimationFrame();
		try {
			const page = harness.container.querySelector<HTMLElement>('.page')!;
			const column = page.querySelector<HTMLElement>('.column')!;
			const line = column.querySelector<HTMLElement>('.line')!;
			const content = line.querySelector<HTMLElement>('.line-content')!;
			const lineWidth = line.getBoundingClientRect().width;
			const deadZoneRatio = (lineWidth - content.getBoundingClientRect().width) / lineWidth;

			expect(deadZoneRatio).toBeLessThan(0.05);
			expect(getComputedStyle(page, '::before').content).toBe('"Page: folio 1r"');
			expect(getComputedStyle(column, '::before').content).toContain(
				'counter(transcription-column)'
			);
			expect(getComputedStyle(line, '::before').content).toContain(
				'counter(transcription-line)'
			);
			const lineNumberStyle = getComputedStyle(line, '::before');
			expect(lineNumberStyle.textAlign).toBe('left');
			expect(Number.parseFloat(lineNumberStyle.top)).toBeCloseTo(line.clientHeight / 2, 0);
			expect(lineNumberStyle.alignItems).toBe('center');
			expect(lineNumberStyle.transform).not.toBe('none');
			expect(getComputedStyle(line, '::after').content).toContain('↪');
			expect(
				Array.from(line.querySelectorAll('.fw-node')).map(node => node.textContent)
			).toEqual(['Label I', 'Romans', 'logos', 'XII']);
		} finally {
			harness.dispose();
		}
	});

	it('shows mark and node tooltips outside the line clipping boundary', async () => {
		const corrections = [{ hand: 'm2', content: [{ type: 'text', text: 'beta' }] }];
		const harness = await mountTranscriptionEditor({
			document: transcriptionDocument({
				pages: [
					transcriptionPlainPage({
						columns: [
							transcriptionColumn({
								lines: [
									transcriptionLine({
										items: [
											{ type: 'text', text: 'before ' },
											{
												type: 'text',
												text: 'alpha',
												marks: [
													{ type: 'correction', attrs: { corrections } },
												],
											},
											{ type: 'text', text: ' between ' },
											{ type: 'correctionOnly', corrections },
										],
									}),
								],
							}),
						],
					}),
				],
			}),
			id: 'tooltip-clipping',
		});
		try {
			const triggers = harness.container.querySelectorAll<HTMLElement>(
				'.correction.tooltip, .tei-inline-badge-shell.tooltip'
			);
			expect(triggers).toHaveLength(2);
			for (const trigger of triggers) {
				for (let pass = 0; pass < 2; pass += 1) {
					trigger.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
					await nextAnimationFrame();

					const tooltip = document.body.querySelector<HTMLElement>(
						'[data-transcription-tooltip]:not([hidden])'
					);
					expect(tooltip?.textContent).toBe(trigger.dataset.tip);
					expect(tooltip?.closest('.line')).toBeNull();
					expect(
						document.body.querySelectorAll('[data-transcription-tooltip]')
					).toHaveLength(1);

					trigger.dispatchEvent(
						new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body })
					);
					await nextAnimationFrame();
					expect(
						document.body.querySelector('[data-transcription-tooltip]:not([hidden])')
					).toBeNull();
				}
			}
		} finally {
			harness.dispose();
		}
	});

	it('resets line ordinals independently in every framed-page zone', async () => {
		const harness = await mountTranscriptionEditor({
			document: FRAMED_PAGE_DOCUMENT,
			id: 'numbering-framed',
		});
		await nextAnimationFrame();
		try {
			const columns = harness.container.querySelectorAll<HTMLElement>('.column[data-zone]');
			expect(columns).toHaveLength(5);
			for (const column of columns) {
				expect(getComputedStyle(column).counterReset).toContain('transcription-line');
				expect(column.querySelectorAll('.line')).toHaveLength(4);
			}
		} finally {
			harness.dispose();
		}
	});
});
