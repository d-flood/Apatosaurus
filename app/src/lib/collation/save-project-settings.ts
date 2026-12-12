import { updateProjectMetadata } from '$lib/db/client';
import { createProjectCollationSettings } from './project-settings';
import { validateRegularizationRule } from './regularization';

export async function saveProjectSettings(
	projectId: string,
	...args: Parameters<typeof createProjectCollationSettings>
) {
	const collationSettings = createProjectCollationSettings(...args);
	for (const rule of collationSettings.regularizationRules ?? []) {
		const error = validateRegularizationRule(rule);
		if (error) throw new Error(error);
	}
	await updateProjectMetadata({
		projectId,
		collationSettings,
		updatedAt: new Date().toISOString(),
	});
}
