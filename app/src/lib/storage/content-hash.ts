export async function hashContent(content: string | Uint8Array): Promise<string> {
	const digest = await globalThis.crypto?.subtle?.digest(
		'SHA-256',
		typeof content === 'string'
			? new TextEncoder().encode(content)
			: (content as Uint8Array<ArrayBuffer>)
	);
	if (!digest) throw new Error('SHA-256 hashing requires Web Crypto support.');
	return `sha256:${[...new Uint8Array(digest)]
		.map(byte => byte.toString(16).padStart(2, '0'))
		.join('')}`;
}

export function concatBytes(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
	const bytes = new Uint8Array(parts.reduce((length, part) => length + part.byteLength, 0));
	let offset = 0;
	for (const part of parts) {
		bytes.set(part, offset);
		offset += part.byteLength;
	}
	return bytes;
}

export interface FileFingerprint {
	contentHash: string;
	size: number;
	modifiedAt: string;
}

export async function fingerprintContent(
	content: string | Uint8Array,
	modifiedAt: string
): Promise<FileFingerprint> {
	const bytes = typeof content === 'string' ? new TextEncoder().encode(content) : content;
	return {
		contentHash: await hashContent(bytes),
		size: bytes.byteLength,
		modifiedAt,
	};
}
