import type { ProjectPlacement } from '$lib/storage/project-locations';
import type { CloudProviderErrorCode } from './providers/provider';
import type { SyncUiState } from './sync-manager';

export type SyncStatus =
	| { state: 'synced' }
	| {
			state: 'saved-on-device';
			reason:
				| 'offline'
				| 'checking'
				| 'pending'
				| 'remote'
				| 'browser-only'
				| 'signed-out'
				| 'rate-limited';
	  }
	| {
			state: 'needs-attention';
			reason:
				| 'conflict-copy'
				| 'reconnect'
				| 'moved'
				| 'deleted'
				| 'unavailable'
				| 'missing'
				| 'failed'
				| 'invalid'
				| 'conflict'
				| 'settings';
	  };

export type SyncStatusState = SyncStatus['state'];

export const statusBadgeClass: Record<SyncStatusState, string> = {
	synced: 'badge-success',
	'saved-on-device': 'badge-ghost',
	'needs-attention': 'badge-warning',
};

export interface SyncStatusInput {
	hasLocation: boolean;
	signedOut?: boolean;
	moved?: boolean;
	deleted?: boolean;
	online: boolean;
	uiState?: SyncUiState;
	providerError?: CloudProviderErrorCode;
	hasConflictCopies?: boolean;
	hasQuarantines?: boolean;
	settingsConflict?: boolean;
	pending?: boolean;
}

const providerErrorStatus: Record<CloudProviderErrorCode, SyncStatus> = {
	'reauthorization-required': { state: 'needs-attention', reason: 'reconnect' },
	'permission-denied': { state: 'needs-attention', reason: 'reconnect' },
	'provider-unavailable': { state: 'needs-attention', reason: 'unavailable' },
	'rate-limited': { state: 'saved-on-device', reason: 'rate-limited' },
	conflict: { state: 'needs-attention', reason: 'conflict' },
	'not-found': { state: 'needs-attention', reason: 'missing' },
	unknown: { state: 'needs-attention', reason: 'failed' },
};

export function syncStatusFor(input: SyncStatusInput): SyncStatus {
	if (input.moved) return { state: 'needs-attention', reason: 'moved' };
	if (input.deleted) return { state: 'needs-attention', reason: 'deleted' };
	if (input.settingsConflict) return { state: 'needs-attention', reason: 'settings' };
	if (input.hasConflictCopies || input.uiState === 'conflict requires resolution')
		return { state: 'needs-attention', reason: 'conflict-copy' };
	if (input.hasQuarantines) return { state: 'needs-attention', reason: 'invalid' };
	if (!input.hasLocation) return { state: 'saved-on-device', reason: 'browser-only' };
	if (input.signedOut) return { state: 'saved-on-device', reason: 'signed-out' };
	const error = input.providerError && providerErrorStatus[input.providerError];
	if (error?.state === 'needs-attention' && error.reason === 'reconnect') return error;
	if (!input.online) return { state: 'saved-on-device', reason: 'offline' };
	if (error) return error;
	if (input.pending) return { state: 'saved-on-device', reason: 'pending' };
	switch (input.uiState) {
		case 'synced':
			return { state: 'synced' };
		case 'remote update available':
			return { state: 'saved-on-device', reason: 'remote' };
		case 'saved locally':
		case 'sync pending':
			return { state: 'saved-on-device', reason: 'pending' };
		default:
			return { state: 'saved-on-device', reason: 'checking' };
	}
}

const severity: Record<SyncStatusState, number> = {
	synced: 0,
	'saved-on-device': 1,
	'needs-attention': 2,
};

export function worstSyncStatus(statuses: readonly SyncStatus[]): SyncStatus | null {
	return statuses.reduce<SyncStatus | null>(
		(worst, status) =>
			!worst || severity[status.state] > severity[worst.state] ? status : worst,
		null
	);
}

export function isBrowserOnly(placement: ProjectPlacement | undefined): boolean {
	return !placement?.locationId && !placement?.moved && !placement?.deleted;
}

const reasons = {
	offline: 'Offline · Sync paused',
	checking: 'Checking sync',
	pending: 'Sync pending',
	remote: 'Remote changes available',
	'browser-only': 'This browser only',
	'signed-out': 'Signed out · Sync paused',
	'rate-limited': 'Rate limit reached · Retrying later',
	'conflict-copy': 'Conflict copy to review',
	reconnect: 'Reconnect storage',
	moved: 'Project moved',
	deleted: 'Project deleted',
	unavailable: 'Storage unavailable',
	missing: 'Folder or file missing',
	failed: 'Sync failed',
	invalid: 'Review invalid files',
	settings: 'Project settings need review',
	conflict: 'Conflicting changes',
};

export function syncStatusLabel(status: SyncStatus): string {
	return status.state === 'synced' ? 'Synced' : reasons[status.reason];
}

export function syncStatusReason(status: SyncStatus): string {
	return status.state === 'synced' ? 'All changes synced' : reasons[status.reason];
}
