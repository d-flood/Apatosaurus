import { prepareTeiImport, type PreparedTeiImport } from '$lib/transcription/tei-import';

import type { IgntpCatalog, IgntpCatalogEntry } from './types';

const GREEK_DIRECTORY = /_Greek_transcriptions$/;

export interface IgntpBook {
	name: string;
	entry: IgntpCatalogEntry;
}

/** Finds the books of a Greek manuscript. Latin files reuse GA numbers for other manuscripts. */
export function findIgntpBooks(catalog: IgntpCatalog, gaNumber: string): IgntpBook[] {
	return catalog.groups
		.filter(group => GREEK_DIRECTORY.test(group.name))
		.flatMap(group =>
			group.entries
				.filter(entry => entry.isSupported && entry.siglum === gaNumber)
				.map(entry => ({
					name: group.name.replace(GREEK_DIRECTORY, '').replaceAll('_', ' '),
					entry,
				}))
		);
}

export async function readIgntpEntry(entry: IgntpCatalogEntry): Promise<PreparedTeiImport> {
	const response = await fetch(`/igntp/${entry.path}`, {
		signal: AbortSignal.timeout(20_000),
	});
	if (!response.ok) throw new Error(`This file did not load (${response.status}).`);
	const prepared = prepareTeiImport(await response.text(), entry);
	return {
		...prepared,
		matchKeys: entry.matchKeys,
		metadata: { ...prepared.metadata, title: entry.title },
	};
}
