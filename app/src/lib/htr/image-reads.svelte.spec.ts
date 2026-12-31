import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { CloudProviderError } from '$lib/backup/providers/provider';
import type { ImageReading, PageImage } from '$lib/iiif/types';

import { ImageReads } from './image-reads.svelte';
import {
	downloadImage,
	forgetHtrToken,
	HtrError,
	saveHtrToken,
	type HtrJob,
} from './service.svelte';

const IMAGE_URL = 'https://library.example/full.jpg';
const READING = { gramma: '3.1.7', image: { width: 1, height: 1 }, pages: [] };

let service: {
	jobs: HtrJob[];
	online: boolean;
	losesAnswers: boolean;
	uploads: number;
	refusal?: string;
	remaining?: number;
};
let opened: ImageReads[];

const image = (n: number): PageImage => ({
	source: { id: 'source', manifestUrl: 'https://library.example/manifest' },
	canvas: {
		manifestId: 'manifest',
		canvasId: `canvas-${n}`,
		canvasLabel: `${n}r`,
		canvasOrder: n,
		imageServiceUrl: null,
		thumbnailUrl: null,
	},
});

const readingOf = (n: number): ImageReading => ({
	ref: expect.any(String),
	image: image(n),
	reading: READING,
});

function answer(url: URL, init?: RequestInit): Response {
	if (!service.online) throw new TypeError('Failed to fetch');
	if (url.pathname === '/v1/me')
		return Response.json({ pages: { remaining: service.remaining ?? 9 } });
	if (init?.method === 'POST') {
		if (service.refusal)
			return Response.json({ error: { code: service.refusal } }, { status: 429 });
		const id = `job-${++service.uploads}`;
		service.jobs.push({ id, status: 'queued', query: url.search });
		if (service.losesAnswers) throw new TypeError('Failed to fetch');
		return Response.json({ id, status: 'queued' }, { status: 202 });
	}
	if (url.pathname === '/v1/transcriptions')
		return Response.json({ transcriptions: service.jobs });
	const job = service.jobs.find(({ id }) => url.pathname.endsWith(id));
	return job
		? Response.json(job)
		: Response.json({ error: { code: 'not_found' } }, { status: 404 });
}

function open(
	save: (reading: ImageReading) => Promise<void> = async () => {},
	download: (image: PageImage) => Promise<Blob | null> = () => downloadImage([IMAGE_URL])
) {
	const saved = vi.fn(save);
	const reads = new ImageReads('transcription', saved, download);
	opened.push(reads);
	return { reads, saved };
}

const start = (reads: ImageReads, n = 1) => reads.start([image(n)]);

function finishJobs() {
	for (const job of service.jobs) Object.assign(job, { status: 'done', result: READING });
}

const realTimeout = globalThis.setTimeout;
async function until(check: () => void) {
	for (let attempt = 0; ; attempt++) {
		try {
			return check();
		} catch (error) {
			if (attempt === 50) throw error;
			await vi.advanceTimersByTimeAsync(1000);
			await new Promise(resolve => realTimeout(resolve, 5));
		}
	}
}

beforeEach(async () => {
	localStorage.clear();
	service = { jobs: [], online: true, losesAnswers: false, uploads: 0 };
	opened = [];
	vi.useFakeTimers({ toFake: ['setTimeout'] });
	vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) =>
		String(input) === IMAGE_URL
			? new Response(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))
			: answer(new URL(String(input)), init)
	);
	await saveHtrToken('good');
});

afterEach(async () => {
	for (const reads of opened) reads.close();
	await vi.advanceTimersByTimeAsync(10_000);
	forgetHtrToken();
	vi.useRealTimers();
	vi.restoreAllMocks();
});

it('adds the text once the service has finished, and says how many pages are left', async () => {
	const { reads, saved } = open();
	start(reads);
	await until(() => expect(reads.progress[0]?.state).toBe('reading'));
	expect(saved).not.toHaveBeenCalled();

	finishJobs();
	await until(() => expect(reads.notice?.text).toContain('9 pages left'));
	expect(saved).toHaveBeenCalledExactlyOnceWith(readingOf(1));
	await until(() => expect(reads.progress).toEqual([]));
});

it('keeps trying while the connection is down', async () => {
	const { reads, saved } = open();
	start(reads);
	await until(() => expect(reads.progress[0]?.state).toBe('reading'));
	service.online = false;
	await until(() => expect(reads.progress[0].state).toBe('reconnecting'));
	service.online = true;
	finishJobs();
	await until(() => expect(saved).toHaveBeenCalledOnce());
});

it('finds a read whose answer was lost instead of paying for it twice', async () => {
	service.losesAnswers = true;
	const { reads, saved } = open();
	start(reads);
	await until(() => expect(service.uploads).toBe(1));
	finishJobs();
	await until(() => expect(saved).toHaveBeenCalledOnce());
	expect(service.uploads).toBe(1);
});

it('picks up a read after the transcription was closed, in one window only', async () => {
	const before = open();
	start(before.reads);
	await until(() => expect(before.reads.progress[0]?.state).toBe('reading'));
	before.reads.close();
	finishJobs();

	const windows = [open(), open()];
	for (const { reads } of windows) reads.resume();
	await until(() => {
		for (const { reads } of windows) expect(reads.progress).toEqual([]);
	});
	expect(windows.flatMap(({ saved }) => saved.mock.calls)).toHaveLength(1);
	expect(before.saved).not.toHaveBeenCalled();
	expect(service.uploads).toBe(1);
});

it('keeps text that could not be saved, for the next visit', async () => {
	const { reads, saved } = open(async () => {
		throw new Error('Local save failed. Try again.');
	});
	start(reads);
	await until(() => expect(service.uploads).toBe(1));
	finishJobs();
	await until(() => expect(reads.progress[0].failure).toContain('Local save failed'));
	reads.close();

	const next = open();
	next.reads.resume();
	await until(() => expect(next.saved).toHaveBeenCalledOnce());
	expect(next.saved.mock.calls[0][0].ref).toBe(saved.mock.calls[0][0].ref);
});

it.each([
	['a Drive file', new CloudProviderError('permission-denied', 'Refused')],
	['a CSNTM image', new HtrError('library_refused', 'Refused')],
])('pauses when %s is refused, and goes on once it is skipped', async (_, refusal) => {
	const { reads, saved } = open(undefined, async ({ canvas }) => {
		if (canvas.canvasOrder === 1) throw refusal;
		return downloadImage([IMAGE_URL]);
	});
	reads.start([image(1), image(2)]);
	await until(() => expect(reads.progress.map(item => item.state)).toEqual(['paused', 'paused']));
	expect(reads.progress.map(item => !!item.skippable)).toEqual([true, false]);

	reads.dismiss(reads.progress[0].ref);
	reads.resume();
	await until(() => expect(service.uploads).toBe(1));
	finishJobs();
	await until(() => expect(saved).toHaveBeenCalledExactlyOnceWith(readingOf(2)));
	expect(localStorage.getItem('htrReads')).toBe('[]');
});

it('reports an image the service could not read, and does not ask for it again', async () => {
	const { reads } = open();
	start(reads);
	await until(() => expect(service.uploads).toBe(1));
	Object.assign(service.jobs[0], { status: 'failed', error: { code: 'no_text' } });
	await until(() => expect(reads.progress[0].failure).toContain('No text was found'));

	const next = open();
	next.reads.resume();
	expect(next.reads.progress).toEqual([]);
});

it('adds the texts of several images one at a time', async () => {
	let saving = 0;
	let mostAtOnce = 0;
	const { reads, saved } = open(async () => {
		mostAtOnce = Math.max(mostAtOnce, ++saving);
		await Promise.resolve();
		saving--;
	});
	start(reads, 1);
	start(reads, 2);
	start(reads, 2);
	await until(() => expect(service.uploads).toBe(2));
	finishJobs();
	await until(() => expect(saved).toHaveBeenCalledTimes(2));
	expect(mostAtOnce).toBe(1);
});

it('resumes unsent images in order without uploading the first image twice', async () => {
	const before = open();
	before.reads.start([image(1), image(2), image(2), image(3)]);
	await until(() =>
		expect(before.reads.progress.map(item => item.state)).toEqual([
			'reading',
			'queued',
			'queued',
		])
	);
	expect(service.uploads).toBe(1);
	before.reads.close();
	finishJobs();
	const next = open();
	next.reads.resume();
	await until(() => expect(service.uploads).toBe(2));
	expect(next.saved.mock.calls.map(([item]) => item.image)).toEqual([image(1)]);
	finishJobs();
	await until(() => expect(service.uploads).toBe(3));
	finishJobs();
	await until(() => expect(next.reads.progress).toEqual([]));
	expect(next.saved.mock.calls.map(([item]) => item.image)).toEqual([
		image(1),
		image(2),
		image(3),
	]);
});

it('stops on quota, retries the same image and cancels only unsent images', async () => {
	service.refusal = 'quota_exceeded';
	const { reads, saved } = open();
	reads.start([image(1), image(2)]);
	await until(() => expect(reads.progress.map(item => item.state)).toEqual(['paused', 'paused']));
	expect(reads.progress[0].failure).toContain('too few pages');
	service.refusal = undefined;
	reads.resume();
	await until(() => expect(service.uploads).toBe(1));
	reads.cancelQueued();
	finishJobs();
	await until(() => expect(reads.progress).toEqual([]));
	expect(saved).toHaveBeenCalledExactlyOnceWith(readingOf(1));
	expect(localStorage.getItem('htrReads')).toBe('[]');
});

it('retries a busy service and continues after an unreadable image', async () => {
	service.refusal = 'busy';
	const { reads, saved } = open();
	reads.start([image(1), image(2)]);
	await until(() =>
		expect(vi.mocked(fetch).mock.calls.some(([, init]) => init?.method === 'POST')).toBe(true)
	);
	service.refusal = undefined;
	await until(() => expect(service.uploads).toBe(1));
	Object.assign(service.jobs[0], { status: 'failed', error: { code: 'no_text' } });
	await until(() => expect(service.uploads).toBe(2));
	finishJobs();
	await until(() => expect(saved).toHaveBeenCalledExactlyOnceWith(readingOf(2)));
	expect(reads.progress[0].failure).toContain('No text');
});

it('pauses before sending another image after spending the last page', async () => {
	service.remaining = 0;
	const { reads } = open();
	reads.start([image(1), image(2)]);
	await until(() => expect(service.uploads).toBe(1));
	finishJobs();
	await until(() => expect(reads.progress.map(item => item.state)).toEqual(['paused']));
	expect(service.uploads).toBe(1);
	expect(reads.notice?.text).toContain('0 pages left');
});
