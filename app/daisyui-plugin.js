import daisyui from 'daisyui';
import plugin from 'tailwindcss/plugin';

function withoutRootSearches(rules) {
	if (typeof rules !== 'object' || Array.isArray(rules)) return rules;
	return Object.fromEntries(
		Object.entries(rules).flatMap(([selector, value]) => {
			const kept = selector.replace(/:root:has\([^)]*\),?/g, '');
			return kept ? [[kept, withoutRootSearches(value)]] : [];
		})
	);
}

// A root `:has()` searches the whole document after every edit, 50 ms or more in a long manuscript.
// `data-theme` and `trackOpenModals` cover what daisyUI's own searches look for.
export function dropRootSearches(daisyPlugin) {
	return plugin.withOptions(
		options => api =>
			daisyPlugin(options).handler({
				...api,
				addBase: rules => api.addBase(withoutRootSearches(rules)),
				addComponents: rules => api.addComponents(withoutRootSearches(rules)),
			}),
		options => daisyPlugin(options).config
	);
}

export default dropRootSearches(daisyui);
