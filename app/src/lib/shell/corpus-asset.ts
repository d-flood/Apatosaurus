export function isCorpusAsset(path: string) {
	return /^\/(igntp|robinson-pierpont)\/.+\.xml$/i.test(path);
}
