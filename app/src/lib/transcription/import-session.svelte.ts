import { onMount } from 'svelte';
import {
	listProjectTranscriptionOptions,
	reimportTranscriptionContent,
	subscribeLocalDbInvalidations,
} from '$lib/db/client';
import { checkpointLocalDb } from '$lib/db/runtime';
import { buildTranscriptionMatchKeys } from '$lib/igntp/duplicate-key';
import { openDestination, type Destination } from '$lib/project/destination';
import { serializeTranscriptionDocument } from './content';
import { createTranscriptionBatch } from './create-transcription';
import type { PreparedTeiImport } from './tei-import';
import { describeVerseCoverage } from './verse-coverage';

export interface ImportSource {
	fileName: string;
	matchKeys?: string[];
	read: () => Promise<PreparedTeiImport>;
}

export interface ImportResult {
	source: ImportSource;
	status: 'created' | 'replaced' | 'duplicate' | 'repeated' | 'failed';
	id?: string;
	siglum?: string;
	title?: string;
	verses?: string;
	error?: string;
}

async function existingTranscriptions(projectId: string) {
	const rows = projectId ? await listProjectTranscriptionOptions(projectId) : [];
	const existing = new Map<string, string | null>();
	for (const row of rows) {
		for (const key of buildTranscriptionMatchKeys(row))
			existing.set(key, existing.has(key) ? null : row.id);
	}
	return existing;
}

async function importOne(
	source: ImportSource,
	projectId: string,
	existing: Map<string, string | null>,
	imported: Set<string>,
	batch: ReturnType<typeof createTranscriptionBatch>,
	replace: boolean,
	onSettled: () => void
): Promise<ImportResult> {
	if (!replace && source.matchKeys?.some(key => existing.has(key)))
		return { source, status: 'duplicate' };

	const { document, metadata, matchKeys } = await source.read();
	const { siglum, title } = metadata;
	const found = { source, siglum, title, verses: describeVerseCoverage(document) };
	// The shelfmark only identifies stored copies; files in one import can share it.
	const [key] = matchKeys;
	// The earlier file may still fail, and then this one takes its place.
	if (key && imported.has(key)) await batch.flush();
	if (key && imported.has(key)) return { ...found, status: 'repeated' };
	const match = matchKeys.find(candidate => existing.has(candidate));
	if (match) {
		const id = existing.get(match) ?? undefined;
		if (!replace) return { ...found, id, status: 'duplicate' };
		if (!id)
			throw new Error(
				`This project has more than one ${siglum} called “${title}”. Rename one before replacing it.`
			);
		await reimportTranscriptionContent(id, serializeTranscriptionDocument(document));
		imported.add(key);
		return { ...found, id, status: 'replaced' };
	}
	const result: ImportResult = { ...found, status: 'created' };
	if (key) imported.add(key);
	await batch.add({ projectId, ...metadata, document }, outcome => {
		onSettled();
		if ('id' in outcome) {
			result.id = outcome.id;
			return;
		}
		if (key) imported.delete(key);
		result.status = 'failed';
		result.error = messageOf(outcome.error);
	});
	return result;
}

function messageOf(error: unknown): string {
	return error instanceof Error ? error.message : 'Import failed.';
}

export class ImportSession {
	project = $state.raw<Destination | null>(null);
	existing = $state.raw<Map<string, string | null> | null>(null);
	busy = $state(false);
	ready = $derived(!!this.project && !!this.existing && !this.busy);
	error = $state('');
	progress = $state.raw({ done: 0, total: 0 });
	results = $state.raw<ImportResult[]>([]);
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

	async run(sources: ImportSource[]) {
		if (!this.ready || !sources.length) return;
		this.results = [];
		this.results = await this.import(sources, false);
	}

	async replaceDuplicates() {
		const duplicates = this.results.filter(result => result.status === 'duplicate');
		if (!this.ready || !duplicates.length) return;
		const replaced = await this.import(
			duplicates.map(result => result.source),
			true
		);
		const outcomes = new Map(replaced.map(result => [result.source, result]));
		this.results = this.results.map(result => outcomes.get(result.source) ?? result);
	}

	private async import(sources: ImportSource[], replace: boolean): Promise<ImportResult[]> {
		const results: ImportResult[] = [];
		this.busy = true;
		this.error = '';
		try {
			const project = await openDestination(this.project!);
			this.project = project;
			const existing = await existingTranscriptions(project.id);
			const imported = new Set<string>();
			const batch = createTranscriptionBatch();
			const report = () => {
				this.progress = {
					done: results.length - batch.unsettled(),
					total: sources.length,
				};
			};
			for (const source of sources) {
				report();
				try {
					results.push(
						await importOne(
							source,
							project.id,
							existing,
							imported,
							batch,
							replace,
							report
						)
					);
				} catch (error) {
					results.push({ source, status: 'failed', error: messageOf(error) });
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
			this.busy = false;
		}
		return results;
	}
}
