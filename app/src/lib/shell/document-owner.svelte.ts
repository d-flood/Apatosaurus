export const documentOwner = $state<{ projectId: string | null }>({ projectId: null });

export function showDocumentOwner(projectId: string | null | undefined) {
	documentOwner.projectId = projectId ?? null;
	return () => {
		documentOwner.projectId = null;
	};
}
