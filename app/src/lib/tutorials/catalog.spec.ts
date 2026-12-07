import { describe, expect, it } from 'vitest';
import {
	getAdjacentLessons,
	getTranscriptionLesson,
	getTutorialSection,
	TRANSCRIPTION_LESSONS,
	TUTORIAL_SECTIONS,
} from './catalog';

describe('tutorial catalog', () => {
	it('exposes an ordered, unique set of transcription lessons with video and poster paths', () => {
		const slugs = TRANSCRIPTION_LESSONS.map(lesson => lesson.slug);
		expect(new Set(slugs).size).toBe(TRANSCRIPTION_LESSONS.length);
		expect(TRANSCRIPTION_LESSONS.length).toBeGreaterThanOrEqual(7);

		TRANSCRIPTION_LESSONS.forEach((lesson, index) => {
			expect(lesson.order).toBe(index + 1);
			expect(lesson.videoPath).toMatch(/^\/tutorials\/transcription\/.+\.webm$/);
			expect(lesson.posterPath).toMatch(/^\/tutorials\/transcription\/.+\.png$/);
			expect(lesson.steps.length).toBeGreaterThan(0);
			expect(lesson.controls.length).toBeGreaterThan(0);
		});
	});

	it('resolves sections, lessons, and adjacent navigation links', () => {
		expect(getTutorialSection('transcription')?.lessons).toBe(TRANSCRIPTION_LESSONS);
		expect(TUTORIAL_SECTIONS[0]?.id).toBe('transcription');

		const first = TRANSCRIPTION_LESSONS[0];
		const second = TRANSCRIPTION_LESSONS[1];
		const last = TRANSCRIPTION_LESSONS[TRANSCRIPTION_LESSONS.length - 1];

		expect(getTranscriptionLesson(first.slug)).toBe(first);
		expect(getTranscriptionLesson('does-not-exist')).toBeUndefined();

		expect(getAdjacentLessons(TRANSCRIPTION_LESSONS, first.slug)).toEqual({
			previous: null,
			next: second,
		});
		expect(getAdjacentLessons(TRANSCRIPTION_LESSONS, last.slug).next).toBeNull();
	});
});
