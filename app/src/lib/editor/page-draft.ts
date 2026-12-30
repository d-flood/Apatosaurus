import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { Plugin, PluginKey, type EditorState } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';

const pageDraftKey = new PluginKey<number | null>('pageDraft');

/** Shows a drafted page between the real ones without adding it to the document. */
export function pageDraftPlugin(render: (host: HTMLElement) => () => void): Plugin<number | null> {
	const cleanups = new Map<Node, () => void>();
	return new Plugin<number | null>({
		key: pageDraftKey,
		state: {
			init: () => null,
			apply: (tr, index) => {
				const next = tr.getMeta(pageDraftKey);
				return next === undefined ? index : next.index;
			},
		},
		props: {
			decorations(state) {
				const index = pageDraftKey.getState(state);
				if (index == null) return null;
				return DecorationSet.create(state.doc, [
					Decoration.widget(
						pagePosition(state.doc, index),
						() => {
							const host = document.createElement('div');
							host.contentEditable = 'false';
							cleanups.set(host, render(host));
							return host;
						},
						{
							key: 'page-draft',
							side: -1,
							ignoreSelection: true,
							stopEvent: () => true,
							destroy(host) {
								cleanups.get(host)?.();
								cleanups.delete(host);
							},
						}
					),
				]);
			},
		},
	});
}

export function placePageDraft(state: EditorState, index: number | null) {
	return state.tr.setMeta(pageDraftKey, { index });
}

export function pagePosition(doc: ProseMirrorNode, index: number): number {
	let position = 0;
	for (let page = 0; page < Math.min(index, doc.childCount); page += 1)
		position += doc.child(page).nodeSize;
	return position;
}
