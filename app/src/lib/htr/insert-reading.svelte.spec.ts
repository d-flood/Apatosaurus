import { describe, expect, it, vi } from 'vitest';

import type { ImageReading } from '$lib/iiif/types';
import { transcriptionDocument, transcriptionPlainPage } from '$lib/testing/editorFixtures';
import {
	lineElement,
	mountTranscriptionEditor,
	placeCaretAtEndOf,
	tick,
	waitFor,
	type TranscriptionEditorHarness,
} from '$lib/testing/editorHarnesses.svelte';
import type { StoredTranscriptionDocument } from '$lib/transcription/content';

import { loadLocate } from './finder';
import type { LineLink } from './line-link';
import type { HtrPage } from './service.svelte';

const { saved } = vi.hoisted(() => ({ saved: [] as { document: unknown }[] }));
vi.mock('$lib/db/client', () => ({
	ensureManifestSource: vi.fn(),
	savePageCanvasLinks: vi.fn(),
	createTranscription: vi.fn(),
	createTranscriptions: vi.fn(),
	ensureDefaultProject: vi.fn(),
	exportTranscriptionTei: vi.fn(),
	getProject: vi.fn(),
	getTranscription: vi.fn(),
	listProjects: vi.fn(),
	updateTranscriptionMetadata: vi.fn(),
	updateTranscriptionContent: vi.fn(async (input: { document: unknown }) => {
		saved.push(input);
		return undefined;
	}),
}));
vi.mock('$lib/db/runtime', () => ({
	checkpointLocalDb: vi.fn(),
	ensureLocalDbRuntime: vi.fn(async () => undefined),
}));

function readPage(...texts: string[]): HtrPage {
	const lines = texts.map((text, index) => ({
		id: `c1-l${index + 1}`,
		column: 1,
		margin: false,
		text,
		box: [0, index * 50, 500, 40] as [number, number, number, number],
		polygon: [],
		words: text.split(' ').map((word, position) => ({
			text: word,
			box: [position * 40, index * 50, 30, 40] as [number, number, number, number],
		})),
	}));
	return {
		regions: [
			{
				id: 'r1',
				type: 'lemma',
				box: [0, 0, 500, 100],
				polygon: [],
				lines: lines.map(line => line.id),
			},
		],
		lines,
	};
}

const SPREAD: ImageReading = {
	ref: 'read',
	image: {
		source: { id: 'source', manifestUrl: 'https://example.org/manifest.json' },
		canvas: {
			manifestId: 'manifest',
			canvasId: 'https://example.org/canvas/2',
			canvasLabel: '1v-2r',
			canvasOrder: 2,
			imageServiceUrl: null,
			thumbnailUrl: null,
		},
	},
	reading: {
		gramma: '3.1.7',
		image: { width: 1000, height: 700 },
		pages: [
			readPage('εν αρχη ην ο λογος και ο λογος ην προς τον', 'θεον και θεος ην ο λογος'),
			readPage('ουτος ην εν αρχη προς τον θεον παντα δι αυ', 'του εγενετο και χωρις αυτου'),
		],
	},
};

const onActiveLineChange = vi.fn();
const props = $state({ linkedLine: null as LineLink | null, onActiveLineChange });

async function withEditor(
	test: (harness: TranscriptionEditorHarness) => unknown,
	pageNames = ['1r', '2v']
) {
	saved.length = 0;
	props.linkedLine = null;
	const harness = await mountTranscriptionEditor({
		document: transcriptionDocument({
			pages: pageNames.map(id =>
				transcriptionPlainPage({ id, pageId: `page-${id}`, texts: [[id]] })
			),
		}),
		props,
	});
	try {
		await test(harness);
	} finally {
		harness.dispose();
	}
}

const pageElements = ({ container }: TranscriptionEditorHarness) => [
	...container.querySelectorAll<HTMLElement>('.page'),
];

describe('adding what was read from an image', () => {
	it('adds both pages of a spread in place, unconfirmed, without moving the caret', () =>
		withEditor(async harness => {
			const typing = lineElement(harness.container, 1, 0, 0).querySelector<HTMLElement>(
				'.line-content'
			)!;
			placeCaretAtEndOf(typing);
			await tick();

			const added = harness.component.insertReading(SPREAD, 1, await loadLocate());
			await tick();

			expect(added.map((page: { pageName: string }) => page.pageName)).toEqual(['1v', '2r']);
			const pages = pageElements(harness);
			expect(pages.map(page => page.dataset.pageName)).toEqual(['1r', '1v', '2r', '2v']);
			expect(pages[3].contains(getSelection()!.anchorNode)).toBe(true);
			for (const page of pages.slice(1, 3)) {
				const unconfirmed = [...page.querySelectorAll('.unconfirmed')].map(
					node => node.textContent
				);
				expect(unconfirmed.join('')).toMatch(/^[\p{Script=Greek}\s]{40,}$/u);
			}
			expect(pages[2].querySelectorAll('.line')[1].getAttribute('data-wrapped')).toBe('true');
		}));

	it('starts a transcription that has no pages', () =>
		withEditor(async harness => {
			harness.container.querySelector<HTMLElement>('.ProseMirror')!.focus();
			harness.component.insertReading(SPREAD, 0, await loadLocate());
			await tick();
			expect(pageElements(harness)).toHaveLength(2);
			expect(pageElements(harness)[0].textContent).toContain('αρχη ην ο λογος');
		}, []));

	it('saves positions with the page and drops them when the page is undone', () =>
		withEditor(async harness => {
			harness.component.insertReading(SPREAD, 1, await loadLocate());
			await harness.component.flushPendingAutosave();
			const latest = () => saved.at(-1)!.document as StoredTranscriptionDocument;
			expect(latest().resourceNodes?.[0].children).toHaveLength(2);

			harness.container.querySelector<HTMLElement>('.ProseMirror')!.focus();
			harness.container
				.querySelector('.ProseMirror')!
				.dispatchEvent(
					new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true })
				);
			await waitFor(() => pageElements(harness).length === 2 || null);
			await harness.component.flushPendingAutosave();
			expect(latest().resourceNodes ?? []).toEqual([]);
		}));

	it('links the caret and the image to the same line and word', () =>
		withEditor(async harness => {
			const added = harness.component.insertReading(SPREAD, 1, await loadLocate());
			const { pageId } = added[0];
			const second = { pageId, lineId: `htr-${pageId}-c1-l2`, words: [2] };
			harness.component.goToLine(second);
			await tick();

			expect(onActiveLineChange).toHaveBeenLastCalledWith(second);
			const line = lineElement(harness.container, 1, 0, 1);
			expect(line.contains(getSelection()!.anchorNode)).toBe(true);

			props.linkedLine = second;
			await tick();
			expect(harness.container.querySelectorAll('.linked-line')).toHaveLength(1);
			expect(line.classList.contains('linked-line')).toBe(true);
			expect(line.querySelector('.linked-word')!.textContent).toBe('θεος');

			props.linkedLine = null;
			await tick();
			expect(harness.container.querySelector('.linked-line, .linked-word')).toBeNull();
		}));

	it('keeps both halves of a split line linked to its place on the image', () =>
		withEditor(async harness => {
			const [{ pageId }] = harness.component.insertReading(SPREAD, 1, await loadLocate());
			const link = { pageId, lineId: `htr-${pageId}-c1-l2`, words: [2] };
			harness.component.goToLine(link);
			await tick();
			harness.container
				.querySelector('.ProseMirror')!
				.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
			await tick();

			expect(onActiveLineChange).toHaveBeenLastCalledWith(link);
			props.linkedLine = link;
			await tick();
			expect(harness.container.querySelectorAll('.linked-line')).toHaveLength(2);
			expect(harness.container.querySelector('.linked-word')!.textContent).toBe('θεος');
		}));
});
