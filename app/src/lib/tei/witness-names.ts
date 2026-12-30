import type { TeiElementNode, TeiNode } from '@apatosaurus/tei-transcription';

export const SIGLUM_IDNO_TYPE = 'apatosaurus-siglum';

export function findSiglum(teiHeader: TeiElementNode | undefined): string | undefined {
	const saved = childrenAt(teiHeader, ['fileDesc', 'publicationStmt', 'idno']).find(
		idno => idno.attrs?.type === SIGLUM_IDNO_TYPE
	);
	return textOf(saved) || findGaNumber(teiHeader) || findShelfmark(teiHeader);
}

export function findShelfmark(teiHeader: TeiElementNode | undefined): string | undefined {
	return textOf(childrenAt(teiHeader, [...MS_IDENTIFIER, 'idno'])[0]);
}

export function findGaNumber(teiHeader: TeiElementNode | undefined): string | undefined {
	return (
		documentTitle(teiHeader)?.attrs?.n?.trim() || gaNumberFromDocId(findIntfDocId(teiHeader))
	);
}

export function findIntfDocId(teiHeader: TeiElementNode | undefined): string | undefined {
	const liste = childrenAt(teiHeader, [...MS_IDENTIFIER, 'altIdentifier']).find(
		node => node.attrs?.type?.toLowerCase() === 'liste'
	);
	return (
		documentTitle(teiHeader)?.attrs?.key?.trim() ||
		textOf(childrenAt(liste, ['idno'])[0])?.replace(/^#/, '')
	);
}

// INTF docIDs put the manuscript class in the first of five digits.
export function gaNumberFromDocId(docId: string | undefined): string | undefined {
	const match = docId?.match(/^([1-4])(\d{4})$/);
	if (!match) return undefined;
	return { 1: 'P', 2: '0', 3: '', 4: 'L' }[match[1]] + String(Number(match[2]));
}

const MS_IDENTIFIER = ['fileDesc', 'sourceDesc', 'msDesc', 'msIdentifier'];

function documentTitle(teiHeader: TeiElementNode | undefined): TeiElementNode | undefined {
	return childrenAt(teiHeader, ['fileDesc', 'titleStmt', 'title']).find(
		title => title.attrs?.type === 'document'
	);
}

function childrenAt(node: TeiElementNode | undefined, path: string[]): TeiElementNode[] {
	return path.reduce<TeiElementNode[]>(
		(nodes, tag) =>
			nodes
				.slice(0, 1)
				.flatMap(parent => parent.children ?? [])
				.filter(
					(child): child is TeiElementNode =>
						child.type === 'element' && child.tag === tag
				),
		node ? [node] : []
	);
}

function textOf(node: TeiNode | undefined): string | undefined {
	if (!node) return undefined;
	const text =
		node.type === 'text'
			? node.text
			: (node.children ?? []).map(child => textOf(child) ?? '').join('');
	return node.type === 'text' ? text : text.replace(/\s+/g, ' ').trim() || undefined;
}
