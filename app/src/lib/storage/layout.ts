export const APP_STORE_ROOT = 'apatosaurus/v1';

export function projectsFolder(): string {
	return 'projects';
}

export function projectFolder(projectSlug: string): string {
	return joinStorePath(projectsFolder(), projectSlug);
}

export function projectManifestFile(projectSlug: string): string {
	return joinStorePath(projectFolder(projectSlug), projectManifestRelativeFile());
}

export function projectManifestRelativeFile(): string {
	return 'project.json';
}

export function transcriptionPrimaryFile(projectSlug: string, transcriptionId: string): string {
	return joinStorePath(
		projectFolder(projectSlug),
		transcriptionPrimaryRelativeFile(transcriptionId)
	);
}

export function transcriptionPrimaryRelativeFile(transcriptionId: string): string {
	return joinStorePath('transcriptions', `${validateFileStem(transcriptionId)}.json`);
}

export function transcriptionWorkingFile(projectSlug: string, transcriptionId: string): string {
	return joinStorePath(
		projectFolder(projectSlug),
		transcriptionWorkingRelativeFile(transcriptionId)
	);
}

export function transcriptionWorkingRelativeFile(transcriptionId: string): string {
	return joinStorePath('transcriptions', `${validateFileStem(transcriptionId)}.working.json`);
}

export function transcriptionTeiFile(projectSlug: string, transcriptionId: string): string {
	return joinStorePath(projectFolder(projectSlug), transcriptionTeiRelativeFile(transcriptionId));
}

export function transcriptionTeiRelativeFile(transcriptionId: string): string {
	return joinStorePath('transcriptions', `${validateFileStem(transcriptionId)}.tei.xml`);
}

export function collationPrimaryFile(projectSlug: string, collationId: string): string {
	return joinStorePath(projectFolder(projectSlug), collationPrimaryRelativeFile(collationId));
}

export function collationPrimaryRelativeFile(collationId: string): string {
	return joinStorePath('collations', `${validateFileStem(collationId)}.json`);
}

export function collationWorkingFile(projectSlug: string, collationId: string): string {
	return joinStorePath(projectFolder(projectSlug), collationWorkingRelativeFile(collationId));
}

export function collationWorkingRelativeFile(collationId: string): string {
	return joinStorePath('collations', `${validateFileStem(collationId)}.working.json`);
}

export function collationTeiFile(projectSlug: string, collationId: string): string {
	return joinStorePath(projectFolder(projectSlug), collationTeiRelativeFile(collationId));
}

export function collationTeiRelativeFile(collationId: string): string {
	return joinStorePath('collations', `${validateFileStem(collationId)}.tei.xml`);
}

function projectHistoryFolder(projectSlug: string): string {
	return joinStorePath(projectFolder(projectSlug), 'history');
}

export function transcriptionHistoryFolder(projectSlug: string, transcriptionId: string): string {
	return joinStorePath(projectHistoryFolder(projectSlug), 'transcriptions', transcriptionId);
}

export function transcriptionCheckpointFile(
	projectSlug: string,
	transcriptionId: string,
	checkpointId: string
): string {
	return joinStorePath(
		projectFolder(projectSlug),
		transcriptionCheckpointRelativeFile(transcriptionId, checkpointId)
	);
}

export function transcriptionCheckpointRelativeFile(
	transcriptionId: string,
	checkpointId: string
): string {
	return joinStorePath(
		'history',
		'transcriptions',
		validateFileStem(transcriptionId),
		`${validateFileStem(checkpointId)}.json`
	);
}

export function transcriptionCheckpointTeiFile(
	projectSlug: string,
	transcriptionId: string,
	checkpointId: string
): string {
	return joinStorePath(
		projectFolder(projectSlug),
		transcriptionCheckpointTeiRelativeFile(transcriptionId, checkpointId)
	);
}

export function transcriptionCheckpointTeiRelativeFile(
	transcriptionId: string,
	checkpointId: string
): string {
	return joinStorePath(
		'history',
		'transcriptions',
		validateFileStem(transcriptionId),
		`${validateFileStem(checkpointId)}.tei.xml`
	);
}

export function collationHistoryFolder(projectSlug: string, collationId: string): string {
	return joinStorePath(projectHistoryFolder(projectSlug), 'collations', collationId);
}

export function collationCheckpointFile(
	projectSlug: string,
	collationId: string,
	checkpointId: string
): string {
	return joinStorePath(
		projectFolder(projectSlug),
		collationCheckpointRelativeFile(collationId, checkpointId)
	);
}

export function collationCheckpointRelativeFile(collationId: string, checkpointId: string): string {
	return joinStorePath(
		'history',
		'collations',
		validateFileStem(collationId),
		`${validateFileStem(checkpointId)}.json`
	);
}

export function collationCheckpointTeiRelativeFile(
	collationId: string,
	checkpointId: string
): string {
	return joinStorePath(
		'history',
		'collations',
		validateFileStem(collationId),
		`${validateFileStem(checkpointId)}.tei.xml`
	);
}

export interface CbgmAnalysisPaths {
	metadata: string;
	input: string;
	cache: string;
	globalStemma: string;
}

export function cbgmFolder(projectSlug: string): string {
	return joinStorePath(projectFolder(projectSlug), 'cbgm');
}

export function cbgmAnalysisRelativeFiles(analysisId: string): CbgmAnalysisPaths {
	const stem = joinStorePath('cbgm', validateFileStem(analysisId));
	return {
		metadata: `${stem}.json`,
		input: `${stem}.input.xml`,
		cache: `${stem}.sqlite`,
		globalStemma: `${stem}.global-stemma.dot`,
	};
}

export function cbgmAnalysisFiles(projectSlug: string, analysisId: string): CbgmAnalysisPaths {
	const relative = cbgmAnalysisRelativeFiles(analysisId);
	return {
		metadata: joinStorePath(projectFolder(projectSlug), relative.metadata),
		input: joinStorePath(projectFolder(projectSlug), relative.input),
		cache: joinStorePath(projectFolder(projectSlug), relative.cache),
		globalStemma: joinStorePath(projectFolder(projectSlug), relative.globalStemma),
	};
}

export function tombstoneFile(projectSlug: string, entityType: string, entityId: string): string {
	return joinStorePath(projectFolder(projectSlug), tombstoneRelativeFile(entityType, entityId));
}

export function tombstoneRelativeFile(entityType: string, entityId: string): string {
	return joinStorePath(
		'tombstones',
		`${validateFileStem(entityType)}--${validateFileStem(entityId)}.json`
	);
}

export const PRESENCE_FOLDER = '.presence';

export function isPresencePath(projectRelativePath: string): boolean {
	return (
		projectRelativePath === PRESENCE_FOLDER ||
		projectRelativePath.startsWith(`${PRESENCE_FOLDER}/`)
	);
}

// Holds the JSON documents conversion to TEI replaced; never synced, zipped or indexed.
export const LEGACY_FOLDER = 'legacy';

export function isLegacyPath(projectRelativePath: string): boolean {
	return (
		projectRelativePath === LEGACY_FOLDER || projectRelativePath.startsWith(`${LEGACY_FOLDER}/`)
	);
}

function appFolder(): string {
	return 'app';
}

export function appSettingsFile(): string {
	return joinStorePath(appFolder(), 'settings.json');
}

export function deviceFile(): string {
	return joinStorePath(appFolder(), 'device.json');
}

export function syncTargetsFile(): string {
	return joinStorePath(appFolder(), 'sync-targets.json');
}

export function storageAccountsFile(): string {
	return joinStorePath(appFolder(), 'storage-accounts.json');
}

export function projectLocationsFile(): string {
	return joinStorePath(appFolder(), 'project-locations.json');
}

export function projectPlacementsFile(): string {
	return joinStorePath(appFolder(), 'project-placements.json');
}

export function removedProjectsFile(): string {
	return joinStorePath(appFolder(), 'removed-projects.json');
}

export function backupMetadataFile(): string {
	return joinStorePath(appFolder(), 'backup-metadata.json');
}

export function projectMetadataBaselineFile(projectId: string): string {
	return joinStorePath(appFolder(), 'metadata-baselines', `${validateFileStem(projectId)}.json`);
}

export function cbgmCheckpointsFolder(): string {
	return joinStorePath(appFolder(), 'cbgm-checkpoints');
}

export function cbgmCheckpointFolder(analysisId: string, phase: string): string {
	return joinStorePath(
		cbgmCheckpointsFolder(),
		`${validateFileStem(analysisId)}--${validateFileStem(phase)}`
	);
}

export function userReferenceEditionsFolder(): string {
	return joinStorePath(appFolder(), 'reference-editions');
}

export function userReferenceEditionFile(editionId: string): string {
	return joinStorePath(userReferenceEditionsFolder(), `${validateFileStem(editionId)}.json`);
}

export function userReferenceEditionQuarantineFile(editionId: string, nonce: string): string {
	return joinStorePath(
		userReferenceEditionsFolder(),
		'quarantine',
		`${validateFileStem(editionId)}-corrupt-${validateFileStem(nonce)}.json`
	);
}

export function joinStorePath(...parts: string[]): string {
	const segments: string[] = [];
	for (const part of parts) {
		const normalized = normalizeStorePath(part);
		if (normalized) segments.push(...normalized.split('/'));
	}
	return segments.join('/');
}

export function normalizeStorePath(path: string): string {
	const normalized = path.trim().replace(/^\/+|\/+$/g, '');
	if (!normalized) return '';
	const segments = normalized.split('/').filter(Boolean);
	for (const segment of segments) validatePathSegment(segment);
	return segments.join('/');
}

export function normalizeStoreFilePath(path: string): string {
	const normalized = normalizeStorePath(path);
	if (!normalized) throw new Error('Store file path is required.');
	return normalized;
}

export function storePathDirname(path: string): string {
	const normalized = normalizeStoreFilePath(path);
	const parts = normalized.split('/');
	parts.pop();
	return parts.join('/');
}

export function storePathBasename(path: string): string {
	const normalized = normalizeStoreFilePath(path);
	return normalized.split('/').at(-1) ?? normalized;
}

function validateFileStem(value: string): string {
	validatePathSegment(value);
	return value;
}

function validatePathSegment(segment: string): void {
	if (
		!segment ||
		segment === '.' ||
		segment === '..' ||
		segment.includes('/') ||
		segment.includes('\\')
	) {
		throw new Error(`Invalid store path segment ${JSON.stringify(segment)}.`);
	}
}
