import { isSameImage } from '$lib/iiif/linking';
import type { ImageReading, ImageToRead, PageImage } from '$lib/iiif/types';

import {
	countPagesLeft,
	downloadImage,
	fetchReading,
	findJob,
	HtrError,
	sendImage,
} from './service.svelte';

const STORAGE_KEY = 'htrReads';
const POLL_MS = 5000;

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
	state: 'sending' | 'reading' | 'reconnecting' | 'failed';
	failure?: string;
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
	readonly #closed = new AbortController();
	#saving: Promise<void> = Promise.resolve();

	/** `save` must reject unless the text is stored, because the read is then forgotten. */
	constructor(transcriptionId: string, save: (reading: ImageReading) => Promise<void>) {
		this.#transcriptionId = transcriptionId;
		this.#save = save;
	}

	start({ image, urls }: ImageToRead) {
		if (this.#isActive(image)) return;
		this.progress = this.progress.filter(read => !isSameImage(read.image, image));
		let read = this.#pending().find(candidate => isSameImage(candidate.image, image));
		if (!read) {
			read = {
				ref: crypto.randomUUID(),
				jobId: null,
				transcriptionId: this.#transcriptionId,
				image,
			};
			savePending([...loadPending(), read]);
		}
		void this.#run(read, urls);
	}

	resume() {
		for (const read of this.#pending()) if (!this.#isActive(read.image)) void this.#run(read);
	}

	dismiss(ref: string) {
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
			read => read.state !== 'failed' && isSameImage(read.image, image)
		);
	}

	#report({ ref, image }: PendingRead, state: ReadProgress['state'], failure?: string) {
		const report = { ref, image, state, failure };
		this.progress = this.progress.some(read => read.ref === ref)
			? this.progress.map(read => (read.ref === ref ? report : read))
			: [...this.progress, report];
	}

	async #run(read: PendingRead, urls?: string[]) {
		this.#report(read, urls ? 'sending' : 'reading');
		const { signal } = this.#closed;
		try {
			// Another window may be waiting for the same read, and only one may add its text.
			await navigator.locks.request(`htr-read:${read.ref}`, { signal }, async () => {
				const current = loadPending().find(({ ref }) => ref === read.ref);
				if (current) await this.#finish(current, urls);
			});
			this.dismiss(read.ref);
		} catch (cause) {
			if (signal.aborted) return;
			this.#report(
				read,
				'failed',
				cause instanceof Error ? cause.message : 'The image was not read.'
			);
		}
	}

	async #finish(read: PendingRead, urls?: string[]) {
		const { signal } = this.#closed;
		let reading;
		try {
			const jobId = read.jobId ?? (await this.#findOrSend(read.ref, urls));
			savePending(
				loadPending().map(item => (item.ref === read.ref ? { ...item, jobId } : item))
			);
			reading = await this.#waitForReading(read, jobId);
		} catch (cause) {
			const isRecoverable =
				cause instanceof HtrError && ['unreachable', 'unauthorized'].includes(cause.code);
			if (!isRecoverable && !signal.aborted) forget(read.ref);
			throw cause;
		}
		await this.#saveInTurn({ image: read.image, reading });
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
	}

	async #findOrSend(ref: string, urls?: string[]): Promise<string> {
		const found = await findJob(ref);
		if (found) return found;
		if (!urls)
			throw new Error('This image was not sent to the reading service. Read it again.');
		const file = await downloadImage(urls);
		try {
			return await sendImage(file, ref);
		} catch (cause) {
			if (!isUnreachable(cause)) throw cause;
			// The image may have arrived although the answer did not.
			await wait(POLL_MS);
			const arrived = await findJob(ref);
			if (arrived) return arrived;
			throw new Error(cause.message, { cause });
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
