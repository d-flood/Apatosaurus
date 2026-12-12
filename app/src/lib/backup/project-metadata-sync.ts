import type { UpdateProjectMetadataInput } from '$lib/db/repositories/projects';
import { hashCanonicalPayload } from '$lib/storage/canonical-json';
import {
	assertEnvelopeHash,
	openEnvelope,
	sealDocument,
	serializeSealedDocument,
} from '$lib/storage/envelope';
import {
	PROJECT_MANIFEST_FORMAT,
	readCanonicalDocument,
	type ProjectManifestPayload,
} from '$lib/storage/formats';
import { projectMetadataBaselineFile } from '$lib/storage/layout';
import {
	readTextFile,
	writeTextFileAtomic,
	type StoreOperationOptions,
} from '$lib/storage/opfs-store';
import { StoreValidationError, type StoreQuarantineReason } from '$lib/storage/quarantine';
import type { SyncProjectContext } from './backup-status';
import { isMissingStoreEntryError } from './project-archive';

const FORMAT = 'apatosaurus.project-metadata-baseline';
const fields = ['name', 'description', 'charter', 'collation_settings'] as const;

async function hashes(manifest: ProjectManifestPayload) {
	const entries = await Promise.all(
		fields.map(async key => [key, await hashCanonicalPayload(manifest[key])] as const)
	);
	return Object.fromEntries(entries);
}

export async function rememberProjectMetadata(
	context: Pick<SyncProjectContext, 'projectId' | 'connectionId'>,
	text: string,
	options: StoreOperationOptions
): Promise<void> {
	const manifest = await readCanonicalDocument<ProjectManifestPayload>(
		PROJECT_MANIFEST_FORMAT,
		text,
		{ projectId: context.projectId }
	);
	if (!manifest.ok) throw new Error(manifest.quarantine.message);
	const record = await sealDocument(FORMAT, 1, {
		location: context.connectionId,
		...(await hashes(manifest.payload)),
	});
	await writeTextFileAtomic(
		projectMetadataBaselineFile(context.projectId),
		serializeSealedDocument(record),
		options
	);
}

async function readBaseline(context: SyncProjectContext, options: StoreOperationOptions) {
	try {
		const opened = openEnvelope(
			await readTextFile(projectMetadataBaselineFile(context.projectId), options)
		);
		if (opened.header.format !== FORMAT || opened.header.schema_version !== 1) return null;
		await assertEnvelopeHash(opened);
		return opened.payload.location === context.connectionId ? opened.payload : null;
	} catch (error) {
		if (isMissingStoreEntryError(error) || error instanceof StoreValidationError) return null;
		throw error;
	}
}

export type MetadataField = (typeof fields)[number];
export type MetadataSide = 'local' | 'remote';
export interface MetadataConflict {
	token: string;
	fields: Array<{ key: MetadataField; local: string; remote: string; automatic?: MetadataSide }>;
}
export interface MetadataResolution {
	token: string;
	choices: Partial<Record<MetadataField, MetadataSide>>;
}
function display(manifest: ProjectManifestPayload, key: MetadataField) {
	return key === 'collation_settings' ? JSON.stringify(manifest[key], null, 2) : manifest[key];
}

type MetadataResult =
	| { ok: true; update?: UpdateProjectMetadataInput }
	| { ok: false; quarantine: StoreQuarantineReason; conflict?: MetadataConflict };

export async function reconcileProjectMetadata(
	context: SyncProjectContext,
	localText: string,
	remoteText: string,
	localUnchanged: boolean,
	options: StoreOperationOptions,
	remoteRevision: string,
	resolution?: MetadataResolution
): Promise<MetadataResult> {
	const read = (text: string) =>
		readCanonicalDocument<ProjectManifestPayload>(PROJECT_MANIFEST_FORMAT, text, {
			projectId: context.projectId,
		});
	const [local, remote] = await Promise.all([read(localText), read(remoteText)]);
	if (!local.ok) return local;
	if (!remote.ok) return remote;
	const [ours, theirs] = await Promise.all([hashes(local.payload), hashes(remote.payload)]);
	const changed = fields.filter(field => ours[field] !== theirs[field]);
	if (!changed.length && !resolution) return { ok: true };
	const base = localUnchanged ? ours : await readBaseline(context, options);
	const automatic = (key: MetadataField): MetadataSide | undefined => {
		if (base?.[key] === ours[key]) return 'remote';
		if (base?.[key] === theirs[key]) return 'local';
	};
	const conflicts = changed.filter(key => !automatic(key));
	if (conflicts.length) {
		const token = await hashCanonicalPayload({
			location: context.connectionId,
			folder: context.cloudFolderId,
			local: local.payload,
			remote: remote.payload,
			remoteRevision,
			decisions: changed.map(key => [key, automatic(key) ?? null]),
		});
		const valid =
			resolution?.token === token &&
			conflicts.every(
				key => resolution.choices[key] === 'local' || resolution.choices[key] === 'remote'
			);
		if (!valid) {
			const names = conflicts.map(field => field.replaceAll('_', ' ')).join(', ');
			return {
				ok: false,
				conflict: {
					token,
					fields: changed.map(key => ({
						key,
						local: display(local.payload, key),
						remote: display(remote.payload, key),
						automatic: automatic(key),
					})),
				},
				quarantine: {
					code: 'hash_mismatch',
					message: resolution
						? 'Settings changed or a choice is missing. Review the current values before applying your choices.'
						: `Project settings differ on this device and in the shared folder (${names}). Both copies are unchanged.`,
				},
			};
		}
	} else if (resolution) {
		throw new Error(
			'The settings comparison is out of date. Retry sync to check the latest values.'
		);
	}
	const pull = changed.filter(key => (automatic(key) ?? resolution?.choices[key]) === 'remote');
	if (!pull.length) return { ok: true };
	const update: UpdateProjectMetadataInput = {
		projectId: context.projectId,
		updatedAt: [local.payload.updated_at, remote.payload.updated_at].sort().at(-1),
	};
	for (const key of pull) {
		if (key === 'collation_settings') update.collationSettings = remote.payload[key];
		else update[key] = remote.payload[key];
	}
	return { ok: true, update };
}
