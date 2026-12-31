import type { LineItem, TextMark } from '@apatosaurus/tei-transcription';

export function markReferenceEditionItems(items: LineItem[]): LineItem[] {
	return items.map(item => {
		if (item.type === 'text') {
			return {
				...item,
				marks: addUnconfirmedMark(item.marks),
			};
		}
		if (item.type === 'fw') {
			return {
				...item,
				content: markInlineItems(item.content),
			};
		}
		if (item.type === 'correctionOnly') {
			return {
				...item,
				corrections: item.corrections.map(correction => ({
					...correction,
					content: markInlineItems(correction.content),
				})),
			};
		}
		if (item.type === 'teiAtom' || item.type === 'teiWrapper') {
			return {
				...item,
				marks: addUnconfirmedMark(item.marks),
			};
		}
		return item;
	});
}

function markInlineItems<T extends Array<any>>(items: T): T {
	return items.map(item => {
		if (item.type === 'text') {
			return { ...item, marks: addUnconfirmedMark(item.marks) };
		}
		if (item.type === 'fw') {
			return { ...item, content: markInlineItems(item.content) };
		}
		if (item.type === 'correctionOnly') {
			return {
				...item,
				corrections: item.corrections.map((correction: any) => ({
					...correction,
					content: markInlineItems(correction.content),
				})),
			};
		}
		if (item.type === 'teiAtom' || item.type === 'teiWrapper') {
			return { ...item, marks: addUnconfirmedMark(item.marks) };
		}
		return item;
	}) as T;
}

function addUnconfirmedMark(marks: TextMark[] | undefined): TextMark[] {
	if (marks?.some(mark => mark.type === 'unconfirmed')) return [...marks];
	return [...(marks || []), { type: 'unconfirmed' }];
}
