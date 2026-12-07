import { page, userEvent } from '@vitest/browser/context';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';

const {
	goto,
	listProjectCollationNavItems,
	subscribeLocalDbInvalidations,
	confirmAllUnitAttestations,
	flushPendingSave,
	mockState,
} = vi.hoisted(() => ({
	goto: vi.fn(),
	listProjectCollationNavItems: vi.fn(),
	subscribeLocalDbInvalidations: vi.fn(() => () => {}),
	confirmAllUnitAttestations: vi.fn(() => 1),
	flushPendingSave: vi.fn(async () => true),
	mockState: {
		projectId: 'proj-1' as string | null,
		collationId: 'col-2' as string | null,
		phase: 'readings' as 'setup' | 'alignment' | 'readings' | 'stemma' | 'review',
		unconfirmedUnitCount: 0,
		segment: { id: 'seg-2', name: 'Rom 1:2', members: ['Rom 1:2'] } as {
			id: string;
			name: string;
			members: string[];
		} | null,
		confirmAllUnitAttestations: () => confirmAllUnitAttestations(),
		flushPendingSave: () => flushPendingSave(),
	},
}));

vi.mock('$app/navigation', () => ({ goto }));
vi.mock('$app/paths', () => ({
	resolve: (route: string, params?: Record<string, string>) => {
		if (!params) return route;
		return route.replace(/\[(\w+)\]/g, (_, key) => params[key] ?? '');
	},
}));
vi.mock('$lib/db/client', () => ({
	listProjectCollationNavItems,
	subscribeLocalDbInvalidations,
}));
vi.mock('$lib/collation/collation-state.svelte', () => ({
	collationState: mockState,
}));

import CollationNavigator from './CollationNavigator.svelte';

const sampleItems = [
	{
		id: 'col-loose',
		title: 'Loose verse',
		verseIdentifier: 'Rom 16:24',
		groupPath: '',
		sortKey: 0,
		witnessCount: 2,
		variantUnitCount: 1,
		unconfirmedUnitCount: 1,
		createdAt: '2026-01-01T00:00:00.000Z',
	},
	{
		id: 'col-2',
		title: 'Rom 1:2',
		verseIdentifier: 'Rom 1:2',
		groupPath: 'Chapter 1',
		sortKey: 2,
		witnessCount: 2,
		variantUnitCount: 1,
		unconfirmedUnitCount: 2,
		createdAt: '2026-01-03T00:00:00.000Z',
	},
	{
		id: 'col-1',
		title: 'Rom 1:1',
		verseIdentifier: 'Rom 1:1',
		groupPath: 'Chapter 1',
		sortKey: 1,
		witnessCount: 2,
		variantUnitCount: 0,
		unconfirmedUnitCount: 0,
		createdAt: '2026-01-02T00:00:00.000Z',
	},
];

describe('CollationNavigator', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		sessionStorage.clear();
		mockState.projectId = 'proj-1';
		mockState.collationId = 'col-2';
		mockState.phase = 'readings';
		mockState.unconfirmedUnitCount = 0;
		mockState.segment = { id: 'seg-2', name: 'Rom 1:2', members: ['Rom 1:2'] };
		listProjectCollationNavItems.mockResolvedValue(sampleItems);
	});

	it('navigates to previous and next collations preserving the current phase', async () => {
		render(CollationNavigator);
		const prev = page.getByRole('button', { name: 'Previous collation' });
		const next = page.getByRole('button', { name: 'Next collation' });

		await expect.element(prev).toBeEnabled();
		await expect.element(next).toBeDisabled();

		await prev.click();
		expect(goto).toHaveBeenCalledWith('/collation/col-1/readings');
	});

	it('opens grouped table of contents in stable order with current collation marked', async () => {
		render(CollationNavigator);
		const trigger = page.getByLabelText('Collation table of contents');
		await expect.element(trigger).toBeVisible();
		await trigger.click();

		await expect.element(page.getByText('Chapter 1')).toBeVisible();
		const links = [...document.querySelectorAll<HTMLAnchorElement>('nav details a')];
		expect(links.map(link => link.getAttribute('href'))).toEqual([
			'/collation/col-loose/readings',
			'/collation/col-1/readings',
			'/collation/col-2/readings',
		]);
		expect(links[2]?.getAttribute('aria-current')).toBe('page');
	});

	it('supports Alt+[ and Alt+] shortcuts outside text fields', async () => {
		mockState.collationId = 'col-1';
		mockState.segment = { id: 'seg-1', name: 'Rom 1:1', members: ['Rom 1:1'] };
		render(CollationNavigator);
		await expect.element(page.getByRole('button', { name: 'Next collation' })).toBeEnabled();

		await userEvent.keyboard('{Alt>}]{/Alt}');
		expect(goto).toHaveBeenCalledWith('/collation/col-2/readings');

		await userEvent.keyboard('{Alt>}[[{/Alt}');
		expect(goto).toHaveBeenCalledWith('/collation/col-loose/readings');
	});

	it('skips settled verses when toggle is enabled and supports Confirm verse & next', async () => {
		mockState.collationId = 'col-loose';
		mockState.unconfirmedUnitCount = 1;
		mockState.segment = { id: 'seg-l', name: 'Loose verse', members: ['Rom 16:24'] };
		render(CollationNavigator);

		const trigger = page.getByLabelText('Collation table of contents');
		await expect.element(trigger).toBeVisible();
		await trigger.click();
		await page.getByLabelText('Skip settled verses').click();

		await page.getByRole('button', { name: 'Confirm verse & next' }).click();
		expect(confirmAllUnitAttestations).toHaveBeenCalledOnce();
		expect(goto).toHaveBeenCalledWith('/collation/col-2/readings');
	});
});
