import path from 'node:path';
import { fileURLToPath } from 'node:url';
import staticAdapter from '@sveltejs/adapter-static';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';

const configDir = fileURLToPath(new URL('.', import.meta.url));

function workspacePath(...segments) {
	return path.resolve(configDir, '..', ...segments);
}

/** @type {import('@sveltejs/kit').Config} */
const config = {
	preprocess: [vitePreprocess()],
	kit: {
		adapter: staticAdapter({ fallback: '404.html' }),
		alias: {
			'$worker-precache': path.resolve(configDir, '.svelte-kit/worker-precache.js'),
			'collatex-tsport': workspacePath('collatex', 'collatex-tsport', 'src', 'index.ts'),
			'@apatosaurus/tei-transcription': workspacePath(
				'packages',
				'tei-transcription',
				'src',
				'index.ts'
			),
		},
		prerender: {
			entries: ['*'],
		},
		serviceWorker: {
			register: false,
		},
		paths: {
			assets: '',
			// Offline, the service worker serves the page for / at every URL.
			relative: false,
		},
	},
};

export default config;
