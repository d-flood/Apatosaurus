import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { Plugin, PluginKey, type EditorState, type Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';

import { matchWords } from './match-words';
import { linesOnPage, type PageSurfaces, type ReadLine } from './zones';

/** A line that is both in the text and on its image, and which of its word boxes are meant. */
export interface LineLink {
	pageId: string;
	lineId: string;
	words: number[];
}

interface Range {
	from: number;
	to: number;
}

interface LinkedText {
	/** More than one after a line is split. */
	lines: Range[];
	words: Range[];
}

const WORD_BREAKS = new Set(['book', 'chapter', 'verse', 'lineBreak']);
const lineLinkKey = new PluginKey<LineLink | null>('lineLink');

export function isSameLink(a: LineLink | null, b: LineLink | null): boolean {
	return a?.lineId === b?.lineId && a?.pageId === b?.pageId && `${a?.words}` === `${b?.words}`;
}

/** Finds the read line that the caret is in. */
export function lineLinkAtCaret(state: EditorState, surfaces: PageSurfaces): LineLink | null {
	const { $from, from } = state.selection;
	for (let depth = $from.depth; depth > 1; depth -= 1) {
		const lineId = lineIdOf($from.node(depth));
		if (!lineId) continue;
		const page = $from.node(1);
		const { pageId } = page.attrs;
		const { words } = findInPage(page, $from.before(1), lineId);
		const word = words.findIndex(range => range.from <= from && from <= range.to);
		return {
			pageId,
			lineId,
			words: matchToBoxes(words, surfaces, pageId, lineId)[word] ?? [],
		};
	}
	return null;
}

export function findLinkedText(
	doc: ProseMirrorNode,
	link: LineLink,
	surfaces: PageSurfaces
): LinkedText {
	let found: LinkedText = { lines: [], words: [] };
	doc.forEach((page, position) => {
		if (page.attrs.pageId === link.pageId) found = findInPage(page, position, link.lineId);
	});
	const boxes = matchToBoxes(found.words, surfaces, link.pageId, link.lineId);
	return {
		lines: found.lines,
		words: found.words.filter((_, index) => boxes[index].some(box => link.words.includes(box))),
	};
}

/** Marks the text of the line that is highlighted on the image. */
export function lineLinkPlugin(getSurfaces: () => PageSurfaces): Plugin<LineLink | null> {
	return new Plugin<LineLink | null>({
		key: lineLinkKey,
		state: {
			init: () => null,
			apply: (tr, link) => {
				const next = tr.getMeta(lineLinkKey);
				return next === undefined ? link : next.link;
			},
		},
		props: {
			decorations(state) {
				const link = lineLinkKey.getState(state);
				if (!link) return null;
				const { lines, words } = findLinkedText(state.doc, link, getSurfaces());
				return DecorationSet.create(state.doc, [
					...lines.map(({ from, to }) =>
						Decoration.node(from, to, { class: 'linked-line' })
					),
					...words.map(({ from, to }) =>
						Decoration.inline(from, to, { class: 'linked-word' })
					),
				]);
			},
		},
	});
}

export function showLineLink(state: EditorState, link: LineLink | null): Transaction {
	return state.tr.setMeta(lineLinkKey, { link });
}

/** Finds the line, and the word if there is one, at a point given in fractions of the image. */
export function lineLinkAtPoint(lines: ReadLine[], x: number, y: number): LineLink | null {
	const line = lines.find(({ polygon }) => contains(polygon, x, y));
	if (!line) return null;
	const word = line.words.findIndex(([left, , width]) => x >= left && x <= left + width);
	return { pageId: line.pageId, lineId: line.id, words: word < 0 ? [] : [word] };
}

function lineIdOf(node: ProseMirrorNode): string | null {
	const facs = node.attrs.teiAttrs?.facs;
	return typeof facs === 'string' && facs.startsWith('#') ? facs.slice(1) : null;
}

function findInPage(page: ProseMirrorNode, pagePosition: number, lineId: string): LinkedText {
	const found: LinkedText = { lines: [], words: [] };
	page.descendants((node, offset) => {
		if (lineIdOf(node) !== lineId) return true;
		const from = pagePosition + 1 + offset;
		found.lines.push({ from, to: from + node.nodeSize });
		found.words.push(...findWords(node, from + 1));
		return false;
	});
	return found;
}

function findWords(line: ProseMirrorNode, start: number): Range[] {
	const words: Range[] = [];
	let continues = false;
	line.descendants((node, offset) => {
		// Marginalia inside a line was read as a line of its own.
		if (node.type.name === 'fw') return false;
		if (WORD_BREAKS.has(node.type.name)) continues = false;
		if (!node.text) return true;
		for (const match of node.text.matchAll(/\S+/g)) {
			const from = start + offset + match.index;
			const to = from + match[0].length;
			if (continues && match.index === 0) words.at(-1)!.to = to;
			else words.push({ from, to });
		}
		continues = /\S$/.test(node.text);
		return true;
	});
	return words;
}

function matchToBoxes(
	words: Range[],
	surfaces: PageSurfaces,
	pageId: string,
	lineId: string
): number[][] {
	const line = linesOnPage(surfaces, pageId).find(({ id }) => id === lineId);
	return matchWords(
		words.map(({ from, to }) => to - from),
		line?.words.map(([, , width]) => width) ?? []
	);
}

function contains(polygon: ReadLine['polygon'], x: number, y: number): boolean {
	let inside = false;
	polygon.forEach(([ax, ay], index) => {
		const [bx, by] = polygon.at(index - 1)!;
		if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
	});
	return inside;
}
