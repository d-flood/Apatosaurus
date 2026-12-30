interface MatchSource {
	siglum?: string | null;
	shelfmark?: string | null;
	title?: string | null;
}

// Includes the shelfmark because earlier imports saved it as the siglum.
export function buildTranscriptionMatchKeys(source: MatchSource): string[] {
	const title = normalize(source.title);
	const names = [normalize(source.siglum), normalize(source.shelfmark)].filter(Boolean);
	if (!names.length) return title ? [title] : [];
	return [...new Set(names)].map(name => `${name}|${title}`);
}

function normalize(value: string | null | undefined): string {
	return (value ?? '').trim().toLocaleLowerCase();
}
