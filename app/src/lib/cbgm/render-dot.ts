export type RenderDotResponse = { id: number } & (
	{ ok: true; svg: string } | { ok: false; error: string }
);

const pending = new Map<
	number,
	{ resolve: (svg: string) => void; reject: (error: Error) => void }
>();
let nextId = 0;
let worker: Worker | null = null;

export function renderDot(dot: string): Promise<string> {
	worker ??= startWorker();
	const id = nextId++;
	return new Promise((resolve, reject) => {
		pending.set(id, { resolve, reject });
		worker!.postMessage({ id, dot });
	});
}

function startWorker(): Worker {
	const started = new Worker(new URL('./render-dot.worker.ts', import.meta.url), {
		type: 'module',
	});
	started.onmessage = ({ data }: MessageEvent<RenderDotResponse>) => {
		const request = pending.get(data.id);
		pending.delete(data.id);
		if (data.ok) request?.resolve(data.svg);
		else request?.reject(new Error(data.error));
	};
	started.onerror = event => {
		for (const { reject } of pending.values()) {
			reject(new Error(event.message || 'The graph could not be drawn.'));
		}
		pending.clear();
		started.terminate();
		worker = null;
	};
	return started;
}

export function splitDigraphs(dot: string): string[] {
	return dot.split(/^(?=digraph\b)/m).filter(graph => graph.trim() !== '');
}
