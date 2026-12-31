export function imageType(start: Uint8Array): string | null {
	if (start[0] === 0xff && start[1] === 0xd8) return 'image/jpeg';
	if (start[0] === 0x89 && start[1] === 0x50) return 'image/png';
	return null;
}
