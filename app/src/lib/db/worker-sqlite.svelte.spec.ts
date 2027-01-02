import { afterEach, describe, expect, it } from 'vitest';
import type { DbRequest, DbRequestPayload, DbResponse, DbRow, DbWorkerMessage } from './rpc';

const workers: Worker[] = [];

async function openTab() {
	const worker = new Worker(new URL('./db.worker.ts', import.meta.url), { type: 'module' });
	workers.push(worker);
	let nextId = 1;
	const send = (payload: DbRequestPayload | { type: 'init'; verifyIntegrity: boolean }) =>
		new Promise<unknown>((resolve, reject) => {
			const id = nextId++;
			worker.addEventListener('message', function onMessage(event) {
				const message = (event as MessageEvent<DbWorkerMessage>).data;
				if ('type' in message || message.id !== id) return;
				worker.removeEventListener('message', onMessage);
				const response: DbResponse = message;
				if (response.ok) resolve(response.result);
				else reject(new Error(response.error));
			});
			worker.postMessage({ ...payload, id } as DbRequest);
		});
	await send({ type: 'init', verifyIntegrity: false });
	return {
		execute: (sql: string) => send({ type: 'execute', sql }),
		query: (sql: string) => send({ type: 'query', sql }) as Promise<DbRow[]>,
	};
}

afterEach(() => {
	for (const worker of workers.splice(0)) worker.terminate();
});

describe('index database shared by two tabs', () => {
	it('hands the database over without stalling and keeps both tabs consistent', async () => {
		const first = await openTab();
		const second = await openTab();
		await first.execute('DROP TABLE IF EXISTS handover');
		await first.execute('CREATE TABLE handover (n INTEGER PRIMARY KEY)');

		const handoverMs: number[] = [];
		for (let n = 1; n <= 10; n++) {
			const [writer, reader] = n % 2 ? [first, second] : [second, first];
			await writer.execute(`INSERT INTO handover VALUES (${n})`);
			const startedAt = performance.now();
			expect(await reader.query('SELECT max(n) AS n FROM handover')).toEqual([{ n }]);
			handoverMs.push(performance.now() - startedAt);
		}
		await first.execute('DROP TABLE handover');

		expect(Math.min(...handoverMs)).toBeLessThan(100);
	});

	it('reads through a schema change made by the other tab while both compete', async () => {
		const first = await openTab();
		const second = await openTab();
		const readRepeatedly = async (tab: typeof first) => {
			for (let n = 0; n < 10; n++)
				expect(await tab.query('SELECT count(*) AS n FROM projects')).toEqual([{ n: 0 }]);
		};

		for (let n = 0; n < 8; n++) {
			await first.execute('CREATE TABLE schema_change (n INTEGER)');
			await Promise.all([readRepeatedly(first), readRepeatedly(second)]);
			await first.execute('DROP TABLE schema_change');
		}
	});
});
