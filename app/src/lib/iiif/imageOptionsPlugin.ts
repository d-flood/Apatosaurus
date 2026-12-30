import { definePlugin, svgIcon } from '@triiiceratops/plugin-sdk';
import type { Component } from 'svelte';
import { mount, unmount } from 'svelte';

import ImageOptionsMenu from './components/ImageOptionsMenu.svelte';

export interface ImageAction {
	icon: Component<{ 'aria-hidden'?: 'true' }>;
	label: string;
	run: () => void;
}

export function createImageOptionsPlugin(getActions: () => ImageAction[]) {
	return definePlugin({
		name: 'apatopwa-image-options',
		title: 'Image options',
		uiId: 'image-options',
		version: '1.0.0',
		coreRange: '^1.7.0',
		pluginApiRange: '^1.7.0',
		icon: svgIcon(
			'<svg viewBox="0 0 256 256"><path d="M140,128a12,12,0,1,1-12-12A12,12,0,0,1,140,128ZM128,72a12,12,0,1,0-12-12A12,12,0,0,0,128,72Zm0,112a12,12,0,1,0,12,12A12,12,0,0,0,128,184Z"/></svg>'
		),
		target: 'flyout',
		view: {
			mount(container, { surface }) {
				const menu = mount(ImageOptionsMenu, {
					target: container,
					props: { getActions, close: () => surface.close() },
				});
				return () => void unmount(menu);
			},
		},
	});
}
