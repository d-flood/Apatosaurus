import { onMount } from 'svelte';
import {
	getProject,
	listProjectTranscriptionOptions,
	reimportTranscriptionContent,
	subscribeLocalDbInvalidations,
} from '$lib/db/client';
import { checkpointLocalDb } from '$lib/db/runtime';
import { buildTranscriptionDuplicateKey } from '$lib/igntp/duplicate-key';
import type { Destination } from '$lib/shell/components/ProjectSelector.svelte';
import { serializeTranscriptionDocument } from './content';
import {
	createTranscriptionBatch,
	formatTranscriptionFieldList,
	listMissingRequiredTranscriptionFields,
} from './create-transcription';
import type { PreparedLocalTeiImport } from './local-tei-import';

interface ImportSource {
	fileName: string;
	duplicateKey?: string;
	read: () => Promise<PreparedLocalTeiImport>;
}

interface ImportResult {
	fileName: string;
	status: 'created' | 'replaced' | 'duplicate' | 'failed';
	message: string;
}

async function existingTranscriptions(projectId: string) {
	const rows = await listProjectTranscriptionOptions(projectId);
	const existing = new Map<string, string | null>();
	for (const row of rows) {
		const key = buildTranscriptionDuplicateKey(row);
		if (key) existing.set(key, existing.has(key) ? null : row.id);
	}
	return existing;
}

async function importOne(
	source: ImportSource,
	projectId: string,
	existing: Map<string, string | null>,
	imported: Set<string>,
	batch: ReturnType<typeof createTranscriptionBatch>,
	replace: boolean
): Promise<ImportResult> {
	const { fileName } = source;
	const duplicate = {
		fileName,
		status: 'duplicate',
		message: 'Already imported; not updated.',
	} as const;
	if (
		source.duplicateKey &&
		!replace &&
		(existing.has(source.duplicateKey) || imported.has(source.duplicateKey))
	)
		return duplicate;

	const { document, metadata, duplicateKey: key } = await source.read();
	if (key && imported.has(key)) return duplicate;
	if (key && existing.has(key)) {
		if (!replace) return duplicate;
		const id = existing.get(key);
		if (!id)
			throw new Error(
				'Multiple transcriptions match this siglum. Choose a unique siglum before replacing.'
			);
		await reimportTranscriptionContent(id, serializeTranscriptionDocument(document));
		imported.add(key);
		return { fileName, status: 'replaced', message: `Replaced ${metadata.title}.` };
	}
	const missing = listMissingRequiredTranscriptionFields(metadata);
	if (missing.length)
		throw new Error(`Missing required metadata: ${formatTranscriptionFieldList(missing)}`);
	const result: ImportResult = {
		fileName,
		status: 'created',
		message: 'Imported ' + metadata.title + '.',
	};
	await batch.add({ projectId, ...metadata, document }, error => {
		if (key) imported.delete(key);
		result.status = 'failed';
		result.message = error instanceof Error ? error.message : 'Import failed.';
	});
	if (key && result.status === 'created') imported.add(key);
	return result;
}

export class ImportSession {
	project = $state.raw<Destination | null>(null);
	existing = $state.raw<Map<string, string | null> | null>(null);
	busy = $state(false);
	ready = $derived(!!this.project && !!this.existing && !this.busy);
	error = $state('');
	progress = $state('');
	results = $state.raw<ImportResult[]>([]);
	resultProject = $state.raw<Destination | null>(null);
	private request = 0;

	constructor() {
		onMount(() =>
			subscribeLocalDbInvalidations(event => {
				if (!this.busy && (event.domain === 'transcriptions' || event.domain === 'all')) {
					void this.refresh();
				}
			})
		);
	}

	choose = (project: Destination | null) => {
		this.project = project;
		this.results = [];
		void this.refresh();
	};

	async refresh() {
		const request = ++this.request;
		this.existing = null;
		this.error = '';
		if (!this.project) return;
		try {
			const existing = await existingTranscriptions(this.project.id);
			if (request === this.request) this.existing = existing;
		} catch {
			if (request === this.request)
				this.error = 'Could not check this project for duplicates.';
		}
	}

	async run(sources: ImportSource[], replace = false) {
		const project = this.project;
		if (!this.ready || !project || !sources.length) return;
		this.busy = true;
		const results: ImportResult[] = [];
		this.results = [];
		this.error = '';
		try {
			if (!(await getProject(project.id)))
				throw new Error('This project is no longer available.');
			const existing = await existingTranscriptions(project.id);
			const imported = new Set<string>();
			const batch = createTranscriptionBatch();
			for (const [index, source] of sources.entries()) {
				this.progress = `Processing ${index + 1} of ${sources.length}: ${source.fileName}`;
				try {
					results.push(
						await importOne(source, project.id, existing, imported, batch, replace)
					);
				} catch (error) {
					results.push({
						fileName: source.fileName,
						status: 'failed',
						message: error instanceof Error ? error.message : 'Import failed.',
					});
				}
			}
			await batch.flush();
			if (results.some(result => result.status === 'created' || result.status === 'replaced'))
				await checkpointLocalDb().catch(() => {});
			await this.refresh();
		} catch (error) {
			this.existing = null;
			this.error = error instanceof Error ? error.message : 'Could not open this project.';
		} finally {
			this.progress = '';
			this.resultProject = project;
			this.results = results;
			this.busy = false;
		}
	}
}
