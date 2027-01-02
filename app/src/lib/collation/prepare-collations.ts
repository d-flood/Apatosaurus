import {
	createCollation,
	getNextCollationSortKey,
	getProject,
	getProjectTranscriptionIds,
} from '$lib/db/client';
import type { CreateCollationInput } from '$lib/db/repositories/collations';
import type { CollationSegment } from './collation-document';
import { gatherWitnessesForSegment } from './collation-runner';
import { parseProjectCollationSettings } from './project-settings';
import {
	buildPreparedCollationDocument,
	buildWitnessConfigsForProject,
	runCollationAlignment,
	type CollationAlignmentRunner,
} from './prepare-collation';

export interface PrepareVerseEntry {
	verseIdentifier: string;
	groupPath: string;
}

export interface PrepareCollationsProgress {
	completed: number;
	total: number;
	currentVerse: string;
}

export interface PrepareCollationsResult {
	createdIds: string[];
	failures: { verseIdentifier: string; message: string }[];
}

type PreparedCollation = CreateCollationInput & { id: string };

/** Aligns and saves one collation for each verse. Verses saved before an abort stay. */
export async function prepareCollations(input: {
	projectId: string;
	verses: readonly PrepareVerseEntry[];
	excludedTranscriptionIds?: readonly string[];
	baseTranscriptionId?: string | null;
	signal?: AbortSignal;
	onProgress?: (progress: PrepareCollationsProgress) => void;
	align?: CollationAlignmentRunner;
}): Promise<PrepareCollationsResult> {
	const project = await getProject(input.projectId);
	if (!project) throw new Error('Project not found.');

	const settings = parseProjectCollationSettings(project.collationSettings);
	const [allTranscriptionIds, firstSortKey] = await Promise.all([
		getProjectTranscriptionIds(project.id),
		getNextCollationSortKey(project.id),
	]);
	const excludedTranscriptionIds = [...(input.excludedTranscriptionIds ?? [])];
	const transcriptionIds = allTranscriptionIds.filter(
		id => !excludedTranscriptionIds.includes(id)
	);
	const createdIds: string[] = [];
	const failures: PrepareCollationsResult['failures'] = [];

	async function prepare({
		verseIdentifier,
		groupPath,
	}: PrepareVerseEntry): Promise<PreparedCollation> {
		const gathered = await gatherWitnessesForSegment(
			{ members: [verseIdentifier] },
			transcriptionIds,
			{ ignoreWordBreaks: settings.ignoreWordBreaks ?? false },
			input.projectId
		);
		if (gathered.error) throw new Error(gathered.error.message);
		const witnesses = buildWitnessConfigsForProject(gathered.witnesses, settings, {
			preferredBaseTranscriptionId: input.baseTranscriptionId,
		});
		if (witnesses.length < 2) throw new Error('Fewer than two witnesses have this verse.');

		const alignmentSnapshot = await runCollationAlignment({
			witnesses,
			rules: settings.regularizationRules ?? [],
			settings: {
				lowercase: settings.lowercase ?? false,
				ignoreTokenWhitespace: settings.ignoreTokenWhitespace ?? true,
				ignorePunctuation: settings.ignorePunctuation ?? false,
				suppliedTextMode: settings.suppliedTextMode ?? 'clear',
				segmentation: settings.segmentation ?? true,
			},
			align: input.align,
		});

		const collationId = crypto.randomUUID();
		const segment: CollationSegment = {
			id: crypto.randomUUID(),
			name: verseIdentifier,
			members: [verseIdentifier],
		};
		const { document } = buildPreparedCollationDocument({
			collationId,
			projectId: input.projectId,
			projectName: project!.name,
			segment,
			witnesses,
			excludedTranscriptionIds,
			settings,
			alignmentSnapshot,
			// A scholar who collates a single verse is already looking at it.
			markUnconfirmed: input.verses.length > 1,
		});
		return {
			id: collationId,
			projectId: input.projectId,
			title: verseIdentifier,
			verseIdentifier,
			segment,
			document,
			groupPath,
		};
	}

	// Settles rather than rejects, as nothing awaits the verse after the one that stops the run.
	const start = (entry: PrepareVerseEntry | undefined) =>
		entry && Promise.allSettled([prepare(entry)]);

	let next = start(input.verses[0]);
	for (const [completed, { verseIdentifier }] of input.verses.entries()) {
		if (input.signal?.aborted) break;
		input.onProgress?.({
			completed,
			total: input.verses.length,
			currentVerse: verseIdentifier,
		});
		// Aligns the following verse while this one saves.
		const current = next!;
		next = start(input.verses[completed + 1]);
		try {
			const [prepared] = await current;
			if (prepared.status === 'rejected') throw prepared.reason;
			if (input.signal?.aborted) break;
			await createCollation({
				...prepared.value,
				sortKey: firstSortKey + createdIds.length,
				now: new Date().toISOString(),
			});
			createdIds.push(prepared.value.id);
		} catch (cause) {
			failures.push({
				verseIdentifier,
				message: cause instanceof Error ? cause.message : 'This verse did not collate.',
			});
		}
	}
	return { createdIds, failures };
}
