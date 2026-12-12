import {
	listProjectLocations,
	listProjectPlacements,
	listStorageAccounts,
	type ProjectLocation,
	type ProjectPlacement,
	type StorageAccount,
} from '$lib/storage/project-locations';
import { hasLocalFolderReadWritePermission, loadLocalFolderHandle } from './local-folder-handles';

export function indexStorage(
	locations: ProjectLocation[] = [],
	accounts: StorageAccount[] = [],
	placements: ProjectPlacement[] = [],
	deniedFolders = new Set<string>()
) {
	return {
		locations,
		accounts,
		placements,
		deniedFolders,
		byLocation: new Map(locations.map(location => [location.id, location])),
		byAccount: new Map(accounts.map(account => [account.id, account])),
		byProject: new Map(placements.map(placement => [placement.projectId, placement])),
	};
}

export type StorageIndex = ReturnType<typeof indexStorage>;

export async function readStorageIndex() {
	const [locations, accounts, placements] = await Promise.all([
		listProjectLocations(),
		listStorageAccounts(),
		listProjectPlacements(),
	]);
	const denied = new Set<string>();
	await Promise.all(
		locations
			.filter(location => location.kind === 'device')
			.map(async location => {
				try {
					const handle = await loadLocalFolderHandle(location.id);
					if (handle && (await hasLocalFolderReadWritePermission(handle, false))) return;
				} catch {
					// A forgotten handle also needs a fresh grant.
				}
				denied.add(location.id);
			})
	);
	return indexStorage(locations, accounts, placements, denied);
}

export function locationLabel(location: ProjectLocation, storage: StorageIndex) {
	if (location.kind === 'device') return `${location.displayPath} · This computer`;
	const email = location.accountId && storage.byAccount.get(location.accountId)?.email;
	return [location.displayPath, email, location.kind === 'team' ? 'Shared' : 'Personal']
		.filter(Boolean)
		.join(' · ');
}

export function destinationIssue(
	location: ProjectLocation,
	storage: StorageIndex,
	online: boolean,
	reconnect: ReadonlySet<string>
) {
	if (location.kind === 'device') {
		return storage.deniedFolders.has(location.id) || reconnect.has(location.id)
			? 'Reconnect folder'
			: null;
	}
	if (!location.accountId || !storage.byAccount.get(location.accountId)?.signedIn)
		return 'Signed out';
	if (reconnect.has(location.id)) return 'Reconnect account';
	return online ? null : 'Offline';
}
