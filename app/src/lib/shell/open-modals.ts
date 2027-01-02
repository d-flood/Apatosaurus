/** Marks the root element while a modal dialog is open, which locks page scrolling in `app.css`. */
export function trackOpenModals(): () => void {
	const root = document.documentElement;
	const open = new Set<Element>();
	const observer = new MutationObserver(records => {
		for (const { type, target } of records) {
			if (type !== 'attributes' || !(target instanceof HTMLDialogElement)) continue;
			if (target.open && target.matches('.modal')) open.add(target);
			else open.delete(target);
		}
		for (const dialog of open) if (!dialog.isConnected) open.delete(dialog);
		root.toggleAttribute('data-modal-open', open.size > 0);
	});
	observer.observe(root, { subtree: true, childList: true, attributeFilter: ['open'] });
	return () => observer.disconnect();
}
