import { afterEach, describe, expect, it } from 'vitest';
import { savedImagesOpen, saveImagesOpen } from './layout';

describe('savedImagesOpen', () => {
	afterEach(() => localStorage.clear());

	it('returns what was saved for that transcription only', () => {
		saveImagesOpen('a', true);
		expect(savedImagesOpen('a')).toBe(true);
		expect(savedImagesOpen('b')).toBeUndefined();
	});

	it('ignores an unreadable layout', () => {
		localStorage.setItem('transcription:a:iiif-layout', 'not json');
		expect(savedImagesOpen('a')).toBeUndefined();
	});
});
