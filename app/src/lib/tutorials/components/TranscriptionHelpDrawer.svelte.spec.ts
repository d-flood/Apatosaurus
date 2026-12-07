import { page } from '@vitest/browser/context';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { TRANSCRIPTION_LESSONS } from '../catalog';
import TranscriptionHelpDrawer from './TranscriptionHelpDrawer.svelte';

describe('TranscriptionHelpDrawer', () => {
	it('renders the active lesson, switches lessons, and closes on button click', async () => {
		const onClose = vi.fn();
		render(TranscriptionHelpDrawer, {
			open: true,
			onClose,
		});

		await expect
			.element(page.getByRole('heading', { name: TRANSCRIPTION_LESSONS[0].title }))
			.toBeInTheDocument();

		const correctionsLesson = TRANSCRIPTION_LESSONS.find(
			lesson => lesson.slug === 'scribal-corrections'
		)!;
		await page
			.getByRole('tab', {
				name: `${correctionsLesson.order}. ${correctionsLesson.shortTitle}`,
			})
			.click();

		await expect
			.element(page.getByRole('heading', { name: correctionsLesson.title }))
			.toBeInTheDocument();
		await expect
			.element(page.getByRole('link', { name: 'Open full tutorial page' }))
			.toHaveAttribute('href', `/tutorials/transcription/${correctionsLesson.slug}`);

		await page.getByRole('button', { name: 'Close tutorials drawer' }).click();
		expect(onClose).toHaveBeenCalledTimes(1);
	});
});
