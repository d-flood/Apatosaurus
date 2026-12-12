import { saveCollationArtifact, getCollationVersionStatus } from '$lib/db/client';
import type { CollationVersionStatus } from '$lib/db/repositories/collations';
import {
	COLLATION_DOCUMENT_ARTIFACT_TYPE,
	serializeCollationDocument,
	type CollationDocument,
	type CollationSegment,
} from './collation-document';

type SaveStatus = 'saved' | 'unsaved' | 'saving' | 'error';

export function createDocumentSession(
	currentId: () => string | null,
	snapshot: () => { segment: CollationSegment; notes: string; document: CollationDocument },
	reload: () => Promise<boolean>
) {
	let saveStatus = $state<SaveStatus>('saved');
	let workingHash: string | undefined;
	let conflictCopyId = $state<string>();
	let workspaceArtifactId: string | null = null;
	let versionStatus = $state<CollationVersionStatus | null>(null);
	let versionStatusError = $state<string | null>(null);
	function reset(artifactId: string | null = null, hash?: string) {
		cancelTimer();
		saveStatus = 'saved';
		workspaceArtifactId = artifactId;
		workingHash = hash;
		conflictCopyId = undefined;
		versionStatus = null;
		versionStatusError = null;
	}
	function cancelTimer() {
		if (saveTimeout) clearTimeout(saveTimeout);
		saveTimeout = null;
	}
	async function persistDocument(): Promise<boolean> {
		const id = currentId();
		if (!id) return false;
		try {
			const { segment, notes, document } = snapshot();
			const now = new Date().toISOString();
			const payload = serializeCollationDocument(document);
			const saved = await saveCollationArtifact({
				artifactId: workspaceArtifactId,
				expectedHash: workingHash,
				collationId: conflictCopyId ?? id,
				artifactType: COLLATION_DOCUMENT_ARTIFACT_TYPE,
				payload,
				now,
				metadata: {
					verseIdentifier: segment.name,
					notes,
				},
			});
			if (currentId() === id) {
				workspaceArtifactId = saved.artifactId;
				workingHash = saved.workingHash;
				if (saved.savedId && saved.savedId !== id) conflictCopyId = saved.savedId;
				if (saved.versionStatus) {
					versionStatus = saved.versionStatus;
					versionStatusError = null;
				} else void refreshVersionStatus();
			}
			return true;
		} catch (err) {
			console.error('Failed to persist collation document:', err);
			saveStatus = 'error';
			return false;
		}
	}

	async function refreshVersionStatus(): Promise<void> {
		const id = conflictCopyId ?? currentId();
		if (!id) return;
		try {
			const next = await getCollationVersionStatus(id);
			if ((conflictCopyId ?? currentId()) !== id) return;
			versionStatus = next;
			versionStatusError = null;
		} catch (err) {
			if ((conflictCopyId ?? currentId()) !== id) return;
			versionStatusError =
				err instanceof Error ? err.message : 'Failed to load version status';
			console.error('Failed to load collation version status:', err);
		}
	}

	// Skips invalidations echoed by our own save, whose reply already carries the status.
	function handleCollationsInvalidated(external = false, revision?: string) {
		if (inFlightSave || conflictCopyId || (revision && revision === workingHash)) return;
		if (external && saveStatus === 'saved') {
			void reload()
				.then(refreshVersionStatus)
				.catch(error => {
					versionStatusError =
						error instanceof Error ? error.message : 'Could not reload this collation.';
				});
			return;
		}
		void refreshVersionStatus();
	}

	const editListeners = new Set<() => void>();

	function markUnsaved() {
		saveStatus = 'unsaved';
		scheduleSave();
		if (currentId()) for (const listener of editListeners) listener();
	}

	function onEdit(listener: () => void): () => void {
		editListeners.add(listener);
		return () => editListeners.delete(listener);
	}

	let saveTimeout: ReturnType<typeof setTimeout> | null = null;
	let inFlightSave: Promise<boolean> | null = null;

	async function runPersist(): Promise<boolean> {
		if (!currentId()) return false;
		if (inFlightSave) return inFlightSave;
		saveStatus = 'saving';
		const promise = persistDocument();
		inFlightSave = promise;
		try {
			const ok = await promise;
			if (saveStatus === 'saving') {
				saveStatus = ok ? 'saved' : 'error';
			}
			return ok;
		} finally {
			if (inFlightSave === promise) {
				inFlightSave = null;
			}
		}
	}

	function scheduleSave(delay = 800) {
		if (saveTimeout) clearTimeout(saveTimeout);
		saveTimeout = setTimeout(() => {
			saveTimeout = null;
			void flushPendingSave();
		}, delay);
	}

	async function flushPendingSave(): Promise<boolean> {
		if (!currentId()) return false;
		if (saveTimeout) {
			clearTimeout(saveTimeout);
			saveTimeout = null;
		}
		if (inFlightSave) {
			await inFlightSave;
		}
		if (saveStatus === 'unsaved' || saveStatus === 'error') {
			return runPersist();
		}
		return true;
	}

	return {
		reset,
		cancelTimer,
		handleCollationsInvalidated,
		markUnsaved,
		onEdit,
		flushPendingSave,
		refreshVersionStatus,
		get status() {
			return saveStatus;
		},
		get pending() {
			return !!(
				saveTimeout ||
				inFlightSave ||
				saveStatus === 'unsaved' ||
				saveStatus === 'error'
			);
		},
		get hash() {
			return workingHash;
		},
		get conflictCopyId() {
			return conflictCopyId;
		},
		get versionStatus() {
			return versionStatus;
		},
		get versionStatusError() {
			return versionStatusError;
		},
		setDirty(schedule = true) {
			saveStatus = 'unsaved';
			if (schedule) scheduleSave();
			else cancelTimer();
		},
	};
}
