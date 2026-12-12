import { page, userEvent } from '@vitest/browser/context';
import { createRawSnippet } from 'svelte';
import { expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import SourceDialog from './SourceDialog.svelte';

it('handles Escape from a focused field and keeps busy work open', async () => {
	const close = vi.fn();
	const children = createRawSnippet(() => ({ render: () => '<input aria-label="Witness">' }));
	const view = render(SourceDialog, { label: 'Select a source', busy: true, close, children });
	const field = page.getByRole('textbox', { name: 'Witness' });
	await expect.element(field).toHaveFocus();
	await userEvent.keyboard('{Escape}');
	await expect.element(page.getByRole('dialog', { name: 'Select a source' })).toBeVisible();
	expect(close).not.toHaveBeenCalled();
	await view.rerender({ busy: false });
	await userEvent.keyboard('{Escape}');
	await vi.waitFor(() => expect(close).toHaveBeenCalledOnce());
});
