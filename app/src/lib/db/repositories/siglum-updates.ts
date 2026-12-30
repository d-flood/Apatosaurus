import { sql, type Kysely } from 'kysely';

import { COLLATION_DOCUMENT_ARTIFACT_TYPE } from '$lib/collation/collation-document';
import { parseProjectCollationSettings } from '$lib/collation/project-settings';
import type { StoreOperationOptions } from '$lib/storage/opfs-store';
import { findGaNumber, findIntfDocId, findShelfmark } from '$lib/tei/witness-names';

import type { Database } from '../types.generated';
import { renameCollationWitnesses, type WitnessRename } from './collation-files';
import { withProjectWriteLock } from './project-locks';
import { loadTranscriptionContentHash } from './revisions';
import { saveWorkingTranscriptionSiglum } from './transcription-files';

export interface SiglumUpdate {
	transcriptionId: string;
	title: string;
	current: string;
	proposed: string;
	/** A hand-entered project witness already has the proposed siglum. */
	conflict: boolean;
}

/** Transcriptions imported when the siglum held the shelfmark or INTF document number. */
export async function listSiglumUpdates(
	db: Kysely<Database>,
	projectId: string
): Promise<SiglumUpdate[]> {
	const rows = await db
		.selectFrom('transcriptions')
		.innerJoin(
			'transcription_verse_index_state as state',
			'state.transcription_id',
			'transcriptions.id'
		)
		.select([
			'transcriptions.id',
			'transcriptions.title',
			'transcriptions.siglum',
			sql<string | null>`state.document_shell_json -> '$.teiHeader'`.as('header'),
		])
		.where('transcriptions.project_id', '=', projectId)
		.orderBy('transcriptions.siglum')
		.execute();
	const candidates = rows.flatMap(row => {
		const header = JSON.parse(row.header ?? 'null') ?? undefined;
		const proposed = findGaNumber(header);
		const outdated = [findShelfmark(header), findIntfDocId(header)].filter(
			name => name && name !== proposed
		);
		return proposed && outdated.length && [proposed, ...outdated].includes(row.siglum)
			? [{ ...row, id: row.id!, proposed, outdated }]
			: [];
	});
	if (!candidates.length) return [];

	const [witnesses, project] = await Promise.all([
		listCollationWitnessSigla(db, projectId),
		db
			.selectFrom('projects')
			.select('collation_settings')
			.where('id', '=', projectId)
			.executeTakeFirstOrThrow(),
	]);
	const { manualWitnesses = [] } = parseProjectCollationSettings(project.collation_settings);
	const manualSigla = new Set(manualWitnesses.map(witness => witness.siglum));
	return candidates.flatMap(({ id, title, siglum, proposed, outdated }) => {
		const citedAs = outdated.find(name =>
			witnesses.some(
				witness =>
					witness.transcriptionId === id &&
					(witness.siglum === name || witness.siglum.startsWith(`${name} `))
			)
		);
		const current = siglum === proposed ? citedAs : siglum;
		if (!current) return [];
		const conflict = manualSigla.has(proposed);
		return [{ transcriptionId: id, title, current, proposed, conflict }];
	});
}

export async function applySiglumUpdates(
	db: Kysely<Database>,
	projectId: string,
	transcriptionIds: string[],
	storeOptions: StoreOperationOptions = {}
): Promise<void> {
	const options = { ...storeOptions, projectLockId: projectId };
	await withProjectWriteLock(
		projectId,
		async () => {
			const updates = (await listSiglumUpdates(db, projectId)).filter(
				update => !update.conflict && transcriptionIds.includes(update.transcriptionId)
			);
			const renames = new Map<string, WitnessRename>();
			for (const { transcriptionId, proposed } of updates) {
				const { id: projectTranscriptionId } = await db
					.selectFrom('project_transcriptions')
					.select('id')
					.where('project_id', '=', projectId)
					.where('transcription_id', '=', transcriptionId)
					.executeTakeFirstOrThrow();
				const previousHash = await loadTranscriptionContentHash(
					db,
					projectTranscriptionId!
				);
				await saveWorkingTranscriptionSiglum(db, transcriptionId, proposed, options);
				renames.set(transcriptionId, {
					siglum: proposed,
					previousHash,
					contentHash: await loadTranscriptionContentHash(db, projectTranscriptionId!),
				});
			}
			const cited = await listCollationWitnessSigla(db, projectId);
			const collationIds = new Set(
				cited
					.filter(witness => renames.has(witness.transcriptionId))
					.map(witness => witness.collationId)
			);
			for (const collationId of collationIds)
				await renameCollationWitnesses(db, collationId, renames, options);
		},
		storeOptions
	);
}

async function listCollationWitnessSigla(db: Kysely<Database>, projectId: string) {
	const { rows } = await sql<{ collationId: string; transcriptionId: string; siglum: string }>`
		SELECT
			collation.id AS collationId,
			witness.value ->> 'transcriptionId' AS transcriptionId,
			witness.value ->> 'siglum' AS siglum
		FROM collations AS collation
		JOIN collation_artifacts AS artifact
			ON artifact.collation_id = collation.id
			AND artifact.artifact_type = ${COLLATION_DOCUMENT_ARTIFACT_TYPE}
		JOIN json_each(artifact.payload, '$.setup.witnesses') AS witness
		WHERE collation.project_id = ${projectId}
	`.execute(db);
	return rows;
}
