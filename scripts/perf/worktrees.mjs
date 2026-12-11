import { spawn, execFileSync } from 'node:child_process';
import {
	closeSync,
	mkdirSync,
	mkdtempSync,
	openSync,
	readFileSync,
	realpathSync,
	writeFileSync,
} from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';

const perf = fileURLToPath(new URL('.', import.meta.url));
const pageLoadOnly = process.argv.includes('--page-load-only');
const args = process.argv.slice(2).filter(arg => arg !== '--page-load-only');
if (args.includes('--help') || args.length < 2 || args.length > 3) {
	console.log(
		'Usage: pnpm exec node scripts/perf/worktrees.mjs <baseline-worktree> <candidate-worktree> [witness-count=100] [--page-load-only]'
	);
	process.exit(args.includes('--help') ? 0 : 1);
}
const count = Number(args[2] ?? 100);
if (!Number.isInteger(count) || count < (pageLoadOnly ? 2 : 12))
	throw new Error(
		pageLoadOnly
			? 'Use at least two witnesses for collation.'
			: 'Use at least 12 witnesses to include the typing benchmark.'
	);

const git = (tree, ...args) =>
	execFileSync('git', ['-C', tree, ...args], { encoding: 'utf8' }).trimEnd();
const trees = args.slice(0, 2).map(path => {
	const tree = realpathSync(path);
	if (realpathSync(git(tree, 'rev-parse', '--show-toplevel')) !== tree)
		throw new Error(`Not a worktree root: ${tree}`);
	return {
		tree,
		commit: git(tree, 'rev-parse', 'HEAD'),
		status: git(tree, 'status', '--porcelain'),
	};
});
if (trees[0].tree === trees[1].tree) throw new Error('Pass two distinct worktrees.');

mkdirSync(join(perf, 'out'), { recursive: true });
const out = mkdtempSync(join(perf, 'out', 'worktrees-'));
writeFileSync(
	join(out, 'metadata.json'),
	JSON.stringify(
		{
			baseline: trees[0],
			candidate: trees[1],
			witnessCount: count,
			pageLoadOnly,
			startedAt: new Date().toISOString(),
			node: process.version,
		},
		null,
		2
	)
);
console.log(`Results: ${out}`);

const children = new Set();
let interrupted = false;
function kill(child, signal = 'SIGTERM') {
	if (!child.pid) return;
	try {
		process.kill(-child.pid, signal);
	} catch (error) {
		if (error.code !== 'ESRCH') throw error;
	}
}
for (const signal of ['SIGINT', 'SIGTERM'])
	process.on(signal, () => {
		interrupted = true;
		for (const child of children) kill(child, signal);
	});

function start(command, args, { cwd, env = process.env, log }) {
	if (interrupted) throw new Error('Interrupted');
	const fd = openSync(log, 'w');
	let child;
	try {
		child = spawn(command, args, { cwd, env, detached: true, stdio: ['ignore', fd, fd] });
	} finally {
		closeSync(fd);
	}
	children.add(child);
	const done = new Promise(resolve => {
		child.on('error', error => resolve({ error }));
		child.on('close', (code, signal) => resolve({ code, signal }));
	}).finally(() => children.delete(child));
	return { child, done };
}
async function run(command, args, options) {
	const { done } = start(command, args, options);
	const { code, signal, error } = await done;
	if (code !== 0)
		throw new Error(`${command} failed (${error ?? signal ?? code}); see ${options.log}`);
}
async function freePort() {
	const server = createServer();
	await new Promise((resolve, reject) =>
		server.once('error', reject).listen(0, '127.0.0.1', resolve)
	);
	const { port } = server.address();
	await new Promise((resolve, reject) =>
		server.close(error => (error ? reject(error) : resolve()))
	);
	return port;
}
async function ready(child, base) {
	for (let i = 0; i < 120; i++) {
		if (interrupted || child.exitCode !== null || child.signalCode !== null)
			throw new Error('Preview server stopped before becoming ready.');
		try {
			if ((await fetch(base, { signal: AbortSignal.timeout(500) })).ok) return;
		} catch {}
		await sleep(500);
	}
	throw new Error('Preview server did not become ready.');
}
async function stop(server) {
	kill(server.child);
	const exited = await Promise.race([
		server.done.then(() => true),
		sleep(5000, false, { ref: false }),
	]);
	if (!exited) {
		kill(server.child, 'SIGKILL');
		await server.done;
	}
}

const ports = new Set();
async function profile(label, { tree, commit }) {
	const dir = join(out, label);
	mkdirSync(dir);
	const cwd = join(tree, 'app');
	console.log(`${label}: building ${commit.slice(0, 12)}`);
	await run('pnpm', ['run', 'build'], { cwd, log: join(dir, 'build.log') });

	let port;
	do port = await freePort();
	while (ports.has(port));
	ports.add(port);
	const base = `http://127.0.0.1:${port}`;
	const serverLog = join(dir, 'server.log');
	const server = start(
		'pnpm',
		['exec', 'vite', 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
		{ cwd, log: serverLog }
	);
	try {
		try {
			await ready(server.child, base);
		} catch (error) {
			throw new Error(`${error.message} See ${serverLog}`);
		}
		console.log(
			`${label}: profiling ${count} witnesses at ${base}; see ${join(dir, 'bench.log')}`
		);
		await run(process.execPath, [join(perf, 'bench.mjs'), label, String(count)], {
			cwd: perf,
			env: {
				...process.env,
				BASE: base,
				BENCH_TREE: tree,
				BENCH_OUT: dir,
				BENCH_PAGE_LOAD_ONLY: pageLoadOnly ? '1' : '0',
			},
			log: join(dir, 'bench.log'),
		});
	} finally {
		await stop(server);
	}
	return join(dir, 'results.json');
}

try {
	const baseline = await profile('baseline', trees[0]);
	const candidate = await profile('candidate', trees[1]);
	const [before, after] = [baseline, candidate].map(path =>
		JSON.parse(readFileSync(path, 'utf8'))
	);
	if (
		JSON.stringify(before.WITS) !== JSON.stringify(after.WITS) ||
		before.fixturesHash !== after.fixturesHash
	)
		throw new Error('Witness fixtures differ between worktrees; comparison would be invalid.');
	const report = join(out, 'comparison.md');
	await run(process.execPath, [join(perf, 'compare.mjs'), baseline, candidate], {
		cwd: perf,
		log: report,
	});
	console.log(`Comparison: ${report}`);
} catch (error) {
	console.error(error.message);
	process.exitCode = 1;
} finally {
	for (const child of children) kill(child);
}
