import { buildTranscriptionMatchKeys } from '$lib/igntp/duplicate-key';
import { importTEIDocument } from '$lib/tei/tei-importer';
import { extractTranscriptionRecordMetadataPatch } from '$lib/tei/transcription-record-metadata';
import { findShelfmark } from '$lib/tei/witness-names';
import type { StoredTranscriptionDocument } from '$lib/transcription/content';

export interface PreparedTeiImport {
	document: StoredTranscriptionDocument;
	matchKeys: string[];
	metadata: {
		title: string;
		siglum: string;
		transcriber?: string;
		repository?: string;
		settlement?: string;
		language?: string;
	};
}

export function prepareTeiImport(
	xml: string,
	fallback: { title: string; siglum: string }
): PreparedTeiImport {
	const document = importTEIDocument(xml);
	const metadata = { ...fallback, ...extractTranscriptionRecordMetadataPatch(document) };
	return {
		document,
		matchKeys: buildTranscriptionMatchKeys({
			siglum: metadata.siglum,
			shelfmark: findShelfmark(document.teiHeader),
			title: metadata.title,
		}),
		metadata,
	};
}

export async function readTeiFile(file: File): Promise<PreparedTeiImport> {
	const name = file.name.replace(/\.xml$/i, '');
	return prepareTeiImport(await file.text(), { title: name, siglum: name });
}

/** Reads the files that were dropped, including those inside dropped folders. */
export async function readDroppedFiles(data: DataTransfer): Promise<File[]> {
	// The browser empties the item list once this function first awaits.
	const entries = [...data.items].map(item => item.webkitGetAsEntry());
	const files = await Promise.all(entries.map(entry => (entry ? filesIn(entry) : [])));
	return files.flat();
}

async function filesIn(entry: FileSystemEntry): Promise<File[]> {
	if (entry.isFile)
		return [
			await new Promise<File>((resolve, reject) =>
				(entry as FileSystemFileEntry).file(resolve, reject)
			),
		];
	const reader = (entry as FileSystemDirectoryEntry).createReader();
	const files: File[] = [];
	// Each read returns at most 100 entries, and an empty list at the end.
	for (;;) {
		const entries = await new Promise<FileSystemEntry[]>((resolve, reject) =>
			reader.readEntries(resolve, reject)
		);
		if (!entries.length) return files;
		files.push(...(await Promise.all(entries.map(filesIn))).flat());
	}
}

export function selectTeiFiles(files: Iterable<File>): File[] {
	return [...files]
		.filter(file => /\.xml$/i.test(file.name))
		.sort((a, b) => filePath(a).localeCompare(filePath(b)));
}

function filePath(file: File): string {
	return file.webkitRelativePath || file.name;
}
