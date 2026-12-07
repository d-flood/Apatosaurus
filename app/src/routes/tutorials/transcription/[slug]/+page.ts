import { error } from '@sveltejs/kit';
import {
	getAdjacentLessons,
	getTranscriptionLesson,
	TRANSCRIPTION_LESSONS,
} from '$lib/tutorials/catalog';
import type { PageLoad } from './$types';

export const load: PageLoad = ({ params }) => {
	const lesson = getTranscriptionLesson(params.slug);
	if (!lesson) {
		throw error(404, `Tutorial lesson "${params.slug}" not found`);
	}
	const { previous, next } = getAdjacentLessons(TRANSCRIPTION_LESSONS, lesson.slug);
	return {
		lesson,
		lessons: TRANSCRIPTION_LESSONS,
		previous,
		next,
	};
};
