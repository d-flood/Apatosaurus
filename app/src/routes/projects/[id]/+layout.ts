import { redirect } from '@sveltejs/kit';

import { recordLastOpenedProject } from '$lib/shell/last-opened-project';
import { databaseStart } from '$lib/shell/database-start';
import { getProject } from '$lib/db/client';
import type { LayoutLoad } from './$types';

export const ssr = false;

export const load: LayoutLoad = async ({ params, depends }) => {
	depends('app:database-start');
	// Kit paints nothing until load returns, so the first load leaves the wait to the layout.
	if (!databaseStart.settled) return { project: null };

	const project = await getProject(params.id);
	if (!project) redirect(302, '/projects?missing=' + encodeURIComponent(params.id));

	recordLastOpenedProject(project.id);
	return { project };
};
