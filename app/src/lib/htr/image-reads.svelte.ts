import { isCloudProviderError } from '$lib/backup/providers/provider';
import { isSameImage } from '$lib/iiif/linking';
import type { ImageReading, PageImage } from '$lib/iiif/types';

import { countPagesLeft, fetchReading, findJob, HtrError, sendImage } from './service.svelte';

const STORAGE_KEY = 'htrReads';
const POLL_MS = 5000;
const RECOVERABLE = [
	'unreachable',
	'unauthorized',
	'quota_exceeded',
	'too_many_pages',
	'busy',
	'library_refused',
];

/** A read that was started and whose text is not saved yet. */
interface PendingRead {
	ref: string;
	jobId: string | null;
	transcriptionId: string;
	image: PageImage;
}

export interface ReadProgress {
	ref: string;
	image: PageImage;
	state: 'queued' | 'paused' | 'sending' | 'reading' | 'reconnecting' | 'failed';
	failure?: string;
	/** The image itself cannot be opened, so trying again may never work. */
	skippable?: boolean;
}

export interface ReadNotice {
	ref: string;
	text: string;
}

/** Reads images for one transcription, and picks up reads that an earlier visit left behind. */
export class ImageReads {
	progress = $state.raw<ReadProgress[]>([]);
	notice = $state.raw<ReadNotice | null>(null);

	readonly #transcriptionId: string;
	readonly #save: (reading: ImageReading) => Promise<void>;
	readonly #download: (image: PageImage) => Promise<Blob | null>;
	readonly #closed = new AbortController();
	#saving: Promise<void> = Promise.resolve();

	/** `save` must reject unless the text is stored, because the read is then forgotten. */
	constructor(
		transcriptionId: string,
		save: (reading: ImageReading) => Promise<void>,
		download: (image: PageImage) => Promise<Blob | null>
	) {
		this.#transcriptionId = transcriptionId;
		this.#save = save;
		this.#download = download;
	}

	start(images: PageImage[]) {
		const all = loadPending();
		const reads: PendingRead[] = [];
		for (const image of images) {
			if (this.#isActive(image)) continue;
			let read = all.find(
				item =>
					item.transcriptionId === this.#transcriptionId && isSameImage(item.image, image)
			);
			if (!read) {
				read = {
					ref: crypto.randomUUID(),
					jobId: null,
					transcriptionId: this.#transcriptionId,
					image,
				};
				all.push(read);
			}
			if (!reads.includes(read)) reads.push(read);
		}
		try {
			savePending(all);
		} catch {
			this.notice = {
				ref: crypto.randomUUID(),
				text: 'There is not enough space to queue these images in this browser.',
			};
			return;
		}
		void this.#runInOrder(reads);
	}

	resume() {
		void this.#runInOrder(this.#pending().filter(read => !this.#isActive(read.image)));
	}

	cancelQueued() {
		const queued = new Set(
			this.progress
				.filter(read => read.state === 'queued' || read.state === 'paused')
				.map(read => read.ref)
		);
		savePending(loadPending().filter(read => !queued.has(read.ref) || read.jobId));
		this.progress = this.progress.filter(read => !queued.has(read.ref));
	}

	async #runInOrder(reads: PendingRead[]) {
		if (!reads.length) return;
		this.progress = [
			...this.progress.filter(
				item => !reads.some(read => isSameImage(read.image, item.image))
			),
			...reads.map(({ ref, image }) => ({ ref, image, state: 'queued' as const })),
		];
		// The preceding page determines the next folio name and verse context.
		for (const read of reads) {
			if (this.#closed.signal.aborted) return;
			if (!this.progress.some(item => item.ref === read.ref && item.state === 'queued'))
				continue;
			const exhausted = await this.#run(read);
			if (this.#closed.signal.aborted) return;
			if (exhausted || this.#pending().some(item => item.ref === read.ref)) {
				this.progress = this.progress.map(item =>
					(item.state === 'queued' || item.ref === read.ref) &&
					reads.some(r => r.ref === item.ref)
						? { ...item, state: 'paused' }
						: item
				);
				return;
			}
		}
	}

	/** Hides a failed read. A paused one is also forgotten, so that others can go on without it. */
	dismiss(ref: string) {
		if (this.progress.some(read => read.ref === ref && read.state === 'paused')) forget(ref);
		this.progress = this.progress.filter(read => read.ref !== ref);
	}

	close() {
		this.#closed.abort();
	}

	#pending() {
		return loadPending().filter(read => read.transcriptionId === this.#transcriptionId);
	}

	#isActive(image: PageImage) {
		return this.progress.some(
			read =>
				read.state !== 'failed' && read.state !== 'paused' && isSameImage(read.image, image)
		);
	}

	#report(
		{ ref, image }: PendingRead,
		state: ReadProgress['state'],
		problem?: Pick<ReadProgress, 'failure' | 'skippable'>
	) {
		const report = { ref, image, state, ...problem };
		this.progress = this.progress.some(read => read.ref === ref)
			? this.progress.map(read => (read.ref === ref ? report : read))
			: [...this.progress, report];
	}

	async #run(read: PendingRead) {
		this.#report(read, read.jobId ? 'reading' : 'sending');
		const { signal } = this.#closed;
		try {
			// Another window may be waiting for the same read, and only one may add its text.
			const exhausted = await navigator.locks.request(
				`htr-read:${read.ref}`,
				{ signal },
				async () => {
					const current = loadPending().find(({ ref }) => ref === read.ref);
					if (current) return this.#finish(current);
				}
			);
			this.dismiss(read.ref);
			return exhausted;
		} catch (cause) {
			if (signal.aborted) return;
			this.#report(read, 'failed', {
				failure: cause instanceof Error ? cause.message : 'The image was not read.',
				skippable: isImageRefused(cause),
			});
		}
	}

	async #finish(read: PendingRead) {
		const { signal } = this.#closed;
		let reading;
		try {
			const jobId = read.jobId ?? (await this.#findOrSend(read));
			if (!jobId) {
				forget(read.ref);
				return;
			}
			savePending(
				loadPending().map(item => (item.ref === read.ref ? { ...item, jobId } : item))
			);
			reading = await this.#waitForReading(read, jobId);
		} catch (cause) {
			const isRecoverable =
				isCloudProviderError(cause) ||
				(cause instanceof HtrError && RECOVERABLE.includes(cause.code));
			if (!isRecoverable && !signal.aborted) forget(read.ref);
			throw cause;
		}
		await this.#saveInTurn({ ref: read.ref, image: read.image, reading });
		forget(read.ref);
		const pagesLeft = await countPagesLeft().catch(() => null);
		this.notice = {
			ref: read.ref,
			text: [
				`Image ${read.image.canvas.canvasLabel} was read. Check its text and verse numbers.`,
				pagesLeft !== null && `${pagesLeft} pages left on your access token.`,
			]
				.filter(Boolean)
				.join(' '),
		};
		return pagesLeft === 0;
	}

	async #findOrSend({ ref, image }: PendingRead): Promise<string | null> {
		const found = await findJob(ref);
		if (found) return found;
		const file = await this.#download(image);
		if (!file) return null;
		for (let attempt = 0; ; attempt++) {
			this.#closed.signal.throwIfAborted();
			try {
				return await sendImage(file, ref);
			} catch (cause) {
				if (cause instanceof HtrError && cause.code === 'busy' && attempt < 2) {
					await wait(30000);
					continue;
				}
				if (!isUnreachable(cause)) throw cause;
				// The image may have arrived although the answer did not.
				await wait(POLL_MS);
				const arrived = await findJob(ref);
				if (arrived) return arrived;
				throw cause;
			}
		}
	}

	async #waitForReading(read: PendingRead, jobId: string) {
		for (;;) {
			this.#closed.signal.throwIfAborted();
			try {
				const reading = await fetchReading(jobId);
				if (reading) return reading;
				this.#report(read, 'reading');
			} catch (cause) {
				if (!isUnreachable(cause)) throw cause;
				this.#report(read, 'reconnecting');
			}
			await wait(POLL_MS);
		}
	}

	/** Adds one page at a time, because each page's place depends on the pages before it. */
	#saveInTurn(reading: ImageReading): Promise<void> {
		const saved = this.#saving.then(() => {
			this.#closed.signal.throwIfAborted();
			return this.#save(reading);
		});
		this.#saving = saved.catch(() => {});
		return saved;
	}
}

function isImageRefused(cause: unknown): boolean {
	return (
		isCloudProviderError(cause, 'permission-denied') ||
		isCloudProviderError(cause, 'not-found') ||
		(cause instanceof HtrError && cause.code === 'library_refused')
	);
}

function isUnreachable(cause: unknown): cause is HtrError {
	return cause instanceof HtrError && cause.code === 'unreachable';
}

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

function loadPending(): PendingRead[] {
	return JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? '[]');
}

function savePending(reads: PendingRead[]) {
	window.localStorage.setItem(STORAGE_KEY, JSON.stringify(reads));
}

function forget(ref: string) {
	savePending(loadPending().filter(read => read.ref !== ref));
}
