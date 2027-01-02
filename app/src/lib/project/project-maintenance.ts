import { convertProjectToTei, refreshChangedDocumentFiles } from '$lib/db/client';
import { notificationCenter } from '$lib/shell/notification-center.svelte';

export function maintainProject(projectId: string): void {
	void convertProjectToTei(projectId).then(
		report => {
			if (report.status !== 'failed' || !report.failure) return;
			notificationCenter.upsert({
				id: `tei-conversion:${projectId}`,
				title: 'Project not converted to TEI',
				message: `${report.failure.entity} (${report.failure.path}) could not be converted: ${report.failure.difference} The project was left unchanged.`,
				tone: 'warning',
				persistent: true,
			});
		},
		error => console.error('[project] converting the project to TEI failed', error)
	);
	void refreshChangedDocumentFiles(projectId).catch(error =>
		console.error('[project] checking files changed outside the app failed', error)
	);
}
