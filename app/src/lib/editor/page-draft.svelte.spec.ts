import { flushSync } from 'svelte';
import { describe, expect, it, vi } from 'vitest';
import { userEvent } from '@vitest/browser/context';

import type { PageDraft } from '$lib/iiif/types';
import {
	control,
	mountTranscriptionEditor,
	tick,
	type TranscriptionEditorHarness,
} from '$lib/testing/editorHarnesses.svelte';
import { transcriptionPlainPage, transcriptionDocument } from '$lib/testing/editorFixtures';

const IMAGE = {
	source: { id: 'source', manifestUrl: 'https://example.org/manifest.json' },
	canvas: {
		manifestId: 'manifest',
		canvasId: 'canvas-1v',
		canvasLabel: '1v',
		canvasOrder: 2,
		imageServiceUrl: null,
		thumbnailUrl: null,
	},
};
const DRAFT: PageDraft = {
	image: IMAGE,
	index: 1,
	name: '1v',
	pagesWithoutImage: [],
	reveal: false,
};
const FIRST_LINE = 'First line of the new page';

async function withDraft(
	draft: PageDraft | null,
	test: (harness: TranscriptionEditorHarness, onPairPage: ReturnType<typeof vi.fn>) => unknown
) {
	const onPairPage = vi.fn();
	const harness = await mountTranscriptionEditor({
		props: { pageDraft: draft, onPairPage },
		document: transcriptionDocument({
			pages: ['1r', '2r'].map(id =>
				transcriptionPlainPage({ id, pageId: `page-${id}`, texts: [[id]] })
			),
		}),
	});
	try {
		await tick();
		await test(harness, onPairPage);
	} finally {
		harness.dispose();
	}
}

const pageNames = ({ container }: TranscriptionEditorHarness) =>
	[...container.querySelectorAll<HTMLElement>('.page')].map(page => page.dataset.pageName);

describe('drafted page', () => {
	it('leaves the document alone until something is typed', () =>
		withDraft(DRAFT, harness => {
			expect(control(harness.container, FIRST_LINE)).toBeTruthy();
			expect(pageNames(harness)).toEqual(['1r', '2r']);
		}));

	it('creates the page in place, keeps every letter, and pairs it with the image', () =>
		withDraft(DRAFT, async (harness, onPairPage) => {
			await userEvent.click(control(harness.container, FIRST_LINE));
			await userEvent.keyboard('λογος');
			await tick();

			expect(pageNames(harness)).toEqual(['1r', '1v', '2r']);
			expect(harness.container.querySelectorAll('.page')[1].textContent).toContain('λογος');
			expect(onPairPage).toHaveBeenCalledExactlyOnceWith(
				expect.objectContaining({ pageName: '1v' }),
				IMAGE
			);
		}));

	it('does not start a page under a name that is taken', () =>
		withDraft({ ...DRAFT, name: '2r' }, harness => {
			flushSync();
			expect(control(harness.container, FIRST_LINE)).toHaveProperty('disabled', true);
			expect(harness.container.textContent).toContain('There is already a page named 2r');
		}));
});
