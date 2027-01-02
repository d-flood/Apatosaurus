import { ensureLocalDbRuntime } from '$lib/db/runtime';

export const databaseStart = { settled: false };

export async function startDatabase(): Promise<void> {
	try {
		await ensureLocalDbRuntime();
	} catch {
		// The runtime reports its own start-up failure.
	} finally {
		databaseStart.settled = true;
	}
}
