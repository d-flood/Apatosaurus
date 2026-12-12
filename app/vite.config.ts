import { sveltekit } from '@sveltejs/kit/vite';
import tailwindcss from '@tailwindcss/vite';
import path from 'node:path';
import { readdirSync, statSync } from 'node:fs';
import { isCorpusAsset } from './src/lib/shell/corpus-asset';
import devtoolsJson from 'vite-plugin-devtools-json';
import { defineConfig } from 'vitest/config';
import { workerPrecache } from './scripts/worker-precache';

const repoRoot = path.resolve(__dirname, '..');

function workspacePath(...segments: string[]) {
	return path.resolve(repoRoot, ...segments);
}

type DevelopmentEnvironment = Readonly<Record<string, string | undefined>>;

export function developmentServer(environment: DevelopmentEnvironment = process.env) {
	const portText = environment.DEV_PORT ?? '3160';
	if (!/^\d+$/.test(portText)) {
		throw new Error(`DEV_PORT must be an integer between 1 and 65535, received ${portText}`);
	}
	const port = Number(portText);
	if (port < 1 || port > 65535) {
		throw new Error(`DEV_PORT must be an integer between 1 and 65535, received ${portText}`);
	}

	const originText = environment.DEV_PUBLIC_ORIGIN ?? `http://localhost:${port}`;
	let origin: URL;
	try {
		origin = new URL(originText);
	} catch {
		throw new Error(
			`DEV_PUBLIC_ORIGIN must be an HTTP or HTTPS origin, received ${originText}`
		);
	}
	if (
		(origin.protocol !== 'http:' && origin.protocol !== 'https:') ||
		origin.username !== '' ||
		origin.password !== '' ||
		origin.pathname !== '/' ||
		origin.search !== '' ||
		origin.hash !== ''
	) {
		throw new Error(
			`DEV_PUBLIC_ORIGIN must be an HTTP or HTTPS origin, received ${originText}`
		);
	}

	return {
		host: environment.DEV_BIND_HOST || '0.0.0.0',
		port,
		strictPort: true,
		allowedHosts: [origin.hostname, 'df-laptop-lx', 'df-laptop-lx.flicker-lionfish.ts.net'],
	};
}

export function browserTestServer(environment: DevelopmentEnvironment = process.env) {
	const portText = environment.VITEST_BROWSER_PORT;
	if (portText === undefined || portText === '') {
		return { port: 63315, strictPort: false };
	}
	if (!/^\d+$/.test(portText)) {
		throw new Error(
			`VITEST_BROWSER_PORT must be an integer between 1 and 65535, received ${portText}`
		);
	}
	const port = Number(portText);
	if (port < 1 || port > 65535) {
		throw new Error(
			`VITEST_BROWSER_PORT must be an integer between 1 and 65535, received ${portText}`
		);
	}
	return { port, strictPort: true };
}

const authProxy = {
	'/auth': process.env.AUTH_WORKER_ORIGIN ?? 'http://127.0.0.1:8787',
};

const precache = workerPrecache();
const staticRoot = path.resolve(__dirname, 'static');
const corpusBytes = readdirSync(staticRoot, { recursive: true })
	.filter(file => isCorpusAsset('/' + file.split(path.sep).join('/')))
	.reduce((total, file) => total + statSync(path.join(staticRoot, file)).size, 0);

export default defineConfig({
	define: { __CORPUS_BYTES__: JSON.stringify(corpusBytes) },
	plugins: [tailwindcss(), sveltekit(), devtoolsJson(), precache.plugin],
	worker: { plugins: precache.workers },
	envPrefix: ['VITE_', 'PUBLIC_'],
	server: {
		...developmentServer(),
		proxy: authProxy,
		fs: {
			allow: [repoRoot],
		},
	},
	preview: {
		proxy: authProxy,
	},
	optimizeDeps: {
		exclude: ['@sqlite.org/sqlite-wasm'],
		// Pre-bundle all deps; mid-run discovery aborts dynamic imports in Chromium.
		include: [
			'@annotorious/openseadragon',
			'@apatosaurus/open-cbgm-wasm',
			'@apatosaurus/tei-transcription',
			'@xmldom/xmldom',
			'@triiiceratops/plugin-annotation-editor',
			'@triiiceratops/plugin-sdk',
			'@floating-ui/dom',
			'@hpcc-js/wasm-graphviz',
			'@journeyapps/wa-sqlite',
			'@journeyapps/wa-sqlite/dist/wa-sqlite.mjs',
			'@journeyapps/wa-sqlite/src/examples/OPFSCoopSyncVFS.js',
			'@tiptap/core',
			'@tiptap/extension-bubble-menu',
			'@tiptap/extension-history',
			'@tiptap/extension-text',
			'@tiptap/extensions',
			'@tiptap/pm/history',
			'@tiptap/pm/model',
			'@tiptap/pm/state',
			'@tiptap/pm/view',
			'devalue',
			'dompurify',
			'esm-env',
			'fflate',
			'kysely',
			'lucide-svelte',
			'manifesto.js',
			'manifesto.js/dist-esmodule/index.js',
			'nanoid',
			'openseadragon',
			'phosphor-svelte/lib/ArrowClockwise',
			'phosphor-svelte/lib/ArrowLeft',
			'phosphor-svelte/lib/ArrowRight',
			'phosphor-svelte/lib/ArrowUDownRight',
			'phosphor-svelte/lib/ArrowUUpLeft',
			'phosphor-svelte/lib/ArrowUUpRight',
			'phosphor-svelte/lib/ArrowsClockwise',
			'phosphor-svelte/lib/ArrowsInSimple',
			'phosphor-svelte/lib/ArrowsLeftRight',
			'phosphor-svelte/lib/ArrowsOutSimple',
			'phosphor-svelte/lib/ArrowsOutSimpleIcon',
			'phosphor-svelte/lib/Bell',
			'phosphor-svelte/lib/BookOpenText',
			'phosphor-svelte/lib/BookmarkSimple',
			'phosphor-svelte/lib/BracketsRound',
			'phosphor-svelte/lib/BracketsSquare',
			'phosphor-svelte/lib/CaretDown',
			'phosphor-svelte/lib/CaretLeft',
			'phosphor-svelte/lib/CaretRight',
			'phosphor-svelte/lib/CaretUp',
			'phosphor-svelte/lib/Check',
			'phosphor-svelte/lib/CheckCircle',
			'phosphor-svelte/lib/CircleNotch',
			'phosphor-svelte/lib/ClockCounterClockwise',
			'phosphor-svelte/lib/CloudArrowUp',
			'phosphor-svelte/lib/CornersOut',
			'phosphor-svelte/lib/DotsThreeVertical',
			'phosphor-svelte/lib/DropboxLogo',
			'phosphor-svelte/lib/Eye',
			'phosphor-svelte/lib/EyeSlash',
			'phosphor-svelte/lib/FileArrowDownIcon',
			'phosphor-svelte/lib/FileArrowUp',
			'phosphor-svelte/lib/FlagBanner',
			'phosphor-svelte/lib/FloppyDisk',
			'phosphor-svelte/lib/FolderOpen',
			'phosphor-svelte/lib/GitCommit',
			'phosphor-svelte/lib/GoogleDriveLogo',
			'phosphor-svelte/lib/HardDrives',
			'phosphor-svelte/lib/Hash',
			'phosphor-svelte/lib/Image',
			'phosphor-svelte/lib/Info',
			'phosphor-svelte/lib/Lightning',
			'phosphor-svelte/lib/LinkBreak',
			'phosphor-svelte/lib/LinkSimple',
			'phosphor-svelte/lib/Lock',
			'phosphor-svelte/lib/MagnifyingGlassMinus',
			'phosphor-svelte/lib/MagnifyingGlassPlus',
			'phosphor-svelte/lib/Moon',
			'phosphor-svelte/lib/Note',
			'phosphor-svelte/lib/Paragraph',
			'phosphor-svelte/lib/Pause',
			'phosphor-svelte/lib/PencilSimple',
			'phosphor-svelte/lib/Play',
			'phosphor-svelte/lib/Plus',
			'phosphor-svelte/lib/Quotes',
			'phosphor-svelte/lib/Rows',
			'phosphor-svelte/lib/Scroll',
			'phosphor-svelte/lib/Sidebar',
			'phosphor-svelte/lib/Stack',
			'phosphor-svelte/lib/Sun',
			'phosphor-svelte/lib/TextColumns',
			'phosphor-svelte/lib/TextIndent',
			'phosphor-svelte/lib/ToggleLeft',
			'phosphor-svelte/lib/ToggleRight',
			'phosphor-svelte/lib/Trash',
			'phosphor-svelte/lib/UserPlus',
			'phosphor-svelte/lib/Warning',
			'phosphor-svelte/lib/WarningCircle',
			'phosphor-svelte/lib/WifiSlash',
			'phosphor-svelte/lib/X',
		],
		esbuildOptions: {
			define: {
				global: 'globalThis',
			},
		},
	},
	resolve: {
		alias: [
			{
				find: 'collatex-tsport',
				replacement: workspacePath('collatex', 'collatex-tsport', 'src', 'index.ts'),
			},
			{
				find: '@apatosaurus/tei-transcription',
				replacement: workspacePath('packages', 'tei-transcription', 'src', 'index.ts'),
			},
		],
	},
	test: {
		expect: { requireAssertions: true },
		projects: [
			{
				extends: './vite.config.ts',
				optimizeDeps: {
					include: [
						'chai',
						'expect-type',
						'@vitest/browser > @testing-library/dom',
						'@vitest/browser > @testing-library/user-event',
						'vitest > @vitest/runner > strip-literal',
						'vitest > @vitest/snapshot > magic-string',
						'vitest > @vitest/utils > loupe',
						'vitest > chai',
						'vitest > chai > loupe',
						'vitest > expect-type',
					],
				},
				test: {
					name: 'client',
					environment: 'browser',
					retry: process.env.CI ? 1 : 0,
					browser: {
						enabled: true,
						provider: 'playwright',
						instances: [{ browser: 'chromium' }],
						api: browserTestServer(),
					},
					include: ['src/**/*.svelte.{test,spec}.{js,ts}'],
					exclude: ['src/lib/server/**'],
					setupFiles: ['./vitest-setup-client.ts'],
				},
			},
			{
				extends: './vite.config.ts',
				test: {
					name: 'server',
					environment: 'node',
					include: ['src/**/*.{test,spec}.{js,ts}', 'vite.config.spec.ts'],
					exclude: ['src/**/*.svelte.{test,spec}.{js,ts}'],
				},
			},
		],
	},
});
