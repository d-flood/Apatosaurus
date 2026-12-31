import { accountTokens } from './storage-account-auth';

let pickerLoad: Promise<any> | null = null;

export const drivePickerConfigured = Boolean(
	import.meta.env.PUBLIC_GOOGLE_PICKER_API_KEY && import.meta.env.PUBLIC_GOOGLE_APP_ID
);

export interface PickedImage {
	id: string;
	name: string;
	mimeType: string;
}

export async function pickDriveImages(accountId: string): Promise<PickedImage[]> {
	const [picker, token] = await Promise.all([
		loadPicker(),
		accountTokens(accountId, 'google').getAccessToken(),
	]);
	return new Promise((resolve, reject) => {
		const formats = ['image/jpeg', 'image/png'];
		const types = formats.join(',');
		const view = () =>
			new picker.DocsView(picker.ViewId.DOCS).setIncludeFolders(true).setMimeTypes(types);
		new picker.PickerBuilder()
			.addView(view())
			.addView(view().setEnableDrives(true))
			.setSelectableMimeTypes(types)
			.enableFeature(picker.Feature.MULTISELECT_ENABLED)
			.setOAuthToken(token)
			.setDeveloperKey(import.meta.env.PUBLIC_GOOGLE_PICKER_API_KEY)
			.setAppId(import.meta.env.PUBLIC_GOOGLE_APP_ID)
			.setTitle('Choose manuscript images')
			.setCallback((data: { action: string; docs?: PickedImage[] }) => {
				if (data.action === picker.Action.CANCEL) resolve([]);
				if (data.action !== picker.Action.PICKED) return;
				const files = [...new Map(data.docs?.map(file => [file.id, file])).values()];
				if (!files.length || files.some(file => !formats.includes(file.mimeType))) {
					reject(new Error('Choose JPEG or PNG files from Google Drive.'));
					return;
				}
				resolve(
					files.sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }))
				);
			})
			.build()
			.setVisible(true);
	});
}

export function loadPicker(): Promise<any> {
	pickerLoad ??= new Promise((resolve, reject) => {
		const script = document.createElement('script');
		script.src = 'https://apis.google.com/js/api.js';
		script.onload = () =>
			(window as any).gapi.load('picker', {
				callback: () => resolve((window as any).google.picker),
				onerror: () => reject(new Error('Google Picker could not be loaded.')),
			});
		script.onerror = () => reject(new Error('Google Picker could not be loaded.'));
		document.head.append(script);
	});
	pickerLoad.catch(() => (pickerLoad = null));
	return pickerLoad;
}
