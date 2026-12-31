import type { Finder, Matches } from 'greek-nt-finder';

export type Locate = (text: string) => Pick<Matches, 'positions' | 'words'>;

let finder: Promise<Finder> | undefined;

/** Falls back to finding nothing, because a reading that was already paid for is worth keeping. */
export async function loadLocate(): Promise<Locate> {
	finder ??= import('greek-nt-finder').then(({ createFinder }) => createFinder());
	const timeout = new Promise<never>((_, reject) => {
		setTimeout(() => reject(new Error('The verse finder took too long to load.')), 20_000);
	});
	try {
		return (await Promise.race([finder, timeout])).locate;
	} catch (error) {
		finder = undefined;
		console.error('Verses could not be identified:', error);
		return () => ({ positions: [], words: [] });
	}
}
