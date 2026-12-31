import { definePlugin, svgIcon } from '@triiiceratops/plugin-sdk';
import { mount, unmount } from 'svelte';

import LineOverlay from './components/LineOverlay.svelte';
import type { LineLink } from './line-link';
import type { ReadLine } from './zones';

export interface LineOverlaySource {
	readonly canvasId: string | undefined;
	readonly lines: ReadLine[];
	/** The line that the caret is in. */
	readonly activeLine: LineLink | null;
	onHover: (line: LineLink | null) => void;
	onPick: (line: LineLink) => void;
}

/** Draws the outlines of read lines on the image, and reports which one the pointer is over. */
export function createLineOverlayPlugin(source: LineOverlaySource) {
	return definePlugin({
		name: 'apatopwa-line-overlay',
		title: 'Read lines',
		uiId: 'line-overlay',
		version: '1.0.0',
		coreRange: '^1.7.0',
		pluginApiRange: '^1.7.0',
		icon: svgIcon('<svg viewBox="0 0 256 256"></svg>'),
		target: 'flyout',
		view: {
			mount(_container, { surface, viewerState }) {
				surface.setAvailable(false);
				return viewerState.registerOverlayLayer({
					id: 'line-overlay:lines',
					mount(container) {
						const overlay = mount(LineOverlay, {
							target: container,
							props: { viewer: viewerState, source },
						});
						return () => void unmount(overlay);
					},
				});
			},
		},
	});
}
