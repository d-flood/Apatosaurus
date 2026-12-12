import { page } from '@vitest/browser/context';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';

import OnboardingGuidance from './OnboardingGuidance.svelte';

describe('OnboardingGuidance', () => {
	it('describes local copies, locations and recovery', async () => {
		render(OnboardingGuidance);

		const guidance = page.getByTestId('onboarding-guidance');
		await expect
			.element(page.getByRole('heading', { name: 'Where your work lives' }))
			.toBeInTheDocument();
		const steps = guidance.getByRole('listitem');
		await expect
			.element(guidance)
			.toHaveTextContent('Signing in alone leaves browser-only projects here');
		expect(steps.elements()).toHaveLength(3);
		await expect.element(guidance).toHaveTextContent('folder on this computer');
		await expect.element(guidance).not.toHaveTextContent('Install the app');
		await expect.element(guidance).not.toHaveTextContent('persistent storage');
		await expect.element(page.getByTestId('data-ownership')).not.toBeInTheDocument();
	});

	it('states the data ownership model and exit paths only on About', async () => {
		render(OnboardingGuidance, { variant: 'about' });

		const ownership = page.getByTestId('data-ownership');
		await expect.element(ownership).toHaveTextContent('People with access to a shared folder');
		await expect.element(ownership).not.toHaveTextContent('Origin Private File System');
		await expect.element(ownership).toHaveTextContent('restore a ZIP');
		await expect.element(ownership).toHaveTextContent('TEI');
		await expect.element(ownership).toHaveTextContent('reconnect its folder');
	});
});
