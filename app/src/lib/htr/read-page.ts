import type { FrameZone, ProseMirrorJSON } from '@apatosaurus/tei-transcription';
import type { Position } from 'greek-nt-finder';

import { marginaliaPlacementPreset } from '$lib/editor/marginalia';
import { setLineWrapped } from '$lib/editor/structure';

import type { Locate } from './finder';
import type { Box, HtrLine, HtrPage } from './service.svelte';
import { lineZoneId } from './zones';

export interface VerseContext {
	book?: string;
	chapter?: string;
	verse?: string;
}

export interface ReadPageOptions {
	pageId: string;
	locate: Locate;
	/** The verse that the text before this page ends in. */
	before: VerseContext;
	nextScholion: (chapter: string) => string;
}

interface Column {
	zone?: FrameZone;
	lines: HtrLine[];
}

interface Milestone extends Required<VerseContext> {
	at: number;
}

export const SCHOLIA = 'Scholia';
const FRAME_ORDER: FrameZone[] = ['top', 'left', 'right', 'bottom', 'center'];
// prettier-ignore
const BOOKS = [
	'Matt', 'Mark', 'Luke', 'John', 'Acts', 'Rom', '1Cor', '2Cor', 'Gal', 'Eph', 'Phil', 'Col',
	'1Thess', '2Thess', '1Tim', '2Tim', 'Titus', 'Phlm', 'Heb', 'Jas', '1Pet', '2Pet', '1John',
	'2John', '3John', 'Jude', 'Rev',
];
const UNCONFIRMED = [{ type: 'unconfirmed' }];

/** Arranges one read page into columns with verse numbers, joined words and marginal lines. */
export function buildReadColumns(page: HtrPage, options: ReadPageOptions): ProseMirrorJSON[] {
	const lines = page.lines
		.map(line => ({ ...line, text: line.text.normalize('NFC').trim().replace(/\s+/g, ' ') }))
		.filter(line => line.text);
	const columns = arrangeColumns({ ...page, lines });
	if (!columns.length) return [{ type: 'column', content: [{ type: 'line' }] }];
	const framed = columns.some(column => column.zone);
	const mainLines = columns
		.filter(column => !framed || column.zone === 'center')
		.flatMap(column => column.lines);
	const text = mainLines.map(line => line.text).join('\n');
	const { positions, words } = options.locate(text);

	const milestones = new Map<string, Milestone[]>();
	const wrapped = new Set<string>();
	if (framed) milestones.set(columns[0].lines[0].id, [scholion(0, positions, options)]);
	const mainMilestones = placeMilestones(text, positions, framed, options);
	let start = 0;
	for (const line of mainLines) {
		const lineStart = start;
		const lineEnd = lineStart + line.text.length;
		milestones.set(
			line.id,
			mainMilestones
				.filter(({ at }) => at >= lineStart && at <= lineEnd)
				.map(milestone => ({ ...milestone, at: milestone.at - lineStart }))
		);
		if (words.some(word => word.start < lineStart && word.end > lineStart))
			wrapped.add(line.id);
		start = lineEnd + 1;
	}

	const margins = placeMargins(lines, mainLines, wrapped);
	const facs = (line: HtrLine) => ({ facs: `#${lineZoneId(options.pageId, line.id)}` });
	const marginNodes = (line: HtrLine, side: 'before' | 'after') =>
		margins
			.filter(margin => margin.host === line.id && margin.side === side)
			.map(margin => ({
				type: 'fw',
				attrs: {
					...marginaliaPlacementPreset(null, margin.placement),
					teiAttrs: facs(margin.line),
				},
				content: textNodes(margin.line.text),
			}));

	let context = options.before;
	return columns.map(({ zone, lines }) => ({
		type: 'column',
		attrs: {
			columnId: `col-${crypto.randomUUID()}`,
			wrapped: wrapped.has(lines[0].id),
			...(zone && { zone }),
		},
		content: lines.map(line => {
			const content: ProseMirrorJSON[] = marginNodes(line, 'before');
			let done = 0;
			for (const milestone of milestones.get(line.id) ?? []) {
				content.push(...textNodes(line.text.slice(done, milestone.at)));
				content.push(...milestoneNodes(context, milestone));
				context = milestone;
				done = milestone.at;
			}
			content.push(...textNodes(line.text.slice(done)), ...marginNodes(line, 'after'));
			return {
				type: 'line',
				attrs: setLineWrapped(
					{ lineId: `line-${crypto.randomUUID()}`, teiAttrs: facs(line) },
					wrapped.has(line.id)
				),
				content,
			};
		}),
	}));
}

function arrangeColumns(page: HtrPage): Column[] {
	const main = page.regions.filter(region => region.type === 'lemma');
	if (!main.length || main.length === page.regions.length) {
		const columns = Map.groupBy(
			page.lines.filter(line => !line.margin),
			line => line.column
		);
		return [...columns.values()].map(lines => ({ lines }));
	}
	const linesById = new Map(page.lines.map(line => [line.id, line]));
	const [middle] = centerOf(unionOf(main.map(region => region.box)));
	const zones = Map.groupBy(page.regions, ({ type, position, box }): FrameZone => {
		if (type === 'lemma') return 'center';
		if (position === 'top' || position === 'bottom') return position;
		return centerOf(box)[0] < middle ? 'left' : 'right';
	});
	return FRAME_ORDER.map(zone => ({
		zone,
		lines: (zones.get(zone) ?? []).flatMap(region =>
			region.lines.flatMap(id => linesById.get(id) ?? [])
		),
	})).filter(column => column.lines.length);
}

/** Numbers each verse where its text starts, and each stretch of commentary between verses. */
function placeMilestones(
	text: string,
	positions: Position[],
	framed: boolean,
	options: ReadPageOptions
): Milestone[] {
	const { before } = options;
	const commentary = framed ? [] : findCommentary(text, positions);
	const verses = positions.map(({ verse, start }, index): Milestone => {
		const earliest = positions[index - 1]?.end ?? 0;
		let at = start;
		while (at > earliest && !/\s/.test(text[at - 1])) at -= 1;
		const [book, chapter, number] = verse;
		return {
			at,
			book: BOOKS[book - 1],
			chapter: String(chapter),
			verse: String(number),
		};
	});
	const midScholion = !framed && before.book === SCHOLIA;
	if (verses.length && commentary[0] !== 0 && !midScholion) verses[0].at = 0;
	const continues = midScholion || (!before.verse && !positions.length);
	const scholia = commentary
		.filter(at => at > 0 || !continues)
		.map(at => scholion(at, positions, options));
	return [...verses, ...scholia].sort((a, b) => a.at - b.at);
}

function scholion(at: number, positions: Position[], options: ReadPageOptions): Milestone {
	const nearest = positions.findLast(position => position.end <= at) ?? positions[0];
	const chapter = nearest ? String(nearest.verse[1]) : options.before.chapter || '1';
	return { at, book: SCHOLIA, chapter, verse: options.nextScholion(chapter) };
}

/** Finds where commentary starts. A lone unmatched line is more often a heading or a misreading. */
function findCommentary(text: string, positions: Position[]): number[] {
	const starts: number[] = [];
	let lineStart = 0;
	let blockStart = 0;
	let blockLines = 0;
	for (const line of text.split('\n')) {
		const lineEnd = lineStart + line.length;
		const last = positions.findLast(
			position => position.start < lineEnd && position.end > lineStart
		);
		if (last) {
			const rest = text.slice(last.end, lineEnd);
			const restStart = rest.search(/(?<=\s)\S/);
			const sharesLine = restStart >= 0 && rest.trim().includes(' ');
			blockStart = sharesLine ? last.end + restStart : lineEnd + 1;
			blockLines = 0;
		} else if (line) {
			blockLines += 1;
			if (blockLines === 2) starts.push(blockStart);
		}
		lineStart = lineEnd + 1;
	}
	return starts;
}

function milestoneNodes(context: VerseContext, next: Milestone): ProseMirrorJSON[] {
	const { book, chapter, verse } = next;
	const nodes: ProseMirrorJSON[] = [{ type: 'verse', attrs: { book, chapter, verse } }];
	const sameBook = context.book === book;
	const sameChapter = sameBook && context.chapter === chapter;
	if (sameChapter && context.verse === verse) return [];
	if (!sameChapter) nodes.unshift({ type: 'chapter', attrs: { book, chapter } });
	if (!sameBook) nodes.unshift({ type: 'book', attrs: { book } });
	return nodes;
}

function placeMargins(lines: HtrLine[], mainLines: HtrLine[], wrapped: Set<string>) {
	if (!mainLines.length) return [];
	const [left, top, width, height] = unionOf(mainLines.map(line => line.box));
	const heightOf = (line: HtrLine) => centerOf(line.box)[1];
	return lines
		.filter(line => line.margin)
		.map(line => {
			const [x, y] = centerOf(line.box);
			if (y > top + height)
				return {
					line,
					placement: 'columnBottom',
					host: mainLines.at(-1)!.id,
					side: 'after',
				};
			if (y < top)
				return { line, placement: 'columnTop', host: mainLines[0].id, side: 'before' };
			// Text at the start of a wrapped line would split the word it finishes.
			const host = mainLines
				.filter(candidate => !wrapped.has(candidate.id))
				.reduce((a, b) => (Math.abs(heightOf(b) - y) < Math.abs(heightOf(a) - y) ? b : a));
			return {
				line,
				placement: x < left + width / 2 ? 'lineLeft' : 'lineRight',
				host: host.id,
				side: 'before',
			};
		});
}

function textNodes(text: string): ProseMirrorJSON[] {
	return text ? [{ type: 'text', text, marks: UNCONFIRMED }] : [];
}

function centerOf([x, y, width, height]: Box): [x: number, y: number] {
	return [x + width / 2, y + height / 2];
}

function unionOf(boxes: Box[]): Box {
	const left = Math.min(...boxes.map(([x]) => x));
	const top = Math.min(...boxes.map(([, y]) => y));
	const right = Math.max(...boxes.map(([x, , width]) => x + width));
	const bottom = Math.max(...boxes.map(([, y, , height]) => y + height));
	return [left, top, right - left, bottom - top];
}
