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

export function createTranscriptionBatch() {
	type Entry = {
		record: ReturnType<typeof buildTranscriptionRecord>;
		settled: (outcome: { id: string } | { error: unknown }) => void;
	};
	const pending: Entry[] = [];
	let characters = 0;
	async function flush() {
		if (!pending.length) return;
		const batch = pending.splice(0);
		characters = 0;
		try {
			const ids = await createTranscriptions(batch.map(entry => entry.record));
			for (const [index, entry] of batch.entries()) entry.settled({ id: ids[index] });
		} catch (error) {
			for (const entry of batch) entry.settled({ error });
		}
	}

	async function add(input: CreateTranscriptionInput, settled: Entry['settled']) {
		const record = buildTranscriptionRecord(input);
		const size = record.contentJson.length;
		if (characters + size > BATCH_CHARACTERS) await flush();
		pending.push({ record, settled });
		characters += size;
		if (pending.length >= BATCH_COUNT || characters >= BATCH_CHARACTERS) await flush();
	}

	return { add, flush };
}

export async function createTranscriptionRecord(input: CreateTranscriptionInput): Promise<string> {
	const record = buildTranscriptionRecord(input);
	return createTranscription(record);
}
