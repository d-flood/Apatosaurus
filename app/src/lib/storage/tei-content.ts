import { concatBytes, hashContent } from './content-hash';

const REVISION_DESC = /\n?[ \t]*<revisionDesc[\s>][\s\S]*?<\/revisionDesc>/;
const BASED_ON_IDNO = /\n?[ \t]*<idno type="apatosaurus-based-on(?:-hash)?"(?:\/>|>[^<]*<\/idno>)/g;
const ORIGIN_BIBL = /\n?[ \t]*<bibl type="apatosaurus-origin"[^>]*?(?:\/>|>[\s\S]*?<\/bibl>)/;

export function isTeiDocument(raw: string): boolean {
	return raw.trimStart().startsWith('<');
}

// Strips what changes without changing content: save times, Version notes, the based-on
// Version and where the transcription was copied from.
export function teiContentText(xml: string): string {
	const headerEnd = xml.indexOf('</teiHeader>');
	if (headerEnd < 0) return xml;
	return contentHeader(xml.slice(0, headerEnd)) + xml.slice(headerEnd);
}

function contentHeader(header: string): string {
	return header.replace(REVISION_DESC, '').replace(BASED_ON_IDNO, '').replace(ORIGIN_BIBL, '');
}

export function teiContentHash(xml: string): Promise<string> {
	return hashContent(teiContentText(xml));
}

/** Equals hashing the file and its content text apart, but encodes the body once. */
export async function teiHashes(xml: string): Promise<{ fileHash: string; contentHash: string }> {
	const encoder = new TextEncoder();
	const file = encoder.encode(xml);
	const header = xml.slice(0, Math.max(0, xml.indexOf('</teiHeader>')));
	const body = file.subarray(encoder.encode(header).byteLength);
	const [fileHash, contentHash] = await Promise.all([
		hashContent(file),
		hashContent(concatBytes([encoder.encode(contentHeader(header)), body])),
	]);
	return { fileHash, contentHash };
}
