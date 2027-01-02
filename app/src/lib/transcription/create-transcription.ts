import {
	EMPTY_TRANSCRIPTION_DOC,
	TRANSCRIPTION_FORMAT,
	type StoredTranscriptionDocument,
	serializeTranscriptionDocument,
} from '$lib/transcription/content';
import { createTranscription, createTranscriptions } from '$lib/db/client';

export interface CreateTranscriptionInput {
	projectId: string;
	siglum: string;
	title?: string;
	description?: string;
	document?: StoredTranscriptionDocument | null;
	isPublic?: boolean;
	tags?: string[];
	transcriber?: string;
	repository?: string;
	settlement?: string;
	language?: string;
}

function buildTranscriptionRecord(input: CreateTranscriptionInput) {
	if (!input.projectId?.trim()) throw new Error('Choose a project for this transcription.');
	const siglum = input.siglum.trim();
	if (!siglum) throw new Error('Name the manuscript.');
	const now = new Date().toISOString();

	return {
		projectId: input.projectId,
		title: input.title?.trim() || siglum,
		siglum,
		description: input.description?.trim() || '',
		contentJson: serializeTranscriptionDocument(input.document || EMPTY_TRANSCRIPTION_DOC),
		format: TRANSCRIPTION_FORMAT,
		createdAt: now,
		updatedAt: now,
		owner: null,
		isPublic: input.isPublic || false,
		tags: input.tags || [],
		transcriber: input.transcriber?.trim() || '',
		repository: input.repository?.trim() || '',
		settlement: input.settlement?.trim() || '',
		language: input.language?.trim() || '',
	};
}

const BATCH_CHARACTERS = 2_000_000;
const BATCH_COUNT = 8;
const MAX_SENDING = 4;

/** Groups new transcriptions into requests, and keeps a few requests under way at once. */
export function createTranscriptionBatch() {
	type Entry = {
		record: ReturnType<typeof buildTranscriptionRecord>;
		settled: (outcome: { id: string } | { error: unknown }) => void;
	};
	const sending = new Set<Promise<void>>();
	let pending: Entry[] = [];
	let characters = 0;
	let unsettled = 0;

	async function create(batch: Entry[]) {
		const settle = (outcome: (index: number) => Parameters<Entry['settled']>[0]) => {
			unsettled -= batch.length;
			for (const [index, entry] of batch.entries()) entry.settled(outcome(index));
		};
		try {
			const ids = await createTranscriptions(batch.map(entry => entry.record));
			settle(index => ({ id: ids[index] }));
		} catch (error) {
			settle(() => ({ error }));
		}
	}

	async function send() {
		if (!pending.length) return;
		const request = create(pending).finally(() => sending.delete(request));
		sending.add(request);
		pending = [];
		characters = 0;
		if (sending.size >= MAX_SENDING) await Promise.race(sending);
	}

	async function add(input: CreateTranscriptionInput, settled: Entry['settled']) {
		const record = buildTranscriptionRecord(input);
		const size = record.contentJson.length;
		if (characters + size > BATCH_CHARACTERS) await send();
		pending.push({ record, settled });
		unsettled += 1;
		characters += size;
		if (pending.length >= BATCH_COUNT || characters >= BATCH_CHARACTERS) await send();
	}

	async function flush() {
		await send();
		await Promise.all(sending);
	}

	return { add, flush, unsettled: () => unsettled };
}

export async function createTranscriptionRecord(input: CreateTranscriptionInput): Promise<string> {
	const record = buildTranscriptionRecord(input);
	return createTranscription(record);
}
