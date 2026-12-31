import { defineConfig } from '@playwright/test';

const port = Number(process.env.E2E_PORT ?? 4173);
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
	webServer: {
		command: `PUBLIC_GOOGLE_PICKER_API_KEY=test-key PUBLIC_GOOGLE_APP_ID=123456 VITE_E2E_SHARED_FOLDER=1 pnpm run build && pnpm exec vite preview --host 127.0.0.1 --port ${port} --strictPort`,
		port,
		timeout: 300000,
		reuseExistingServer: false,
	},
	testDir: 'e2e',
	workers: 1,
	retries: process.env.CI ? 1 : 0,
	use: {
		baseURL,
	},
});
