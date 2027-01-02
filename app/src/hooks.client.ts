import type { ClientInit, HandleClientError } from '@sveltejs/kit';
import { startDatabase } from '$lib/shell/database-start';
import { trackOpenModals } from '$lib/shell/open-modals';

export const init: ClientInit = () => {
	void startDatabase();
	trackOpenModals();
};

export const handleError: HandleClientError = ({ error, status, message }) => {
	if (status === 404) return { message };
	console.error(error);
	return { message: error instanceof Error ? error.message : String(error) };
};
