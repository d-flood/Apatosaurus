import { Graphviz } from '@hpcc-js/wasm-graphviz';

import type { RenderDotResponse } from './render-dot';

const graphviz = Graphviz.load();

self.onmessage = async ({ data }: MessageEvent<{ id: number; dot: string }>) => {
	let response: RenderDotResponse;
	try {
		response = { id: data.id, ok: true, svg: (await graphviz).dot(data.dot) };
	} catch (error) {
		response = {
			id: data.id,
			ok: false,
			error: error instanceof Error ? error.message : String(error),
		};
	}
	self.postMessage(response);
};
