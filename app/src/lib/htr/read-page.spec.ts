import { readFileSync } from 'node:fs';
import { fromProseMirror, type InlineItem, type LineItem } from '@apatosaurus/tei-transcription';
import { createFinder } from 'greek-nt-finder';
import { describe, expect, it } from 'vitest';

import { extractWitnessTokensForVerse } from '$lib/collation/collation-runner';
import { PROJECT_TRANSCRIPTION_FIXTURE } from '$lib/storage/formats/payload-fixtures';
import {
	parseTranscriptionTei,
	serializeTranscriptionTei,
} from '$lib/storage/formats/transcription-tei';
import type { StoredTranscriptionDocument } from '$lib/transcription/content';

import { buildReadColumns, type VerseContext } from './read-page';
import type { Box, HtrLine, HtrPage, HtrReading, HtrRegion } from './service.svelte';
import { buildSurface, readSurfaces, withSurfaces } from './zones';

const JOHN = [
	'εν αρχη ην ο λογος και ο λογος ην προς τον',
	'θεον και θεος ην ο λογος ουτος ην εν αρ',
	'χη προς τον θεον παντα δι αυτου εγενετο και',
	'χωρις αυτου εγενετο ουδε εν ο γεγονεν',
];
const SCHOLION = [
	'ζητητεον τινος χαριν ουκ ειπε ποιημα την',
	'σοφιαν αλλα γεννημα διδασκων ημας ορθως',
];

const finder = await createFinder(
	readFileSync(new URL('../../../../greek-nt-finder/web/finder.wasm', import.meta.url))
);

function lines(id: string, texts: string[], [x, y, width]: number[], margin = false): HtrLine[] {
	return texts.map((text, index) => {
		const top = y + index * 50;
		return {
			id: `${id}-l${index + 1}`,
			column: 1,
			margin,
			text,
			box: [x, top, width, 40],
			polygon: [
				[x, top],
				[x + width / 2, top],
				[x + width, top],
				[x + width, top + 40],
				[x, top + 40],
			],
			words: [{ text: text.split(' ')[0], box: [x, top, 30, 40] }],
		};
	});
}

function region(
	type: HtrRegion['type'],
	position: HtrRegion['position'],
	members: HtrLine[]
): HtrRegion {
	const [x, y, width] = members[0].box;
	const box: Box = [x, y, width, members.length * 50];
	return { id: 'r', type, position, box, polygon: [], lines: members.map(line => line.id) };
}

function plainPage(texts: string[]): HtrPage {
	const main = lines('c1', texts, [100, 100, 800]);
	return { regions: [region('lemma', undefined, main)], lines: main };
}

function framedPage(): HtrPage {
	const top = lines('c1', [SCHOLION[0]], [50, 10, 900]);
	const side = lines('c2', [SCHOLION[1]], [700, 100, 250]);
	const main = lines('c3', JOHN, [50, 100, 600]);
	const title = lines('c4', ['περι του λογου'], [50, 320, 600], true);
	return {
		regions: [
			region('lemma', undefined, main),
			region('commentary', 'top', top),
			region('commentary', 'side', side),
		],
		lines: [...top, ...side, ...main, ...title],
	};
}

function readInto(page: HtrPage, before: VerseContext = {}): StoredTranscriptionDocument {
	let scholion = 0;
	const content = buildReadColumns(page, {
		pageId: 'page-a',
		locate: finder.locate,
		before,
		nextScholion: () => String(++scholion),
	});
	return fromProseMirror({
		type: 'manuscript',
		content: [{ type: 'page', attrs: { pageId: 'page-a', pageName: '1r' }, content }],
	});
}

async function saveAndReopen(document: StoredTranscriptionDocument) {
	const { xml } = await serializeTranscriptionTei({
		...PROJECT_TRANSCRIPTION_FIXTURE,
		content_json: JSON.parse(JSON.stringify(document)),
	});
	const reopened = parseTranscriptionTei(xml).content_json;
	return { xml, reopened: reopened as unknown as StoredTranscriptionDocument };
}

const verseText = (document: StoredTranscriptionDocument, verse: string) =>
	extractWitnessTokensForVerse(document, verse)
		.map(token => token.original.replaceAll('\\n', ''))
		.join(' ');

const milestones = (document: StoredTranscriptionDocument) =>
	document.pages[0].columns.flatMap(column =>
		column.lines.flatMap(line =>
			line.items.flatMap(item =>
				item.type === 'milestone' && item.kind === 'verse'
					? [`${item.attrs.book} ${item.attrs.chapter}:${item.attrs.verse}`]
					: []
			)
		)
	);

const wrappedLines = (document: StoredTranscriptionDocument) =>
	document.pages[0].columns.map(column => column.lines.map(line => !!line.wrapped));

describe('a read page', () => {
	it('numbers verses and joins split words, and keeps both when saved', async () => {
		const document = readInto(plainPage(JOHN));

		expect(milestones(document)).toEqual(['John 1:1', 'John 1:2', 'John 1:3']);
		expect(wrappedLines(document)).toEqual([[false, false, true, false]]);

		const { reopened } = await saveAndReopen(document);
		expect(wrappedLines(reopened)).toEqual([[false, false, true, false]]);
		expect(verseText(reopened, 'John 1:2')).toBe('ουτος ην εν αρχη προς τον θεον');
	});

	it('marks all of its text as unconfirmed', () => {
		const items = readInto(framedPage()).pages[0].columns.flatMap(column =>
			column.lines.flatMap(line =>
				line.items.flatMap<InlineItem | LineItem>(item =>
					item.type === 'fw' ? item.content : [item]
				)
			)
		);
		const texts = items.filter(item => item.type === 'text');
		expect(texts.length).toBeGreaterThan(0);
		for (const item of texts)
			expect(item.marks?.map(mark => mark.type)).toContain('unconfirmed');
	});

	it('numbers commentary between verses so that it stays out of the biblical text', async () => {
		const document = readInto(plainPage([...JOHN.slice(0, 2), ...SCHOLION, ...JOHN.slice(2)]));

		expect(milestones(document)).toContain('Scholia 1:1');
		const { reopened } = await saveAndReopen(document);
		expect(verseText(reopened, 'Scholia 1:1')).toBe(SCHOLION.join(' '));
		const biblical = ['John 1:1', 'John 1:2', 'John 1:3'].map(verse =>
			verseText(reopened, verse)
		);
		expect(biblical.join(' ')).not.toContain('σοφιαν');
		expect(biblical[2]).toContain('παντα δι αυτου');
	});

	it('leaves a lone unmatched line in the verse around it', () => {
		const document = readInto(plainPage([JOHN[0], SCHOLION[0], ...JOHN.slice(1)]));
		expect(milestones(document).some(verse => verse.startsWith('Scholia'))).toBe(false);
	});

	it('does not number text that matches nothing in a new transcription', () => {
		expect(milestones(readInto(plainPage(SCHOLION)))).toEqual([]);
	});

	it('separates a page of commentary from the verse before it', () => {
		const before = { book: 'John', chapter: '1', verse: '3' };
		expect(milestones(readInto(plainPage(SCHOLION), before))).toEqual(['Scholia 1:1']);
	});

	it('continues the verse or scholion that the page before it ended in', () => {
		const verse = { book: 'John', chapter: '1', verse: '1' };
		expect(milestones(readInto(plainPage(JOHN), verse))).toEqual(['John 1:2', 'John 1:3']);
		const scholion = { book: 'Scholia', chapter: '1', verse: '4' };
		expect(milestones(readInto(plainPage([...SCHOLION, ...JOHN]), scholion))[0]).toBe(
			'John 1:1'
		);
	});

	it('puts frame commentary around the main text and a title in the margin', async () => {
		const document = readInto(framedPage());
		const columns = document.pages[0].columns;

		expect(columns.map(column => column.zone)).toEqual(['top', 'right', 'center']);
		expect(milestones(document)[0]).toBe('Scholia 1:1');
		expect(columns[2].lines.at(-1)!.items.at(-1)).toMatchObject({
			type: 'fw',
			attrs: { place: 'bottom' },
		});
		const { reopened } = await saveAndReopen(document);
		expect(verseText(reopened, 'Scholia 1:1')).toBe(SCHOLION.join(' '));
		expect(verseText(reopened, 'John 1:3')).toBe(
			'παντα δι αυτου εγενετο και χωρις αυτου εγενετο ουδε εν ο γεγονεν'
		);
	});

	it('starts an empty page when no text was found', () => {
		expect(readInto(plainPage([''])).pages[0].columns[0].lines).toHaveLength(1);
	});
});

describe('saved positions', () => {
	const page = plainPage(JOHN);
	const reading: HtrReading = {
		model: { reader: 'reader-1' },
		image: { width: 1000, height: 1400 },
		pages: [page],
	};
	const surface = buildSurface('page-a', 'https://example.org/canvas/1', reading, page);
	const document = withSurfaces(readInto(page), new Map([['page-a', surface]]));

	it('survive saving, with each line pointing at its place in the image', async () => {
		const { xml, reopened } = await saveAndReopen(document);

		expect(xml).toContain('<lb facs="#htr-page-a-c1-l1"/>');
		expect(xml).toContain(
			'<zone xml:id="htr-page-a-c1-l1" type="line" points="100,100 900,100 900,140 100,140">'
		);
		expect(xml).toContain('<zone type="word" ulx="100" uly="100" lrx="130" lry="140"/>');
		expect(xml).toContain('<desc type="reader">reader-1</desc>');
		expect(readSurfaces(reopened).get('page-a')).toEqual(surface);
	});

	it('go when their page is deleted and leave other image records alone', () => {
		const other = { type: 'element' as const, tag: 'facsimile', attrs: { 'xml:id': 'other' } };
		const deleted = withSurfaces(
			{ ...document, pages: [], resourceNodes: [other, ...document.resourceNodes!] },
			readSurfaces(document)
		);
		expect(deleted.resourceNodes).toEqual([other]);
	});
});
