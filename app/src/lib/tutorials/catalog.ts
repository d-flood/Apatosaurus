export type TutorialSectionId = 'transcription';

export interface TutorialStep {
	title: string;
	body: string;
	tip?: string;
}

export interface TutorialControlReference {
	label: string;
	location: 'Toolbar' | 'Bubble Menu' | 'Status Bar' | 'Header' | 'Images' | 'Inspector';
	purpose: string;
}

export interface TutorialLesson {
	slug: string;
	section: TutorialSectionId;
	order: number;
	title: string;
	shortTitle: string;
	summary: string;
	durationSeconds: number;
	videoPath: string;
	posterPath: string;
	steps: TutorialStep[];
	controls: TutorialControlReference[];
	notes?: string[];
}

export interface TutorialSection {
	id: TutorialSectionId;
	title: string;
	description: string;
	lessons: TutorialLesson[];
}

export const TRANSCRIPTION_LESSONS: TutorialLesson[] = [
	{
		slug: 'pages-columns-lines',
		section: 'transcription',
		order: 1,
		title: 'Pages, Columns, and Line Layout',
		shortTitle: 'Pages & Layout',
		summary:
			'Structure your manuscript into folios, multi-column pages, wrapped words, paragraph starts, and framed catena layouts.',
		durationSeconds: 25,
		videoPath: '/tutorials/transcription/pages-columns-lines.webm',
		posterPath: '/tutorials/transcription/pages-columns-lines.png',
		steps: [
			{
				title: 'Start your first page',
				body: 'A blank transcription shows an empty page. Check its name (such as 1r) and type the first line: the page is created as you type. To add a page anywhere else, use Insert Page on the toolbar.',
				tip: 'Folio names must be unique within a transcription; Apatosaurus warns you immediately if a page name is duplicated.',
			},
			{
				title: 'Enter manuscript lines',
				body: 'Click into line 1 and type the manuscript text line by line. Press Enter to start the next line; line numbers update automatically in the left gutter.',
			},
			{
				title: 'Mark wrapped words and paragraph starts',
				body: 'When a word carries over from the previous line, place the cursor on the continuation line and click Toggle word wrap continuation (↪). For a line that opens a paragraph or ekthesis, click Toggle paragraph start.',
			},
			{
				title: 'Add columns and adjust column layout',
				body: 'Click Insert Column to add another column to the active page. On narrower screens or side-by-side image work, use the Stack transcription columns toggle in the Status Bar to stack columns vertically instead of side-by-side.',
			},
			{
				title: 'Use Framed Pages for catena manuscripts',
				body: 'When transcribing framed commentary (catena) manuscripts, open Insert Page, enter the folio name, and select Framed Page (Catena) to create Top, Left, Center, Right, and Bottom zones.',
			},
		],
		controls: [
			{
				label: 'Insert Page',
				location: 'Toolbar',
				purpose: 'Add a Standard Page or Framed Page (Catena) with a unique folio label.',
			},
			{
				label: 'Insert Column',
				location: 'Toolbar',
				purpose: 'Append a new column to the active page.',
			},
			{
				label: 'Toggle word wrap continuation',
				location: 'Toolbar',
				purpose:
					'Indicate that the first word on the current line continues from the previous line.',
			},
			{
				label: 'Toggle paragraph start',
				location: 'Toolbar',
				purpose: 'Mark the current line as opening a new paragraph.',
			},
			{
				label: 'Stack transcription columns',
				location: 'Status Bar',
				purpose: 'Switch between horizontal columns and a stacked single-column view.',
			},
		],
		notes: [
			'You can rename or delete pages later from the Transcription Metadata modal (Scroll icon in the Status Bar).',
		],
	},
	{
		slug: 'verses-and-seeding',
		section: 'transcription',
		order: 2,
		title: 'Reference Markers, Seeding, and Verse Review',
		shortTitle: 'Verses & Seeding',
		summary:
			'Add Book, Chapter, and Verse milestones, seed passages from a reference edition, confirm reviewed verses, and jump anywhere with Go To Verse.',
		durationSeconds: 25,
		videoPath: '/tutorials/transcription/verses-and-seeding.webm',
		posterPath: '/tutorials/transcription/verses-and-seeding.png',
		steps: [
			{
				title: 'Insert Book, Chapter, and Verse milestones',
				body: 'Place the cursor where a biblical reference begins and open Insert Book, Chapter, or Verse on the toolbar. Insert the Book first, then Chapter and Verse—chapters automatically link to the preceding book and verses link to the preceding chapter.',
				tip: 'You can also add non-biblical structural anchors using the Custom Reference Marker fields at the bottom of the same popover.',
			},
			{
				title: 'Seed text from a reference edition',
				body: 'To transcribe faster from a base text, click Seed on the toolbar to open the Reference Edition Picker. Choose a bundled edition (such as Robinson-Pierpont) or register your own TEI reference edition, select a book, chapter, and start/end verse range, inspect the preview, and click Insert at cursor.',
			},
			{
				title: 'Understand unconfirmed text highlights',
				body: 'Every verse inserted by seeding is highlighted with a wavy amber underline and counted in the Status Bar (e.g., “3 verses unconfirmed”). This prevents unverified base-text readings from silently blending with confirmed manuscript transcription.',
			},
			{
				title: 'Review and confirm each verse',
				body: 'After checking a seeded verse against the manuscript image and editing any differences, place the cursor inside that verse and click Review current verse on the toolbar. The unconfirmed highlight clears and the Status Bar counter decreases.',
			},
			{
				title: 'Jump directly to any verse',
				body: 'Use the Go To Verse field in the editor header to select or type an indexed verse reference and click Go To—the editor scrolls straight to that verse without losing your place or remounting.',
			},
		],
		controls: [
			{
				label: 'Insert Book, Chapter, or Verse',
				location: 'Toolbar',
				purpose: 'Insert hierarchical biblical milestones or custom TEI reference markers.',
			},
			{
				label: 'Seed',
				location: 'Toolbar',
				purpose: 'Insert a range of verses from a bundled or local TEI reference edition.',
			},
			{
				label: 'Review current verse',
				location: 'Toolbar',
				purpose: 'Clear the unconfirmed state on the verse containing your cursor.',
			},
			{
				label: 'Go To Verse',
				location: 'Header',
				purpose: 'Scroll directly to any indexed verse in long transcriptions.',
			},
		],
		notes: [
			'If you export TEI XML while seeded verses are still unconfirmed, Apatosaurus still completes the export and displays a reminder in the Status Bar.',
		],
	},
	{
		slug: 'inline-markup',
		section: 'transcription',
		order: 3,
		title: 'Supplied Text, Unclear Readings, Abbreviations, and Punctuation',
		shortTitle: 'Inline Markup',
		summary:
			'Use the selection Bubble Menu to encode supplied letters, uncertain readings, nomina sacra and abbreviations, and manuscript punctuation.',
		durationSeconds: 22,
		videoPath: '/tutorials/transcription/inline-markup.webm',
		posterPath: '/tutorials/transcription/inline-markup.png',
		steps: [
			{
				title: 'Select text to open the Bubble Menu',
				body: 'Highlight any letters or words in the manuscript editor. A compact floating Bubble Menu appears immediately above your selection with five inline markup actions.',
			},
			{
				title: 'Mark Nomina Sacra and abbreviations',
				body: 'Select an abbreviated form (such as ΙΥ or ΘΥ) and click Mark Selection as Abbreviation. Keep the default type nomSac (which renders an overline) or choose another type such as ligature, enter the Expansion (e.g., Ιησου), and click Apply.',
			},
			{
				title: 'Mark Supplied Text',
				body: 'Highlight reconstructed text that is physically lost or lacunose and click Mark as Supplied Text. Apatosaurus wraps the selection in editorial square brackets ([…]) and preserves it as TEI <supplied>.',
			},
			{
				title: 'Mark Uncertain Readings',
				body: 'Highlight paleographically faint or damaged letters and click Mark as Uncertain Reading to apply a dotted underline corresponding to TEI <unclear>.',
			},
			{
				title: 'Mark Punctuation',
				body: 'Highlight scribal punctuation (such as a middle dot · or colon) and click Mark Selection as Punctuation so it is tracked as TEI <pc> and can be toggled cleanly in the Layers menu.',
			},
		],
		controls: [
			{
				label: 'Mark as Supplied Text',
				location: 'Bubble Menu',
				purpose: 'Toggle TEI supplied-text markup ([…]) on the selected characters.',
			},
			{
				label: 'Mark as Uncertain Reading',
				location: 'Bubble Menu',
				purpose: 'Toggle dotted-underline unclear markup on faint or damaged letters.',
			},
			{
				label: 'Mark Selection as Abbreviation',
				location: 'Bubble Menu',
				purpose:
					'Encode nomina sacra, ligatures, or other abbreviations with their expansion.',
			},
			{
				label: 'Mark Selection as Punctuation',
				location: 'Bubble Menu',
				purpose: 'Tag scribal punctuation marks separately from lexical words.',
			},
		],
		notes: [
			'Clicking an existing mark button a second time on the same selection toggles it off; for abbreviations, open the Abbreviation panel and click Remove.',
		],
	},
	{
		slug: 'scribal-corrections',
		section: 'transcription',
		order: 4,
		title: 'Encoding Scribal Corrections',
		shortTitle: 'Corrections',
		summary:
			'Record in-place substitutions and transpositions via the Bubble Menu, or insert standalone correction nodes for additions with full corrector metadata.',
		durationSeconds: 28,
		videoPath: '/tutorials/transcription/scribal-corrections.webm',
		posterPath: '/tutorials/transcription/scribal-corrections.png',
		steps: [
			{
				title: 'Correct existing text from the Bubble Menu',
				body: 'Highlight the original reading in the manuscript and click Mark Selection as Corrected in the Bubble Menu. This opens the Correction Workspace anchored to your selection.',
			},
			{
				title: 'Record hand, type, position, and corrected reading',
				body: 'Enter the corrector Hand (such as C1 or firsthand), Type (correction, deletion, substitution, addition, or transposition), and Position (above, below, margin, interlinear, overwritten). Type the complete corrected word or phrase in the Correction Text box, click Add Reading, and then click Apply.',
				tip: 'Enter the complete corrected word even when only a single letter changed—this ensures clean TEI <app>/<rdg> output and accurate collation alignment.',
			},
			{
				title: 'Encode additions with a standalone correction node',
				body: 'When a corrector inserted text where nothing stood in the original hand, place your cursor at the insertion point and click Insert Scribal Correction on the toolbar. The bottom Inspector opens so you can add one or more corrector readings.',
			},
			{
				title: 'Inspect or edit corrections anytime',
				body: 'Click any red wavy-underlined correction or correction badge to reopen the Inspector, where you can add another corrector layer, edit an existing reading, or remove all readings.',
			},
		],
		controls: [
			{
				label: 'Mark Selection as Corrected',
				location: 'Bubble Menu',
				purpose: 'Attach one or more corrector readings to the selected original text.',
			},
			{
				label: 'Insert Scribal Correction',
				location: 'Toolbar',
				purpose:
					'Insert a standalone correction node for additions or multi-hand readings.',
			},
			{
				label: 'Correction Workspace',
				location: 'Inspector',
				purpose:
					'Manage multiple corrector hands, types, positions, and rich nested reading text.',
			},
		],
		notes: [
			'The nested Correction Text editor supports supplied text, unclear letters, and abbreviations inside a corrector’s reading too.',
		],
	},
	{
		slug: 'manuscript-features',
		section: 'transcription',
		order: 5,
		title: 'Gaps, Marginalia, Scribe Changes, and Notes',
		shortTitle: 'Gaps & Marginalia',
		summary:
			'Capture physical damage, blank spaces, untranscribed lines, changes of scribe, marginalia with placement metadata, scribal marks, and editorial notes.',
		durationSeconds: 26,
		videoPath: '/tutorials/transcription/manuscript-features.webm',
		posterPath: '/tutorials/transcription/manuscript-features.png',
		steps: [
			{
				title: 'Insert Lacunae and Blank Spaces',
				body: 'Open Insert Lacuna or Blank Space on the toolbar. For missing or damaged text, choose a Reason (Damage/Loss, Illegible, Missing, Other), enter a Unit (chars, words, lines) and Extent, and click Insert Lacuna. Use the lower section of the same popover to insert an intentional Blank Space.',
			},
			{
				title: 'Mark untranscribed lines',
				body: 'When skipping part or all of a line (such as damaged text or secondary commentary), open Mark line as untranscribed, choose Partial Line or Full Line, and select the reason.',
			},
			{
				title: 'Record a Change of Scribe (hand shift)',
				body: 'When a different hand takes over copying, open Change of Scribe, enter the Scribe / Hand identifier and optional ink Medium, and insert the hand-shift marker at the transition point.',
			},
			{
				title: 'Add Marginalia and set its placement',
				body: 'Click Insert Marginalia to insert a marginalia carrier and open the FormWork Inspector. Enter the marginal text and select its category and placement (left margin, right margin, interlinear above/below, column top/bottom, and more).',
			},
			{
				title: 'Attach Scribal Marks (metamarks) and Editor Notes',
				body: 'Select text (or an editorial action) and open Insert Scribal Mark to record insertion, deletion, transposition, or other scribal marks. Use Insert Editor Note to store editorial or local observations right inside the transcription.',
			},
		],
		controls: [
			{
				label: 'Insert Lacuna or Blank Space',
				location: 'Toolbar',
				purpose: 'Encode TEI <gap> lacunae and intentional scribal <space> elements.',
			},
			{
				label: 'Mark line as untranscribed',
				location: 'Toolbar',
				purpose:
					'Mark a partial or full line as intentionally untranscribed with a reason.',
			},
			{
				label: 'Change of Scribe',
				location: 'Toolbar',
				purpose: 'Insert a TEI <handShift> recording a new scribe and medium.',
			},
			{
				label: 'Insert Marginalia',
				location: 'Toolbar',
				purpose:
					'Add marginal or interlinear notes with structured placement in the FormWork Inspector.',
			},
			{
				label: 'Insert Scribal Mark',
				location: 'Toolbar',
				purpose: 'Apply a TEI <metamark> to selected text or an editorial action.',
			},
			{
				label: 'Insert Editor Note',
				location: 'Toolbar',
				purpose: 'Attach an editorial or local <note> at the current cursor position.',
			},
		],
	},
	{
		slug: 'image-workspace',
		section: 'transcription',
		order: 6,
		title: 'Transcribing from Manuscript Images',
		shortTitle: 'Manuscript Images',
		summary:
			'Open manuscript images beside your transcription and let each image start its own page. Images come from INTF, a IIIF manifest, or image links.',
		durationSeconds: 24,
		videoPath: '/tutorials/transcription/image-workspace.webm',
		posterPath: '/tutorials/transcription/image-workspace.png',
		steps: [
			{
				title: 'Add the images',
				body: 'Click Manuscript images on the toolbar. Enter a GA number to get the images INTF shares, paste a IIIF manifest link, or paste links to image files, one on each line.',
			},
			{
				title: 'Go to an image and type',
				body: 'An image without a page shows an empty page beside it. Type the first line and the page is created, named after the folio and paired with that image. Looking through images creates nothing.',
			},
			{
				title: 'Pair images with pages you already have',
				body: 'Pages whose names match the image labels are paired for you. For others, go to the image and click Use for 1r, then Pair the next pages in order to pair the rest.',
			},
			{
				title: 'Move through images and text together',
				body: 'Click into a page to bring up its image, or go to an image to bring up its page. For two screens, open the image options and choose Open in a second window.',
			},
		],
		controls: [
			{
				label: 'Manuscript images',
				location: 'Toolbar',
				purpose: 'Show or hide the images beside the transcription.',
			},
			{
				label: 'Previous image and Next image',
				location: 'Images',
				purpose:
					'Move through the manuscript. Click the image number for a list. A tick marks each image that has a page.',
			},
			{
				label: 'Image options',
				location: 'Images',
				purpose:
					'Pair or unpair the image, start another page from it, add or remove images, or open a second window.',
			},
		],
	},
	{
		slug: 'layers-versions-export',
		section: 'transcription',
		order: 7,
		title: 'Display Layers, Metadata, Versions, and TEI Export',
		shortTitle: 'Layers & Export',
		summary:
			'Filter visual annotation layers, edit manuscript metadata and folio formwork, create named version checkpoints, and export round-trip TEI XML.',
		durationSeconds: 24,
		videoPath: '/tutorials/transcription/layers-versions-export.webm',
		posterPath: '/tutorials/transcription/layers-versions-export.png',
		steps: [
			{
				title: 'Toggle visual layers in the Status Bar',
				body: 'Click Layers in the bottom Status Bar to show or hide individual markup layers—including Supplied Text, Uncertain Readings, Unconfirmed Text, Corrections, Abbreviations, Punctuation, Lacunae, Milestones, Wrapped Words, and Paragraph Starts. Use None for a clean reading view or All to reveal every layer.',
			},
			{
				title: 'Manage manuscript metadata and page formwork',
				body: 'Click the Scroll button (Open Transcription Metadata) on the right side of the Status Bar. Here you can edit manuscript details (siglum, repository, transcriber, tags), rename or remove pages, edit page formwork (page labels, running titles, catchwords, quire signatures), and inspect preserved TEI header sections.',
			},
			{
				title: 'Save named version checkpoints',
				body: 'Edits save automatically to local storage as you type. Whenever you finish a milestone (like a folio or first proofreading pass), click Name this version in the header to save a labeled checkpoint, and open History to compare or restore earlier versions.',
			},
			{
				title: 'Export round-trip TEI XML',
				body: 'Click Export as TEI XML on the toolbar to download a standards-compliant TEI XML file that preserves your transcription structure, apparatus, metadata, and any imported non-body TEI sections.',
			},
		],
		controls: [
			{
				label: 'Layers',
				location: 'Status Bar',
				purpose:
					'Toggle individual visual overlays without altering the underlying TEI data.',
			},
			{
				label: 'Open Transcription Metadata',
				location: 'Status Bar',
				purpose:
					'Edit manuscript metadata, folio names, running titles, catchwords, and quire signatures.',
			},
			{
				label: 'Name this version / History',
				location: 'Header',
				purpose: 'Create named checkpoints, view diffs, and restore previous versions.',
			},
			{
				label: 'Export as TEI XML',
				location: 'Toolbar',
				purpose: 'Download the transcription as a round-trip TEI XML document.',
			},
		],
	},
];

export const TUTORIAL_SECTIONS: TutorialSection[] = [
	{
		id: 'transcription',
		title: 'Transcription Editor',
		description:
			'Learn the complete manuscript transcription workflow—from setting up folios, columns, and catena frames to encoding corrections, linking IIIF images, and exporting round-trip TEI XML.',
		lessons: TRANSCRIPTION_LESSONS,
	},
];

export function getTutorialSection(id: string): TutorialSection | undefined {
	return TUTORIAL_SECTIONS.find(section => section.id === id);
}

export function getTranscriptionLesson(slug: string): TutorialLesson | undefined {
	return TRANSCRIPTION_LESSONS.find(lesson => lesson.slug === slug);
}

export function getAdjacentLessons(
	lessons: TutorialLesson[],
	slug: string
): { previous: TutorialLesson | null; next: TutorialLesson | null } {
	const index = lessons.findIndex(lesson => lesson.slug === slug);
	if (index === -1) return { previous: null, next: null };
	return {
		previous: index > 0 ? lessons[index - 1] : null,
		next: index < lessons.length - 1 ? lessons[index + 1] : null,
	};
}
