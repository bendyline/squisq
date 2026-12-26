import type { BuildSpec, BuildStep, BuildTiming, BuildAdvance } from './Build.js';
/**
 * Doc Schema
 *
 * Defines the JSON format for AI-scriptable visual docs that accompany
 * audio narration. A Doc describes a sequence of animated blocks
 * with text overlays, images, and transitions synchronized to audio.
 *
 * The format is designed to be:
 * 1. Automation-friendly - tools can create docs from source content
 * 2. Browser-renderable - SVG + CSS animations (ES2015 compatible)
 * 3. Video-exportable - Frame-by-frame capture via Playwright
 *
 * Timing: Blocks can be timed to narration audio segments and grouped by
 * segment for synchronized playback.
 */

import type { Transition } from './Transitions.js';
import type { MarkdownAlertKind } from '../markdown/alerts.js';
import type { MediaCut, MediaEdits } from '../mediaEdit/recipe.js';
export type { Transition, TransitionType, TransitionDirection } from './Transitions.js';

// ============================================
// Core Types
// ============================================

/**
 * A directed connection from one block to another.
 *
 * Populated from a heading's Pandoc-style `{connectsTo=…}` attribute
 * (e.g. `## Step 1 {#step1 connectsTo=foo:flow,bar}`). Each item is
 * `target` or `target:type`. Used by diagram-style layouts that draw
 * edges between blocks.
 */
export interface BlockConnection {
  /** Target block id (matches another block's `id`). */
  target: string;
  /** Optional connection type/label (e.g., "flow", "requires"). */
  type?: string;
}

/**
 * Configuration for the Start/resting block shown before playback begins.
 */
export interface StartBlockConfig {
  /** Hero image path (relative to article media). When omitted, a theme-driven background is used. */
  heroSrc?: string;
  /** Alt text for the hero image */
  heroAlt?: string;
  /** Title to display over the hero */
  title: string;
  /** Optional subtitle */
  subtitle?: string;
  /** Ambient motion for the hero image */
  ambientMotion?: 'zoomIn' | 'zoomOut' | 'panLeft' | 'panRight';
  /** Photo credit / artist name for the hero image */
  heroCredit?: string;
  /** License identifier for the hero image */
  heroLicense?: string;
  /**
   * How a hero cover keeps its title legible. `'scrim'` (default): a gradient tinted from
   * the theme background darkens the lower frame, with the title low and wide.
   * `'frosted'`: the photo stays clear; the title sits on a frosted-glass plate near the
   * bottom that grows upward for longer titles, kept within the frame's centre square
   * (so a square crop, such as a social link card, shows all of it).
   */
  coverStyle?: 'scrim' | 'frosted';
  /**
   * Where a frosted cover puts its subtitle. `'stacked'` (default): under the title, on the
   * title's plate. `'split'`: the title on a plate near the top of the frame and the
   * subtitle, set as a display deck, on a plate of its own near the bottom — a vertical
   * cover's name and its hook. Both plates stay inside the middle 3:4 that feeds crop a
   * 9:16 frame to, with even room above the title and below the subtitle. A split that would crowd the frame (two plates closer than half
   * the title's size) stacks instead. No effect without a subtitle or with the scrim style.
   */
  coverLayout?: 'stacked' | 'split';
}

/**
 * A structural problem detected while converting or validating a document.
 *
 * Diagnostics ride on `Doc.diagnostics` so any consumer — the editor, the
 * CLI `validate` command, or an agent re-parsing its own output — gets the
 * same feedback without watching the console. Conversion never throws for
 * content problems; it degrades gracefully and records a diagnostic.
 */
export interface DocDiagnostic {
  /** `error` = the author's intent could not be honored (e.g. unparseable
   *  data fence); `warning` = something looks wrong but rendering proceeds
   *  with a fallback (e.g. unknown template name); `info` = nothing is
   *  broken, but the author may want to know (e.g. a redundant annotation). */
  severity: 'error' | 'warning' | 'info';
  /** Stable machine-readable code (e.g. `unknown-template`, `duplicate-id`,
   *  `unresolved-connection`, `data-fence-parse`, `missing-asset`). */
  code: string;
  /** Human-readable description, including a suggestion when one exists. */
  message: string;
  /** Id of the block the problem belongs to, when attributable. */
  blockId?: string;
  /** 1-based line number in the markdown source, when known. */
  line?: number;
}

/**
 * A complete visual doc for an article.
 */
export interface Doc {
  /** Canonical pre-projection script used to validate build timing anchors. */
  buildSourceText?: string;
  /**
   * Projection-only source/timing metadata from the document narration take, or
   * from recordings that play as clips of their own sections.
   */
  presentationNarration?: {
    sourceText: string;
    /** The take. Empty when each section has its own recording. */
    src: string;
    startTime: number;
    duration: number;
    bookmarks: AudioBookmark[];
    builds?: BuildAdvance[];
    /** When the presenter first showed each presentation slide during the take. */
    slides?: PresentationSlideMark[];
  };
  /** Projection-only guard: never compile an accepted plan twice. */
  presentationApplied?: boolean;
  /** Article ID this doc belongs to */
  articleId: string;

  /** Total duration in seconds (sum of all audio segments) */
  duration: number;

  /** Ordered list of blocks */
  blocks: Block[];

  /** Audio track configuration */
  audio: AudioTrack;

  /** Optional caption track for closed captions. */
  captions?: CaptionTrack;

  /**
   * Start/resting block shown before playback begins.
   * Displays hero image with title - acts as a "poster" for the doc.
   * The player shows this until the user starts playback.
   */
  startBlock?: StartBlockConfig;

  /**
   * Set by the slideshow projection (`buildPreviewDoc`): the id of the first
   * slide when the cover only repeats that slide's words, so players and
   * exporters draw that slide as the cover instead of showing both. Computed
   * from the source blocks, whose headings the projected slides no longer
   * carry; read it through `coverRepeatsLeadingBlock`.
   */
  coverRepeatsSlideId?: string;

  /**
   * Persistent layers rendered on every block (behind and/or on top of content).
   * Used for consistent branding overlays, background gradients, etc.
   */
  persistentLayers?: import('./BlockTemplates.js').PersistentLayerConfig;

  /**
   * Optional theme identifier. Resolved at render time via `resolveTheme()`.
   * When omitted, the renderer uses the default theme (`DEFAULT_THEME_ID`).
   */
  themeId?: string;

  /**
   * Motion profile for this document — a built-in name (`calm`,
   * `documentary`, `vibrant`) or a named profile with overrides. Decides how
   * much templates move (chart growth, count-ups, diagram build-ins, …).
   * Populated from the frontmatter key `squisq-motion`; resolved at render
   * time by `resolveMotionForDoc()`, which falls back to the theme's
   * `renderStyle.motionProfile` and finally to `calm`.
   */
  motion?: import('./Motion.js').MotionSpec;

  /** Optional metadata */
  meta?: {
    generatedAt?: string;
    generatedBy?: string;
    version?: number;
  };

  /**
   * YAML frontmatter from the source markdown.
   * Carries rendering hints like `document-render-as` and custom metadata.
   */
  frontmatter?: Record<string, unknown>;

  /**
   * User-defined block templates inlined into this doc.
   *
   * Populated from the markdown frontmatter key
   * `squisq-custom-templates`. The template-expansion pipeline
   * (`expandDocBlocks` in `doc/templates/index.ts`) merges these into
   * the registry before walking blocks, so a heading annotated
   * `{[myhero]}` resolves against a doc-defined template named `myhero`.
   *
   * Library templates (stored in localStorage on the editor side) are
   * NOT auto-loaded here — applying a library template to a block
   * copies its definition into this list so the doc remains
   * self-sufficient for SSR and export.
   */
  customTemplates?: import('./CustomTemplates.js').CustomTemplateDefinition[];

  /**
   * User-defined themes inlined into this doc.
   *
   * The theme analog of {@link Doc.customTemplates}. Populated from the
   * markdown frontmatter key `squisq-custom-themes`. Exactly one is active
   * at a time — selected by id via `squisq-theme` / {@link Doc.themeId},
   * the doc-level counterpart of a block's `{[name]}` template annotation —
   * but the payload is a list so a doc can carry a small catalog and stay
   * self-sufficient for SSR / export. `resolveThemeForDoc(doc, id)` resolves
   * against this list first (pure, doc-scoped) before built-ins, mirroring
   * how `buildRegistry` resolves custom templates.
   */
  customThemes?: import('./Theme.js').Theme[];

  /**
   * Structural problems found while building this doc (unknown templates,
   * unparseable data fences, duplicate ids, unresolved connections, …).
   * Populated by `markdownToDoc()`; extended by `validateMarkdownDoc()`.
   * Absent when the document is clean.
   */
  diagnostics?: DocDiagnostic[];

  /**
   * Document-spanning timed media (e.g. a full-length narration MP3/MP4),
   * authored as a media annotation in the preamble (before the first
   * heading) with `anchor=document`. Each clip is timed from the document
   * start and may play across every block. See `resolveMediaSchedule`.
   */
  documentMedia?: import('./Media.js').MediaClip[];
}

/**
 * Provenance for a template tag that an author (usually an LLM) placed in a
 * block's BODY instead of on its heading, and which `markdownToDoc` promoted to
 * the block's template. Ephemeral — like `autoTemplate` — but round-tripped
 * lazily: `docToMarkdown` re-emits the tag in the body verbatim while the block
 * is unedited, and relocates it onto the heading (`# Heading {[…]}`) once the
 * block's `template`/`templateOverrides` change. See `promoteBodyAnnotation.ts`.
 */
export interface PromotedBodyAnnotation {
  /** Authored template name (pre-alias), e.g. `title` or `titleBlock`. */
  template: string;
  /** Authored params, unquoted/unescaped. */
  params: Record<string, string>;
  /** Where the tag lived in the body, for byte-faithful re-emission. */
  origin:
    | { kind: 'paragraph'; index: number; raw: string }
    | { kind: 'trailing'; index: number; suffix: string };
}

/** What makes a block an accessory block (see `Block.accessoryBlock`). */
export interface AccessoryBlockInfo {
  /** The registered accessory type its tag names, e.g. `summary`. */
  type: string;
  /**
   * Id of the block it is about: the section it sits under, the text before
   * the first heading when it sits at the top level, or the block an
   * `of=<id>` tag parameter names. Absent when there is none.
   */
  of?: string;
  /** For a heading nested inside an accessory block: that block's id. */
  within?: string;
}

/**
 * A single block in the doc.
 *
 * Blocks can be flat (audio-synced timeline) or nested (markdown-driven hierarchy).
 * When derived from markdown, a block corresponds to a heading section:
 * - `sourceHeading` references the original MarkdownHeading node
 * - `contents` holds the body markdown between this heading and the next
 * - `children` holds sub-heading blocks (e.g., H2s under an H1)
 *
 * Four adjacent fields carry template information — do not confuse them:
 * - `template` — the *resolved* template id this block renders with.
 * - `templateOverrides` — raw `{[…]}` inline params (always strings).
 * - `templateData` — structured inputs from a data fence / GFM table
 *   (parsed types, not strings).
 * - `sourceAnnotation.template` — the raw *requested* template name for a
 *   standalone-annotation block (before alias resolution).
 * Merge order at render time: template defaults → `templateData` →
 * `templateOverrides`.
 */
export interface Block {
  /** Optional progressive content reveal. */
  build?: BuildSpec;
  /** Projection-only timing, guarded against edits by the chunk text. */
  buildTiming?: BuildTiming;
  /** Projection-only source range for exact narration alignment. */
  buildSource?: { text: string; charStart: number };
  /** Unique identifier for this block.
   *  Defaults to a slug derived from the heading text. May be overridden by
   *  a Pandoc-style `{#custom-id}` attribute on the heading. */
  id: string;

  /** When this block appears (seconds from start).
   *  Overridden by a heading attribute `startTime=…` when present. */
  startTime: number;

  /** How long this block is visible (seconds).
   *  Overridden by a heading attribute `duration=…` when present. */
  duration: number;

  /** Which audio segment this block belongs to (0-indexed) */
  audioSegment: number;

  /**
   * Transform provenance: the source block id this block was derived
   * from (see `BaseTemplateBlock.sourceBlockId`). Present on blocks a
   * transform produced; lets a persisted transformed Doc keep its typed
   * link back to the source content.
   */
  sourceBlockId?: string;
  /** All source block ids when this block summarizes several. */
  sourceBlockIds?: string[];
  /** Char offset of the extraction inside the source block's plain text. */
  sourceCharOffset?: number;

  /** Projection-only summary policy; keeps visual features on their owning slide. */
  summaryMode?: 'brief' | 'headings-and-features';
  /** Automatic title-and-feature composition; omitted for authored templates. */
  summaryLayout?: 'feature';

  /**
   * Pre-computed visual layers, rendered back-to-front.
   *
   * Optional — template-derived blocks typically omit this and compute
   * layers on demand via `materializeBlockLayers()` from `@bendyline/squisq/doc`.
   * Raw blocks (e.g., hand-crafted by AI) may provide layers directly.
   */
  layers?: Layer[];

  /**
   * Whether the document's header and footer (`squisq-header` /
   * `squisq-footer`) draw on this slide. Default true; a slide that stands in
   * for the cover sets false.
   */
  useHeaderFooter?: boolean;

  /** Entry transition from previous block */
  transition?: Transition;

  /** Resolved template id this block renders with (see the quartet note above). */
  template?: string;

  /**
   * True when `template` was chosen by content-aware auto-picking
   * (`markdownToDoc`'s `autoTemplates`) rather than authored. Ephemeral:
   * `docToMarkdown` does not materialize auto-picked templates as heading
   * annotations, keeping the markdown round-trip lossless.
   */
  autoTemplate?: boolean;

  /**
   * True when this block was produced from a *standalone* `{[templateName …]}`
   * annotation paragraph in another block's body (rather than from a heading).
   * Such blocks have no `sourceHeading`; `docToMarkdown` re-emits their
   * annotation as a synthesized paragraph before their `contents` so the
   * markdown round-trips. See `annotationBlocks.ts`.
   *
   * Presence-marker: only ever `true` (never `false`). Test with
   * `block.standaloneAnnotation` presence, not as a boolean toggle.
   */
  standaloneAnnotation?: true;

  /**
   * The annotation a standalone block was built from — the raw (un-resolved)
   * template name and its params, in author order. Round-tripped by
   * `docToMarkdown` (via `serializeAnnotation`) and read by validation as the
   * raw requested template name (symmetric with
   * `sourceHeading.templateAnnotation`). Present only when
   * `standaloneAnnotation` is true.
   */
  sourceAnnotation?: { template?: string; params?: Record<string, string> };

  /**
   * Set when this block's `template` was PROMOTED from a `{[…]}` tag that
   * appeared in the block's body (rather than on the heading). Ephemeral and
   * round-tripped lazily by `docToMarkdown`: the tag stays in the body until the
   * block is edited, then moves onto the heading. See `promoteBodyAnnotation.ts`.
   */
  promotedBodyAnnotation?: PromotedBodyAnnotation;

  /**
   * Display title for template rendering.
   * Extracted from the sourceHeading when the block is created by markdownToDoc().
   * Templates like sectionHeader and titleBlock read this for their title layer.
   */
  title?: string;

  // ── Markdown-driven hierarchy (optional) ──

  /**
   * Nested sub-blocks (heading hierarchy).
   * When a doc is derived from markdown, sub-headings within this
   * heading's section become child blocks. For example, H2 blocks
   * under an H1 block appear here.
   */
  children?: Block[];

  /**
   * Markdown body content for this block's section.
   * Contains the block-level markdown nodes (paragraphs, lists, code,
   * blockquotes, etc.) that appear between this heading and the next
   * heading or sub-heading. Empty for pure structural blocks.
   */
  contents?: import('../markdown/types.js').MarkdownBlockNode[];

  /**
   * Reference to the MarkdownHeading node that created this block.
   * Present when the block was derived from markdown via markdownToDoc().
   * Enables round-tripping back to markdown and provides heading depth.
   * Absent for the preamble block (content before the first heading).
   */
  sourceHeading?: import('../markdown/types.js').MarkdownHeading;

  /**
   * Set when this block is an accessory block: side information about
   * another block, never a slide, scene, narration, caption, chapter, or
   * exported content. See `doc/accessoryBlocks.ts`.
   *
   * An accessory block is a heading tagged with a registered accessory type
   * (`### Headline {[summary]}`) plus everything under it, so headings
   * nested inside one carry this too, with `within` naming it. Accessory
   * blocks keep their place in the tree so the markdown round-trips; every
   * output prunes them (`pruneAccessoryBlocks`).
   */
  accessoryBlock?: AccessoryBlockInfo;

  /**
   * The layout this section's summary slides prefer, from the heading's
   * `slideLayout=` setting (`authored` shows the section's own block). Read
   * by the Custom summary (dynamic slides) planner.
   */
  slideLayout?: import('./PresentationLayouts.js').PresentationBeatLayout;

  /**
   * Whether this section's summary may add supporting slides, from the
   * heading's `supportingSlides=` setting; the document's choice when unset.
   */
  supportingSlides?: boolean;

  /**
   * How many summary slides tell this section, from the heading's
   * `slideCount=` setting; the document's summary length decides when unset.
   */
  slideCount?: number;

  /**
   * Other blocks this slide draws as features beside its words, each as its
   * own template draws it, scaled into the slide's feature area. A Custom
   * summary sets this on the slide that carries a block shown on the slide
   * before it (`slideLayout=feature`): a chart, a table, a diagram.
   */
  featureBlocks?: Block[];

  /**
   * Template overrides extracted from a heading's `{[templateName key=value]}`
   * annotation. Only carries template-specific params (e.g. `colorScheme=blue`).
   * Block-level metadata lives in `x` / `y` / `connectsTo` / `metadata` and is
   * sourced from the Pandoc-style `{#id .class key=value}` attribute block instead.
   */
  templateOverrides?: Record<string, string>;

  /**
   * Structured template inputs sourced from the block's body content:
   * a ```json data / ```yaml data fence under the heading, or — for the
   * `dataTable` template — the first GFM table in the section. Unlike
   * `templateOverrides` (always strings), values here keep their parsed
   * types (arrays, numbers, nested objects). Merge order at render time:
   * template defaults → `templateData` → `templateOverrides`.
   */
  templateData?: Record<string, unknown>;

  // ── Block-level metadata from Pandoc-style `{#id .class key=value}` ──

  /**
   * X coordinate for diagram-style positioning (in author-defined units).
   * Sourced from a heading attribute `x=…`.
   */
  x?: number;

  /**
   * Y coordinate for diagram-style positioning (in author-defined units).
   * Sourced from a heading attribute `y=…`.
   */
  y?: number;

  /**
   * Outgoing connections to other blocks, by id. Sourced from a heading
   * attribute `connectsTo=target1,target2:type,target3`.
   */
  connectsTo?: BlockConnection[];

  /**
   * CSS-style class tokens from a heading's Pandoc attribute (e.g. `{.important .v2}`).
   * Parsed and stored; downstream consumers may use them for styling or filtering.
   */
  classes?: string[];

  /**
   * Free-form metadata for heading attribute keys outside the typed registry
   * (`KNOWN_BLOCK_META_KEYS`).
   * Values are raw strings exactly as authored.
   */
  metadata?: Record<string, string>;

  /**
   * Timed media clips attached to this block, authored as body-level
   * `{[audio …]}` / `{[video …]}` annotations. Each clip is timed relative
   * to this block's `startTime` (via `startAt`) and optionally spills past
   * the block's end. See `MediaClip` / `resolveMediaSchedule`.
   */
  media?: import('./Media.js').MediaClip[];

  /**
   * Words and marks drawn over the block's picture: a badge, pins, arrows, rings
   * (schemas/Annotations.ts). The player draws them above the block's layers, on
   * the block's clock, clear of its caption band; rendered video draws the same.
   */
  annotations?: import('./Annotations.js').Annotation[];

  /**
   * The picture the annotations' points are measured on, as width ÷ height: the
   * picture fills the slide (cover), as media templates draw it, so a point stays
   * on its spot whatever the slide's shape. Omit: points are fractions of the slide.
   */
  annotationAspect?: number;
}

// ============================================
// Layer Types
// ============================================

/**
 * A visual element within a block.
 * Layers are composited back-to-front (first layer is background).
 */
export type Layer =
  | ImageLayer
  | TextLayer
  | ShapeLayer
  | PathLayer
  | MapLayer
  | VideoLayer
  | VideoEmbedLayer
  | TableLayer
  | TreeLayer
  | MermaidLayer
  | SvgLayer;

interface BaseLayer {
  /** Unique identifier for this layer */
  id: string;

  /** Position and size */
  position: Position;

  /** Animation to apply */
  animation?: Animation;

  /**
   * The build step this layer reveals with, when its block builds: layers
   * sharing an index (a card's shape and words) appear together, in index
   * order. Their text names the step (`blockBuildSteps`).
   */
  buildStep?: number;
}

/**
 * Photographic treatment applied to an image layer — a theme-level "grade"
 * so the same photo looks native in every theme. Rendered as CSS filter
 * functions, which behave identically in the browser player and headless
 * frame capture (video/still export).
 */
export interface ImageTreatment {
  /**
   * mono: desaturate toward archival black & white.
   * duotone: single-hue tint (hue taken from `color`).
   * warm / cool: gentle temperature grade.
   */
  type: 'none' | 'mono' | 'duotone' | 'warm' | 'cool';
  /** Blend strength 0..1. Default 0.6. */
  strength?: number;
  /** Duotone tint color (themes default this to their primary). */
  color?: string;
}

/**
 * Image layer - displays an image with optional Ken Burns effect.
 */
export interface ImageLayer extends BaseLayer {
  type: 'image';
  content: {
    /** Path to image file (relative to article media dir) */
    src: string;
    /** Alt text for accessibility */
    alt: string;
    /** How to fit image in bounds */
    fit?: 'cover' | 'contain' | 'fill';
    /** Photo credit / artist name */
    credit?: string;
    /** License identifier (e.g., 'CC BY-SA 4.0') */
    license?: string;
    /** Theme-derived photographic grade (see ImageTreatment). */
    treatment?: ImageTreatment;
    /** Gaussian blur radius in px (background/atmosphere imagery). */
    blur?: number;
    /**
     * Where the picture's subject is, as fractions of the source image
     * (`{ x: 0.5, y: 0.2 }`: centred, a fifth of the way down). A cover crop
     * keeps that point in view, at the same relative place in the frame, and
     * Ken Burns motion zooms about it. Without it the renderer frames the
     * photo from its own shape (`resolveImageFraming`): a much taller or
     * wider main picture is shown whole over a blurred copy of itself, and a
     * moderately tall one is cropped toward its upper part.
     */
    focus?: ImageFocus;
  };
}

/** A point in a source image, as fractions of its width (`x`) and height (`y`), 0–1. */
export interface ImageFocus {
  x: number;
  y: number;
}

/**
 * Text layer - displays text with styling.
 */
export interface TextLayer extends BaseLayer {
  type: 'text';
  content: {
    /**
     * Plain text (supports \n for line breaks). Source of truth for plain
     * consumers — PDF/markdown export, search, accessibility — and the SVG
     * `<text>` fallback. When `html` is set, this is its plain-text
     * projection and must be kept in sync.
     */
    text: string;
    /**
     * Optional sanitized **inline** HTML for rich formatting (bold/italic/
     * links, and — for layout textboxes — headings/lists). When present the
     * renderer draws it via `<foreignObject>` instead of SVG `<text>`. Treated
     * as untrusted and re-sanitized at render time. See `RichTextLayer` in
     * `@bendyline/squisq-react`.
     */
    html?: string;
    /**
     * The theme's colour for each kind of alert in `html` (elements marked
     * `data-squisq-alert="note"`). A renderer uses the standard colours for
     * a kind that is missing.
     */
    alertColors?: Partial<Record<MarkdownAlertKind, string>>;
    /** Semantic steps targeted by generated data-squisq-build-step fragments. */
    buildSteps?: BuildStep[];
    /**
     * Optional paragraph structure, for consumers that write native
     * paragraphs (PPTX text boxes): which paragraphs are list items, at what
     * depth, with their text free of the marker. When present, `text` is its
     * plain projection — each paragraph prefixed with its indent and marker
     * (`  • item`, `2. item`), joined with `\n` — and must be kept in sync.
     * Consumers that draw `text` as-is ignore it.
     */
    paragraphs?: TextParagraph[];
    /**
     * Marks this layer as one piece of a text flow split across layers for
     * layout — a list drawn as a marker column beside a body column, so the
     * SVG renderer gets a hanging indent. See {@link TextFlow}.
     */
    flow?: TextFlow;
    /** Text styling */
    style: TextStyle;
  };
}

/** One paragraph of a text layer's structured projection (`TextLayer.content.paragraphs`). */
export interface TextParagraph {
  /**
   * The paragraph's text, with any list marker and indent removed. May hold
   * `\n` line breaks (they stay inside the paragraph); `''` is a blank line.
   */
  text: string;
  /** Present when the paragraph is a list item. */
  list?: TextParagraphList;
  /** Extra space above the paragraph, in canvas px. */
  spaceBefore?: number;
  /**
   * Present when the paragraph stands for a table in the body. Its `text` is
   * still the table's plain projection (one row per line, cells spaced), and
   * consumers that write native tables (PPTX) draw this structure instead.
   */
  table?: TextParagraphTable;
  /**
   * Ranges of `text` that are a live value — a header or footer's slide
   * number or date. `text` already holds the value as rendered now;
   * consumers with native fields (PPTX `<a:fld>`) write a field there instead.
   */
  fields?: TextParagraphField[];
}

/** A live value inside a {@link TextParagraph}'s text, as a half-open UTF-16 range. */
export interface TextParagraphField {
  start: number;
  end: number;
  /** `page` = the slide's number, `pages` = the slide count, `date` = today. */
  kind: 'page' | 'pages' | 'date';
  /** How a `date` is written. */
  format?: 'long' | 'short' | 'iso';
}

/** A table's cells for a {@link TextParagraph}, as plain text per cell. */
export interface TextParagraphTable {
  header: string[];
  rows: string[][];
  /** Column alignment, as authored (`:--`, `:-:`, `--:`); null for none. */
  align?: Array<'left' | 'center' | 'right' | null>;
}

/** List-item facts for a {@link TextParagraph}. */
export interface TextParagraphList {
  ordered: boolean;
  /** Nesting depth; 0 is the top level. */
  level: number;
  /** The item's number, for an ordered item. */
  number?: number;
  /**
   * A task-list item (`- [ ]` / `- [x]`): drawn with an empty or ticked box
   * as its marker instead of a bullet. Absent for an ordinary item.
   */
  checked?: boolean;
}

/** The marker character of a task-list item: a ballot box, ticked when done. */
export function taskMarker(checked: boolean): string {
  return checked ? '☑' : '☐';
}

/**
 * Ties together text layers that render one flow of text. A consumer that
 * lays text out natively (PPTX) draws the flow as ONE text box over the
 * combined area of its layers, from the `paragraphs` of the non-marker
 * layers in layer order, and drops the `marker` layers, whose job its own
 * list bullets take over. Every other consumer renders each layer as usual.
 */
export interface TextFlow {
  /** Layers with the same id are one flow; unique within a block. */
  id: string;
  /** A layout-only list marker, replaced by native bullets. */
  role?: 'marker';
}

/**
 * A two-stop linear gradient fill, shared by shape/path fills and text
 * backgrounds. When present it overrides the solid `fill` color.
 *
 * `angle` is in degrees: 0 = top→bottom, 90 = left→right, increasing
 * counter-clockwise. Defaults to 0. Rendered as an SVG `<linearGradient>` in
 * objectBoundingBox units so it scales with the layer's box.
 */
export interface LinearGradient {
  from: string;
  to: string;
  angle?: number;
}

/** Border line style, mapped to an SVG stroke-dasharray by the renderer. */
export type BorderStyle = 'solid' | 'dashed' | 'dotted';

/**
 * Repeating SVG pattern fill for a shape (dots, grid, diagonal lines).
 * Rendered as a native `<pattern>` def — fully vector and export-safe.
 */
export interface ShapePattern {
  kind: 'dots' | 'grid' | 'diagonal';
  /** Pattern ink color. */
  color: string;
  /** Tile size in px (default 24). */
  size?: number;
  /** Pattern opacity 0–1 (default 1; tint via a translucent color or this). */
  opacity?: number;
}

/**
 * Procedural filter applied to a shape. `noise` renders static film grain
 * via SVG feTurbulence — deliberately not animated so frame capture and
 * the live player agree.
 */
export interface ShapeFilter {
  type: 'noise';
  /** feTurbulence base frequency (default 0.8 — fine grain). */
  baseFrequency?: number;
  /** Grain opacity 0–1 (default 0.05). */
  opacity?: number;
}

/**
 * Shape layer - simple geometric shapes for visual accents.
 */
export interface ShapeLayer extends BaseLayer {
  type: 'shape';
  content: {
    /** Shape type */
    shape: 'rect' | 'circle' | 'line';
    /** Fill color (CSS color or 'none') */
    fill?: string;
    /** Fill opacity 0–1 (applies to solid and gradient fills). */
    fillOpacity?: number;
    /** Gradient fill; overrides `fill` when set. */
    gradient?: LinearGradient;
    /** Repeating pattern fill; overrides `fill`/`gradient` when set. */
    pattern?: ShapePattern;
    /** Procedural filter (film grain). */
    filter?: ShapeFilter;
    /** Stroke color */
    stroke?: string;
    /** Stroke width in pixels */
    strokeWidth?: number;
    /** Border line style (solid/dashed/dotted). Default solid. */
    borderStyle?: BorderStyle;
    /** Corner radius for rect */
    borderRadius?: number;
    /**
     * Frosted glass: blur what lies behind a rect by this radius in px (CSS
     * `backdrop-filter`), under its fill. Use a translucent fill for the tint.
     */
    backdropBlur?: number;
    /**
     * Frosted glass: scale the contrast of what lies behind a rect toward mid-grey (CSS
     * `backdrop-filter: contrast()`), with `backdropBlur`. Below 1 it pulls bright snow
     * or sky down (and deep shadow up) while mid-tones barely move, so light text stays
     * legible on glass over any photo without darkening the glass overall.
     */
    backdropContrast?: number;
  };
}

/**
 * End-of-line marker style for a path/connector endpoint.
 * `arrow` is a filled triangle (the classic arrowhead); `open` is a stroked
 * V; `diamond`/`circle`/`square` are filled glyphs; `none` draws nothing.
 */
export type MarkerStyle = 'none' | 'arrow' | 'open' | 'diamond' | 'circle' | 'square';

/**
 * Path layer - renders an SVG `<path>` for arbitrary curves, connectors,
 * arrows, or filled regions. Used by the diagram template for edges
 * between nodes, the drawing template for non-rect/circle/line shapes, and
 * available to any template that needs a custom geometry.
 *
 * The `position` field carries the layer's bounding box (so animations
 * and clipping work the same as for other layers), but the actual
 * geometry is encoded in the `d` attribute using absolute SVG path
 * coordinates relative to the block viewport.
 */
export interface PathLayer extends BaseLayer {
  type: 'path';
  content: {
    /** SVG path `d` attribute (e.g. "M 10 10 L 90 90"). Absolute viewBox coords. */
    d: string;
    /**
     * Named shape kind (e.g. `'diamond'`, `'star'`, `'arrow-right'`) for
     * path layers that represent one of Squisq's standard shapes. When
     * set, the renderer re-derives `d` from the layer's `position` box
     * (resolved against the viewport) instead of using the stored `d` —
     * so the shape moves, resizes, and adapts to any aspect ratio like
     * the native rect/circle/line layers do. Plain paths (connectors,
     * freehand) leave this unset and keep their absolute `d`.
     */
    shapeKind?: string;
    /** Stroke color (default: theme text color). */
    stroke?: string;
    /** Stroke width in pixels (default: 2). */
    strokeWidth?: number;
    /** Optional fill color (default: 'none' — pure connectors). */
    fill?: string;
    /** Fill opacity 0–1 (applies to solid and gradient fills). */
    fillOpacity?: number;
    /** Gradient fill; overrides `fill` when set. */
    gradient?: LinearGradient;
    /**
     * Border line style (solid/dashed/dotted). A convenience over
     * `dasharray` for named shapes; when set the renderer derives the
     * dash pattern from it (scaled by stroke width).
     */
    borderStyle?: BorderStyle;
    /** Optional stroke dash pattern (SVG `stroke-dasharray` syntax). */
    dasharray?: string;
    /** Marker at the path start. */
    startMarker?: MarkerStyle;
    /** Marker at the path end. */
    endMarker?: MarkerStyle;
  };
}

/**
 * Map layer - displays a geographic map with optional markers.
 *
 * Maps are rendered as composite tile images from free tile providers.
 * Supported styles use open-source/free tiles requiring attribution.
 */
export interface MapLayer extends BaseLayer {
  type: 'map';
  content: {
    /** Center coordinates for the map */
    center: {
      lat: number;
      lng: number;
    };
    /** Zoom level (0-18, typically 8-14 for doc blocks) */
    zoom: number;
    /** Map tile style */
    style: MapTileStyle;
    /** Optional markers to display on the map */
    markers?: MapMarker[];
    /** Pre-rendered static image path (for video export reliability) */
    staticSrc?: string;
    /** Show attribution text (default: true) */
    showAttribution?: boolean;
  };
}

/**
 * Video layer - displays a short video clip with its own sound, unless the host mutes it.
 *
 * Rendered via an HTML5 <video> element inside <foreignObject>, similar to how
 * ImageLayer uses <img> for Ken Burns effects. clipStart/clipEnd define the window
 * within the source video to play. During Playwright frame capture (seekTo mode),
 * the video is seeked programmatically rather than playing in real time.
 */
export interface VideoLayer extends BaseLayer {
  type: 'video';
  content: {
    /** Path to video file (relative to article media dir) */
    src: string;
    /** Path to poster frame (shown before video loads / during seek) */
    posterSrc?: string;
    /** Alt text for accessibility */
    alt: string;
    /** How to fit video in bounds */
    fit?: 'cover' | 'contain' | 'fill';
    /** Start time within the source video (seconds) */
    clipStart: number;
    /** End time within the source video (seconds) */
    clipEnd: number;
    /** Total source video duration (for validation) */
    sourceDuration?: number;
    /**
     * Source ranges skipped as the clip plays (the clip's `cuts` recipe),
     * inside `clipStart`…`clipEnd`. With cuts, `clipEnd` is far enough into
     * the source to fill the block once they are skipped.
     */
    cuts?: MediaCut[];
    /**
     * The rest of the clip's edit recipe — `fx`, `gain`, `fadeIn`,
     * `fadeOut`, `crop` — for the renderer to apply. A video laid out in a
     * slide is not a scheduled clip, so the layer carries its own recipe.
     */
    edits?: MediaEdits;
    /**
     * Seconds into the owning block before this video begins playing
     * (the block-relative `startAt`). Default 0 — plays from block start.
     */
    startAt?: number;
    /**
     * When true, the video keeps playing past the block's end (the
     * playback scheduler re-homes it to the player level). Default false.
     */
    spillover?: boolean;
    /** Play the picture without its sound (a clip behind a quote). Default false. */
    muted?: boolean;
    /** Video credit / artist name */
    credit?: string;
    /** License identifier (e.g., 'CC BY-SA 4.0') */
    license?: string;
  };
}

/**
 * Hosted video layer — the YouTube / Vimeo / Loom / Wistia
 * player for a paragraph that is only a link to the video's page.
 *
 * Carries the page URL, never a player URL: renderers re-derive the iframe
 * `src` with `parseVideoEmbedUrl` (`@bendyline/squisq/markdown`), so an
 * authored layer cannot smuggle in an arbitrary frame, and a URL that is not a
 * supported video renders nothing. The player keeps the video's aspect ratio
 * (16:9, or 9:16 for Shorts), letterboxed within the layer's bounds.
 *
 * Unlike {@link VideoLayer} this is not a clip on the document timeline: it
 * does not follow play/pause, is never sought by frame capture, and adds no
 * audio to exports. Live players appear only where a viewer can use them (the
 * player's current slide); thumbnails, exports and frame capture draw a
 * poster instead.
 */
export interface VideoEmbedLayer extends BaseLayer {
  type: 'videoEmbed';
  content: {
    /** The video's page URL — any form `parseVideoEmbedUrl` recognizes. */
    url: string;
    /** Names the player for assistive tech and labels the poster. */
    title?: string;
  };
}

/**
 * Table layer - renders a data table with themed styling.
 * Uses foreignObject inside SVG for HTML-based table layout.
 */
export interface TableLayer extends BaseLayer {
  type: 'table';
  content: {
    /** Header cell values */
    headers: string[];
    /** Data rows (array of cell value arrays) */
    rows: string[][];
    /** Maximum body rows intended to be visible before the table scrolls. */
    maxVisibleRows?: number;
    /** Per-column alignment */
    align?: (('left' | 'right' | 'center') | null)[];
    /**
     * Fit the layer's width: cells wrap and keep their own line breaks
     * instead of running on one line and scrolling sideways.
     */
    wrap?: boolean;
    /** Visual styling */
    style: TableLayerStyle;
  };
}

/**
 * Styling options for a TableLayer.
 */
export interface TableLayerStyle {
  /** Header row background color */
  headerBackground: string;
  /** Header row text color */
  headerColor: string;
  /** Body cell background color */
  cellBackground: string;
  /** Body cell text color */
  cellColor: string;
  /** Border/divider color */
  borderColor: string;
  /** Font size in pixels */
  fontSize: number;
  /** Font family */
  fontFamily?: string;
  /** Header font family (falls back to fontFamily) */
  headerFontFamily?: string;
  /** Corner radius for the table container */
  borderRadius?: number;
}

/**
 * One node in a `TreeLayer` — a JSON-serializable hierarchy item (mirrors
 * the treeview codec's `TreeItem`). Rendered as an indented filesystem-style
 * row with a folder/file icon and connector rails.
 */
export interface TreeLayerItem {
  id: string;
  label: string;
  /** True renders a folder (container) icon; else a file (leaf) icon. */
  isDir?: boolean;
  /** Trailing comment shown muted after the label. */
  comment?: string;
  children: TreeLayerItem[];
}

/**
 * A hierarchical treeview rendered as interactive HTML inside a
 * `<foreignObject>` (like `TableLayer`): folder/file icons, connector
 * rails, and collapse chevrons. Interactive (collapse/expand) in the live
 * React player; captured fully-expanded and static in frame/PDF export.
 */
export interface TreeLayer extends BaseLayer {
  type: 'tree';
  content: {
    items: TreeLayerItem[];
    style: TreeLayerStyle;
  };
}

/** Styling options for a TreeLayer. */
export interface TreeLayerStyle {
  /** Leaf (file) row text color. */
  rowColor: string;
  /** Container (folder) row text color. */
  dirColor: string;
  /** Connector rail / branch color. */
  connectorColor: string;
  /** Icon color. */
  iconColor: string;
  /** Muted comment color. */
  commentColor: string;
  /** Font size in pixels. */
  fontSize: number;
  /** Row label font family. */
  fontFamily?: string;
  /** Monospace font for the connector rails. */
  monoFontFamily?: string;
  /** Indent step per depth level, in pixels. */
  indentPx: number;
  /** FontAwesome icon token for containers (default `folder`). */
  folderIcon?: string;
  /** FontAwesome icon token for leaves (default `file`). */
  fileIcon?: string;
}

/**
 * Mermaid diagram layer — renders an authored `mermaid` code fence through
 * the official Mermaid runtime while keeping the fence source authoritative.
 * Like video/table/tree layers, the browser renderer hosts the diagram in an
 * SVG `<foreignObject>` so it participates in slide layout and frame capture.
 */
export interface MermaidLayer extends BaseLayer {
  type: 'mermaid';
  content: {
    /** Complete Mermaid source, excluding the Markdown fence delimiters. */
    source: string;
    /** Theme-derived panel color behind the generated SVG. */
    background?: string;
    /** Theme-derived foreground used by loading/error states. */
    foreground?: string;
    /** Inner panel padding in pixels. */
    padding?: number;
  };
}

/**
 * SVG island layer — an authored ```svg code fence drawn as a picture.
 *
 * The layer carries the fence's RAW source, never sanitized markup: every
 * renderer re-runs core's `parseSvgIsland` and shows only its output, as an
 * image. A hand-written Doc cannot slip markup past the sanitizer by putting
 * it on a layer (the same rule `VideoEmbedLayer` follows for player URLs).
 */
export interface SvgLayer extends BaseLayer {
  type: 'svg';
  content: {
    /** Complete fence body (`<svg …>…</svg>`), excluding the fence delimiters. */
    source: string;
    /** Text alternative; defaults to the island's own title. */
    alt?: string;
    /** The surrounding text color, which the island's `currentColor` follows. */
    color?: string;
  };
}

/**
 * Available map tile styles from free/open-source providers.
 */
export type MapTileStyle =
  | 'terrain' // OpenTopoMap - topographic/terrain (default)
  | 'satellite' // ESRI World Imagery
  | 'road' // OpenStreetMap standard
  | 'toner' // Stadia Toner (high contrast B&W)
  | 'watercolor'; // Stadia Watercolor (artistic)

/**
 * A marker to display on the map.
 */
export interface MapMarker {
  /** Marker latitude */
  lat: number;
  /** Marker longitude */
  lng: number;
  /** Optional label text */
  label?: string;
  /** Marker color (CSS color, default: #ef4444) */
  color?: string;
  /** Marker icon type */
  icon?: 'pin' | 'circle' | 'star';
}

// ============================================
// Position & Styling
// ============================================

/**
 * Position and dimensions for a layer.
 * Values can be pixels (number) or percentages (string like "50%").
 */
export interface Position {
  /** X position (pixels or percentage) */
  x: number | string;
  /** Y position (pixels or percentage) */
  y: number | string;
  /** Width (pixels or percentage) */
  width?: number | string;
  /** Height (pixels or percentage) */
  height?: number | string;
  /** Anchor point for positioning */
  anchor?: 'center' | 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
}

/**
 * Text styling options.
 */
export interface TextStyle {
  /** Font size in pixels */
  fontSize: number;
  /** Font family (defaults to system sans-serif) */
  fontFamily?: string;
  /** Font weight */
  fontWeight?: 'normal' | 'bold';
  /** Font style. Also the inherited baseline for rich `content.html`. */
  fontStyle?: 'normal' | 'italic';
  /** Text color (CSS color) */
  color: string;
  /** Horizontal text alignment within the layer's position box. */
  textAlign?: 'left' | 'center' | 'right';
  /**
   * Vertical alignment of the text within the layer's position box.
   * Requires a `position.height` to have an effect. When omitted, the
   * vertical baseline is derived from `position.anchor` (legacy behavior).
   */
  verticalAlign?: 'top' | 'middle' | 'bottom';
  /**
   * Shift the drawn text down by this many em of its rendered size (negative
   * shifts it up), without moving the layer's box. For optical centering:
   * vertically centred text aligns its lowercase middle on the anchor, so
   * capitals in a mixed-case line sit visibly high; ~0.07 balances them.
   */
  baselineShift?: number;
  /** Line height multiplier */
  lineHeight?: number;
  /**
   * Keep this size: the text is never grown or shrunk to fit the slide's
   * text. Set on text drawn inside a block embedded in a slide (a chart's
   * labels), which is sized for its own box.
   */
  keepSize?: boolean;
  /**
   * Hold this size while the slide's other text grows to fill its boxes —
   * unlike `keepSize`, the text still counts: the rest grows only as far as
   * it can without running into this. Set on a content slide's headline, so
   * headings match from slide to slide however much body each slide has.
   */
  holdSize?: boolean;
  /** Add drop shadow for readability over images */
  shadow?: boolean;
  /** Background color for text box */
  background?: string;
  /** Background opacity 0–1 (applies to solid and gradient backgrounds). */
  backgroundOpacity?: number;
  /** Gradient background; overrides `background` when set. */
  backgroundGradient?: LinearGradient;
  /** Border (stroke) color for the text box. */
  borderColor?: string;
  /** Border width in pixels. A border renders when > 0 and a color is set. */
  borderWidth?: number;
  /** Border line style (solid/dashed/dotted). Default solid. */
  borderStyle?: BorderStyle;
  /** Padding around text (pixels) */
  padding?: number;
  /** Maximum number of lines before truncation (adds "..." to last line) */
  maxLines?: number;
  /**
   * Fit the rendered text to the layer's box: the renderer measures the
   * real glyphs and scales the text down (never up) to stay inside the box,
   * and — when vertically centered — centers the whole wrapped block on the
   * anchor instead of hanging extra lines below it. For display type sized
   * from estimates (e.g. the bigText template), where the actual font can
   * run wider than any pure width model.
   */
  shrinkToFit?: boolean;
}

// ============================================
// Animation & Transitions
// ============================================

/**
 * Animation to apply to a layer.
 */
export interface Animation {
  /** Animation type */
  type: AnimationType;
  /** Duration in seconds (defaults to layer's block duration) */
  duration?: number;
  /** Delay before animation starts (seconds) */
  delay?: number;
  /** CSS easing function */
  easing?: string;
  /** For Ken Burns: zoom direction */
  direction?: 'in' | 'out';
  /** For pan animations: pan direction */
  panDirection?: 'left' | 'right' | 'up' | 'down';
  /**
   * For `grow`: the edge (or centre) the layer scales out from — a bar grows
   * from its `left`, a column from its `bottom`, a node from its `center`.
   * For `slideIn` / `reveal`: the edge the layer enters from or is uncovered
   * from. Defaults to `center` for grow and `left` otherwise.
   */
  origin?: MotionOrigin;
  /** For `reveal`: a directional wipe (default) or an iris opening from the centre. */
  shape?: 'wipe' | 'iris';
  /** For `wordReveal`: seconds between successive words (default 0.08). */
  stagger?: number;
  /**
   * For `wordReveal`: explicit per-word start offsets (seconds from block
   * start), e.g. aligned to narration. Overrides `stagger`; words past the
   * end of the list continue at the last interval.
   */
  wordTimes?: number[];
  /**
   * For `countUp`: the number to count and how to print it. When omitted the
   * renderer parses the layer's text (`"73%"` → count to 73 with a `%` suffix).
   */
  count?: CountUpSpec;
  /** For `tween`: the state the layer starts in. Unset fields keep the rest state. */
  fromState?: MotionState;
  /** For `tween`: the state the layer ends in (default: rest). */
  toState?: MotionState;
}

/** Edge or centre a motion originates from. */
export type MotionOrigin = 'center' | 'left' | 'right' | 'top' | 'bottom';

/** A transform/opacity state for `tween` animations. */
export interface MotionState {
  /** Uniform scale (1 = rest). */
  scale?: number;
  /** Horizontal offset in pixels. */
  x?: number;
  /** Vertical offset in pixels. */
  y?: number;
  /** Opacity 0–1. */
  opacity?: number;
  /** Rotation in degrees. */
  rotate?: number;
}

/** How a `countUp` layer counts and formats its number. */
export interface CountUpSpec {
  /** Starting value (default 0). */
  from?: number;
  /** Final value. */
  to: number;
  /** Decimal places to print (default 0). */
  decimals?: number;
  /** Print thousands separators (default false). */
  grouping?: boolean;
  /** Text before the number, e.g. `$`. */
  prefix?: string;
  /** Text after the number, e.g. `%` or ` km`. */
  suffix?: string;
}

/**
 * Available animation types. Each is a CSS keyframe animation the offline
 * renderer can seek, except `countUp`, which the text layer derives from the
 * block clock.
 */
export type AnimationType =
  | 'none'
  | 'fadeIn'
  | 'fadeOut'
  | 'slowZoom' // Slow zoom with optional pan
  | 'zoomIn'
  | 'zoomOut'
  | 'panLeft'
  | 'panRight'
  | 'typewriter' // Text appears letter by letter
  | 'fadeInUp' // Fade in while rising into place
  | 'slideIn' // Enter from an edge (`origin`)
  | 'wordReveal' // Text appears word by word (`stagger` / `wordTimes`)
  | 'countUp' // Number counts from `count.from` to `count.to`
  | 'drawOn' // Path stroke draws itself from start to end
  | 'grow' // Scale out from `origin` (bars, nodes, pie wedges)
  | 'reveal' // Uncover with a wipe or iris (`shape`, `origin`)
  | 'drift' // Slow, looping ambient float for overlays
  | 'tween'; // Interpolate `fromState` → `toState`

// ============================================
// Audio Configuration
// ============================================

/**
 * Audio track configuration.
 * Articles have multiple MP3 segments (intro + sections).
 */
export interface AudioTrack {
  /** Audio segments in playback order */
  segments: AudioSegment[];
}

// ============================================
// Captions
// ============================================

/**
 * A single word with precise timing, used for word-level highlighting
 * in social-style captions. Populated from TTS timing data when available.
 */
export interface CaptionWord {
  /** The word text */
  text: string;
  /** Start time in seconds (relative to doc start) */
  startTime: number;
  /** End time in seconds */
  endTime: number;
  /**
   * The narration text starts a new paragraph after this word, with no punctuation to
   * show it (a spoken title or heading): captions break here as at a sentence end.
   */
  paragraphEnd?: boolean;
}

/**
 * A single caption phrase to display during playback.
 */
export interface CaptionPhrase {
  /** The text to display */
  text: string;
  /** Start time in seconds (relative to doc start) */
  startTime: number;
  /** End time in seconds */
  endTime: number;
  /** Which audio segment this caption belongs to (0-indexed) */
  audioSegment: number;
  /**
   * Optional per-word timing from TTS timing data.
   * When present, enables precise word-level highlighting in social
   * caption style. When absent, word timing is interpolated evenly
   * across the phrase duration.
   */
  words?: CaptionWord[];
}

/**
 * Caption track for a doc.
 */
export interface CaptionTrack {
  /** Caption phrases in chronological order */
  phrases: CaptionPhrase[];
  /** When the captions were generated. Optional so that conversion stays
   *  deterministic — `markdownToDoc()` only sets it when the caller
   *  supplies a timestamp via `captionsGeneratedAt`. */
  generatedAt?: string;
  /** Algorithm version for regeneration detection */
  version: number;
  /**
   * Size of the burned-in social captions against the default (1): a track
   * for a feed video watched on a phone may ask for larger words, e.g. 1.3.
   * Clamped to 0.5–2 ({@link captionTrackScale}); the standard caption style
   * ignores it. Larger words wrap sooner, so chunks carry fewer of them.
   */
  scale?: number;
}

/** Limits of {@link CaptionTrack.scale}. */
export const CAPTION_SCALE_MIN = 0.5;
export const CAPTION_SCALE_MAX = 2;

/** A caption track's social-caption scale: 1 unless the track asks for another, kept within the limits. */
export function captionTrackScale(captions: Pick<CaptionTrack, 'scale'> | undefined): number {
  const scale = captions?.scale;
  if (typeof scale !== 'number' || !Number.isFinite(scale) || scale <= 0) return 1;
  return Math.min(CAPTION_SCALE_MAX, Math.max(CAPTION_SCALE_MIN, scale));
}

/**
 * A single audio segment (one MP3 file).
 */
export interface AudioSegment {
  /** Path to MP3 file (relative to article media dir) */
  src: string;
  /** Segment name (e.g., "intro", "history") */
  name: string;
  /** Duration in seconds */
  duration: number;
  /** Start time in overall timeline (calculated) */
  startTime: number;
}

// ============================================
// Audio Timing Data (from TTS)
// ============================================

/**
 * A single word-level timing bookmark from TTS synthesis.
 * Used for precise audio-to-content mapping and word-level caption sync.
 */
export interface AudioBookmark {
  /** Unique identifier (e.g., "word-0", "word-1") */
  id: string;
  /** Timestamp in seconds from audio start */
  time: number;
  /** Character offset in the source text */
  charOffset: number;
  /** The word text at this position */
  textFragment?: string;
}

/**
 * A presentation slide the presenter put on screen while recording, keyed by
 * where its passage begins in the narration script. Unlike a bookmark it marks
 * a click, not a spoken word.
 */
export interface PresentationSlideMark {
  /** Character offset in the narration script where the slide's passage begins. */
  charOffset: number;
  /** Seconds: take-relative in a timing sidecar, document time once applied. */
  time: number;
}

/**
 * Timing data for an audio segment, typically from a `.timing.json` file
 * generated alongside TTS audio. Contains the source text and per-word
 * timing bookmarks for precise content matching and caption sync.
 */
export interface AudioTimingData {
  /** The normalized plain text that was synthesized */
  sourceText: string;
  /** Word-level timing bookmarks */
  bookmarks: AudioBookmark[];
  /** Total audio duration in seconds */
  duration: number;
}

// ============================================
// Helper Functions
// ============================================

/**
 * Calculate total duration from audio segments.
 */
export function calculateDuration(audio: AudioTrack): number {
  return audio.segments.reduce((sum, seg) => sum + seg.duration, 0);
}

/**
 * Find which audio segment is playing at a given time.
 */
export function getSegmentAtTime(audio: AudioTrack, time: number): number {
  let elapsed = 0;
  for (let i = 0; i < audio.segments.length; i++) {
    elapsed += audio.segments[i].duration;
    if (time < elapsed) return i;
  }
  return audio.segments.length - 1;
}

/**
 * Seconds of tolerance before a block's start that still count as inside it.
 * Media elements report `currentTime` at microsecond precision, so seeking to
 * a computed start like 7.4015734 reads back as 7.401573 — a hair early, which
 * would otherwise show the previous block after a seek-to-block.
 */
const BLOCK_START_TOLERANCE = 0.001;

/**
 * Find which block should be visible at a given time. In a gap and after the
 * end, the block that began last stays on screen.
 */
export function getBlockAtTime(blocks: Block[], time: number): Block | null {
  for (let i = blocks.length - 1; i >= 0; i--) {
    const block = blocks[i];
    if (
      time + BLOCK_START_TOLERANCE >= block.startTime &&
      time < block.startTime + block.duration
    ) {
      return block;
    }
  }
  let latest: Block | null = null;
  for (const block of blocks) {
    if (block.startTime <= time && (!latest || block.startTime >= latest.startTime)) latest = block;
  }
  return latest ?? blocks[0] ?? null;
}

/**
 * Find the caption phrase that should be displayed at a given time.
 */
export function getCaptionAtTime(
  captions: CaptionTrack | undefined,
  time: number,
): CaptionPhrase | null {
  if (!captions || !captions.phrases.length) return null;

  for (const phrase of captions.phrases) {
    if (time >= phrase.startTime && time < phrase.endTime) {
      return phrase;
    }
  }
  return null;
}
