import { redirect } from '@sveltejs/kit';

import { recordLastOpenedProject } from '$lib/shell/last-opened-project';
import { convertProjectToTei, getProject, refreshChangedDocumentFiles } from '$lib/db/client';
import { notificationCenter } from '$lib/shell/notification-center.svelte';

export const ssr = false;

export const load = async ({ params }: { params: { id: string } }) => {
	const project = await getProject(params.id);
	if (!project) redirect(302, '/projects?missing=' + encodeURIComponent(params.id));

	recordLastOpenedProject(project.id);
	void convertProjectToTei(project.id).then(
		report => {
			if (report.status !== 'failed' || !report.failure) return;
			notificationCenter.upsert({
				id: `tei-conversion:${project.id}`,
				title: 'Project not converted to TEI',
				message: `${report.failure.entity} (${report.failure.path}) could not be converted: ${report.failure.difference} The project was left unchanged.`,
				tone: 'warning',
				persistent: true,
			});
		},
		error => console.error('[project] converting the project to TEI failed', error)
	);
	void refreshChangedDocumentFiles(project.id).catch(error =>
		console.error('[project] checking files changed outside the app failed', error)
	);
	return { project };
};
