import { defineConfig, triggers } from 'cf/config';

export default defineConfig({
	worker: {
		name: 'apatosaurus-app',
		compatibilityDate: '2026-12-31',
		// The service worker caches every 200, so missing assets must stay 404s.
		assets: { notFoundHandling: '404-page' },
		triggers: [triggers.fetch({ pattern: 'alpha.apatosaurus.io/*', zone: 'apatosaurus.io' })],
	},
});
