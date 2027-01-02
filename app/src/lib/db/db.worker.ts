import type { DbInvalidationDomain, DbRequest, DbResponse } from './rpc';
import { backgroundMethods, dbApi, unqueuedMethods, type DbApiContext } from './api';
import { createExclusiveQueue, type QueuePriority } from './queue';
import type { PersistenceWarning } from './repositories/revisions';
import { rebuildIndexFromStore } from './repositories/index-rebuild';
import { cleanStaleProjectImportStaging } from '$lib/backup/project-zip-import';
import { cleanupStaleIndexFiles, removeCurrentIndexFiles } from './index-files';
import type { Database } from './types.generated';
import { createWorkerKysely } from './worker-kysely';
import { LocalSqliteDatabase, type OpenIndexDatabaseResult } from './worker-sqlite';
import { createCurrentIndexSchema } from './worker-schema';
import { openWithRetry } from './open-retry';
import {
	upgradeAlphaProjects,
	markAlphaUpgradesIndexed,
} from '$lib/storage/legacy-json/alpha-project-upgrade';
import type { Kysely } from 'kysely';

const db = new LocalSqliteDatabase();
let kyselyDb: Kysely<Database> | null = null;
let initialized = false;
const queue = createExclusiveQueue(now);
const INTEGRITY_CHECK_QUIET_MS = 1_000;
let integrityCheckArmed = false;
let integrityCheckTimer: ReturnType<typeof setTimeout> | undefined;

type IndexStartupRebuildReason = 'missing' | 'open-failed';

interface IndexStartupOpenResult extends OpenIndexDatabaseResult {
	rebuildReason: IndexStartupRebuildReason | null;
	rebuildDetails: string[];
}

self.onmessage = async (event: MessageEvent<DbRequest>) => {
	const request = event.data;
	const receivedAt = now();
	if (initialized && 'method' in request && unqueuedMethods.has(request.method)) {
		const label = `${request.method}/section`;
		const priority = backgroundMethods.has(request.method) ? 'background' : 'user';
		void processRequest(request, receivedAt, work => exclusive(work, label, priority));
		return;
	}
	void exclusive(
		() => processRequest(request, receivedAt, work => work()),
		requestLabel(request),
		'user'
	);
};

function exclusive<T>(work: () => Promise<T>, label: string, priority: QueuePriority): Promise<T> {
	const enqueuedAt = now();
	return queue(() => {
		const startedAt = now();
		if (priority === 'user') clearTimeout(integrityCheckTimer);
		return work().finally(() => {
			performance.measure('db-queue', {
				start: startedAt,
				end: now(),
				detail: { label, enqueuedAt, priority },
			});
			// Observers still receive cleared measures; clearing keeps the buffer from growing.
			performance.clearMeasures('db-queue');
			// Skips init: the page posts its first requests only after the init response.
			if (priority === 'user' && label !== 'init') scheduleIntegrityCheck();
		});
	}, priority);
}

async function processRequest(
	request: DbRequest,
	receivedAt: number,
	runExclusive: DbApiContext['exclusive']
): Promise<void> {
	const startedAt = now();
	const queueWaitMs = elapsed(receivedAt);
	try {
		const result = await handleRequest(request, runExclusive);
		postResponse({ id: request.id ?? 0, ok: true, result });
	} catch (error) {
		console.error('[local-db] worker request failed', {
			type: requestLabel(request),
			id: request.id,
			queueWaitMs,
			handlerMs: elapsed(startedAt),
			error: error instanceof Error ? error.message : String(error),
		});
		postResponse({
			id: request.id ?? 0,
			ok: false,
			error: error instanceof Error ? error.message : String(error),
		});
	}
}

async function handleRequest(
	request: DbRequest,
	runExclusive: DbApiContext['exclusive']
): Promise<unknown> {
	await init('type' in request && request.type === 'init' ? request.verifyIntegrity : true);
	if ('method' in request) {
		const method = dbApi[request.method] as (
			context: DbApiContext,
			...args: unknown[]
		) => Promise<unknown>;
		return method(apiContext(runExclusive), ...request.args);
	}
	if (request.type === 'query') return db.query(request.sql, request.params ?? []);
	if (request.type === 'execute') return db.execute(request.sql, request.params ?? []);
	if (request.type === 'checkpoint') await db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
	if (request.type === 'rebuild-damaged-index') await replaceDamagedIndex(request.details);
	return null;
}

function apiContext(runExclusive: DbApiContext['exclusive']): DbApiContext {
	let scope: Parameters<NonNullable<DbApiContext['scope']>>[0] = {};
	return {
		scope: details => {
			scope = details;
		},
		db: getKyselyDb(),
		exclusive: runExclusive,
		defer: (label, work) => exclusive(() => work(getKyselyDb()), label, 'background'),
		invalidate: (...domains: DbInvalidationDomain[]) => {
			for (const domain of domains)
				postMessage({ type: 'db:invalidate', domain, origin: 'local', ...scope });
		},
		warn: (warnings: PersistenceWarning[]) => {
			if (warnings.length) postMessage({ type: 'db:warnings', warnings });
		},
		progress: ({ done, total, phase }) =>
			postMessage({ type: 'db:index-rebuild-progress', done, total, phase }),
	};
}

async function init(verifyIntegrity = true): Promise<void> {
	if (initialized) return;
	const startedAt = now();
	await timeWorkerStep('stale import cleanup', () => cleanStaleProjectImportStaging());
	const openResult = await timeWorkerStep('db.open', () => openIndexDatabaseForStartup());
	if (openResult.created) {
		await timeWorkerStep('schema create', () => createCurrentIndexSchema(db));
	}
	kyselyDb = timeWorkerStepSync('kysely init', () => createWorkerKysely(db));
	const upgradedAlpha = await upgradeAlphaProjects();
	const incomplete = (await db.query('PRAGMA user_version'))[0]?.user_version === 1;
	if (openResult.created || upgradedAlpha || incomplete) {
		const report = await rebuildIndex();
		if (upgradedAlpha) await markAlphaUpgradesIndexed();
		console.info('[local-db] index rebuilt from document store', report);
		if (openResult.rebuildReason && openResult.rebuildReason !== 'missing') {
			postMessage({
				type: 'db:index-rebuilt',
				reason: openResult.rebuildReason,
				details: openResult.rebuildDetails,
				report,
			});
		}
		try {
			const cleanupReport = await timeWorkerStep('stale index cleanup', () =>
				cleanupStaleIndexFiles()
			);
			if (cleanupReport.removedPaths.length > 0) {
				console.info('[local-db] stale index files removed', cleanupReport);
			}
			if (cleanupReport.failedPaths.length > 0) {
				console.warn('[local-db] stale index file cleanup incomplete', cleanupReport);
			}
		} catch (error) {
			console.warn('[local-db] stale index file cleanup failed', error);
		}
	}
	initialized = true;
	if (verifyIntegrity) {
		if (openResult.created) postMessage({ type: 'db:index-verified' });
		else integrityCheckArmed = true;
	}
	console.debug('[local-db] worker init completed', { elapsedMs: elapsed(startedAt) });
}

function scheduleIntegrityCheck(): void {
	if (!integrityCheckArmed) return;
	clearTimeout(integrityCheckTimer);
	integrityCheckTimer = setTimeout(() => {
		integrityCheckArmed = false;
		checkIndexIntegrityLater();
	}, INTEGRITY_CHECK_QUIET_MS);
}

function checkIndexIntegrityLater(): void {
	exclusive(
		async () => {
			const integrity = await timeWorkerStep('quick_check', () => checkIndexIntegrity());
			if (integrity.ok) {
				postMessage({ type: 'db:index-verified' });
				return;
			}
			console.warn('[local-db] SQLite index integrity check failed; rebuilding from files', {
				details: integrity.details,
			});
			postMessage({ type: 'db:index-damaged', details: integrity.details });
		},
		'quick_check',
		'background'
	).catch(error => console.error('[local-db] index integrity check failed to run', error));
}

async function replaceDamagedIndex(details: string[]): Promise<void> {
	await replaceCurrentIndexDatabase();
	await timeWorkerStep('schema create', () => createCurrentIndexSchema(db));
	const report = await rebuildIndex();
	postMessage({ type: 'db:index-rebuilt', reason: 'integrity-failed', details, report });
	postMessage({ type: 'db:invalidate', domain: 'all' });
	postMessage({ type: 'db:index-verified' });
}

async function openIndexDatabaseForStartup(): Promise<IndexStartupOpenResult> {
	let openResult: OpenIndexDatabaseResult;
	try {
		// A reloaded page's previous worker can briefly keep the OPFS access handles.
		openResult = await openWithRetry(
			() => db.open(),
			() => db.close(),
			{
				onRetry: (error, delayMs) =>
					console.warn('[local-db] SQLite index open failed; retrying', {
						error: errorMessage(error),
						delayMs,
					}),
			}
		);
	} catch (error) {
		const message = errorMessage(error);
		console.warn('[local-db] SQLite index open failed; rebuilding from files', {
			error: message,
		});
		await replaceCurrentIndexDatabase();
		return { created: true, rebuildReason: 'open-failed', rebuildDetails: [message] };
	}
	if (openResult.created) return { ...openResult, rebuildReason: 'missing', rebuildDetails: [] };
	return { ...openResult, rebuildReason: null, rebuildDetails: [] };
}

async function checkIndexIntegrity(): Promise<{ ok: true } | { ok: false; details: string[] }> {
	try {
		const rows = await db.query('PRAGMA quick_check');
		const details = rows.flatMap(row => Object.values(row).map(value => String(value)));
		if (details.length === 1 && details[0].toLowerCase() === 'ok') return { ok: true };
		return {
			ok: false,
			details: details.length ? details : ['quick_check returned no rows'],
		};
	} catch (error) {
		return { ok: false, details: [errorMessage(error)] };
	}
}

async function replaceCurrentIndexDatabase(): Promise<void> {
	await db.close().catch(error => {
		console.warn('[local-db] failed to close damaged index before replacement', error);
	});
	kyselyDb = null;
	const removalReport = await timeWorkerStep('current index removal', () =>
		removeCurrentIndexFiles()
	);
	if (removalReport.failedPaths.length > 0) {
		throw new Error(
			`Unable to remove damaged index files: ${removalReport.failedPaths
				.map(failure => `${failure.path}: ${failure.error}`)
				.join('; ')}`
		);
	}
	await db.open();
}

async function rebuildIndex() {
	return timeWorkerStep('index rebuild', () =>
		rebuildIndexFromStore(getKyselyDb(), {}, ({ done, total }) =>
			postMessage({ type: 'db:index-rebuild-progress', done, total })
		)
	);
}

function getKyselyDb(): Kysely<Database> {
	if (!kyselyDb) kyselyDb = createWorkerKysely(db);
	return kyselyDb;
}

function postResponse(response: DbResponse): void {
	const result = response.ok ? response.result : undefined;
	postMessage(response, {
		transfer: result instanceof Uint8Array ? [result.buffer as ArrayBuffer] : [],
	});
}

function requestLabel(request: DbRequest): string {
	return 'method' in request ? request.method : request.type;
}

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

async function timeWorkerStep<T>(label: string, step: () => Promise<T>): Promise<T> {
	const startedAt = now();
	try {
		const result = await step();
		console.debug(`[local-db] worker ${label} completed`, { elapsedMs: elapsed(startedAt) });
		return result;
	} catch (error) {
		console.error(`[local-db] worker ${label} failed`, {
			elapsedMs: elapsed(startedAt),
			error: error instanceof Error ? error.message : String(error),
		});
		throw error;
	}
}

function timeWorkerStepSync<T>(label: string, step: () => T): T {
	const startedAt = now();
	try {
		const result = step();
		console.debug(`[local-db] worker ${label} completed`, { elapsedMs: elapsed(startedAt) });
		return result;
	} catch (error) {
		console.error(`[local-db] worker ${label} failed`, {
			elapsedMs: elapsed(startedAt),
			error: error instanceof Error ? error.message : String(error),
		});
		throw error;
	}
}

function now(): number {
	return globalThis.performance?.now() ?? Date.now();
}

function elapsed(startedAt: number): number {
	return Math.round(now() - startedAt);
}
