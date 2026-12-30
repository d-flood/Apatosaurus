import type { ClientInit, HandleClientError } from '@sveltejs/kit';
import { ensureLocalDbRuntime } from '$lib/db/runtime';

export const init: ClientInit = () => {
	// The runtime reports its own start-up failure.
	ensureLocalDbRuntime().catch(() => {});
};

export const handleError: HandleClientError = ({ error, status, message }) => {
	if (status === 404) return { message };
	console.error(error);
	return { message: error instanceof Error ? error.message : String(error) };
};
