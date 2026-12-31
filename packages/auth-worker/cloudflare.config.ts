import { bindings, defineConfig, triggers } from 'cf/config';

export default defineConfig(({ mode }) => ({
	worker: {
		name: 'apatosaurus-auth-production',
		compatibilityDate: '2026-08-15',
		entrypoint: 'src/index.ts',
		triggers: [
			triggers.fetch({ pattern: 'alpha.apatosaurus.io/auth/*', zone: 'apatosaurus.io' }),
			triggers.fetch({ pattern: 'apatosaurus.org/auth/*', zone: 'apatosaurus.org' }),
		],
		env: {
			APP_ORIGINS: bindings.text(
				mode === 'development'
					? 'http://localhost:3160'
					: 'https://alpha.apatosaurus.io https://apatosaurus.org'
			),
			COOKIE_SECRET: bindings.secret(),
			DROPBOX_CLIENT_ID: bindings.secret(),
			DROPBOX_CLIENT_SECRET: bindings.secret(),
			GOOGLE_CLIENT_ID: bindings.secret(),
			GOOGLE_CLIENT_SECRET: bindings.secret(),
		},
	},
}));
