import { CloudProviderError, isCloudProviderError } from '$lib/backup/providers/provider';

const RETRIES = 4;

export async function retryRateLimited<T>(
	service: string,
	request: () => Promise<T>,
	signal?: AbortSignal
): Promise<T> {
	for (let attempt = 0; ; attempt++) {
		try {
			return await request();
		} catch (cause) {
			if (!isCloudProviderError(cause, 'rate-limited')) throw cause;
			if (attempt === RETRIES)
				throw new CloudProviderError(
					'rate-limited',
					`${service} is receiving too many requests. Try again in a minute.`,
					cause.providerDetails
				);
			const delay = 1000 * 2 ** attempt * (1 + Math.random());
			await new Promise(resolve => setTimeout(resolve, delay));
			signal?.throwIfAborted();
		}
	}
}
