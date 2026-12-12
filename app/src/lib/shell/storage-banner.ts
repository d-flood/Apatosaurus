import { isBrowserOnly } from '$lib/backup/sync-status';
import { resolveDefaultLocationId } from '$lib/shell/last-used-location';
import {
	isPlacedProject,
	type ProjectLocation,
	type ProjectPlacement,
	type StorageAccount,
} from '$lib/storage/project-locations';

const STORAGE_BANNER_DISMISSED_KEY = 'storageBannerDismissed';

export type StorageBanner =
	| { kind: 'signed-out'; account: StorageAccount }
	| { kind: 'reconnect'; account: StorageAccount }
	| { kind: 'sign-in'; count: number }
	| { kind: 'move'; count: number; destination: ProjectLocation }
	| null;

export function deriveStorageBanner(input: {
	placements: readonly ProjectPlacement[];
	projectIds: readonly string[];
	locations: readonly ProjectLocation[];
	accounts: readonly StorageAccount[];
	reconnectAccountIds: ReadonlySet<string>;
	lastUsedLocationId: string | null;
	dismissed: boolean;
	unavailableIds?: ReadonlySet<string>;
}): StorageBanner {
	const placements = new Map(input.placements.map(placement => [placement.projectId, placement]));
	const placementFor = (projectId: string) => placements.get(projectId);
	const accountIdsWithProjects = new Set(
		input.projectIds.flatMap(projectId => {
			const placement = placementFor(projectId);
			if (!placement || !isPlacedProject(placement)) return [];
			const location = input.locations.find(
				candidate => candidate.id === placement.locationId
			);
			return location?.accountId ? [location.accountId] : [];
		})
	);

	const signedOut = input.accounts.find(
		account => !account.signedIn && accountIdsWithProjects.has(account.id)
	);
	if (signedOut) return { kind: 'signed-out', account: signedOut };

	const reconnect = input.accounts.find(
		account => account.signedIn && input.reconnectAccountIds.has(account.id)
	);
	if (reconnect) return { kind: 'reconnect', account: reconnect };

	const count = input.projectIds.filter(projectId =>
		isBrowserOnly(placementFor(projectId))
	).length;
	if (count === 0 || input.dismissed) return null;
	const eligible = input.locations.filter(
		location =>
			!input.unavailableIds?.has(location.id) &&
			(location.kind === 'device' ||
				input.accounts.some(
					account =>
						account.id === location.accountId &&
						account.signedIn &&
						!input.reconnectAccountIds.has(account.id)
				))
	);
	const destinationId = resolveDefaultLocationId(input.lastUsedLocationId || null, eligible);
	const destination =
		eligible.find(location => location.id === destinationId) ??
		eligible.find(location => location.kind !== 'team');
	return destination ? { kind: 'move', count, destination } : { kind: 'sign-in', count };
}

export function readStorageBannerDismissed(): boolean {
	try {
		return globalThis.sessionStorage?.getItem(STORAGE_BANNER_DISMISSED_KEY) === 'true';
	} catch {
		return false;
	}
}

export function recordStorageBannerDismissed(): void {
	try {
		globalThis.sessionStorage?.setItem(STORAGE_BANNER_DISMISSED_KEY, 'true');
	} catch {
		return;
	}
}
