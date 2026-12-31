import { writeFile } from 'node:fs/promises';

const origin = 'https://collections.csntm.org';
const catalog: Record<string, string[]> = {};

for (let page = 0; ; page++) {
	const response = await fetch(`${origin}/search/__data.json?page=${page}`);
	if (!response.ok) throw new Error(`CSNTM search failed (${response.status})`);
	// SvelteKit stores each field as an index into the page's data array.
	const data = (await response.json()).nodes.at(-1).data;
	const search = data[data[0].searchResults];
	if (data[search.currentPage] !== page || !data[search.totalHits])
		throw new Error(`Missing CSNTM results on page ${page}`);
	for (const index of data[search.results]) {
		const record = data[index];
		const id = data[record.csntm_id];
		const url = `${origin}/image-service/iiif/artifacts/${id}/default/manifest/`;
		if (!data[record.manifests]?.some((i: number) => data[data[i].url] === url)) continue;
		for (const ga of data[record.ga_numbers] ?? []) {
			(catalog[data[ga]] ??= []).push(id);
		}
	}
	if (!data[search.hasNextPage]) break;
}

for (const ids of Object.values(catalog))
	ids.sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
const output = new URL('../src/lib/iiif/csntm-catalog.generated.json', import.meta.url);
await writeFile(output, JSON.stringify(catalog, null, '\t') + '\n');
