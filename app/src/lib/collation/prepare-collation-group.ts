import {
	createCollation,
	getNextCollationSortKey,
	getProject,
	getProjectTranscriptionIds,
	listProjectCollationNavItems,
	saveCollationArtifact,
} from '$lib/db/client';
import {
	COLLATION_DOCUMENT_ARTIFACT_TYPE,
	serializeCollationDocument,
	type CollationSegment,
} from './collation-document';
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
	segmentName: string;
}

export interface PrepareCollationGroupProgress {
	completed: number;
	total: number;
	created: number;
	skipped: number;
	failed: number;
	currentVerse: string | null;
}

export interface PrepareCollationGroupFailure {
	verseIdentifier: string;
	message: string;
}

export interface PrepareCollationGroupResult {
	createdIds: string[];
	skippedVerses: string[];
	failures: PrepareCollationGroupFailure[];
	cancelled: boolean;
}

/** Prepares one ordinary aligned collation per selected verse into a collation group, saving each independently. */
export async function prepareCollationGroup(input: {
	projectId: string;
	groupName: string;
	verses: readonly PrepareVerseEntry[];
	preferredBaseTranscriptionId?: string | null;
	signal?: AbortSignal;
	onProgress?: (progress: PrepareCollationGroupProgress) => void;
	align?: CollationAlignmentRunner;
}): Promise<PrepareCollationGroupResult> {
	const groupPath = input.groupName.trim();
	const project = await getProject(input.projectId);
	if (!project) throw new Error('Project not found.');

	const settings = parseProjectCollationSettings(project.collationSettings);
	const [transcriptionIds, existingCollations, firstSortKey] = await Promise.all([
		getProjectTranscriptionIds(project.id),
		listProjectCollationNavItems(project.id),
		getNextCollationSortKey(project.id),
	]);
	const existingVerses = new Set(existingCollations.map(item => item.verseIdentifier.trim()));

	const createdIds: string[] = [];
	const skippedVerses: string[] = [];
	const failures: PrepareCollationGroupFailure[] = [];
	const total = input.verses.length;
	let completed = 0;
	let nextSortKey = firstSortKey;
	let cancelled = false;

	const emit = (currentVerse: string | null) => {
		input.onProgress?.({
			completed,
			total,
			created: createdIds.length,
			skipped: skippedVerses.length,
			failed: failures.length,
			currentVerse,
		});
	};

	for (const entry of input.verses) {
		if (input.signal?.aborted) {
			cancelled = true;
			break;
		}
		const verseIdentifier = entry.verseIdentifier.trim();
		const segmentName = entry.segmentName.trim() || verseIdentifier;
		emit(segmentName);

		if (!verseIdentifier || existingVerses.has(verseIdentifier)) {
			skippedVerses.push(verseIdentifier || segmentName);
			completed++;
			emit(null);
			continue;
		}

		try {
			const gathered = await gatherWitnessesForSegment(
				{ members: [verseIdentifier] },
				transcriptionIds,
				{ ignoreWordBreaks: settings.ignoreWordBreaks ?? false },
				project.id
			);
			if (input.signal?.aborted) {
				cancelled = true;
				break;
			}
			if (gathered.error) {
				failures.push({ verseIdentifier, message: gathered.error.message });
				completed++;
				emit(null);
				continue;
			}

			const witnesses = buildWitnessConfigsForProject(gathered.witnesses, settings, {
				preferredBaseTranscriptionId: input.preferredBaseTranscriptionId,
			});
			if (witnesses.length === 0) {
				skippedVerses.push(verseIdentifier);
				completed++;
				emit(null);
				continue;
			}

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
			if (input.signal?.aborted) {
				cancelled = true;
				break;
			}

			const collationId = crypto.randomUUID();
			const segment: CollationSegment = {
				id: crypto.randomUUID(),
				name: segmentName,
				members: [verseIdentifier],
			};
			const { document } = buildPreparedCollationDocument({
				collationId,
				projectId: project.id,
				projectName: project.name,
				segment,
				witnesses,
				settings,
				alignmentSnapshot,
			});
			const sortKey = nextSortKey++;
			const now = new Date().toISOString();

			await createCollation({
				id: collationId,
				projectId: project.id,
				title: segmentName,
				verseIdentifier,
				segment,
				groupPath,
				sortKey,
				now,
			});
			await saveCollationArtifact({
				collationId,
				artifactType: COLLATION_DOCUMENT_ARTIFACT_TYPE,
				payload: serializeCollationDocument(document),
				now,
				metadata: {
					title: segmentName,
					verseIdentifier,
					groupPath,
					sortKey,
				},
			});

			existingVerses.add(verseIdentifier);
			createdIds.push(collationId);
		} catch (err) {
			failures.push({
				verseIdentifier,
				message: err instanceof Error ? err.message : 'Failed to prepare verse.',
			});
		}

		completed++;
		emit(null);
	}

	return { createdIds, skippedVerses, failures, cancelled };
}
