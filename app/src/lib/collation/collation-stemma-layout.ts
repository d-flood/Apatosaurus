import { sourceReadingIdOf, type StemmaTreeNode } from './collation-stemma';

const NODE_WIDTH = 152;
const NODE_HEIGHT = 52;
const COLUMN_GAP = 24;
const ROW_GAP = 56;
const PADDING = 16;
const ARROW_LENGTH = 7;
const ARROW_HALF_WIDTH = 4.5;

interface StemmaLayoutNode {
	id: string;
	x: number;
	y: number;
	width: number;
	height: number;
}

interface StemmaLayoutArc {
	id: string;
	from: string;
	to: string;
	path: string;
}

export interface StemmaLayout {
	nodes: StemmaLayoutNode[];
	arcs: StemmaLayoutArc[];
	bounds: { width: number; height: number };
}

/** Centers each prior over its posteriors; cycles land in a trailing row. */
function placeNodes(nodes: StemmaTreeNode[]): Map<string, StemmaLayoutNode> {
	const present = new Set(nodes.map(node => node.readingId));
	const roots: string[] = [];
	const posteriorsOf = new Map<string, string[]>();
	for (const node of nodes) {
		const source = sourceReadingIdOf(node);
		if (source && present.has(source)) {
			posteriorsOf.set(source, [...(posteriorsOf.get(source) ?? []), node.readingId]);
		} else {
			roots.push(node.readingId);
		}
	}

	const placed = new Map<string, StemmaLayoutNode>();
	let rowCount = 0;

	function placeAt(id: string, x: number, row: number) {
		placed.set(id, {
			id,
			x,
			y: PADDING + row * (NODE_HEIGHT + ROW_GAP),
			width: NODE_WIDTH,
			height: NODE_HEIGHT,
		});
		rowCount = Math.max(rowCount, row + 1);
	}

	/** Returns the subtree's right edge. */
	function placeSubtree(id: string, left: number, row: number): number {
		const posteriors = posteriorsOf.get(id) ?? [];
		if (posteriors.length === 0) {
			placeAt(id, left, row);
			return left + NODE_WIDTH;
		}
		const right = placeSiblings(posteriors, left, row + 1);
		const first = placed.get(posteriors[0])!;
		const last = placed.get(posteriors[posteriors.length - 1])!;
		placeAt(id, (first.x + last.x) / 2, row);
		return right;
	}

	function placeSiblings(ids: string[], left: number, row: number): number {
		let right = left - COLUMN_GAP;
		for (const id of ids) right = placeSubtree(id, right + COLUMN_GAP, row);
		return right;
	}

	placeSiblings(roots, PADDING, 0);

	const trailingRow = rowCount;
	nodes
		.filter(node => !placed.has(node.readingId))
		.forEach((node, index) =>
			placeAt(node.readingId, PADDING + index * (NODE_WIDTH + COLUMN_GAP), trailingRow)
		);
	return placed;
}

/** Draws head and line as one path so they share a stroke and meet at the tip. */
function arcPath(prior: StemmaLayoutNode, posterior: StemmaLayoutNode): string {
	const x1 = prior.x + prior.width / 2;
	const y1 = prior.y + prior.height;
	const x2 = posterior.x + posterior.width / 2;
	const y2 = posterior.y;
	const headTop = y2 - ARROW_LENGTH;
	const bend = Math.max(ROW_GAP / 2, (headTop - y1) / 2);
	return [
		`M ${x2 - ARROW_HALF_WIDTH} ${headTop} L ${x2} ${y2} L ${x2 + ARROW_HALF_WIDTH} ${headTop}`,
		`M ${x1} ${y1} C ${x1} ${y1 + bend}, ${x2} ${headTop - bend}, ${x2} ${headTop}`,
		`L ${x2} ${y2}`,
	].join(' ');
}

export function layoutLocalStemma(nodes: StemmaTreeNode[]): StemmaLayout {
	if (nodes.length === 0) {
		return { nodes: [], arcs: [], bounds: { width: 0, height: 0 } };
	}

	const placed = placeNodes(nodes);
	const arcs: StemmaLayoutArc[] = [];
	for (const node of nodes) {
		const from = sourceReadingIdOf(node);
		if (!from) continue;
		const prior = placed.get(from);
		const posterior = placed.get(node.readingId);
		if (!prior || !posterior) continue;
		arcs.push({
			id: `${from}->${node.readingId}`,
			from,
			to: node.readingId,
			path: arcPath(prior, posterior),
		});
	}

	const boxes = [...placed.values()];
	return {
		nodes: nodes
			.map(node => placed.get(node.readingId))
			.filter((node): node is StemmaLayoutNode => node !== undefined),
		arcs,
		bounds: {
			width: Math.max(...boxes.map(box => box.x + box.width)) + PADDING,
			height: Math.max(...boxes.map(box => box.y + box.height)) + PADDING,
		},
	};
}
