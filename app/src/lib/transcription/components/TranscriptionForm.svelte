<script lang="ts">
	import ProjectSelector from '$lib/shell/components/ProjectSelector.svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import {
		ensureManifestSource,
		getTranscription,
		updateTranscriptionMetadata,
	} from '$lib/db/client';
	import { checkpointLocalDb, ensureLocalDbRuntime } from '$lib/db/runtime';
	import {
		fetchIntfManuscript,
		intfImageSource,
		parseGaNumber,
		type IntfManuscript,
	} from '$lib/iiif/intf';
	import { openDestination, type Destination } from '$lib/project/destination';
	import { createTranscriptionRecord } from '$lib/transcription/create-transcription';
	import {
		mapLocalTranscriptionRecord,
		parseTranscriptionTags,
		type TranscriptionRecord,
	} from '$lib/transcription/model';

	interface Props {
		data?: { projectId?: string };
		transcription?: TranscriptionRecord | null;
		onSave?: (transcription: TranscriptionRecord) => void;
	}

	let { data, transcription = null, onSave }: Props = $props();
	const LOOKUP_DELAY = 500;

	const isEditMode = $derived(!!transcription);
	let saving = $state(false);
	let error = $state('');
	let destination = $state.raw<Destination | null>(null);

	function initialFields() {
		return {
			siglum: transcription?.siglum ?? '',
			title: transcription?.title ?? '',
			description: transcription?.description ?? '',
			tags: parseTranscriptionTags(transcription?.tags).join(', '),
			transcriber: transcription?.transcriber ?? '',
			repository: transcription?.repository ?? '',
			settlement: transcription?.settlement ?? '',
			language: transcription?.language ?? '',
		};
	}
	const fields = $state(initialFields());

	const gaNumber = $derived(isEditMode ? null : parseGaNumber(fields.siglum));
	let lookup = $state.raw<
		| { state: 'loading' }
		| { state: 'failed'; message: string }
		| { state: 'found'; manuscript: IntfManuscript }
		| null
	>(null);
	let useImages = $state(true);
	const found = $derived(lookup?.state === 'found' ? lookup.manuscript : null);

	$effect(() => {
		const wanted = gaNumber;
		lookup = null;
		if (!wanted) return;
		let stale = false;
		const timer = setTimeout(async () => {
			lookup = { state: 'loading' };
			try {
				const manuscript = await fetchIntfManuscript(wanted);
				if (!stale) lookup = { state: 'found', manuscript };
			} catch (cause) {
				const message = cause instanceof Error ? cause.message : 'INTF did not answer.';
				if (!stale) lookup = { state: 'failed', message };
			}
		}, LOOKUP_DELAY);
		return () => {
			stale = true;
			clearTimeout(timer);
		};
	});

	async function handleSubmit() {
		if (saving) return;
		if (!fields.siglum.trim()) {
			error = 'Name the manuscript.';
			return;
		}
		error = '';
		saving = true;
		try {
			await ensureLocalDbRuntime();
			const id = transcription ? await saveChanges(transcription) : await create();
			if (id) await goto(resolve('/transcription/[id]', { id }));
		} catch (cause) {
			console.error('[transcription-form] saving failed', cause);
			error = cause instanceof Error ? cause.message : 'This transcription was not saved.';
		} finally {
			saving = false;
		}
	}

	function parsedTags(): string[] {
		return fields.tags
			.split(',')
			.map(tag => tag.trim())
			.filter(Boolean);
	}

	async function saveChanges(current: TranscriptionRecord) {
		await updateTranscriptionMetadata({
			id: current.id,
			...fields,
			title: fields.title.trim() || fields.siglum.trim(),
			tags: parsedTags(),
		});
		const updated = await getTranscription(current.id);
		onSave?.(updated ? mapLocalTranscriptionRecord(updated) : current);
	}

	async function create(): Promise<string | undefined> {
		if (!destination) return;
		const project = await openDestination(destination);
		const manuscript = found;
		const id = await createTranscriptionRecord({
			projectId: project.id,
			...fields,
			siglum: gaNumber ?? fields.siglum,
			tags: parsedTags(),
			repository: fields.repository || manuscript?.repository,
			settlement: fields.settlement || manuscript?.settlement,
			language: fields.language || manuscript?.language,
		});
		if (manuscript?.images.length && useImages) {
			const { manifestUrl, label, manifestJson } = intfImageSource(manuscript);
			await ensureManifestSource({ transcriptionId: id, manifestUrl, label, manifestJson });
		}
		await checkpointLocalDb().catch(() => {});
		return id;
	}
</script>

{#snippet textField(
	name: 'title' | 'transcriber' | 'repository' | 'settlement' | 'language' | 'tags',
	label: string,
	placeholder = ''
)}
	<label class="block space-y-1.5">
		<span class="font-medium">{label}</span>
		<input type="text" class="input w-full" {name} {placeholder} bind:value={fields[name]} />
	</label>
{/snippet}

{#snippet details()}
	<div class="grid gap-4 sm:grid-cols-2">
		<div class="sm:col-span-2">
			{@render textField('title', 'Title', fields.siglum.trim())}
		</div>
		{@render textField('repository', 'Library', found?.repository)}
		{@render textField('settlement', 'City', found?.settlement)}
		{@render textField('language', 'Language', found?.language)}
		{@render textField('transcriber', 'Transcriber')}
		<label class="block space-y-1.5 sm:col-span-2">
			<span class="font-medium">Description</span>
			<textarea
				class="textarea w-full"
				name="description"
				rows="2"
				bind:value={fields.description}
			></textarea>
		</label>
		<div class="sm:col-span-2">
			{@render textField('tags', 'Tags, separated by commas')}
		</div>
	</div>
{/snippet}

<form
	onsubmit={event => {
		event.preventDefault();
		void handleSubmit();
	}}
>
	<fieldset disabled={saving} class="min-w-0 space-y-6">
		<label class="block space-y-1.5">
			<span class="font-medium">{isEditMode ? 'Siglum' : 'Manuscript'}</span>
			<input
				type="text"
				class="input input-lg w-full"
				name="siglum"
				autocomplete="off"
				spellcheck="false"
				aria-describedby={isEditMode ? undefined : 'manuscript-help'}
				bind:value={fields.siglum}
				required
			/>
			{#if !isEditMode}
				<span id="manuscript-help" class="text-muted block text-sm">
					A GA number such as P46 or 1739, or any siglum or name you use for it.
				</span>
			{/if}
		</label>

		{#if lookup}
			<div class="rounded-box bg-base-200 p-4" role="status">
				{#if lookup.state === 'loading'}
					<span class="loading loading-spinner loading-sm mr-2 align-middle"></span>
					Looking up {gaNumber} at INTF…
				{:else if lookup.state === 'failed'}
					<p>{lookup.message}</p>
					<p class="text-muted text-sm">You can start anyway and add images later.</p>
				{:else}
					{@const { manuscript } = lookup}
					<p class="font-medium">
						{[manuscript.repository, manuscript.settlement]
							.filter(Boolean)
							.join(', ') || manuscript.gaNumber}
					</p>
					<p class="text-muted text-sm">
						{manuscript.shelfmark ? `${manuscript.shelfmark}, details` : 'Details'} from INTF
					</p>
					{#if manuscript.images.length}
						<label class="mt-3 flex items-center gap-2">
							<input
								type="checkbox"
								class="checkbox checkbox-sm"
								bind:checked={useImages}
							/>
							Open its {manuscript.images.length} INTF images beside the text
						</label>
					{:else}
						<p class="mt-3">
							INTF does not share images of this manuscript publicly. You can add
							images from elsewhere on the next screen.
						</p>
					{/if}
				{/if}
			</div>
		{/if}

		{#if isEditMode}
			{@render details()}
		{:else}
			<ProjectSelector
				requestedId={data?.projectId}
				allowDefault
				disabled={saving}
				onChoose={project => (destination = project)}
			/>
			<details class="collapse-arrow collapse border border-base-300">
				<summary class="collapse-title font-medium">More details (optional)</summary>
				<div class="collapse-content">{@render details()}</div>
			</details>
		{/if}

		{#if error}
			<div class="alert alert-error" role="alert">{error}</div>
		{/if}

		<button
			type="submit"
			disabled={saving || (!isEditMode && !destination)}
			class="btn btn-primary btn-lg w-full"
		>
			{#if isEditMode}
				{saving ? 'Saving…' : 'Save changes'}
			{:else}
				{saving ? 'Opening…' : 'Start transcribing'}
			{/if}
		</button>
	</fieldset>
</form>
