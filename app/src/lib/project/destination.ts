import { ensureDefaultProject, getProject } from '$lib/db/client';

export interface Destination {
	/** Empty until the first saved work creates the default project. */
	id: string;
	name: string;
}

export async function openDestination(destination: Destination): Promise<Destination> {
	if (!destination.id) return { ...destination, id: await ensureDefaultProject() };
	if (!(await getProject(destination.id)))
		throw new Error('This project is no longer available. Choose another project.');
	return destination;
}
