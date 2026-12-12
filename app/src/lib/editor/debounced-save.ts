export function createDebouncedSave<T>(options: {
	read: () => T | null;
	save: (value: T) => Promise<boolean>;
	onSettled?: () => void;
	delayMs?: number;
}) {
	let timeoutId: ReturnType<typeof setTimeout> | null = null;
	let pending = false;
	let flushing = false;
	let active: Promise<boolean> | null = null;

	async function savePending(): Promise<boolean> {
		while (pending && timeoutId === null) {
			const value = options.read();
			if (value === null) return false;
			pending = false;
			try {
				if (!(await options.save(value))) {
					pending = true;
					return false;
				}
			} catch (error) {
				pending = true;
				throw error;
			}
		}
		if (!pending) options.onSettled?.();
		return !pending;
	}

	function drain() {
		active ??= savePending().finally(() => {
			active = null;
			flushing = false;
		});
		return active;
	}

	return {
		schedule() {
			pending = true;
			if (flushing) return;
			if (timeoutId !== null) clearTimeout(timeoutId);
			timeoutId = setTimeout(() => {
				timeoutId = null;
				void drain();
			}, options.delayMs ?? 1000);
		},
		flush(): Promise<boolean> {
			if (!active && !pending) return Promise.resolve(true);
			if (timeoutId !== null) clearTimeout(timeoutId);
			timeoutId = null;
			flushing = true;
			return drain();
		},
	};
}
