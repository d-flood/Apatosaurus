import { afterEach, beforeEach, expect, it } from 'vitest';

import '../../app.css';
import { trackOpenModals } from './open-modals';

const pageOverflow = () => getComputedStyle(document.documentElement).overflow;
let stop: () => void;

function addDialog(className: string) {
	const dialog = document.createElement('dialog');
	dialog.className = className;
	document.body.append(dialog);
	return dialog;
}

beforeEach(() => (stop = trackOpenModals()));
afterEach(() => {
	document.querySelectorAll('dialog').forEach(dialog => dialog.remove());
	stop();
	document.documentElement.removeAttribute('data-modal-open');
});

it('locks page scrolling until the last modal closes', async () => {
	const [first, second] = [addDialog('modal'), addDialog('modal')];
	expect(pageOverflow()).toBe('visible');
	first.showModal();
	second.showModal();
	await Promise.resolve();
	expect(pageOverflow()).toBe('hidden');
	second.close();
	await Promise.resolve();
	expect(pageOverflow()).toBe('hidden');
	first.close();
	await Promise.resolve();
	expect(pageOverflow()).toBe('visible');
});

it('unlocks page scrolling when an open modal is removed', async () => {
	const dialog = addDialog('modal');
	dialog.showModal();
	await Promise.resolve();
	expect(pageOverflow()).toBe('hidden');
	dialog.remove();
	await Promise.resolve();
	expect(pageOverflow()).toBe('visible');
});

it('leaves page scrolling alone for other dialogs', async () => {
	addDialog('').showModal();
	await Promise.resolve();
	expect(pageOverflow()).toBe('visible');
});

it('never searches the whole document from the root', () => {
	const rules = (list: CSSRuleList): CSSRule[] =>
		[...list].flatMap(rule => [
			rule,
			...('cssRules' in rule ? rules(rule.cssRules as CSSRuleList) : []),
		]);
	const searches = [...document.styleSheets]
		.flatMap(sheet => rules(sheet.cssRules))
		.filter(rule => rule instanceof CSSStyleRule && rule.selectorText.includes(':root:has('));
	expect(searches).toEqual([]);
});
