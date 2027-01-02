import {
	CloudProviderError,
	type CloudListResult,
	type CloudProviderCapabilities,
	type CloudProviderErrorCode,
	type CloudStorageProvider,
	type CloudWriteResult,
} from './provider';

export class E2eSharedFolderStorageProvider implements CloudStorageProvider {
	id = 'local-folder';
	name = 'E2E shared folder';
	readonly rootFolderId = '.';
	capabilities: CloudProviderCapabilities = {
		supportsExpectedRevisionDelete: true,
		parallelReads: 4,
		parallelWrites: 4,
	};

	async createFolder(folderName: string, parentFolderId = this.rootFolderId): Promise<string> {
		const result = await request<{ id: string }>({
			operation: 'create-folder',
			name: folderName,
			parentId: parentFolderId,
		});
		return result.id;
	}

	async listFiles(
		folderId: string,
		options: { recursive?: boolean; cursor?: string } = {}
	): Promise<CloudListResult> {
		if (options.cursor)
			throw new CloudProviderError('unknown', 'E2E folder lists do not paginate.');
		return request<CloudListResult>({
			operation: 'list-files',
			folderId,
			recursive: options.recursive === true,
		});
	}

	async downloadFile(fileId: string): Promise<string> {
		const result = await request<{ content: string }>({ operation: 'download-file', fileId });
		return result.content;
	}

	async downloadFileBytes(fileId: string): Promise<Uint8Array> {
		const result = await request<{ contentBase64: string }>({
			operation: 'download-file',
			fileId,
			encoding: 'base64',
		});
		return Uint8Array.from(atob(result.contentBase64), char => char.charCodeAt(0));
	}

	async createFile(
		folderId: string,
		path: string,
		content: string | Uint8Array
	): Promise<CloudWriteResult> {
		return request<CloudWriteResult>({
			operation: 'write-file',
			folderId,
			path,
			...contentBody(content),
			createOnly: true,
		});
	}

	async updateFile(
		fileId: string,
		content: string | Uint8Array,
		expectedRevision: string
	): Promise<CloudWriteResult> {
		return request<CloudWriteResult>({
			operation: 'write-file',
			fileId,
			...contentBody(content),
			expectedRevision,
		});
	}

	async deleteFile(fileId: string, expectedRevision?: string): Promise<void> {
		await request({ operation: 'delete-file', fileId, expectedRevision });
	}
}

function contentBody(
	content: string | Uint8Array
): { content: string } | { contentBase64: string } {
	if (typeof content === 'string') return { content };
	let binary = '';
	for (let index = 0; index < content.length; index += 0x8000) {
		binary += String.fromCharCode(...content.subarray(index, index + 0x8000));
	}
	return { contentBase64: btoa(binary) };
}

async function request<T = unknown>(body: Record<string, unknown>): Promise<T> {
	const response = await fetch('/__e2e-shared-folder', {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify(body),
	});
	const result = (await response.json()) as T & {
		code?: CloudProviderErrorCode;
		message?: string;
	};
	if (!response.ok) {
		throw new CloudProviderError(
			result.code ?? 'provider-unavailable',
			result.message ?? 'E2E shared folder request failed.'
		);
	}
	return result;
}
