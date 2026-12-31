<script lang="ts">
	import ProjectSelector from '$lib/shell/components/ProjectSelector.svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import {
		ensureManifestSource,
		getTranscription,
		savePageCanvasLinks,
		updateTranscriptionMetadata,
	} from '$lib/db/client';
	import { checkpointLocalDb, ensureLocalDbRuntime } from '$lib/db/runtime';
	import {
		fetchIntfManuscript,
		fetchIntfTranscription,
		intfImageSource,
		parseGaNumber,
		type IntfManuscript,
	} from '$lib/iiif/intf';
	import { findIgntpBooks, readIgntpEntry, type IgntpBook } from '$lib/igntp/library';
	import type { IgntpCatalogEntry } from '$lib/igntp/types';
	import { NT_BOOKS, readByzantineText } from '$lib/reference-editions/byzantine-text';
	import { listManifestCanvases } from '$lib/iiif/canvases';
	import { matchPagesToImages, pageCanvasLinkInput } from '$lib/iiif/linking';
	import { openDestination, type Destination } from '$lib/project/destination';
	import { createTranscriptionRecord } from '$lib/transcription/create-transcription';
	import {
		mapLocalTranscriptionRecord,
		parseTranscriptionTags,
		type TranscriptionRecord,
	} from '$lib/transcription/model';
	import type { StoredTranscriptionDocument } from '$lib/transcription/content';
	import { prepareTeiImport, type PreparedTeiImport } from '$lib/transcription/tei-import';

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
	let igntpBooks = $state.raw<IgntpBook[]>([]);
	let startFrom = $state.raw<'blank' | 'intf' | 'byzantine' | IgntpCatalogEntry>('blank');
	let firstBook = $state(0);
	let lastBook = $state(0);
	const found = $derived(lookup?.state === 'found' ? lookup.manuscript : null);
	const defaultTitle = $derived(
		typeof startFrom === 'object' ? startFrom.title : fields.siglum.trim()
	);

	$effect(() => {
		const wanted = gaNumber;
		lookup = null;
		igntpBooks = [];
		startFrom = 'blank';
		if (!wanted) return;
		let stale = false;
		const timer = setTimeout(async () => {
			lookup = { state: 'loading' };
			void import('$lib/igntp/catalog').then(({ igntpCatalog }) => {
				if (!stale) igntpBooks = findIgntpBooks(igntpCatalog, wanted);
			});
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
		const manuscript = found;
		const title = fields.title.trim() || defaultTitle;
		const imported = await readStartingText(manuscript);
		const project = await openDestination(destination);
		const id = await createTranscriptionRecord({
			projectId: project.id,
			...fields,
			title,
			siglum: gaNumber ?? fields.siglum,
			tags: parsedTags(),
			repository:
				fields.repository || manuscript?.repository || imported?.metadata?.repository,
			settlement:
				fields.settlement || manuscript?.settlement || imported?.metadata?.settlement,
			language: fields.language || manuscript?.language || imported?.metadata?.language,
			transcriber: fields.transcriber || imported?.metadata?.transcriber,
			document: imported?.document,
		});
		if (manuscript?.images.length && useImages) {
			await addIntfImages(id, manuscript, imported?.document);
		}
		await checkpointLocalDb().catch(() => {});
		return id;
	}

	async function readStartingText(
		manuscript: IntfManuscript | null
	): Promise<Partial<PreparedTeiImport> | null> {
		if (typeof startFrom === 'object') return readIgntpEntry(startFrom);
		if (startFrom === 'byzantine')
			return { document: await readByzantineText(firstBook, lastBook) };
		if (startFrom === 'blank' || !manuscript) return null;
		return prepareTeiImport(await fetchIntfTranscription(manuscript.docId), {
			title: manuscript.gaNumber,
			siglum: manuscript.gaNumber,
		});
	}

	async function addIntfImages(
		transcriptionId: string,
		manuscript: IntfManuscript,
		document?: StoredTranscriptionDocument
	) {
		const { manifestUrl, label, manifestJson, unlockedImages } = intfImageSource(manuscript);
		const source = await ensureManifestSource({
			transcriptionId,
			manifestUrl,
			label,
			manifestJson,
			metadata: unlockedImages && { unlockedImages },
		});
		const pages = (document?.pages ?? []).flatMap((page, index) =>
			page.pageId
				? {
						pageId: page.pageId,
						pageName: page.id,
						pageOrder: index + 1,
						labels: [page.id],
					}
				: []
		);
		const pairs = matchPagesToImages(pages, listManifestCanvases(manifestJson));
		if (pairs.length)
			await savePageCanvasLinks(
				pairs.map(pair => pageCanvasLinkInput(transcriptionId, source, pair))
			);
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

{#snippet startOption(value: typeof startFrom, label: string)}
	<label class="flex items-center gap-2">
		<input
			type="radio"
			class="radio radio-sm"
			name="start-from"
			{value}
			bind:group={startFrom}
		/>
		{label}
	</label>
{/snippet}

{#snippet details()}
	<div class="grid gap-4 sm:grid-cols-2">
		<div class="sm:col-span-2">
			{@render textField('title', 'Title', defaultTitle)}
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
							INTF has no images of this manuscript. You can add images from elsewhere
							on the next screen.
						</p>
					{/if}
				{/if}
				{#if lookup.state !== 'loading'}
					<fieldset class="mt-4 space-y-2">
						<legend class="mb-2 font-medium">Start from</legend>
						{@render startOption('blank', 'A blank page')}
						{#if found?.transcribedPageCount}
							{@render startOption(
								'intf',
								`INTF’s transcription of ${found.transcribedPageCount} ${found.transcribedPageCount === 1 ? 'page' : 'pages'}`
							)}
						{/if}
						{#each igntpBooks as { name, entry } (entry.path)}
							{@render startOption(entry, `IGNTP’s transcription of ${name}`)}
						{/each}
						{@render startOption(
							'byzantine',
							'The Robinson–Pierpont Byzantine text, to correct against the manuscript'
						)}
						{#if startFrom === 'byzantine'}
							<div class="grid gap-3 pl-7 sm:grid-cols-2">
								<label class="select w-full">
									<span class="label">From</span>
									<select
										bind:value={
											() => firstBook,
											book => {
												firstBook = book;
												lastBook = Math.max(book, lastBook);
											}
										}
									>
										{#each NT_BOOKS as book, index (book)}
											<option value={index}>{book}</option>
										{/each}
									</select>
								</label>
								<label class="select w-full">
									<span class="label">To</span>
									<select
										bind:value={
											() => lastBook,
											book => {
												lastBook = book;
												firstBook = Math.min(book, firstBook);
											}
										}
									>
										{#each NT_BOOKS as book, index (book)}
											<option value={index}>{book}</option>
										{/each}
									</select>
								</label>
							</div>
						{/if}
					</fieldset>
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
