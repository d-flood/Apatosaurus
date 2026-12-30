import { page } from '@vitest/browser/context';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';

import Dashboard from './Dashboard.svelte';

describe('Dashboard', () => {
	it('shows recent work and hides Continue when there are no documents', async () => {
		const projects = [
			{
				id: 'project-1',
				storageSlug: 'project-1',
				name: 'Romans',
				description: '',
				createdAt: '2026-07-01T00:00:00.000Z',
				updatedAt: '2026-07-18T00:00:00.000Z',
			},
		];

		const view = render(Dashboard, {
			projects,
			lastOpenedProject: projects[0],
			recentDocuments: [
				{
					id: 'collation-1',
					type: 'Collation',
					title: 'Romans 1:1',
					projectName: 'Romans',
					updatedAt: new Date().toISOString(),
					href: '/collation/collation-1',
				},
			],
			attentionItems: [],
		});

		await expect
			.element(page.getByRole('heading', { name: 'Continue where you left off' }))
			.toBeInTheDocument();
		await expect.element(page.getByText('Romans 1:1')).toBeInTheDocument();
		await expect.element(page.getByText(/^Collation, changed/)).toBeInTheDocument();

		view.unmount();
		render(Dashboard, {
			projects,
			lastOpenedProject: projects[0],
			recentDocuments: [],
			attentionItems: [],
		});

		await expect
			.element(page.getByRole('heading', { name: 'Continue where you left off' }))
			.not.toBeInTheDocument();
	});

	it('shows Needs attention only when an actionable warning exists', async () => {
		const projects = [
			{
				id: 'project-1',
				storageSlug: 'project-1',
				name: 'Romans',
				description: '',
				createdAt: '2026-07-01T00:00:00.000Z',
				updatedAt: '2026-07-18T00:00:00.000Z',
			},
		];
		const view = render(Dashboard, {
			projects,
			lastOpenedProject: projects[0],
			recentDocuments: [],
			attentionItems: [],
		});

		await expect
			.element(page.getByRole('heading', { name: 'Needs attention' }))
			.not.toBeInTheDocument();

		view.unmount();
		render(Dashboard, {
			projects,
			lastOpenedProject: projects[0],
			recentDocuments: [],
			attentionItems: [
				{
					id: 'quota',
					title: 'Storage on this device is nearly full',
					description: 'Export a backup before adding more work.',
					href: '/data#advanced',
					linkLabel: 'Review storage',
				},
			],
		});

		await expect
			.element(page.getByRole('heading', { name: 'Needs attention' }))
			.toBeInTheDocument();
		await expect
			.element(page.getByRole('link', { name: 'Review storage' }))
			.toHaveAttribute('href', '/data#advanced');
	});

	it('offers every way to begin before any project exists', async () => {
		render(Dashboard, {
			projects: [],
			lastOpenedProject: null,
			recentDocuments: [],
			attentionItems: [],
		});

		await expect
			.element(page.getByRole('heading', { name: 'What would you like to do?' }))
			.toBeInTheDocument();
		for (const [name, href] of [
			[/^Transcribe a manuscript/, '/transcription/new'],
			[/^Add transcriptions/, '/transcription/import'],
			[/^Collate witnesses/, '/collation/new'],
		] as const)
			await expect.element(page.getByRole('link', { name })).toHaveAttribute('href', href);
	});

	it('promotes project-scoped creation when projects have no documents', async () => {
		const projects = [
			{
				id: 'project-1',
				storageSlug: 'project-1',
				name: 'Romans',
				description: '',
				createdAt: '2026-07-01T00:00:00.000Z',
				updatedAt: '2026-07-18T00:00:00.000Z',
			},
		];
		render(Dashboard, {
			projects,
			lastOpenedProject: projects[0],
			recentDocuments: [],
			attentionItems: [],
		});

		await expect
			.element(page.getByRole('heading', { name: 'What would you like to do?' }))
			.toBeInTheDocument();
		await expect
			.element(page.getByRole('link', { name: /^Transcribe a manuscript/ }))
			.toHaveAttribute('href', '/transcription/new?projectId=project-1');
		await expect
			.element(page.getByRole('heading', { name: 'Continue where you left off' }))
			.not.toBeInTheDocument();
	});
});
