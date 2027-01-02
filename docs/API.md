# Squisq API Reference

> Reference for the published packages and their subpath exports. Types
> and signatures below are transcribed from source; when in doubt, the `.d.ts`
> files under each package's `dist/` are the ground truth.

---

## Table of Contents

- [`@bendyline/squisq` (Core)](#bendylinesquisq-core)
  - [Schemas](#subpath-schemas)
  - [Doc / Story](#subpath-doc)
  - [Spatial](#subpath-spatial)
  - [Storage](#subpath-storage)
  - [Markdown](#subpath-markdown)
  - [Timing](#subpath-timing)
  - [Random](#subpath-random)
  - [Generate](#subpath-generate)
  - [Transform](#subpath-transform)
  - [Versions](#subpath-versions)
  - [JSON Form](#subpath-jsonform)
  - [Image Edit](#subpath-imageedit)
  - [Media Edit](#subpath-media-edit)
  - [Icons](#subpath-icons)
  - [Recommend](#subpath-recommend)
  - [Narration](#subpath-narration)
  - [Proof](#subpath-proof)
  - [Table](#subpath-table)
- [`@bendyline/squisq-react`](#bendylinesquisq-react)
- [`@bendyline/squisq-grid-react`](#bendylinesquisq-grid-react)
- [`@bendyline/squisq-graph`](#bendylinesquisq-graph)
- [`@bendyline/squisq-calc`](#bendylinesquisq-calc)
- [`@bendyline/squisq-formats`](#bendylinesquisq-formats)
- [`@bendyline/squisq-editor-react`](#bendylinesquisq-editor-react)
- [`@bendyline/squisq-video`](#bendylinesquisq-video)
- [`@bendyline/squisq-video-react`](#bendylinesquisq-video-react)
- [`@bendyline/squisq-cli`](#bendylinesquisq-cli)

---

## `@bendyline/squisq` (Core)

Headless utilities — schemas, templates, spatial math, markdown, storage,
timing, transforms, version history, JSON forms, image-edit, icons, and content
recommendation. Zero framework dependencies; runs in the browser and Node.

The root entry (`@bendyline/squisq`) re-exports the subpath barrels below,
except `mediaEdit`, `table`, `review` and `study`: import those from their own
entry. The symbols of `icon-marker` also come through `./icons`.

### Subpath: Schemas

**Import:** `@bendyline/squisq/schemas`

#### Doc & Block

````ts
/** A complete visual doc for an article. */
interface Doc {
  articleId: string;
  duration: number; // total seconds (sum of audio segments)
  blocks: Block[];
  audio: AudioTrack;
  captions?: CaptionTrack;
  startBlock?: StartBlockConfig; // resting/cover block shown before playback
  persistentLayers?: PersistentLayerConfig;
  themeId?: string; // resolved at render time via resolveTheme()
  motion?: MotionSpec; // motion profile (see Motion profiles); from frontmatter `squisq-motion`
  meta?: { generatedAt?: string; generatedBy?: string; version?: number };
  frontmatter?: Record<string, unknown>; // YAML frontmatter from source markdown
  customTemplates?: CustomTemplateDefinition[]; // from `squisq-custom-templates`
  customThemes?: Theme[]; // from `squisq-custom-themes`
  diagnostics?: DocDiagnostic[]; // structural problems found while building
  documentMedia?: MediaClip[]; // document-spanning timed media (anchor=document)
}

type DocBlock = Block | TemplateBlock; // use isTemplateBlock() to narrow

interface Block {
  id: string;
  startTime: number; // seconds from start
  duration: number; // seconds visible
  audioSegment: number; // 0-indexed
  layers?: Layer[]; // template-derived blocks omit this and compute on demand
  transition?: Transition;
  template?: string; // template that generated this block
  autoTemplate?: boolean; // true when template was content-auto-picked
  title?: string;
  // markdown-driven hierarchy
  children?: Block[];
  contents?: MarkdownBlockNode[];
  sourceHeading?: MarkdownHeading;
  templateOverrides?: Record<string, string>; // from `{[tpl key=value]}`
  templateData?: Record<string, unknown>; // from a ```json data / ```yaml data fence
  // block-level metadata from Pandoc `{#id .class key=value}`
  x?: number;
  y?: number;
  connectsTo?: BlockConnection[];
  classes?: string[];
  metadata?: Record<string, string>;
  media?: MediaClip[]; // body-level `{[audio…]}` / `{[video…]}` clips
}

interface BlockConnection {
  target: string; // another block's id
  type?: string; // e.g. "flow", "requires"
}

interface DocDiagnostic {
  severity: 'error' | 'warning' | 'info';
  code: string; // e.g. 'unknown-template', 'duplicate-id'
  message: string;
  blockId?: string;
  line?: number; // 1-based line in markdown source
}

interface StartBlockConfig {
  title: string;
  subtitle?: string;
  heroSrc?: string;
  heroAlt?: string;
  ambientMotion?: 'zoomIn' | 'zoomOut' | 'panLeft' | 'panRight';
  heroCredit?: string;
  heroLicense?: string;
  // 'scrim' (default): theme-tinted gradient, title low and wide.
  // 'frosted': clear photo, title on a frosted-glass plate resting near the bottom that
  // grows upward for longer titles, inside the frame's centre square (survives a square crop).
  coverStyle?: 'scrim' | 'frosted';
}
````

#### Layer Types

Layers carry their visual data in a nested `content` object (not flat fields).
`type` discriminates the union:

```ts
type Layer =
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
  id: string;
  position: Position;
  animation?: Animation;
}

interface ImageLayer extends BaseLayer {
  type: 'image';
  content: {
    src: string;
    alt: string;
    fit?: 'cover' | 'contain' | 'fill';
    credit?: string;
    license?: string;
    treatment?: ImageTreatment; // theme-derived photographic grade
    blur?: number; // gaussian blur radius (px)
    // Where the subject is, as fractions of the photo (0–1). A cover crop keeps
    // that point in view and Ken Burns zooms about it. Without it, a cover photo
    // is framed from its measured shape (resolveImageFraming in
    // @bendyline/squisq/doc): a slide's main picture that a crop would cut to
    // less than 60% of its height (a standing portrait in 16:9) is shown whole
    // over a blurred copy of itself; a moderately tall one is cropped toward its
    // top. Offline render mode measures every photo before publishing its
    // render API, so first frames are framed like the rest.
    focus?: { x: number; y: number };
  };
}

interface TextLayer extends BaseLayer {
  type: 'text';
  content: {
    text: string; // plain-text source of truth (PDF/markdown export, a11y, SVG fallback)
    html?: string; // optional sanitized inline HTML; rendered via <foreignObject>
    // Optional paragraph structure for native-text exporters (PPTX): list items
    // with their level/number and marker-free text. `text` is its plain
    // projection (`• item`, `2. item`, nested items indented two spaces).
    paragraphs?: Array<{
      text: string;
      list?: { ordered: boolean; level: number; number?: number };
      spaceBefore?: number; // px
    }>;
    // Layers sharing a flow id are one text flow split for layout (a list's
    // marker column + body column). PPTX merges them into one text box with
    // native bullets and drops the `marker` layers; renderers ignore it.
    flow?: { id: string; role?: 'marker' };
    style: TextStyle;
  };
}

interface ShapeLayer extends BaseLayer {
  type: 'shape';
  content: {
    shape: 'rect' | 'circle' | 'line';
    fill?: string;
    fillOpacity?: number;
    gradient?: LinearGradient;
    pattern?: ShapePattern; // dots | grid | diagonal
    filter?: ShapeFilter; // 'noise' film grain
    stroke?: string;
    strokeWidth?: number;
    borderStyle?: BorderStyle; // 'solid' | 'dashed' | 'dotted'
    borderRadius?: number;
    backdropBlur?: number; // rect only: frosted glass, blurs what lies behind (px); use a translucent fill
    backdropContrast?: number; // rect only: eases (<1) the contrast of what shows through the glass
  };
}

interface PathLayer extends BaseLayer {
  type: 'path';
  content: {
    d: string; // SVG path `d` (absolute viewBox coords)
    shapeKind?: string; // named shape (e.g. 'diamond', 'star') re-derived from position box
    stroke?: string;
    strokeWidth?: number;
    fill?: string;
    fillOpacity?: number;
    gradient?: LinearGradient;
    borderStyle?: BorderStyle;
    dasharray?: string;
    startMarker?: MarkerStyle;
    endMarker?: MarkerStyle;
  };
}

interface MapLayer extends BaseLayer {
  type: 'map';
  content: {
    center: { lat: number; lng: number };
    zoom: number; // 0–18
    style: MapTileStyle; // 'terrain' | 'satellite' | 'road' | 'toner' | 'watercolor'
    markers?: MapMarker[];
    staticSrc?: string; // pre-rendered still (for reliable video export)
    showAttribution?: boolean; // default true
  };
}

interface VideoLayer extends BaseLayer {
  type: 'video'; // plays its own sound unless the host mutes it
  content: {
    src: string;
    posterSrc?: string;
    alt: string;
    fit?: 'cover' | 'contain' | 'fill';
    clipStart: number;
    clipEnd: number;
    sourceDuration?: number;
    startAt?: number; // block-relative start (seconds)
    spillover?: boolean; // keep playing past the block's end
    muted?: boolean; // picture only, no sound
    credit?: string;
    license?: string;
  };
}

interface TableLayer extends BaseLayer {
  type: 'table';
  content: {
    headers: string[];
    rows: string[][];
    align?: (('left' | 'right' | 'center') | null)[];
    style: TableLayerStyle;
  };
}

interface Position {
  x: number | string; // pixels or percentage string ("50%")
  y: number | string;
  width?: number | string;
  height?: number | string;
  anchor?: 'center' | 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
}

interface TextStyle {
  fontSize: number;
  fontFamily?: string;
  fontWeight?: 'normal' | 'bold';
  fontStyle?: 'normal' | 'italic';
  color: string;
  textAlign?: 'left' | 'center' | 'right';
  verticalAlign?: 'top' | 'middle' | 'bottom';
  baselineShift?: number; // em: drops the drawn text (optical centering), box unchanged
  lineHeight?: number;
  shadow?: boolean;
  background?: string;
  backgroundOpacity?: number;
  backgroundGradient?: LinearGradient;
  borderColor?: string;
  borderWidth?: number;
  borderStyle?: BorderStyle;
  padding?: number;
  maxLines?: number;
}

interface Animation {
  type: AnimationType;
  duration?: number; // seconds (defaults to block duration)
  delay?: number; // seconds
  easing?: string;
  direction?: 'in' | 'out'; // Ken Burns zoom
  panDirection?: 'left' | 'right' | 'up' | 'down';
}

type AnimationType =
  | 'none'
  | 'fadeIn'
  | 'fadeOut'
  | 'slowZoom'
  | 'zoomIn'
  | 'zoomOut'
  | 'panLeft'
  | 'panRight'
  | 'typewriter'
  // Motion-profile vocabulary (all CSS keyframes, seekable by the offline renderer)
  | 'fadeInUp' // fade in while rising into place
  | 'slideIn' // enter from an edge (`origin`)
  | 'wordReveal' // words appear one by one (`stagger` / `wordTimes`)
  | 'countUp' // number counts from `count.from` to `count.to` on the block clock
  | 'drawOn' // path stroke draws itself start → end
  | 'grow' // scale out from `origin` (bars from an edge, nodes from the centre)
  | 'reveal' // uncover with a wipe or iris (`shape`, `origin`)
  | 'drift' // slow looping float for overlays
  | 'tween'; // interpolate `fromState` → `toState`

// Extra Animation fields used by the motion vocabulary:
//   origin?: 'center' | 'left' | 'right' | 'top' | 'bottom'   (grow / slideIn / reveal)
//   shape?: 'wipe' | 'iris'                                   (reveal)
//   stagger?: number; wordTimes?: number[]                    (wordReveal)
//   count?: { from?, to, decimals?, grouping?, prefix?, suffix? }  (countUp; parsed from the text when omitted)
//   fromState?/toState?: { scale?, x?, y?, opacity?, rotate? } (tween)
```

##### Motion profiles (`schemas/Motion.ts`)

A **motion profile** is the single knob that decides how much a document moves. Templates call `motionEntrance(context, fallback)` / `getMotionProfile(context)`, which read the resolved profile off `TemplateContext.motion`. A new template should read the profile's fields, not its name: a name says nothing about overrides.

```ts
type MotionProfileName = 'calm' | 'documentary' | 'vibrant';

interface MotionProfile {
  name: MotionProfileName;
  textEntrance: {
    type: 'fadeIn' | 'fadeInUp' | 'zoomIn' | 'grow';
    duration: number;
    easing?: string;
    delayScale: number;
  };
  chartGrowth: boolean; // bars/columns grow, lines draw on, pies sweep out
  chartGrowthDuration: number;
  countUp: boolean; // statHighlight / comparisonBar numbers count up
  countUpDuration: number;
  diagramBuild: boolean; // diagram nodes pop in, edges + timeline stems draw on
  photoGridStagger: number; // seconds between tiles revealing; 0 = plain fade
  coverWordReveal: boolean; // off by default: covers double as posters
}

// A name, a named profile with overrides, or a resolved profile.
type MotionSpec =
  MotionProfileName | (Partial<MotionProfile> & { profile?: MotionProfileName }) | MotionProfile;

const MOTION_PROFILES: Record<MotionProfileName, MotionProfile>;
function resolveMotionProfile(
  spec?: MotionSpec | null,
  fallback?: MotionProfileName,
): MotionProfile;
function resolveMotionForDoc(doc, theme?, explicit?): MotionProfile; // explicit → Doc.motion → frontmatter `squisq-motion` → theme.renderStyle.motionProfile → 'calm'
function readFrontmatterMotion(frontmatter?): MotionSpec | undefined;
function isMotionProfileName(value: unknown): value is MotionProfileName;
const FRONTMATTER_MOTION_KEY = 'squisq-motion';
```

`calm` reproduces the output squisq produced before motion profiles existed, byte for byte. Built-in themes declare a profile in `renderStyle.motionProfile` (`warm-earth`, `documentary`, `cinematic` → `documentary`; `bold`, `tech-dark` → `vibrant`; the rest → `calm`). Select one per document with the frontmatter key `squisq-motion: vibrant` (or `Doc.motion`), per player with the `motion` prop / `mount({ motion })`, and per export with `renderDocToMp4({ motion })` / `squisq video --motion`.

```ts
interface LinearGradient {
  from: string;
  to: string;
  angle?: number;
}
type BorderStyle = 'solid' | 'dashed' | 'dotted';
type MarkerStyle = 'none' | 'arrow' | 'open' | 'diamond' | 'circle' | 'square';

interface ImageTreatment {
  type: 'none' | 'mono' | 'duotone' | 'warm' | 'cool';
  strength?: number; // 0..1, default 0.6
  color?: string; // duotone tint
}
```

Readers still interpret the historical serialized `content.arrow` field, but
it is no longer part of `PathLayer`; new code uses `startMarker` / `endMarker`.

#### Audio & Captions

```ts
interface AudioTrack {
  segments: AudioSegment[];
}
interface AudioSegment {
  src: string;
  name: string;
  duration: number;
  startTime: number;
}
interface CaptionTrack {
  phrases: CaptionPhrase[];
  generatedAt?: string;
  version: number;
}
interface CaptionPhrase {
  text: string;
  startTime: number;
  endTime: number;
  audioSegment: number;
  words?: CaptionWord[];
}
interface CaptionWord {
  text: string;
  startTime: number;
  endTime: number;
}
```

#### Template Types

Template blocks are a **flat** discriminated union — each input interface
extends `BaseTemplateBlock` and carries a `template` discriminant plus its own
fields. There is no nested `input` object.

```ts
// One member per template in the table below.
type TemplateBlock = TitleBlockInput | SectionHeaderInput | BigTextInput /* | … */;

// Fields common to every template block:
interface BaseTemplateBlock {
  id: string;
  duration: number;
  audioSegment: number;
  transition?: Transition;
  useBottomLayer?: boolean; // default true
  useTopLayer?: boolean; // default true
  useHeaderFooter?: boolean; // default true — the document's header/footer band
  sourceStartTime?: number;
  sourceDuration?: number;
  imageTreatment?: 'none' | 'mono' | 'duotone' | 'warm' | 'cool';
}

function isTemplateBlock(block: DocBlock): block is TemplateBlock;

type TemplateFunction = (input: TemplateBlock, context: TemplateContext) => Layer[];

interface TemplateContext {
  viewport: ViewportConfig;
  theme: Theme;
  blockIndex: number;
  totalBlocks: number;
  fontScale: number;
  layout: LayoutHints;
  orientation: ViewportOrientation;
  children?: Block[]; // used by container templates (diagram, drawing, layout)
  block?: Block; // the source block
  motion?: MotionProfile;
}
```

##### Built-in Template Block Inputs

Required fields are shown without `?`. Every template also inherits the
`BaseTemplateBlock` fields above. `colorScheme` is a theme colour-scheme name
(`string`); `ambientMotion` is `'zoomIn' | 'zoomOut' | 'panLeft' | 'panRight'`.

| Template           | Required                                                                               | Optional                                                                                                                                                                                                                    |
| ------------------ | -------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `title`            | `title`                                                                                | `subtitle`, `backgroundColor`                                                                                                                                                                                               |
| `sectionHeader`    | `title`                                                                                | `colorScheme`, `imageSrc`, `imageAlt`, `ambientMotion`                                                                                                                                                                      |
| `bigText`          | `title`                                                                                | `imageSrc`, `imageAlt`, `videoSrc`, `posterSrc`, `clipStart`, `clipEnd`, `sourceDuration`, `videoCredit`, `videoLicense`, `ambientMotion`, `placement` (`center`\|`upper`\|`lower`\|`top`), `backdrop` (`bloom`\|`frosted`) |
| `transcript`       | `speaker`, `text`                                                                      | `variant` (`speech`\|`thought`\|`tool`), `side` (`left`\|`right`), `speakerImage`, `counterpartName`, `counterpartImage`, `toolName`, `resultText`, `meta`, `colorScheme`                                                   |
| `content`          | `title` (the body comes from the block's markdown)                                     | —                                                                                                                                                                                                                           |
| `statHighlight`    | `stat`, `description`                                                                  | `detail`, `colorScheme`, `accentImage`                                                                                                                                                                                      |
| `quote`            | `quote`                                                                                | `attribution`, `accentImage`                                                                                                                                                                                                |
| `factCard`         | `fact`, `explanation`                                                                  | `source`, `accentImage`                                                                                                                                                                                                     |
| `twoColumn`        | `left {label, sublabel?}`, `right {label, sublabel?}`                                  | `header`, `leftColor`, `rightColor`, `mark`                                                                                                                                                                                 |
| `compare`          | `groups[] {title, items[], ordered?}` (two)                                            | `title`, `lead`, `note`, `mark` (`auto`\|`vs`\|`arrow`\|`none`), `colorScheme`                                                                                                                                              |
| `groups`           | `groups[] {title, items[], ordered?}` (two to five)                                    | `title`, `lead`, `note`, `colorScheme`                                                                                                                                                                                      |
| `pairs`            | `pairs[] {left, right}` (two to six)                                                   | `leftLabel`, `rightLabel`, `title`, `lead`, `colorScheme`                                                                                                                                                                   |
| `insight`          | `takeaway`, `evidence` and its own fields (`headers`/`rows`, `items`, `code`, `quote`) | `after`, `chart`, `side`, `title`, `colorScheme`                                                                                                                                                                            |
| `keyPoint`         | `point`                                                                                | `support`, `title`, `colorScheme`                                                                                                                                                                                           |
| `callout`          | `text`                                                                                 | `kind`, `label`, `title`                                                                                                                                                                                                    |
| `dateEvent`        | `date`, `description`                                                                  | `footer`, `mood` (`neutral`\|`somber`\|`celebratory`), `accentImage`                                                                                                                                                        |
| `imageWithCaption` | `imageSrc`, `imageAlt`                                                                 | `caption`, `captionPosition` (`bottom`\|`top`\|`center`), `ambientMotion`, `isTitle`, `subtitle`, `imageCredit`, `imageLicense`                                                                                             |
| `leftFeature`      | `imageSrc`                                                                             | `imageAlt`, `imageWidth`, `imageHeight`, `title`, `body`                                                                                                                                                                    |
| `rightFeature`     | `imageSrc`                                                                             | `imageAlt`, `imageWidth`, `imageHeight`, `title`, `body`                                                                                                                                                                    |
| `topFeature`       | — (body and media come from the block's markdown)                                      | `title`                                                                                                                                                                                                                     |
| `bottomFeature`    | — (body and media come from the block's markdown)                                      | `title`                                                                                                                                                                                                                     |
| `mediaOnly`        | — (media comes from the block's markdown)                                              | `title` (shown only when the block has no media)                                                                                                                                                                            |
| `map`              | `center {lat, lng}`, `zoom`                                                            | `mapStyle`, `title`, `caption`, `markers`, `ambientMotion`, `staticSrc`                                                                                                                                                     |
| `fullBleedQuote`   | `text`                                                                                 | `colorScheme`                                                                                                                                                                                                               |
| `list`             | `items[]`                                                                              | `title`, `colorScheme`, `accentImage`                                                                                                                                                                                       |
| `cards`            | `items[]`                                                                              | `title`, `lead`, `versus`, `colorScheme`                                                                                                                                                                                    |
| `process`          | `items[]`                                                                              | `title`, `lead`, `colorScheme`                                                                                                                                                                                              |
| `cycle`            | `items[]`                                                                              | `title`, `lead`, `colorScheme`                                                                                                                                                                                              |
| `layers`           | `items[]`                                                                              | `title`, `lead`, `colorScheme`                                                                                                                                                                                              |
| `stats`            | `items[]`                                                                              | `title`, `lead`, `colorScheme`                                                                                                                                                                                              |
| `pyramid`          | `items[]`                                                                              | `title`, `lead`, `colorScheme`                                                                                                                                                                                              |
| `funnel`           | `items[]`                                                                              | `title`, `lead`, `colorScheme`                                                                                                                                                                                              |
| `hub`              | `items[]`                                                                              | `title`, `lead`, `center`, `colorScheme`                                                                                                                                                                                    |
| `venn`             | `items[]`                                                                              | `title`, `lead`, `overlap`, `colorScheme`                                                                                                                                                                                   |
| `matrix`           | `items[]`                                                                              | `title`, `lead`, `xAxis`, `yAxis`, `colorScheme`                                                                                                                                                                            |
| `photoGrid`        | `images[] {src, alt, credit?, license?}`                                               | `caption`, `ambientMotion`                                                                                                                                                                                                  |
| `definitionCard`   | `term`, `definition`                                                                   | `origin`, `colorScheme`, `accentImage`                                                                                                                                                                                      |
| `comparisonBar`    | `leftLabel`, `leftValue`, `rightLabel`, `rightValue`                                   | `unit`, `colorScheme`                                                                                                                                                                                                       |
| `pullQuote`        | `text`, `backgroundImage {src, alt, credit?, license?}`                                | `attribution`, `ambientMotion`                                                                                                                                                                                              |
| `videoWithCaption` | `videoSrc`, `videoAlt`                                                                 | `posterSrc`, `clipStart`, `clipEnd`, `sourceDuration`, `caption`, `captionPosition`, `videoCredit`, `videoLicense`                                                                                                          |
| `videoPullQuote`   | `text`, `backgroundVideo {src, posterSrc?, alt, clipStart, clipEnd, …}`                | `attribution`                                                                                                                                                                                                               |
| `dataTable`        | `headers[]`, `rows[][]`                                                                | `title`, `align`, `colorScheme`                                                                                                                                                                                             |
| `barChart`         | — (`headers`/`rows` derive from the block's markdown table)                            | `title`, `labelColumn`, `valueColumns[]`, `stacked`, `showTable`, `showLegend`, `showValues`, `unit`, `colorScheme`                                                                                                         |
| `columnChart`      | — (`headers`/`rows` derive from the block's markdown table)                            | `title`, `labelColumn`, `valueColumns[]`, `stacked`, `showTable`, `showLegend`, `showValues`, `unit`, `colorScheme`                                                                                                         |
| `pieChart`         | — (`headers`/`rows` derive from the block's markdown table)                            | `title`, `labelColumn`, `valueColumns[]`, `showTable`, `showLegend`, `showValues`, `unit`, `colorScheme`                                                                                                                    |
| `donutChart`       | — (`headers`/`rows` derive from the block's markdown table)                            | `title`, `labelColumn`, `valueColumns[]`, `showTable`, `showLegend`, `showValues`, `unit`, `colorScheme`                                                                                                                    |
| `lineChart`        | — (`headers`/`rows` derive from the block's markdown table)                            | `title`, `labelColumn`, `valueColumns[]`, `showTable`, `showLegend`, `showValues`, `unit`, `colorScheme`                                                                                                                    |
| `areaChart`        | — (`headers`/`rows` derive from the block's markdown table)                            | `title`, `labelColumn`, `valueColumns[]`, `showTable`, `showLegend`, `showValues`, `unit`, `colorScheme`                                                                                                                    |
| `scatterChart`     | — (`headers`/`rows` derive from the block's markdown table)                            | `title`, `labelColumn`, `valueColumns[]`, `showTable`, `showLegend`, `showValues`, `unit`, `colorScheme`                                                                                                                    |
| `diagram`          | — (nodes/edges come from child headings)                                               | `title`, `colorScheme`, `nodeShape`, `edgeStyle`, `startStyle`, `endStyle`, `lineStyle`                                                                                                                                     |
| `tree`             | — (`items` derive from an ASCII tree fence)                                            | `items`, `title`, `colorScheme`                                                                                                                                                                                             |
| `timeline`         | — (`tracks` derive from an ASCII timeline fence)                                       | `tracks`, `links`, `title`, `colorScheme`                                                                                                                                                                                   |
| `layout`           | — (`Layer[]` authored via the Scene engine, children-driven)                           | —                                                                                                                                                                                                                           |
| `drawing`          | — (shapes come from child headings)                                                    | `title`, `colorScheme`, `fill`, `stroke`                                                                                                                                                                                    |

`AccentImage = { src, alt, position, ambientMotion?, credit?, license? }` where
`position` is `'left-strip' | 'right-strip' | 'bottom-strip' | 'corner-inset'`.

#### Viewport & Theme

```ts
interface ViewportConfig {
  width: number;
  height: number;
  name: string;
}

const VIEWPORT_PRESETS: {
  landscape: { width: 1920; height: 1080; name: '16:9 Landscape' };
  portrait: { width: 1080; height: 1920; name: '9:16 Portrait' };
  square: { width: 1080; height: 1080; name: '1:1 Square' };
  standard: { width: 1440; height: 1080; name: '4:3 Standard' };
};
type ViewportPreset = keyof typeof VIEWPORT_PRESETS;
type ViewportOrientation = 'landscape' | 'portrait' | 'square';

function getViewport(v: ViewportPreset | ViewportConfig): ViewportConfig;
function getViewportOrientation(v: ViewportConfig): ViewportOrientation;
function getAspectRatioString(v: ViewportConfig): string;
function calculateFontScale(v: ViewportConfig): number;
```

The Theme system is large; the key surface is:

```ts
interface Theme {
  /* colors, typography, style, renderStyle, colorSchemes, persistentLayers, … */
}

const THEMES: Readonly<Record<string, Theme>>; // 11 deeply frozen built-ins
const DEFAULT_THEME: Theme;
const DEFAULT_THEME_ID: string;

interface ThemeRegistry {
  register(theme: Theme): void;
  unregister(id: string): boolean;
  get(id: string): Theme | undefined;
  list(): Theme[];
}

function createThemeRegistry(initialThemes?: readonly Theme[]): ThemeRegistry;
function resolveTheme(themeId?: string, registry?: ThemeRegistry): Theme;
function createTheme(base: Theme, overrides: DeepPartial<Theme>): Theme;
function compileTheme(partial: Partial<Theme>, opts?: CompileOptions): Theme;
function getAvailableThemes(registry?: ThemeRegistry): string[];
function getThemeSummaries(registry?: ThemeRegistry): {
  id: string;
  name: string;
  description?: string;
}[];
function validateTheme(theme: unknown): ValidationResult;
```

> Built-in theme ids: `standard` (default), `standard-dark`, `documentary`,
> `minimalist`, `bold`, `morning-light`, `tech-dark`, `magazine`, `cinematic`,
> `warm-earth`, `gezellig`, `official`. Custom themes do not mutate process-global state:
> keep host themes in a caller-owned
> `ThemeRegistry`, or put portable themes on `Doc.customThemes`. For doc-scoped
> resolution, use `resolveThemeForDoc(doc, id?, registry?)` from
> `@bendyline/squisq/doc`; document definitions take precedence over the
> explicit registry and built-ins.

#### Media & Layout

```ts
interface MediaProvider {
  resolveUrl(relativePath: string): Promise<string>;
  listMedia(): Promise<MediaEntry[]>; // { name, mimeType, size }
  addMedia(name: string, data: ArrayBuffer | Blob | Uint8Array, mimeType: string): Promise<string>; // the path to reference
  removeMedia(relativePath: string): Promise<void>;
  dispose(): void;
}

interface MediaClip {
  id: string;
  src: string;
  kind: 'audio' | 'video';
  placement?: 'picture-in-picture' | 'overlay'; // per-video compositor override
  lockToBlock?: boolean; // placed video follows its block vs. independent document timing
  startAt: number; // block-relative (or document-relative when anchor='document'); default 0
  clipStart?: number;
  clipEnd?: number;
  spillover?: boolean; // keep playing past the block's end
  anchor: 'block' | 'document'; // default 'block'
  sourceLine?: number; // 1-based authoring line, for round-tripping edits
}

// resolve authored clips into an absolute-timed schedule
function resolveMediaSchedule(doc: Doc): ScheduledClip[];
function getDocPlaybackDuration(doc: Doc): number;

// Per-orientation hints for templates. Positions and widths are percentage strings.
interface LayoutHints {
  primaryY: string;
  secondaryY: string;
  tertiaryY: string; // read when a theme sets it, like the four column hints
  titleScale: number;
  bodyScale: number;
  titleCapPx?: number;
  columnLeftX: string;
  columnRightX: string;
  columnTopY: string; // the middle of the top column, when stacked
  columnBottomY: string;
  stackColumns: boolean;
  maxTextWidth: string;
  horizontalPadding: string;
  captionY: string;
  captionScale: number; // 1 in every orientation
}
```

---

### Subpath: Doc

**Import:** `@bendyline/squisq/doc` — the template registry, the built-in
templates, markdown↔doc conversion, canonical layer materialization, and
theme/validation helpers.

#### Doc ↔ Markdown Conversion

`docToMarkdown` writes back what was authored, so it leaves out the slides that
`applyTransform` makes: their words are template inputs. To write a transformed
Doc as text, pass it through `readableDoc` first:
`docToMarkdown(readableDoc(doc))`. The result is for reading and export, not for
saving over the source.

```ts
function markdownToDoc(markdownDoc: MarkdownDocument, options?: MarkdownToDocOptions): Doc;
function docToMarkdown(doc: Doc): MarkdownDocument;
function readableDoc(doc: Doc): Doc; // a transformed doc's slides as headings and text

interface MarkdownToDocOptions {
  articleId?: string; // default 'markdown-doc'
  defaultTemplate?: string; // default 'sectionHeader'
  defaultDuration?: number; // default 5 (seconds)
  generateId?: (heading: MarkdownHeading, index: number) => string;
  generateCoverBlock?: boolean; // default true — cover from first H1
  captionsGeneratedAt?: string; // omit to keep conversion deterministic
  autoTemplates?: boolean; // default true — content-aware auto template picking
}
```

> `markdownToDoc` never throws for content problems: it records findings on
> `doc.diagnostics` and degrades gracefully. It is fully deterministic — the
> same markdown always produces the same Doc.

#### Layer Resolution

```ts
function materializeBlockLayers(
  block: DocBlock,
  options?: MaterializeBlockLayersOptions,
): BlockLayerMaterialization;

interface MaterializeBlockLayersOptions {
  theme?: Theme;
  viewport?: ViewportConfig;
  persistentLayers?: PersistentLayerConfig | false; // undefined inherits the theme
  blockIndex?: number;
  totalBlocks?: number;
  customTemplates?: readonly CustomTemplateDefinition[];
  failureMode?: 'fallback' | 'empty'; // default 'fallback'
  headerFooter?: SlideHeaderFooter | null; // off unless passed
  motion?: MotionSpec | null; // default: the theme's profile
  mediaAspectRatios?: Readonly<Record<string, number>>; // by image/video URL or Mermaid source
}

interface BlockLayerMaterialization {
  layers: Layer[];
  source: 'authored' | 'template' | 'rich-content' | 'fallback' | 'empty';
  diagnostic?: LayerMaterializationDiagnostic;
}

function expandDocBlocks(blocks: DocBlock[], options?: ExpandDocBlocksOptions): Block[];
function fallbackBlockLayers(block: Block, context: TemplateContext): Layer[]; // graceful-degradation card
```

`materializeBlockLayers` is the single layer-resolution contract used by
on-demand UI and timed expansion. It resolves authored layers, built-in and
document-scoped custom templates, theme render-style, and persistent layers.
Template failures are returned as structured diagnostics without hidden console
output. The default visible fallback keeps previews and playback readable;
`failureMode: 'empty'` is the explicit opt-out. Theme persistent layers are
inherited by default and `persistentLayers: false` disables them.

A template that runs and draws nothing — two columns with no columns, a photo
grid or captioned image with no picture, a list with no items — is not a
failure: the block is drawn as `content`, so its heading and body are kept, and
the result carries a `template-drew-nothing` diagnostic naming the template.
Treat it as information ("this section has no columns yet"), not as an error.

`expandDocBlocks` adds timeline scheduling and transitions around the canonical
materializer. Its `persistentLayers`, `failureMode`, `customTemplates`, and
`headerFooter` options have identical semantics, and `onDiagnostic` receives
failures with the source block and block index.

#### Header and Footer

```ts
const HEADER_FOOTER_FRONTMATTER_KEYS: { header: 'squisq-header'; footer: 'squisq-footer' };

interface HeaderFooterRow { left?: MarkdownInlineNode[]; center?: MarkdownInlineNode[]; right?: MarkdownInlineNode[] }
interface HeaderFooterContent { rows: HeaderFooterRow[] }
interface HeaderFooterValues { page: number; pages: number; now: Date; locale?: string }
interface SlideHeaderFooter {
  header?: HeaderFooterContent;
  footer?: HeaderFooterContent;
  now: Date;
  locale?: string;
  uncountedSlides?: number; // leading slides left unnumbered (1 = a cover drawn as the first block)
}
interface SlideChromePlacement { theme: Theme; viewport: ViewportConfig; index: number; total: number }

function readDocHeaderFooter(frontmatter): { header?: HeaderFooterContent; footer?: HeaderFooterContent };
function resolveDocHeaderFooter(doc: MarkdownDocument): { header?; footer? }; // + legacy :::docx-* blocks
function withoutHeaderFooterDirectives(children: MarkdownBlockNode[]): MarkdownBlockNode[];
function parseHeaderFooter(source: string): HeaderFooterContent;
function formatHeaderFooterSource(rows: Array<{ left?: string; center?: string; right?: string }>): string;
function escapeHeaderFooterText(text: string): string;
function splitHeaderFooterPlaceholders(text: string): Array<string | HeaderFooterPlaceholder>;
function fillHeaderFooterPlaceholders(nodes: MarkdownInlineNode[], values: HeaderFooterValues): MarkdownInlineNode[];
function formatHeaderFooterDate(now: Date, format?: 'long' | 'short' | 'iso', locale?: string): string;
function buildSlideChromeLayers(headerFooter: SlideHeaderFooter, options: SlideChromeOptions): TextLayer[];
function slideChromeNumbering(headerFooter, index: number, total: number): { page: number; pages: number } | null;
function withSlideChrome(layers: Layer[], headerFooter: SlideHeaderFooter, placement: SlideChromePlacement): Layer[];
```

`squisq-header` / `squisq-footer` hold one row of inline Markdown per line; a
`|` (spaces both sides, outside code, not escaped) splits a row into zones —
one is centered, two are left and right, three are left, center, and right.
`{[page]}`, `{[pages]}`, and `{[date]}` (`:short`, `:iso`) are placeholders.
Zones are parsed with `parseMarkdown` only, so a zone that is just `{[date]}`
never reads as a block tag. Nothing reads the clock: every caller passes `now`.

`materializeBlockLayers` draws the band through `withSlideChrome` with
`{[page]}` = `blockIndex + 1` and `{[pages]}` = `totalBlocks`, both less
`uncountedSlides` (an uncounted slide gets no band), between the content and
the theme's top persistent layers; a block with `useHeaderFooter: false` opts
out. Players and the PPTX exporter pass `uncountedSlides: 1` when the cover is
drawn as the first block's slide (`coverRepeatsLeadingBlock`), so the slide
after the cover is slide 1 either way. Under a header, `withSlideChrome` also
moves each `accent-rule` layer down to sit just above its headline, so the bar
belongs to the headline rather than reading as an underline of the header.
Layers are `keepSize` text layers with ids starting `header-footer-`
(`SLIDE_CHROME_LAYER_PREFIX`); paragraphs carry `TextParagraph.fields` ranges so
PPTX can write live fields.

#### Paged Documents

```ts
const PAGE_SETUP_FRONTMATTER_KEY: 'squisq-page-setup';
const PAPER_STYLES_FRONTMATTER_KEY: 'squisq-paper-styles';
const NUMBERING_FRONTMATTER_KEY: 'squisq-numbering';

function hasPaperSettings(doc: Pick<MarkdownDocument, 'frontmatter'>): boolean;
function readPaperSettings(doc, defaults?: PaperDefaults): PaperSettings; // { setup, styles, numbering, problems }
function splitPaperSections(blocks: MarkdownBlockNode[], settings: PaperSettings): PaperSection[];
function outlinePaperHeadings(doc, styles: PaperStyleSheet): PaperHeading[]; // numbers and ids
function withoutTypedNumbers(doc, headings: PaperHeading[]): MarkdownDocument; // "I." typed in front of a numbered heading
function collectPaperSources(doc): PaperSource[]; // every `:cite`, each source once
function checkPaperDocument(doc: MarkdownDocument): DocDiagnostic[];
function paperFrontmatter(…): Record<string, string>; // settings as an author would write them

// For an output without pages: contents tables as lists of links, columns one below the other
function withoutPaperDirectives(doc: MarkdownDocument): MarkdownDocument;

interface PaperDefaults {
  page?: PageSetupInput; // lengths in points
  styles?: Record<string, PaperStyleInput>; // by the names `squisq-paper-styles` uses
}
```

[Paged documents](guide/paged-documents.md) describes the frontmatter and the directives. All
lengths are in points. Settings are read leniently: one that can't be understood is left out and
named in `problems`. A renderer without pages runs `withoutPaperDirectives` first; it returns the same
object when the document uses none.

#### Page Section Resolution

```ts
function materializePageSections(
  doc: Doc,
  options?: MaterializePageSectionsOptions,
): PageSectionMaterialization[];

function materializePageSection(
  block: Block,
  options?: MaterializePageSectionOptions,
): PageSectionMaterialization;

interface MaterializePageSectionsOptions {
  theme?: Theme; // theme.pageStyle (or a derived default) art-directs the page
  viewport?: ViewportConfig; // aspect for canvas embeds
  customTemplates?: readonly CustomTemplateDefinition[];
  cover?: StartBlockConfig | false; // synthesize a leading hero (deduped vs an authored title/H1)
  transformPage?: PageTransformHints; // spacing / emphasis hints from a transform style
}

function resolvePageStyle(theme?: Theme, hints?: PageTransformHints): ThemePageStyle;

// Shared page CSS source (React preview + string-HTML exporters)
const PAGE_BASE_CSS: string;
function buildPageCssVars(theme?: Theme, pageStyle?: ThemePageStyle): Record<string, string>;
function buildPageCss(theme?: Theme): string;
function pageStyleDataAttributes(pageStyle: ThemePageStyle): Record<string, string>;
```

`materializePageSections` is the Page (linear) mode sibling of
`materializeBlockLayers`: it walks the block tree pre-order and maps every
block onto a variable-height `PageSection` (15 closed kinds — hero, banner,
stat-band, quote-band, feature-split, media-figure, gallery, callout,
card-grid, item-list, timeline-rail, table-section, canvas-embed, prose,
footer) with typed content slots, then applies the theme's sequence-scoped
art direction: background rhythm, accent rotation over `colorSchemes`,
emphasis curve, and numbered/mono-tag eyebrow ordinals. Inherently spatial
blocks (diagram/tree/timeline/map/drawing/layout, authored layers, custom
templates) become `canvas-embed` sections whose consumers render the carried
block through `materializeBlockLayers`. Unknown templates degrade to a
visible diagnostic callout — failures are data, never console output.

#### Dashboard Resolution

```ts
// The Dashboard projection — one static canvas of arranged blocks. The third
// core rendition beside slides (buildPreviewDoc + materializeBlockLayers) and
// pages (materializePageSections). Core owns every geometry decision.
function materializeDashboard(doc: Doc, options?: MaterializeDashboardOptions): DashboardMaterialization;
interface MaterializeDashboardOptions {
  theme?: Theme;
  viewport?: ViewportConfig; // canvas; default landscape
  layout?: string | DashboardLayoutDefinition; // id | 'auto' | inline def; overrides frontmatter
  customLayouts?: readonly DashboardLayoutDefinition[]; // default: squisq-dashboard-layouts frontmatter
  customTemplates?: readonly CustomTemplateDefinition[]; // default doc.customTemplates
  showTitle?: boolean; // overrides squisq-dashboard-title (default true)
  documentTitle?: string; // host filename fallback for the title band
  zoom?: 'auto' | 'off'; // overrides squisq-dashboard-zoom (default 'auto')
  style?: DashboardStyleId | string; // overrides squisq-dashboard-style (default 'basic')
  failureMode?: 'fallback' | 'empty'; // per-cell, forwarded to materializeBlockLayers
}
interface DashboardMaterialization {
  layout: DashboardLayoutDefinition;
  layoutSource: 'option' | 'frontmatter' | 'auto';
  style: DashboardStyleId; // resolved cell style variant
  viewport: ViewportConfig;
  cells: DashboardCell[]; // { index, block, blockIndex, layers, rect, rectPct, frame?, viewport, zoom, source, diagnostic? }
  title: DashboardTitle | null; // band text + rect + synthesized layers; null when disabled/absent
  backdrop: { fill: string; bottomLayers: Layer[]; topLayers: Layer[] }; // canvas fill + persistent layers, applied once
  diagnostics: DashboardDiagnostic[]; // 'overflow' | 'unknown-layout' | 'invalid-cell-assignment' | 'empty-doc'
}
// Flatten a materialization into one canvas-level Layer[] for non-React
// consumers (per cell: frame chrome, block, overlay chrome — placeLayersInRect
// with `cell-N-frame-` / `cell-N-` / `cell-N-overlay-` id prefixes).
function composeDashboardLayers(m: DashboardMaterialization): Layer[];

// Layout model: cells are %-rects relative to the content area (canvas minus
// the title band), per orientation; landscape is required and defines
// capacity, portrait falls back to a transposed landscape, square to
// landscape. A cell may pin a 1-based block index (duplicates allowed).
interface DashboardLayoutDefinition {
  name: string; label: string; description?: string;
  cells: { landscape: DashboardCellDefinition[]; portrait?: DashboardCellDefinition[]; square?: DashboardCellDefinition[] };
  titleSlot?: { placement: 'top' | 'bottom'; height: string }; // default top, '9%'
  auto?: boolean; // false = excluded from auto-pick
}
interface DashboardCellDefinition { x: string; y: string; width: string; height: string; block?: number; zoom?: number }

// Cell zoom: a closed type-scale ladder (1 | 1.5 | 2). Each DashboardCell
// reports the zoom baked into its layers. 'auto' boosts short text-led
// blocks (content/list/quote/definitionCard/factCard/dateEvent) so they
// fill their slot — spatial/chart/display-scaled templates always render
// 1× — and picks are quantized to base 1× plus at most ONE boost level per
// dashboard; explicit cell pins are honored and autos rally to them.
const DASHBOARD_ZOOM_LEVELS: readonly [1, 1.5, 2];
function normalizeDashboardZoom(value: unknown): DashboardZoomLevel | undefined; // 1/1.5/2 or 100/150/200
function desiredCellZoom(candidate: DashboardZoomCandidate): DashboardZoomLevel;
function resolveDashboardZooms(candidates: readonly DashboardZoomCandidate[], mode: 'auto' | 'off'): DashboardZoomLevel[];
// Cell style: the dressing axis, orthogonal to the layout's geometry. Every
// variant takes its colors from the ACTIVE theme (colors, style.borderRadius,
// colorSchemes rotation) — a style never carries a palette. Under a card
// style the block FILLS its card (templates bring their own padding); a
// leading full-bleed backdrop that is exactly theme.colors.background is
// dropped so the surface shows through, and borders/accents render as
// overlay layers ABOVE the block. Each cell's `frame` carries the behind and
// overlay layers plus `contentRadiusPct`, a percentage border-radius a host
// clips the cell with (so corners scale at any export size).
type DashboardStyleId = 'basic' | 'card' | 'panel' | 'accent';
const DASHBOARD_STYLE_IDS: readonly DashboardStyleId[];
const DASHBOARD_STYLES: readonly { id: DashboardStyleId; label: string; description: string }[];
const DEFAULT_DASHBOARD_STYLE = 'basic';
function resolveDashboardStyleId(value: unknown): DashboardStyleId | undefined; // tolerant; undefined when unknown
function buildDashboardCellChrome(style: DashboardStyleId, options: { theme: Theme; rect: LayerRect; index: number }): DashboardCellChrome | null; // null for 'basic'
function dashboardCanvasFill(style: DashboardStyleId, theme: Theme): string; // tinted desk for elevated styles
function dashboardCellAccent(theme: Theme, index: number): string; // colorSchemes rotation
function stripBlockBackdropLayer(layers: readonly Layer[], theme: Theme): Layer[];
const BUILTIN_DASHBOARD_LAYOUTS: readonly DashboardLayoutDefinition[]; // focus-1 … grid-4x4 (capacities 1–16)
const DASHBOARD_AUTO_LAYOUT_ID = 'auto';
function chooseDashboardLayout(blockCount: number, orientation: ViewportOrientation, customLayouts?: readonly DashboardLayoutDefinition[]): DashboardLayoutDefinition;
function resolveDashboardLayoutDefinition(id: string, customLayouts?: readonly DashboardLayoutDefinition[]): DashboardLayoutDefinition | undefined;
function validateDashboardLayoutDefinition(input: unknown): DashboardLayoutValidationResult;
function layoutCapacity(def: DashboardLayoutDefinition): number;
function transposeCells(cells: readonly DashboardCellDefinition[]): DashboardCellDefinition[];
function resolveLayoutCells(def: DashboardLayoutDefinition, orientation: ViewportOrientation, contentRect: LayerRect): ResolvedDashboardCell[];
function getDashboardLayoutSummaries(): DashboardLayoutSummary[]; // built-ins, ladder order
function listDashboardLayouts(doc: Pick<Doc, 'frontmatter'> | undefined): DashboardLayoutSummary[]; // doc customs first

// Frontmatter: settings resolver (Pattern A) + custom-layout codec (Pattern B).
function resolveDashboardSettings(frontmatter: Record<string, unknown> | undefined, overrides?: DashboardSettingsOverrides): DashboardSettings; // { layout: 'auto', showTitle: true, zoom: 'auto', style: 'basic' } defaults
const DASHBOARD_FRONTMATTER_KEYS: { layout: …; showTitle: …; zoom: …; style: … }; // squisq-dashboard-layout / -title / -zoom / -style
function readDashboardLayoutsFromFrontmatter(frontmatter?: Record<string, unknown>): DashboardLayoutDefinition[] | undefined;
function writeDashboardLayoutsToFrontmatter(layouts?: readonly DashboardLayoutDefinition[], options?: { pretty?: boolean }): string | undefined;
const FRONTMATTER_DASHBOARD_LAYOUTS_KEY = 'squisq-dashboard-layouts';
```

The cell area is inset from the canvas edge by a small margin (2% of the
shorter axis) on every side the title band does not occupy, so a dashboard
never runs its cards into the frame; the band itself stays full-bleed and
aligns its type with the cell area's left edge.

Candidate blocks come from `buildPreviewDoc(doc, { interleaveImages: false })`
so template resolution and derived inputs match the slideshow exactly. Each
cell renders its block **at the cell's size** (a synthetic per-cell viewport),
so templates re-compose for the cell's orientation and typography scales via
`calculateFontScale`. Blocks beyond the layout's capacity are not rendered —
reported as an `overflow` diagnostic, never console output. A leading block
that merely restates the resolved document title dedupes into the title band.

#### Flashcard Resolution

```ts
function materializeFlashcards(
  doc: Doc,
  options?: { source?: FlashcardSourceMode }, // 'auto' (default) | 'explicit' | 'headings' | 'cards'
): FlashcardDeck;

interface FlashcardDeck {
  title?: string;
  cards: Flashcard[];
  diagnostics: FlashcardDiagnostic[];
}
interface Flashcard {
  id: string; // a study card's lasting key; otherwise its block's id
  sourceBlockId: string;
  kind: 'basic' | 'multiple-choice';
  ownerBlockId?: string; // a study card's section
  origin?: 'ai';
  label?: string;
  front: { blocks: Block[] };
  back: { blocks: Block[] };
  choices?: { id: string; sourceBlockId: string; content: { blocks: Block[] }; correct: boolean }[];
  explanation?: { blocks: Block[] };
}
```

Automatic basic cards use a leaf heading as the front and its body as the
back; with one child, the parent's own content is the front and the child is
the back; with two or more children, child one is the front and children 2–N
form the back. Empty structural headings are treated as deck groups when their
descendants are already complete cards. `{study=flashcard}` fixes an ambiguous
card boundary, `{study=group}` forces grouping, and
`{study=multiple-choice-flashcard}` maps child one to the question and the
remaining children to choices. The first choice is correct unless a choice
uses `{correct=true}`.

Study cards kept with a section — `{[flashcard]}` and `{[quiz]}` accessory
blocks — are read by `readStudyCards(doc)` (also in `@bendyline/squisq/doc`;
everything else here is `@bendyline/squisq/study`, an entry of its own so an
app loads it only with its card manager) (cards with their lasting `key`,
section, `origin`, `passage`, `stale` and `usable`, plus plain-language
`issues`) and written by `writeStudyCards(source, changes)` (add, update, keep
and remove, addressed by key, verified by reading the result back).
`studyCardGuide()` and `STUDY_CARD_EXAMPLE` teach the format to a model or an
agent. With study cards, `auto` builds the deck from them and any `{study=…}`
headings, labelling each card with its section.

`FlashcardView` keeps the active card body in its own scroll viewport so the
Previous/Reveal/Again/Next controls remain fixed. The deck spends no rows on
chrome beyond its title: the position and progress bar sit beside Previous,
and the shortcuts are button tooltips. When the deck's own box is landscape
(at least 1.2× wider than tall and 860px wide), Previous moves into a rail to
the card's left and the card actions into one on its right, so the card keeps
the height. `density="compact"` is for a deck embedded in a dialog or panel: the title
shrinks to one line, the position and every control share a single toolbar
above the card, the shortcut hint becomes button tooltips, and the card's type
and padding tighten so a revealed answer fits below its question. With
`renderControls`, the host draws the controls instead (the editor puts them in
its status bar) and the card takes their room. Visual
templates—including automatically detected ASCII diagrams, trees, timelines,
charts, drawings, layouts, maps, and document custom templates—are resolved
through the same `resolvePageBlock` + `materializeBlockLayers` pipeline used by
the other rich modes rather than displayed as source Markdown.

#### Template Registry

```ts
const templateRegistry: TemplateRegistry;
const CONTAINER_TEMPLATES: ReadonlySet<string>; // diagram, drawing, layout

function resolveTemplateName(name: string): string;
function getAvailableTemplates(): string[];
function hasTemplate(name: string): boolean;
function isContainerTemplate(name: string): boolean;

// Merge doc-defined custom templates into a runtime registry (no global mutation)
function buildRegistry(custom?: readonly CustomTemplateDefinition[]): RuntimeTemplateRegistry;
```

All built-in templates register at import time under their canonical short
ids. `resolveTemplateName` continues to read legacy ids such as `titleBlock`
and `diagramNode`, while the compatibility table itself remains internal.

`TEMPLATE_AUTHORING_METADATA` is the exhaustive agent-oriented companion to
the registry. It declares each template's semantic role, whether body prose is
complete, derived, structured, or ignored, and whether the template is safe as
a loss-averse content-first default.

> There is no global `registerTemplate()`. Custom templates travel with the doc
> (`Doc.customTemplates`, from the `squisq-custom-templates` frontmatter key) and
> are merged via `buildRegistry(custom)`.

#### Theme Resolution & Validation

```ts
function resolveThemeForDoc(
  doc: Doc | null | undefined,
  explicitId?: string,
  registry?: ThemeRegistry,
): Theme;
function validateMarkdownSource(
  source: string,
  options?: ValidateOptions,
): MarkdownValidationResult;
function validateMarkdownDoc(
  markdownDoc: MarkdownDocument,
  options?: ValidateOptions,
): MarkdownValidationResult;

interface ValidateOptions {
  assets?: ReadonlySet<string> | ((path: string) => boolean); // which media paths exist
  extraTemplates?: readonly string[];
}
interface MarkdownValidationResult {
  diagnostics: DocDiagnostic[];
  errorCount: number;
  warningCount: number;
  infoCount: number;
  doc: Doc;
}
```

#### Custom-Template & Custom-Theme Frontmatter Codecs

```ts
// The writers return the value for the frontmatter key, or undefined to remove the key.
function readCustomTemplatesFromFrontmatter(
  frontmatter: Record<string, unknown> | undefined,
): CustomTemplateDefinition[] | undefined;
function writeCustomTemplatesToFrontmatter(
  templates: readonly CustomTemplateDefinition[] | undefined,
  options?: { pretty?: boolean },
): string | undefined;
function readCustomThemesFromFrontmatter(
  frontmatter: Record<string, unknown> | undefined,
): Theme[] | undefined;
function writeCustomThemesToFrontmatter(
  themes: readonly Theme[] | undefined,
  options?: { pretty?: boolean },
): string | undefined;
const FRONTMATTER_CUSTOM_TEMPLATES_KEY: 'squisq-custom-templates';
const FRONTMATTER_CUSTOM_THEMES_KEY: 'squisq-custom-themes';
```

#### Data Fences, Audio Mapping & Animation

```ts
function isDataFence(node: MarkdownCodeBlock): boolean;
function parseDataFence(node: MarkdownCodeBlock): DataFenceParseResult;
function parseYamlSubset(src: string): Record<string, unknown>; // top-level scalars, inline arrays, block sequences
function findFirstTable(contents: MarkdownBlockNode[] | undefined): MarkdownTable | undefined;
function extractTableData(table: MarkdownTable): ExtractedTableData;
function resolveAudioMapping(doc: Doc, container: ContentContainer): Promise<Doc>;

function getAnimationStyle(
  animation: Animation | undefined,
  currentTime?: number,
): { className: string; style: object };
function getTransitionClass(
  type: TransitionType,
  entering: boolean,
  direction?: TransitionDirection,
): string;
```

---

### Subpath: Spatial

**Import:** `@bendyline/squisq/spatial`

```ts
// Coordinates comes from @bendyline/squisq/schemas
function haversineDistance(from: Coordinates, to: Coordinates): number; // kilometres
function calculateBearing(from: Coordinates, to: Coordinates): number; // degrees (0=north, 90=east)

// Great circles on the same sphere (mean radius 6,371 km)
function interpolateGreatCircle(from: Coordinates, to: Coordinates, fraction: number): Coordinates;
function sampleGreatCircle(from: Coordinates, to: Coordinates, samples: number): Coordinates[]; // endpoints included, ≥ 2
function destinationPoint(
  from: Coordinates,
  bearingDeg: number,
  distanceMeters: number,
): Coordinates; // lng in [-180, 180)

function encodeGeohash(lat: number, lng: number, precision?: number): string; // default precision 9
function decodeGeohash(hash: string): { lat: number; lng: number; latErr: number; lngErr: number };
function getNeighbors(hash: string): string[]; // 8 surrounding cells, 5 at a pole
function getGeohash4Neighbors(geohash4: string): string[];
function getGeohashPrefix(geohash: string, precision: number): string;
function geohashToHierarchicalPath(geohash4: string): string;
function getGeohashPath(from: string, to: string, precision?: number): string[]; // default precision 4
function geohashOverlapsBounds(hash: string, bounds: BoundingBox): boolean;
```

---

### Subpath: Storage

**Import:** `@bendyline/squisq/storage`

```ts
interface StorageAdapter {
  get<T>(key: string): Promise<T | null>;
  set<T>(key: string, value: T): Promise<void>;
  remove(key: string): Promise<void>;
  clear(): Promise<void>;
  keys(): Promise<string[]>;
  readonly supportsEnumeration: boolean; // whether keys() can list
}

class MemoryStorageAdapter implements StorageAdapter {} // in-memory Map
class LocalStorageAdapter implements StorageAdapter {
  constructor(prefix?: string);
} // window.localStorage
class LocalForageAdapter implements StorageAdapter {
  constructor(options?: LocalForageAdapterOptions); // { name?, storeName?, prefix?, description?, throwOnReadError? }
}
```

`ContentContainer` is the file-bundle abstraction that documents, media, and
`.versions/` snapshots live inside:

```ts
interface ContentContainer {
  readFile(path: string): Promise<ArrayBuffer | null>;
  writeFile(path: string, data: ArrayBuffer | Uint8Array, mimeType?: string): Promise<void>;
  // Writes only when the path is free; false when it is taken.
  writeFileExclusive?(
    path: string,
    data: ArrayBuffer | Uint8Array,
    mimeType?: string,
  ): Promise<boolean>;
  removeFile(path: string): Promise<void>;
  listFiles(prefix?: string): Promise<ContentEntry[]>; // { path, mimeType, size }
  exists(path: string): Promise<boolean>;
  getDocumentPath(): Promise<string | null>;
  readDocument(): Promise<string | null>; // the main Markdown file
  writeDocument(markdown: string, filename?: string): Promise<void>;
  readonly mutationLock?: object; // identity shared by views of the same storage
}

class MemoryContentContainer implements ContentContainer {}
class ScopedContentContainer implements ContentContainer {} // sub-path view of another container
function scopeContainer(parent: ContentContainer, prefix: string): ScopedContentContainer;
function findDocumentPath(entries: ContentEntry[]): string | null;
function createMediaProviderFromContainer(container: ContentContainer): MediaProvider;
```

---

### Subpath: Markdown

**Import:** `@bendyline/squisq/markdown`

#### Parse & Stringify

```ts
function parseMarkdown(source: string, options?: ParseOptions): MarkdownDocument;
function stringifyMarkdown(doc: MarkdownDocument, options?: StringifyOptions): string;

interface ParseOptions {
  gfm?: boolean; // default true — tables, strikethrough, task lists, autolinks, footnotes
  math?: boolean; // default true — $…$ (Pandoc rules, below) and $$…$$
  directive?: boolean; // default true — :::container, ::leaf, :text
  parseHtml?: boolean; // default true — raw HTML → HtmlNode sub-DOM
  frontmatter?: boolean; // default true — YAML --- blocks
}
```

Single-dollar inline math follows Pandoc's rules: the opening `$` must be
followed by a non-space character, and the closing `$` must be preceded by a
non-space character and not followed by a digit. Prose such as
`$45 per visit … $350` and `$5-$10` therefore stays text, while `$x^2$` is
math. `$$…$$` is unaffected.

A text directive needs a label or attributes: `:name[label]` or `:name{key=value}`.
A bare `:name`, as in `re:Invent`, stays text.

```ts
interface StringifyOptions {
  gfm?: boolean; // default true
  math?: boolean; // default true
  directive?: boolean; // default true
  bullet?: '-' | '*' | '+'; // default '-'
  bulletOrdered?: '.' | ')'; // default '.'
  emphasis?: '*' | '_'; // default '*'
  strong?: '*' | '_'; // default '*'
  rule?: '-' | '*' | '_'; // default '-'
  fence?: '`' | '~'; // default '`'
  setext?: boolean; // default false
}
```

The writing time is linear in the length of the text. Within text longer than
1,024 characters, a stretch of several hundred characters without two adjacent
letters can gain an escape it did not need.

#### Plain Text

```ts
function plainTextToMarkdown(text: string, options?: PlainTextToMarkdownOptions): string;
function plainTextToMarkdownDoc(
  text: string,
  options?: PlainTextToMarkdownOptions,
): MarkdownDocument;

interface PlainTextToMarkdownOptions {
  linkify?: boolean; // default true: http(s) addresses, and the <https://…> / [https://…] forms, become links
  lineBreaks?: 'hard' | 'soft'; // default 'hard': each line kept as written; 'soft' reflows the paragraph
}
```

Plain text laid into paragraphs (split at blank lines) and escaped by the
stringifier, so the Markdown reads back as the same text: `be**t@x.com`, a
line starting `# `, `> ` or `1. ` stay literal. Mail clients write an HTML
message's links into its plain-text copy as `text <https://…>` (Gmail) or
`text [https://…]` (Outlook); with `linkify` the brackets go with the address.
Sentence punctuation and an unmatched closing bracket after a bare address are
left outside it. Leading and trailing whitespace on each line is dropped,
since Markdown cannot keep indentation inside a paragraph.

#### AST

`MarkdownDocument` is the root (`{ type: 'document'; children: MarkdownBlockNode[];
frontmatter?: Record<string, unknown>; position? }`). The AST has about 40 node
interfaces split into `MarkdownBlockNode` / `MarkdownInlineNode` unions, plus an
HTML sub-DOM (`HtmlElement`, `HtmlText`, `HtmlComment`). A `{[template key=value]}`
annotation is not a node but a field of its heading: `templateAnnotation`, a
`HeadingTemplateAnnotation` (`{ template?, params?, ignoredWords? }`).

#### Frontmatter, HTML, Tree Utilities

```ts
function parseFrontmatter(yaml: string): Record<string, unknown> | null; // the YAML text, without its --- lines
function setFrontmatterValues(
  source: string, // the whole Markdown document
  updates: Record<string, FrontmatterUpdateValue>, // null or undefined removes the key
): string;
function inferDocumentTitle(doc: MarkdownDocument): string | undefined; // prefers frontmatter.title
function readFrontmatterThemeId(fm: Record<string, unknown>): string | undefined; // squisq-theme → themeId → theme

function parseHtmlToNodes(html: string): HtmlNode[]; // parses only: sanitize untrusted HTML with sanitizeHtmlNodes
function stringifyHtmlNodes(nodes: HtmlNode[]): string;
function sanitizeHtmlNodes(nodes: HtmlNode[]): HtmlNode[];
// A blank line ends an HTML block, so the Markdown between <details> and </details> is parsed as
// siblings of the tags. nestHtmlBlocks gives one HTML block instead; draw a text node inside it
// as its enclosedMarkdown when it has some.
function nestHtmlBlocks(nodes: MarkdownBlockNode[]): MarkdownBlockNode[];
function enclosedMarkdown(node: HtmlText): MarkdownBlockNode[] | undefined;
function sanitizeUrl(
  url: string | null | undefined,
  kind?: 'link' | 'media', // default 'link'
  options?: SanitizeUrlOptions,
): string | null; // null when the URL is refused
// 'video' | 'audio' | null by extension. Image syntax is markdown's only embed, so
// MarkdownRenderer plays `![alt](clip.mp4)` / `![alt](bell.mp3)` and never treats them as
// pictures (cover, template image slots, auto-template image counts). `.webm`/`.mp4`
// under `audio/` are recorder narration (audio), as in narration discovery.
function mediaKindForUrl(url: string): 'video' | 'audio' | null;

function walkMarkdownTree(
  node: MarkdownNode,
  visitor: (node: MarkdownNode, parent?: MarkdownNode) => void | boolean,
): void;
function findNodesByType<T extends MarkdownNode>(root: MarkdownNode, type: T['type']): T[];
function getChildren(node: MarkdownNode): MarkdownNode[];
function extractPlainText(node: MarkdownNode): string;
function countNodes(root: MarkdownNode): number;
function createDocument(...children: MarkdownBlockNode[]): MarkdownDocument;

// Pandoc/annotation attribute helpers
function parsePandocAttrTokens(inner: string): HeadingAttributes;
function serializePandocAttributes(attrs: HeadingAttributes): string | null;
function matchTrailingTemplateAnnotation(text: string): TrailingAnnotationMatch | null;
function parseTimeSeconds(value: string): number | null; // "02:15", "1500ms", "8"

// Links and pictures by reference (`[text][id]`), written as the plain ones they stand for.
function resolveReferences(doc: MarkdownDocument): MarkdownDocument;
function resolveReferenceNodes(blocks: MarkdownBlockNode[]): MarkdownBlockNode[];
```

#### Quotes with remarks

Passages that somebody marked in a text, and what they say about them, kept as
ordinary Markdown in one section of a file:

```markdown
## Highlights

> A lamp should be no brighter than the room needs.

Ours is far too bright.
```

```ts
interface QuoteSection {
  heading: string; // compared without regard to case
  depth?: 1 | 2 | 3 | 4 | 5 | 6; // when the section is made; default 2
}
interface MarkdownQuote {
  text: string; // plain text, a blank line between paragraphs
  remark: string; // Markdown, or ''
}

function readQuotes(source: string, section: QuoteSection): MarkdownQuote[];
function addQuote(
  source: string,
  section: QuoteSection,
  quote: { text: string; remark?: string },
): string;
function setQuoteRemark(
  source: string,
  section: QuoteSection,
  index: number,
  remark: string,
): string;
function removeQuote(source: string, section: QuoteSection, index: number): string;

// Where each quote stands in a text; null when it is not there exactly once.
function findQuotes(text: string, quotes: readonly string[]): (TextRange | null)[];
// The passage to quote for a selection; null when nothing visible is selected.
function quotableRange(text: string, selection: TextRange): TextRange | null;
```

Every top-level blockquote of the section is a quote, and what follows it, up to
the next, is its remark. An alert (`> [!NOTE]`) belongs to the remark. The
writers return the source with only that section edited, and make the section or
remove it as needed. A remark that would change what comes after it, such as a
heading or a fence that is never closed, is written as plain text.

The quoted text itself carries no mark, so it can belong to somebody else, and a
quote can cross links and paragraphs. `findQuotes` looks past white space, so it
works on the source as well as on what a page shows. It never guesses: a quote
that stands there twice is not found. `quotableRange` therefore takes whole words
and lets a selection grow, a word on each side, until it is the only one like it.
In a page, `useQuoteHighlights` and `selectedQuote` of
`@bendyline/squisq-react/markdown` do both.

#### SVG islands

A fenced code block tagged `svg` renders as a picture everywhere Squisq
renders markdown — the read view, Page mode, the Write view, slides, and
exports. Tag a fence `xml` to show SVG markup as code instead.

```ts
function isSvgIslandLang(lang: string | null | undefined): boolean;
function parseSvgIsland(source: string, options?: { static?: boolean }): SvgIslandResult;
function svgIslandMarkup(island: SvgIsland, options?: SvgIslandMarkupOptions): string;
function svgIslandDataUrl(island: SvgIsland, options?: SvgIslandMarkupOptions): string;

type SvgIslandResult =
  | { ok: true; island: SvgIsland; diagnostics: readonly SvgIslandDiagnostic[] }
  | {
      ok: false;
      reason: 'empty' | 'not-svg' | 'too-large' | 'too-deep' | 'parse';
      message: string;
    };

interface SvgIsland {
  markup: string; // sanitized, standalone SVG — never the author's bytes
  width: number; // intrinsic size in CSS pixels
  height: number;
  aspectRatio: number;
  title?: string; // root aria-label, else its first <title>
}

interface SvgIslandMarkupOptions {
  color?: string; // what currentColor resolves to
  replaceCurrentColor?: boolean; // substitute it outright (Office, EPUB readers)
}
```

`parseSvgIsland` keeps an allowlist of SVG elements and attributes and only
references inside the island (`#id`, `url(#id)`, raster `data:` images);
scripts, event handlers, links, `<foreignObject>`, external references and
CSS that could fetch are removed, and the result is re-serialized. Show an
island only through `svgIslandDataUrl` — as an `<img>` or SVG `<image>` —
where browsers run no script and load nothing. `static: true` draws a still
(frozen animations keep their end state).

An attached SVG image (`![logo](logo.svg)`) is treated as an island whose
source is a file: every renderer and exporter reads its bytes and shows
core's re-serialization, never the file as written.

```ts
function isSvgImageSource(src: string | null | undefined): boolean; // .svg path or SVG data: URL
function svgSourceFromBytes(bytes: ArrayBuffer | Uint8Array): string;
function svgSourceFromDataUrl(url: string): string | null;
```

In React, `useMediaUrl` does this for you; `sanitizedSvgImageUrl(url)` and
`useSanitizedSvgImage(url, isSvg)` (from `@bendyline/squisq-react`) are the
building blocks for surfaces that resolve media themselves.

**Host note:** islands and attached SVGs render as `data:image/svg+xml`
images, so a host Content-Security-Policy needs `img-src data:` (the dev
site's already has it).

---

### Subpath: Timing

**Import:** `@bendyline/squisq/timing` — narration / reading-time estimation.

```ts
const DEFAULT_WORDS_PER_SECOND = 2.5;

function estimateReadingTime(text: string, options?: ReadingTimeOptions): ReadingTimeEstimate;
function estimateNarrationTime(text: string, options?: NarrationTimeOptions): NarrationTimeEstimate;
function estimateNarrationDuration(text: string, wordsPerSecond?: number): number;
function calculatePrefixDuration(prefix: string, wordsPerSecond?: number): number;
function estimateTimeFromText(text: string, charOffset: number, totalDuration: number): number;
function countSpokenWords(text: string): number;
function estimateSpokenWordCount(token: string): number;

interface ReadingTimeOptions {
  wordsPerMinute?: number;
} // default 200
interface ReadingTimeEstimate {
  words: number;
  minutes: number;
  seconds: number;
}
interface NarrationTimeOptions {
  wordsPerSecond?: number;
} // default 2.5
interface NarrationTimeEstimate {
  spokenWords: number;
  minutes: number;
  seconds: number;
}

// Captions and chapters as the sidecar files players and platforms read.
// Pure functions of the doc's own times; `offset` shifts every time for a
// video that starts before the doc does (a cover pre-roll).
function formatCaptionsSrt(track?: Pick<CaptionTrack, 'phrases'>, options?: CaptionFileOptions): string;
function formatCaptionsVtt(track?: Pick<CaptionTrack, 'phrases'>, options?: CaptionFileOptions): string;
function docChapters(doc: Pick<Doc, 'blocks'> | readonly Block[], options?: DocChapterOptions): DocChapter[];
function formatChaptersFfmetadata(chapters: readonly DocChapter[], duration: number): string;
function formatChaptersText(chapters: readonly DocChapter[]): string; // "0:00 Opening"

interface CaptionFileOptions {
  offset?: number;
}
interface DocChapterOptions extends CaptionFileOptions {
  minDuration?: number; // default 10 s: shorter sections fold into the one before
}
interface DocChapter {
  startTime: number;
  title: string;
}
```

---

### Subpath: Random

**Import:** `@bendyline/squisq/random` — a deterministic Mulberry32 PRNG.

```ts
class SeededRandom {
  constructor(seed: number); // seed 0 is remapped to 0xdeadbeef
  next(): number; // [0, 1)
  nextInt(max: number): number; // [0, max)
  nextIntRange(min: number, max: number): number; // [min, max)
  nextBool(probability?: number): boolean; // default 0.5
  pick<T>(array: T[]): T | undefined;
  pickRequired<T>(array: T[]): T; // throws if empty
  pickMultiple<T>(array: T[], count: number): T[];
  shuffle<T>(array: T[]): T[]; // in place
  shuffled<T>(array: readonly T[]): T[]; // new copy
  pickWeighted<T>(items: { item: T; weight: number }[]): T | undefined;
  getState(): number;
  derive(modifier: string | number): SeededRandom;
}

function hashString(str: string): number; // djb2, unsigned 32-bit
```

---

### Subpath: Generate

**Import:** `@bendyline/squisq/generate` — content extraction only.
`extractContent` / `stripMarkdown` output shapes are a frozen external
contract. Build slides with `markdownToDoc` + `applyTransform`.

```ts
function extractContent(text: string, options?: ExtractionOptions): ExtractionResult;
function stripMarkdown(markdown: string): string;
function mapElementToBlock(element: ExtractedElement, options: MapOptions): TemplateBlock;

type ExtractionType =
  'stat' | 'date' | 'quote' | 'comparison' | 'fact' | 'impactLine' | 'list' | 'definition';

interface ExtractionOptions {
  minConfidence?: number;
  types?: ExtractionType[];
  maxPerType?: number;
}
interface ExtractedElement {
  type: ExtractionType;
  text: string;
  confidence: number;
  sourcePosition: number;
  endPosition: number;
  data: /* typed per ExtractionType */ unknown;
}
interface ExtractionResult {
  elements: ExtractedElement[];
  sourceLength: number;
  stats: Record<string, number>;
}
```

---

### Subpath: Transform

**Import:** `@bendyline/squisq/transform` — the slideshow transform pipeline.

```ts
function applyTransform(
  doc: Doc,
  style: TransformStyleInput,
  options?: TransformOptions,
): TransformResult;

type TransformStyleInput = TransformStyleId | TransformStyleConfig;

interface TransformStyleRegistry {
  register(style: TransformStyleConfig): void;
  unregister(id: string): boolean;
  get(id: string): TransformStyleConfig | undefined;
  list(): TransformStyleConfig[];
}

const DEFAULT_TRANSFORM_STYLE_ID = 'documentary';
function createTransformStyleRegistry(
  initialStyles?: readonly TransformStyleConfig[],
): TransformStyleRegistry;
function resolveTransformStyle(
  style: TransformStyleInput,
  registry?: TransformStyleRegistry,
): TransformStyleConfig; // unknown id → default
function getTransformStyleIds(registry?: TransformStyleRegistry): string[];
function getTransformStyleSummaries(registry?: TransformStyleRegistry): TransformStyleSummary[];

function analyzeBlocks(blocks: Block[], options?: ExtractionOptions): AnalyzedBlock[];
function extractDocImages(blocks: Block[]): TransformImage[];

interface TransformOptions {
  seed?: number;
  images?: TransformImage[];
  themeId?: string;
  overrides?: Partial<TransformStyleConfig>;
  registry?: TransformStyleRegistry;
}
interface TransformResult {
  doc: Doc;
  stats: { totalInputBlocks: number; transformedBlocks: number; insertedBlocks: number };
}
```

Built-in style ids: `documentary` (default), `magazine`, `data-driven`,
`narrative`, `minimal`, `headings-and-features`, `dynamic-slides`. Headings and features produces
one slide per heading, retains images, videos, diagrams and data visuals in
that heading's own scope, and omits body prose and cover subtitles. Automatic
feature slides choose a compact title band or a title-only side column to
maximize the contained visual area. The player uses intrinsic image/video
dimensions and Mermaid SVG aspect ratios; pure materialization also accepts
`mediaAspectRatios` keyed by media URL or Mermaid source. Explicitly authored
templates keep their layout and visual inputs, with prose removed; left/right
feature templates give title-only summaries more image space without cropping.
Minimal keeps short highlights and bounds remaining prose to one sentence (at most
24 words / 180 characters) per section. Both operate on a projection and leave
the source Doc unchanged. Custom styles can opt into these policies with
`TransformStyleConfig.contentMode: 'brief' | 'headings-and-features'`.
Custom definitions are either passed directly to
`applyTransform()` or resolved through an explicit caller-owned registry; no
transform call mutates process-global state. The historical persisted value
`dataDriven` remains readable and resolves to `data-driven`; APIs and editor
writes expose only the canonical kebab-case id.

---

### Subpath: Versions

**Import:** `@bendyline/squisq/versions` — document version history. Snapshots
live inside the doc's `ContentContainer` at `.versions/<basename>.<timestamp>.md`,
so they ride along through ZIP serialization.

```ts
class DocumentVersionManager {
  constructor(container: ContentContainer, options?: { basename?: string });
  saveVersion(options?: SaveVersionOptions): Promise<SaveVersionResult>;
  listVersions(): Promise<Version[]>; // newest-first
  readVersion(version: Version | string): Promise<string | null>;
  revertToVersion(
    version: Version | string,
    options?: RevertOptions,
  ): Promise<RevertResult>;
  pruneVersions(policy: PrunePolicy): Promise<Version[]>;
  coalesceVersions(options?: CoalesceOptions): Promise<Version[]>;
}

// Standalone equivalents (each takes the container as first arg):
function saveVersion(container, options?): Promise<SaveVersionResult>;
function listVersions(container, basename?): Promise<Version[]>;
function readVersion(container, version): Promise<string | null>;
function revertToVersion(
  container,
  version,
  options?,
): Promise<RevertResult>;
function pruneVersions(container, policy, basename?): Promise<Version[]>;
function coalesceVersions(container, options?, basename?): Promise<Version[]>;

interface Version {
  path: string;
  basename: string;
  timestamp: Date;
  size: number;
  collision: number;
}
interface RevertResult {
  reverted: boolean;
  snapshotted: Version | null; // the state before the revert, when it was saved
  documentPath?: string; // the file replaced; absent when the container holds no such document
  reason?: 'missing-snapshot' | 'snapshot-failed'; // when not reverted
}
type PrunePolicy =
  | { type: 'keep-last-n'; n: number }
  | { type: 'older-than'; date: Date }
  | { type: 'predicate'; keep: (v: Version, all: Version[]) => boolean };
interface CoalesceOptions {
  windowMs?: number;
} // default 60_000
```

---

### Subpath: JSON Form

**Import:** `@bendyline/squisq/jsonForm` — headless logic shared by `<JsonView>`
(react) and `<JsonEditor>` (editor-react). Zero React deps.

```ts
function chooseControl(schema: SquisqAnnotatedSchema, root?: SquisqAnnotatedSchema): ControlKind; // root holds the $defs
function evaluateWhen(when: SquisqWhen, rootData: unknown): boolean;
function resolveFlag(flag: boolean | SquisqWhen | undefined, rootData: unknown): boolean;
function inferSchema(
  sample: unknown,
  options?: { additionalSamples?: readonly unknown[] },
): SquisqAnnotatedSchema;

// JSON Pointer helpers
function getByPointer(data: unknown, path: string): unknown;
function setByPointer<T>(data: T, path: string, value: unknown): T;
function resolveRef(
  schema: SquisqAnnotatedSchema,
  root: SquisqAnnotatedSchema,
): SquisqAnnotatedSchema | undefined;

type ControlKind =
  | 'text'
  | 'multiline'
  | 'richtext'
  | 'color'
  | 'date'
  | 'time'
  | 'datetime'
  | 'slider'
  | 'stepper'
  | 'segmented'
  | 'radio'
  | 'combobox'
  | 'toggle'
  | 'checkbox'
  | 'card'
  | 'card-stack'
  | 'chip-bin'
  | 'tabs'
  | 'group';

interface SquisqHints {
  control?: ControlKind;
  label?: string;
  help?: string;
  placeholder?: string;
  width?: 'full' | 'half' | 'third' | 'auto'; // of the group's row; stacked where it is narrow
  hidden?: boolean | SquisqWhen;
  disabled?: boolean | SquisqWhen;
  required?: boolean; // the mark in the form, over the group's `required` list
  itemLabel?: string | { fromField: string };
  addLabel?: string;
  removeLabel?: string;
  step?: number;
  enumLabels?: Record<string, string>;
}
interface SquisqWhen {
  field: string;
  equals?: unknown;
  oneOf?: readonly unknown[];
  matches?: string;
  truthy?: boolean;
}
// SquisqAnnotatedSchema is a structural JSON Schema subset carrying an optional `squisq: SquisqHints`.
```

---

### Subpath: Image Edit

**Import:** `@bendyline/squisq/imageEdit` — layered raster authoring schema,
sidecar persistence, version history (mirrors `versions/` over JSON state), and
animated-image inspection.

```ts
interface ImageEditDoc {
  version: 1;
  canvas: ImageEditCanvas;
  layers: ImageEditLayer[];
  meta?: ImageEditMeta;
}
type ImageEditLayerKind = 'image' | 'text' | 'shape' | 'path';

// immutable state helpers
function createEmptyImageEditDoc(
  width: number,
  height: number,
  options?: { background?: string; sourcePath?: string; now?: Date },
): ImageEditDoc;
function addLayer(doc, layer): ImageEditDoc;
function removeLayer(doc, layerId): ImageEditDoc;
function reorderLayer(doc, layerId, toIndex): ImageEditDoc;
function updateLayer(doc, layerId, patch): ImageEditDoc;
function setCanvas(doc, canvas): ImageEditDoc;

// persistence + export
function readImageEditDoc(container, filename?): Promise<ImageEditDoc | null>; // default 'state.json'
function writeImageEditDoc(container, doc, filename?): Promise<void>;
function exportImageEditDoc(doc, container, options?: ImageEditExportOptions): Promise<Blob>; // png|jpeg|webp
function buildSvgString(doc, container): Promise<string>;

// version history (parallels versions/; shares Version / PrunePolicy / CoalesceOptions)
class ImageEditVersionManager {
  /* saveVersion / listVersions / readVersion / revertToVersion / pruneVersions / coalesceVersions */
}

// animated-image inspection — reads container structure only (no pixel decode),
// never throws; null for bytes that are not GIF / PNG / WebP
interface AnimatedImageInfo {
  format: 'gif' | 'png' | 'webp';
  animated: boolean; // more than one frame
  frameCount: number;
  durationMs: number; // one pass, frames ≤10 ms played at 100 ms as browsers do
  playCount: number; // 0 = loops forever
}
function inspectAnimatedImage(bytes: Uint8Array | ArrayBuffer): AnimatedImageInfo | null;
function mayBeAnimatedImage(srcOrMime: string): boolean; // .gif/.webp/.apng or their MIME; PNG excluded
```

---

### Subpath: Media Edit

**Import:** `@bendyline/squisq/mediaEdit` — non-destructive audio/video edits:
the recipe grammar carried on `{[audio|video …]}` annotations and
`data-squisq-{audio|video}-*` attributes, the trim + cuts time map, and the
`.mediaEdits/` render-store layout. Host contract: [`docs/media-edits.md`](media-edits.md).

```ts
type MediaFxOpId = 'highpass' | 'denoise' | 'debreath' | 'loudness'; // fixed chain order
interface MediaFxChain {
  ops: { id: MediaFxOpId; value: number }[];
  unknown: string[];
}
interface MediaEdits {
  fx?: MediaFxChain;
  cuts?: { start: number; end: number }[]; // removed SOURCE ranges, normalized
  gain?: number; // dB
  fadeIn?: number;
  fadeOut?: number;
  crop?: { x: number; y: number; w: number; h: number }; // normalized, video only
  group?: string;
}

function parseMediaEdits(values: MediaEditParamValues): MediaEdits | undefined;
function serializeMediaEdits(edits?: MediaEdits): Record<MediaEditParamKey, string | null>;
function mediaEditValuesFromParams(params: Record<string, string>): MediaEditParamValues;
function mediaEditValuesFromAttributes(
  kind: 'audio' | 'video',
  attrs: Record<string, string>,
): MediaEditParamValues;
function mediaEditHtmlAttribute(kind: 'audio' | 'video', key: MediaEditParamKey): string;

// trim + cuts → played time (one definition, used by schedule, narration, timeline)
function createMediaTimeMap(input: { clipStart?; clipEnd?; cuts?; sourceDuration? }): MediaTimeMap;

// render store: .mediaEdits/<stem>.<key>.<ext> + .json manifest
function mediaRenderKey(src: string, fx: MediaFxChain): string; // 12 hex
function buildMediaRenderIndex(
  entries: { name: string; size: number }[],
): Map<string, MediaRenderEntry>;
function mediaClipRenderKey(clip: MediaClip): string | null;
function mediaRenderStaleness(manifest, current): 'source-changed' | 'engine-upgraded' | null;
function selectMediaRendersForGc(index, referencedKeys, manifests, now?, olderThanDays?): string[];
```

`MediaClip.edits` carries a parsed recipe. `resolveMediaSchedule(doc, { processedAudio })`
(in `/schemas`) expands cuts into contiguous `ScheduledClip` segments
(`segment: { groupId, index, count }`), carries `gain` / `fadeIn` / `fadeOut` / `crop`,
and — when `processedAudio(clip)` returns a render path — substitutes it for an
audio clip, or marks a video `audioMuted` and emits a companion audio entry
(`derivedFrom`). `scheduleMediaClip` schedules one clip the same way for hosts
with their own media sources.

---

### Subpath: Icons

**Import:** `@bendyline/squisq/icons` — FontAwesome Free catalog + resolution.

```ts
const ICONS: IconEntry[]; // FontAwesome Free catalog
type IconFamily = 'brands' | 'solid' | 'regular';
interface IconEntry {
  name: string;
  family: IconFamily;
  label: string;
  keywords: string;
  unicode: string;
}

function looksLikeIconToken(token: string): boolean;
function resolveIcon(token: string): IconEntry | null;
function canonicalIconToken(entry: IconEntry): string; // shortest unambiguous token
function iconGlyph(entry: IconEntry): string; // rendered Unicode char
function suggestIcons(query: string, limit?: number): IconSuggestion[]; // default limit 50

// inline icon markers (also on the dedicated `@bendyline/squisq/icon-marker` subpath)
function iconMarker(family: IconFamily, name: string): string;
function hasIconMarker(value: string): boolean;
function stripIconMarkers(value: string): string;
function splitIconMarkers(value: string): IconTextRun[];
function iconClass(family: IconFamily, name: string): string; // e.g. 'fa-solid fa-rocket'
```

---

### Subpath: Recommend

**Import:** `@bendyline/squisq/recommend` — block-content profiler, template
recommendations for the editor's template picker, and the list-shape classifier
behind [lists that draw themselves](guide/markup.md#lists-that-draw-themselves).

```ts
function profileBlockContents(
  nodes: MarkdownBlockNode[],
  options?: { heading?: string },
): BlockContentProfile;
function recommendTemplatesForBlock(
  profile: BlockContentProfile,
  allNames: readonly string[],
): RecommendationResult;
// The one template an unannotated section takes, or undefined.
// `concepts: false` keeps every list a plain `list`.
function pickAutoTemplate(
  profile: BlockContentProfile,
  blockIndex?: number,
  options?: { concepts?: boolean },
): string | undefined;

// What a list is a picture of. `strong` rests on something the author wrote
// (a numbered list, dates in order, a heading that says "cycle") and is safe
// to apply; `weak` is only worth offering. `inputs` carries what the template
// needs beyond the items: a reversed order for layers or a pyramid, `versus`.
function classifyListShape(input: ListShapeInput): ListShapeResult;

// The other direction, for an author that has already chosen a drawing:
// whether the source says its ideas have that relationship. Cards, a process,
// a hub and key numbers always pass; a cycle, layers, a pyramid, a funnel, a
// Venn diagram and a matrix need the heading, the passage or the items to say so.
function shapeIsStated(
  template: string,
  evidence: {
    heading?: string;
    passage?: string;
    items: readonly string[];
    axes?: readonly [x?: string, y?: string];
  },
): boolean;
// What to draw when it does not: the same ideas, claiming less.
function unstatedShapeFallback(template: string): 'cards' | 'process' | undefined;

type ListShape =
  | 'figures' // → stats
  | 'timeline' // → process, drawn as a timeline
  | 'sequence' // → process
  | 'cycle'
  | 'nested' // → layers
  | 'hierarchy' // → pyramid
  | 'funnel'
  | 'contrast' // → cards with versus
  | 'overlap' // → venn
  | 'matrix'
  | 'hub'
  | 'parallel' // → cards
  | 'plain'; // → list
interface ListShapeInput {
  heading?: string;
  items: readonly string[]; // a nested item as "Label: detail"
  ordered?: boolean;
  intro?: string;
}
interface ListShapeResult {
  shape: ListShape;
  template: string;
  confidence: 'strong' | 'weak';
  inputs?: Record<string, unknown>;
  reason: string;
}

interface BlockContentProfile {
  hasImage: boolean;
  imageCount: number;
  hasVideo: boolean;
  hasBlockquote: boolean;
  hasList: boolean;
  hasTable: boolean;
  hasDate: boolean;
  hasNumberHighlight: boolean;
  wordCount: number;
  listShape?: ListShapeResult; // when the body is one list of two to six items
}
interface RecommendationResult {
  recommended: string[];
  rest: string[];
}
```

### Subpath: Narration

**Import:** `@bendyline/squisq/narration` — the narration/teleprompter engine.
Pure TS, zero dependencies, no DOM: audio arrives as mono `Float32Array` PCM
and every stage is a deterministic step function, so the whole pipeline is
Node-testable. Powers the editor's Narrate mode (voice-adaptive teleprompter)
and post-recording word/block timing refinement.

```ts
// Script model — Doc → ordered word tokens + per-block ranges.
// sourceText is canonical: charOffsets index into it and the timing
// sidecar stores it verbatim.
function buildNarrationScript(doc: Doc, options?: BuildScriptOptions): NarrationScript;
interface NarrationScript {
  sourceText: string;
  tokens: ScriptToken[]; // { text, charOffset, charEnd, blockId, blockIndex,
  //   syllables, spokenWordEquiv, pauseAfter: 0|1|2|3 }
  blocks: ScriptBlockRange[]; // { blockId, heading?, tokenStart, tokenEnd, charStart, charEnd }
  totalSyllables: number;
  cumulativeSyllables: number[];
}
function estimateSyllables(token: string): number;
function expectedSyllablesAt(script: NarrationScript, wordPos: number): number;
function wordPosAtExpectedSyllables(script: NarrationScript, syllables: number): number;
function wordIndexAtChar(script: NarrationScript, charOffset: number): number;
function wordIndexAtTime(words: WordTiming[], tSec: number): number;

// Streaming DSP (feed PCM hops; frames carry rms / bandEnergy / zcr).
function createFeatureState(sampleRate: number, config?: Partial<FeatureConfig>): FeatureState;
function featureStep(
  state: FeatureState,
  hop: Float32Array,
): { state: FeatureState; frames: FrameFeatures[] };
function extractFrameFeatures(
  pcm: Float32Array,
  sampleRate: number,
  config?: Partial<FeatureConfig>,
): FrameFeatures[];
function createVadState(config?: Partial<VadConfig>): VadState;
function vadStep(state: VadState, frame: FrameFeatures, config?: Partial<VadConfig>): VadState;
function createNucleiState(config?: Partial<NucleiConfig>): NucleiState;
function nucleiStep(
  state: NucleiState,
  frame: FrameFeatures,
  speaking: boolean,
  config?: Partial<NucleiConfig>,
): { state: NucleiState; onset: number | null };
function detectSyllableOnsets(
  frames: FrameFeatures[],
  vadFlags: boolean[],
  config?: Partial<NucleiConfig>,
): number[];

// Voice-adaptive pacing controller (pure step; halts on silence,
// tracks syllable rate, PI-corrected against cumulative syllables).
function createPacingState(startWordPos?: number): PacingState;
function pacingStep(
  state: PacingState,
  tick: PacingTick,
  script: NarrationScript,
  config?: Partial<PacingConfig>,
): PacingState;
function reanchorPacing(state: PacingState, wordPos: number, script: NarrationScript): PacingState;

// Live-session composition — one pure call per PCM hop.
function createNarrationSession(
  sampleRate: number,
  script: NarrationScript,
  config?: NarrationSessionConfig,
): NarrationSessionState;
function narrationSessionStep(
  state: NarrationSessionState,
  hop: Float32Array,
): NarrationSessionState;
function reanchorSession(state: NarrationSessionState, wordPos: number): NarrationSessionState;

// Live prompter trace (recorded by the UI during a take).
interface NarrationTrace {
  samples: { tMs: number; wordPos: number }[];
}
function traceWordPosAt(trace: NarrationTrace, tSec: number): number;
function downsampleTrace(trace: NarrationTrace, maxSamples: number): NarrationTrace;

// Offline refinement: banded DTW of detected syllables/gaps vs the
// script's expected syllable/pause slots → word timestamps + contiguous
// per-block ranges (endSec === next.startSec).
function alignNarration(input: AlignInput, config?: Partial<AlignConfig>): NarrationAlignment;
interface NarrationAlignment {
  words: WordTiming[]; // { tokenIndex, tSec, interpolated }
  blocks: NarrationBlockRange[]; // { blockId, heading?, blockIndex, charStart, charEnd, startSec, endSec }
  detectedSyllables: number;
  cost: number;
}

// The same result from a speech recognizer's timed text instead of the sound.
function alignTranscript(
  input: TranscriptAlignInput, // { script, segments, durationSec }
  config?: Partial<AlignConfig>,
): TranscriptAlignment; // NarrationAlignment + { matchedWords, spokenWords }
interface TranscriptSegment {
  text: string;
  startSec: number;
  endSec: number;
  words?: readonly TranscriptWord[]; // { text, startSec, endSec }; without them the time is shared out
}
```

All tuning configs (`FeatureConfig`, `VadConfig`, `NucleiConfig`,
`PacingConfig`, `AlignConfig`) are exported alongside frozen `DEFAULT_*`
defaults.

```ts
// Timing sidecar v3 (`<audio>.timing.json`) — word bookmarks + per-block ranges.
function buildNarrationTimingJson(
  script: NarrationScript,
  alignment: NarrationAlignment,
  durationSec: number,
  options?: BuildNarrationTimingOptions,
): NarrationTimingJsonV3;
function parseNarrationTimingJson(
  data: ArrayBuffer | Uint8Array | string,
): NarrationTimingJsonV3 | null;
interface BuildNarrationTimingOptions {
  cameraOffsetSec?: number;
  baseWpm?: number;
  // Provenance; default { name: 'squisq-teleprompter', method: 'dsp-align' }.
  generator?: NarrationTimingGenerator;
}
interface NarrationTimingGenerator {
  name: string;
  method: NarrationTimingMethod;
  baseWpm?: number;
  voice?: string; // the synthesized voice of a 'tts' take
}
// 'tts' = host-generated narration: block/sentence boundaries exact (each was
// synthesized separately), word times interpolated.
// 'transcript-align' = a recognizer's timed words matched to the script's.
type NarrationTimingMethod = 'dsp-align' | 'presenter-advance' | 'tts' | 'transcript-align';
function resolveNarrationTimingGenerator(
  options?: BuildNarrationTimingOptions,
): NarrationTimingGenerator;
```

Host guide for generated narration: `docs/narration-and-audio-export.md`.

---

### Subpath: Proof

**Import:** `@bendyline/squisq/proof` — proofing (grammar + spellcheck)
support. Pure and zero-dependency: engine-agnostic finding types, the
lint-kind → tier map, protected-span masking, joined-segment offset math, and
the frontmatter settings codec. The harper.js engine adapter and every piece
of UI live in `@bendyline/squisq-editor-react` (see its Proofing section and
`docs/proofing.md`).

```ts
// Finding model — offsets are UTF-16 code units into the linted string.
type ProofCategory = 'spelling' | 'grammar' | 'style';
interface ProofFinding {
  id: string; start: number; end: number;
  category: ProofCategory; kind: string;      // raw engine kind, e.g. 'Typo'
  message: string; originalText: string;      // staleness check before applying
  suggestions: { text: string; kind: 'replace' | 'remove' | 'insertAfter' }[];
}
type ProofDialect = 'American' | 'British' | 'Australian' | 'Canadian' | 'Indian';
const PROOF_DIALECTS: readonly ProofDialect[];

// harper LintKind (21 kinds) → squiggle tier; unknown future kinds → 'style'.
const LINT_KIND_CATEGORIES: Readonly<Record<string, ProofCategory>>;
function categorizeLintKind(kind: string): ProofCategory;

// {[…]} annotations blanked to equal-length spaces — every other offset stays
// byte-identical — and findings that intersect a blanked range are dropped.
interface BlankProtectedSpansOptions {
  /** Also blank fenced code blocks and inline code spans (markdown SOURCE only). */
  markdownCode?: boolean;
}
function blankProtectedSpans(
  text: string,
  options?: BlankProtectedSpansOptions,
): { text: string; blanked: ProofRange[] };
function dropMaskedFindings<T extends ProofRange>(findings: readonly T[], blanked: readonly ProofRange[]): T[];

// Many textblocks → ONE engine call: join with a paragraph separator, then
// map result spans back (null for spans touching separators / crossing segments).
const PROOF_JOIN_SEPARATOR: '\n\n';
function buildJoinedText(segments: readonly string[]): JoinedSegments;
function mapJoinedSpanToSegment(joined: JoinedSegments, start: number, end: number): SegmentSpan | null;

// Doc-level settings in frontmatter.
const PROOF_FRONTMATTER_KEYS: {
  enabled: { canonical: 'squisq-proofing'; legacy: 'proofing' };
  dialect: { canonical: 'squisq-proof-dialect'; legacy: 'proof-dialect' };
  dictionary: { canonical: 'squisq-proof-dictionary'; legacy: 'proof-dictionary' };
};
const DEFAULT_PROOF_SETTINGS: { enabled: true; dialect: 'American' };
function readProofingSettings(frontmatter?: Record<string, unknown>): ProofingSettings;
function resolveProofDialect(value: unknown): ProofDialect | undefined;
function parseProofDictionary(value: unknown): string[];
function formatProofDictionary(words: readonly string[]): string | null; // null = remove the key
```

### Subpath: `table` {#subpath-table}

**Import:** `@bendyline/squisq/table`

The tabular-data view + provider contract shared by the grid, the sidecar
readers, and exports.

```ts
// View-state grammar (rides `{[dataTable …]}` annotation params)
//   sort=Revenue:desc,Region          multi-term; :asc|:desc, default asc
//   filter=Region=West;Revenue>=1000  AND-only
//   text ops  = != ~ !~ ^~ $~         equals/contains/starts-with/ends-with,
//                                     case-INSENSITIVE; suffix * = case-sensitive
//   compare   > < >= <=               numeric on numeric columns, collator otherwise
//   blankness Notes="" / Notes!=""    empty value on =/!= matches blank cells
//                                     (the grid's Is empty / Is not empty)
// Names/values quote CSV-style ("" doubling — no backslashes; ^ $ * force quoting).
interface SortTerm {
  column: string;
  dir: 'asc' | 'desc';
}
interface FilterClause {
  column: string;
  op: FilterOp;
  value: string;
  caseSensitive?: boolean; // the * modifier (text ops only)
}
interface TableViewState {
  sort: SortTerm[];
  filter: FilterClause[];
}
interface ViewIssue {
  code:
    | 'data-view-unknown-column'
    | 'data-view-invalid'
    | 'data-summarize-invalid' // a summary param that could not be read
    | 'data-summarize-dropped'; // rows a summary had to leave out
  message: string;
}

// Never throws — bad terms drop with issues.
function parseTableViewState(
  sortRaw: string | undefined,
  filterRaw: string | undefined,
  headers: readonly string[],
): ParsedTableViewState; // { view, issues }
function serializeTableViewState(view: TableViewState): { sort?: string; filter?: string };
const EMPTY_TABLE_VIEW_STATE: TableViewState;
function isEmptyViewState(view: TableViewState): boolean;

// Reference implementation (filter → stable sort, blanks last); the
// grid-react worker kernel is parity-tested against it.
function applyTableViewState(
  headers: readonly string[],
  rows: readonly (readonly string[])[],
  view: TableViewState,
): AppliedTableView; // { rows, rowIds, unfilteredRowCount }

// Shared typing rules
function isNumericCellText(text: string): boolean; // finite, no leading zeros
function inferNumericColumn(rows: readonly (readonly string[])[], col: number): boolean;
function makeTableCollator(): Intl.Collator; // numeric-aware, locale default

// Async provider the grid pulls from (rowId = immutable source row index)
interface TableQueryProvider {
  describe(): Promise<TableSchema>;
  setView(view: TableViewState): Promise<TableViewResult>;
  rows(start: number, count: number): Promise<TableRowsPage>;
  applyEdits?(edits: TableCellEdit[]): Promise<TableEditResult>; // staleView: edit hit an
  //   active sort/filter column
  // Optional full-SOURCE distinct sweep of one column (value-picker UIs);
  // near-free on the columnar store's dictionary-encoded string columns.
  distinct?(col: number, limit: number): Promise<TableDistinctResult>;
  dispose(): void;
}
interface TableDistinctResult {
  values: string[]; // sorted, capped at `limit`
  totalDistinct: number; // may exceed values.length
  hasBlank: boolean;
}
```

---

## `@bendyline/squisq-react`

React component library for rendering docs, blocks, and controls. Depends on
`@bendyline/squisq` (core).

**Import:** `@bendyline/squisq-react`
**Styles:** `@bendyline/squisq-react/styles`
**Standalone bundle:** `@bendyline/squisq-react/standalone` (IIFE) and
`@bendyline/squisq-react/standalone-source` (the bundle as a string).
**Graph viewer:** `@bendyline/squisq-react/graph` (see [Graph viewer](#graph-viewer-squisq-reactgraph)).

### Components

#### `DocPlayer`

Main document player. Pass **either** a parsed `doc` **or** raw `markdown`
(parsed + converted internally); `doc` wins when both are given. When neither is
supplied the player renders a minimal themed empty state instead of crashing.
`basePath` is optional and defaults to `'.'`.

> **v1.5 breaking:** the old `script` prop is now `doc`, and the `audioProvider`
> prop is now `audioController` (its type `AudioProvider` was renamed to
> `AudioController`). A new `markdown?: string` prop lets you pass source text
> directly: `<DocPlayer markdown={src} />`.

```ts
interface DocPlayerProps {
  doc?: Doc; // wins over `markdown` when both are given
  markdown?: string; // parsed via markdownToDoc(parseMarkdown(markdown)) when `doc` is absent; slideshow and video then run buildPreviewDoc
  basePath?: string; // default '.'
  renderMode?: boolean; // default false — headless capture mode
  animationsEnabled?: boolean; // default true — false removes layer animations + block transitions
  onRenderAPIReady?: (api: SquisqRenderAPI | null) => void;
  renderVideoFrameSelector?: RenderVideoFrameSelector; // render mode: host-supplied video frames (declined videos are seeked)
  autoPlay?: boolean; // default false
  loop?: boolean; // default false — restart automatically in Video mode
  onEnded?: () => void;
  onTimeUpdate?: (time: number) => void;
  audioController?: AudioController;
  showControls?: boolean; // default true
  showScrubber?: boolean; // default false (only when showControls=false)
  renderSlideshowControls?: (controls: SlideshowControlsProps) => ReactNode; // slideshow: host-drawn controls in place of the overlay pill
  renderPlaybackControls?: (controls: PlaybackControlsProps) => ReactNode; // video: host-drawn controls (e.g. DocControlsCompact) in place of the overlay
  muted?: boolean; // default false
  captionsEnabled?: boolean; // default true
  onCaptionsToggle?: (enabled: boolean) => void;
  onPlaybackStateChange?: (state: PlaybackState) => void;
  onControlsReady?: (controls: PlaybackActions & { play(): void; pause(): void }) => void;
  isFullscreen?: boolean; // default false
  onFullscreenToggle?: () => void;
  onBlockMarkers?: (markers: BlockMarker[]) => void;
  forceViewport?: ViewportConfig;
  theme?: Theme; // default: the document's own theme (resolveThemeForDoc)
  motion?: MotionSpec | null; // motion profile override; default: doc `motion` → frontmatter → theme.renderStyle.motionProfile → 'calm'
  surface?: SurfaceScheme | 'auto';
  displayMode?: DisplayMode; // default 'video'
  dashboardLayout?: string; // dashboard mode: layout id or 'auto' (overrides doc frontmatter)
  dashboardShowTitle?: boolean; // dashboard mode: title-band override
  dashboardStyle?: DashboardStyleId; // dashboard mode: cell style variant
  dashboardDocumentTitle?: string; // dashboard mode: host title fallback (file name)
  showCoverSlide?: boolean; // default true
  coverVisible?: boolean; // controlled cover cursor for synchronized audience mirrors
  captionStyle?: CaptionStyle; // default 'standard'
  enableSwipe?: boolean; // default true — drag-to-swipe navigation in slideshow mode
  showCodeCopyButton?: boolean; // default false; rich page/flashcard content
  onCopyCode?: CodeBlockCopyHandler; // host clipboard adapter; browser fallback when omitted
}
```

#### `BlockRenderer`

SVG-based renderer for a single (expanded) block. Its default viewport is
1920×1080; import the shared `VIEWPORT_PRESETS.landscape` value from
`@bendyline/squisq/doc` when a caller needs that configuration explicitly.

```ts
interface BlockRendererProps {
  block: Block;
  blockTime: number;
  basePath: string;
  isEntering?: boolean;
  isExiting?: boolean;
  transition?: Transition;
  viewport?: { width: number; height: number };
  isPlaying?: boolean;
  animationsEnabled?: boolean; // default true
}
```

#### Other components

| Component               | Summary                                                                                                                                                                                                |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `DocPlayerWithSidebar`  | `DocPlayer` composed with `DocControlsSidebar`.                                                                                                                                                        |
| `LinearDocView`         | The "Page" rendition: theme-art-directed, variable-height HTML sections via core `materializePageSections`; SVG only for spatial canvas embeds (`LinearDocViewProps`).                                 |
| `DashboardView`         | The "Dashboard" rendition: one static canvas of per-cell `BlockRenderer`s (plus each cell's `style` chrome) via core `materializeDashboard`; publishes a minimal render API for single-frame capture.  |
| `FlashcardView`         | The "Flashcards" rendition: progressively revealed basic cards and multiple-choice quizzes via core `materializeFlashcards`; includes shuffle, self-rating, retry-missed, and keyboard study controls. |
| `PageSectionView`       | Dispatches one `PageSection` to its section layout component.                                                                                                                                          |
| `CanvasSection`         | Responsive SVG embed for spatial sections (diagram/tree/map/…).                                                                                                                                        |
| `MarkdownRenderer`      | Renders `MarkdownBlockNode[]` as React (`MarkdownRendererProps`).                                                                                                                                      |
| `CaptionOverlay`        | Standard caption overlay bound to `CaptionTrack` + `currentTime`.                                                                                                                                      |
| `SocialCaptionOverlay`  | Large centered TikTok/Reels-style word-by-word captions, at most two rows.                                                                                                                             |
| `DocProgressBar`        | Block progress indicator with seek. `variant="inline"` is the compact, host-colored timeline.                                                                                                          |
| `DocControlsOverlay`    | Restart, play/pause, time, timeline, block counter, captions and fullscreen over the bottom of the player.                                                                                             |
| `DocControlsCompact`    | One short row of playback controls with an inline timeline, in the host's own colors (`--squisq-player-*`); for a host's chrome, such as the editor's status bar.                                      |
| `DocControlsBottom`     | Bottom bar with progress + counter.                                                                                                                                                                    |
| `DocControlsSidebar`    | The same controls without the timeline, as a vertical strip beside the player.                                                                                                                         |
| `DocControlsSlideshow`  | Minimal slideshow controls (arrows + counter).                                                                                                                                                         |
| `InlineVideoPlayer`     | Native `<video>` wrapper resolving `src`/`poster` via `MediaContext`; `label` names it. `MarkdownRenderer` uses it for raw `<video>` and for `![alt](clip.mp4)`.                                       |
| `InlineAudioPlayer`     | Native `<audio>` wrapper resolving `src` via `MediaContext`; `label` names it. `MarkdownRenderer` uses it for raw `<audio>` and for `![alt](bell.mp3)`.                                                |
| `AnimatedImageControls` | Play/pause pill + paused still frame over an animated GIF/WebP/APNG `<img>`; driven by `useAnimatedImage`. `MarkdownRenderer` images and the editor's image node use it.                               |
| `JsonView`              | Read-only viewer for a JSON value bound to a Squisq-annotated schema.                                                                                                                                  |

`MarkdownRenderer` leaves two decisions to its host:

```ts
interface MarkdownRendererProps {
  // …
  onLinkClick?: (href: string, event: MouseEvent<HTMLElement>) => void;
  videoEmbeds?: 'player' | 'link'; // default 'player'
}
```

`onLinkClick` is called for every link that is followed with a click, the middle
button or Enter, Markdown or HTML. The browser follows it, too, unless the handler
calls `event.preventDefault()`. `videoEmbeds: 'link'` shows a link where a hosted
video's player would be.

```ts
// Quotes painted in what an element shows, whatever drew it.
function useQuoteHighlights(
  root: RefObject<Element>,
  quotes: readonly string[],
  options?: { name?: string }, // default 'squisq-quote'
): readonly (Range | null)[]; // where each one is

// The person's selection as a passage to quote, or null.
function selectedQuote(root: Element, selection?: Selection | null): string | null;
```

The hook paints through the CSS Custom Highlight API, so the content stays as it
is. `/styles` has a rule for `::highlight(squisq-quote)`, which a host can
replace. Without the API nothing is painted, and the ranges are still returned.

```ts
interface LinearDocViewProps {
  doc?: Doc; // wins over `markdown` when both are given
  markdown?: string; // parsed internally when `doc` is absent (empty container otherwise)
  basePath?: string;
  viewport?: ViewportConfig; // aspect for embedded canvas sections
  theme?: Theme; // default: the document's own theme; theme.pageStyle art-directs the page
  animationsEnabled?: boolean; // default true
  surface?: SurfaceScheme | 'auto';
  thinMargins?: boolean;
  imageDisplayMode?: ImageDisplayMode; // 'inline' (default) | 'thumbnail'
  globalKeyboardShortcuts?: boolean; // default false
  showCover?: boolean; // default true — hero from doc.startBlock (deduped vs an authored title)
  variant?: PageVariant; // 'page' (default, art-directed site) | 'document' (report register, below)
  transformPage?: PageTransformHints; // page hints from the active Summarize style
  showCodeCopyButton?: boolean; // default false
  onCopyCode?: CodeBlockCopyHandler;
  className?: string;
}
```

`variant: 'document'` renders the Page rendition as a working document —
reports, notes, previews in a side panel. The cover becomes a left-aligned,
title-only masthead (no hero image; the lead paragraph stays in the body
with its inline formatting; a title lifted from an H2 stays where it was
written). Blocks that were only _auto-picked_ into a template render as the
prose they came from, while authored `{[template]}` annotations still render
as typed sections. Backgrounds, dividers, accent rotation, shadows, and
eyebrow numbering are flattened (`resolvePageStyle(theme, hints, 'document')`),
the base size is 15px, and every size is in `em`, so a host scales the whole
page with one font size. Each titled section carries `data-heading-level`,
and titles size by that level, whichever section kind renders them. The
wrapper class is `squisq-page--document`; `materializePageSections` takes the
same `variant` option.

```ts
interface DashboardViewProps {
  doc: Doc;
  theme?: Theme; // default: the doc's own theme resolution (resolveThemeForDoc)
  viewport?: ViewportConfig; // canvas; default landscape
  layout?: string; // layout id or 'auto'; overrides doc frontmatter
  showTitle?: boolean; // title-band override (default true when a title resolves)
  documentTitle?: string; // host title fallback (typically the file name)
  basePath?: string; // default '.'
  animationsEnabled?: boolean; // default true (ambient motion in cells)
  muted?: boolean; // default true — cell video layers render as paused posters
  renderMode?: boolean; // publish the capture-readiness render API
  onRenderAPIReady?: (api: SquisqRenderAPI | null) => void;
  className?: string;
}

interface FlashcardViewProps {
  doc: Doc;
  theme?: Theme;
  basePath?: string;
  source?: 'auto' | 'explicit'; // default auto
  shuffle?: boolean; // default false
  globalKeyboardShortcuts?: boolean; // default false
  showCodeCopyButton?: boolean;
  onCopyCode?: CodeBlockCopyHandler;
  fenceRenderers?: FenceRendererMap;
  viewport?: ViewportConfig; // rich visual materialization; default landscape
  density?: 'comfortable' | 'compact'; // default comfortable
  className?: string;
  renderControls?: (controls: FlashcardControls) => ReactNode; // host-drawn controls in place of the deck's toolbar and footer
  kinds?: ('basic' | 'multiple-choice')[]; // study only these kinds
  onRate?: (event: FlashcardRateEvent) => void; // a basic card rated
  onAnswer?: (event: FlashcardAnswerEvent) => void; // a multiple-choice card answered (choiceId null: shown unchosen)
  onComplete?: (event: FlashcardCompleteEvent) => void; // a session finished, with each card's rating
}
// Every event names its card as { id, kind, sourceBlockId, ownerBlockId? }; `id`
// lasts, so a host can keep progress against it. DocPlayer takes the same options
// as `flashcards`, the standalone player as `MountOptions.flashcards`, and
// EditorShell takes the callbacks as `flashcardStudy`.
// FlashcardControls: cardIndex, cardCount, revealed, finished, cardKind,
// lastCard, progress (0–1), shuffled, missedCount, canGoBack, and the actions
// previous(), next() (reveal, or go on unrated), rate('again' | 'got-it'),
// toggleShuffle(), restart(), retryMissed(). The end-of-session summary keeps
// its own Retry missed / Study again buttons.
// The canvas is width-driven by default. Its width is
// `var(--squisq-dashboard-fit-width, 100%)` and the root exposes
// `--squisq-dashboard-aspect` (width/height as a number), so a host with a
// definite-height box can contain-fit the whole dashboard:
//   .host { container-type: size; }
//   .host .squisq-dashboard {
//     --squisq-dashboard-fit-width: min(100%, calc(100cqh * var(--squisq-dashboard-aspect)));
//   }
// The editor preview does exactly this, so portrait/square dashboards scale
// down to stay fully visible instead of clipping.

interface MarkdownRendererProps {
  nodes: MarkdownBlockNode[];
  className?: string;
  basePath?: string; // default '.'
  htmlPolicy?: HtmlPolicy;
  linkSchemes?: readonly string[];
  theme?: Theme;
  showCodeCopyButton?: boolean; // default false
  onCopyCode?: CodeBlockCopyHandler;
}

type CodeBlockCopyHandler = (code: string, context: { language?: string }) => void | Promise<void>;

interface JsonViewProps {
  schema: SquisqAnnotatedSchema;
  value: unknown;
  theme?: Theme; // default DEFAULT_THEME
  surface?: SurfaceScheme | 'auto';
  density?: 'comfortable' | 'compact'; // default 'comfortable'
  className?: string;
}
```

### Layers

SVG layer components used internally by `BlockRenderer`, exported for custom
rendering: `ImageLayer`, `TextLayer`, `ShapeLayer`, `PathLayer`, `VideoLayer`,
`TableLayer`, `MapLayer`, `TreeLayer`, `MermaidLayer`, `SvgLayer`. Each takes
`{ layer, viewport, blockTime }` (image/video/map also take `basePath`; video
also takes `isPlaying`).

### Timed-Media

```ts
// An <audio>/<video> per scheduled clip, or two that alternate for a clip with cuts;
// seeks/plays those active at currentTime. Presentation props (`presentation`, `pipSize`,
// `pipShape`, `pipPosition`, …) place the video.
interface MediaClipLayerProps {
  schedule: ScheduledClip[];
  currentTime: number;
  isPlaying: boolean;
  basePath: string;
  renderMode?: boolean; // default false
  muted?: boolean; // default false
  /* … */
}
function MediaClipLayer(props: MediaClipLayerProps): JSX.Element;

interface MediaScheduleController {
  renderClips: ScheduledClip[]; // the schedule, as passed in
  activeIds: Set<string>; // clips that contain currentTime
}
function useMediaSchedule(schedule: ScheduledClip[], currentTime: number): MediaScheduleController;
```

### Hooks

```ts
function useDocPlayback(
  script: Doc | null,
  currentTime: number,
  options?: {
    viewport?: ViewportConfig;
    theme?: Theme;
    onSeek?: (time: number) => void;
    /* … */
  },
): {
  // Not the PlaybackState / PlaybackActions below, which the controls draw from.
  currentBlock: Block | null;
  currentBlockIndex: number;
  previousBlock: Block | null;
  isEntering: boolean;
  isExiting: boolean;
  blockTime: number;
  blockProgress: number;
  docProgress: number;
  blocks: Block[];
  nextBlock(): void;
  prevBlock(): void;
  goToBlock(index: number): void;
  suppressOutgoingForNextBlock(blockId: string): void;
};
function useAudioSync(
  audioRef: RefObject<HTMLAudioElement>,
  audioTrack: AudioTrack | undefined,
  basePath?: string,
): AudioController;
function useViewportOrientation(): {
  viewport: ViewportConfig;
  orientation: ViewportOrientation;
  windowSize: { width: number; height: number };
};
function useAutoSurface(enabled: boolean): SurfaceScheme; // live-tracks prefers-color-scheme

// Media context
const MediaContext: React.Context<MediaProvider | null>;
function useMediaProvider(): MediaProvider | null;
function useMediaUrl(relativePath: string, basePath: string): string;

// Animated images: inspects blob:/data:/same-origin sources once (never a
// cross-origin fetch), starts paused under prefers-reduced-motion, and replays
// from the first frame via a fresh object URL. Pass resolvedUrl '' while resolving.
function useAnimatedImage(src: string, resolvedUrl: string): AnimatedImagePlayback;
interface AnimatedImagePlayback {
  info: AnimatedImageInfo | null;
  animated: boolean;
  displaySrc: string; // the URL to put on the <img>
  status: 'playing' | 'paused' | 'ended';
  play(): void; // from the first frame
  pause(): void;
}
```

### Types & Utilities

```ts
type DisplayMode =
  'video' | 'slideshow' | 'linear' | 'page' | 'narrate' | 'dashboard' | 'flashcards';
type CaptionStyle = 'standard' | 'social';
type CaptionMode = 'off' | 'standard' | 'social';
type ControlsLayout = 'overlay' | 'sidebar' | 'bottom';
type ImageDisplayMode = 'inline' | 'thumbnail';

interface PlaybackState {
  isPlaying: boolean;
  currentTime: number;
  totalDuration: number;
  isCoverVisible?: boolean;
  currentBlockIndex: number;
  totalBlocks: number;
  docProgress: number;
  hasCaptions: boolean;
  captionsEnabled: boolean;
  captionMode: CaptionMode;
  currentBlock: Block | null; /* … */
}
interface PlaybackActions {
  toggle(): void;
  restart(): void;
  seekTo(time: number): void;
  setCaptionsEnabled(enabled: boolean): void;
  cycleCaptionMode(): void;
  toggleFullscreen?(): void;
}
interface BlockMarker {
  block: Block;
  index: number;
  position: number;
  title: string;
  isSectionStart: boolean;
}

// v1.5: the audio-controller type was renamed from `AudioProvider` to `AudioController`.
type AudioController = AudioState & AudioActions;
interface SquisqRenderAPI {
  seekTo(time: number): Promise<void>;
  getRenderedTime(): number;
  getDuration(): number;
  getBlocks(): RenderBlockInfo[];
  getAudioSegments(): RenderAudioSegmentInfo[];
  getCaptions(): RenderCaptionInfo[];
  getChapters(): RenderChapterInfo[];
  showCover(): Promise<void>;
  hideCover(): Promise<void>;
  hasCoverBlock(): boolean;
}
// Resolve true once `video`'s pixels for `targetTime` are ready to draw (the
// host draws them in place of the element), or false to let the player seek it.
type RenderVideoFrameSelector = (video: HTMLVideoElement, targetTime: number) => Promise<boolean>;
function formatTime(seconds: number): string; // "M:SS"
function getAnimationStyle(
  animation: Animation | undefined,
  currentTime?: number,
): { className: string; style: object };
function getTransitionClass(
  type: TransitionType,
  entering: boolean,
  direction?: TransitionDirection,
): string;
```

### Styles & Standalone Bundle

```ts
interface MountOptions {
  mode?: 'slideshow' | 'video' | 'static' | 'dashboard' | 'flashcards';
  dashboard?: {
    layout?: string;
    title?: boolean;
    style?: DashboardStyleId;
    documentTitle?: string;
  }; // dashboard mode only
  basePath?: string;
  images?: Record<string, string>;
  audio?: Record<string, string>;
  theme?: Theme;
  autoPlay?: boolean;
  renderMode?: boolean;
  animationsEnabled?: boolean; // default true; media and timing remain active
  captionStyle?: 'standard' | 'social';
}
interface SquisqPlayerHandle {
  readonly element: Element;
  readonly renderAPI: Promise<SquisqRenderAPI | null>;
  getRenderAPI(): SquisqRenderAPI | null;
  unmount(): void;
}
```

Import `@bendyline/squisq-react/styles` for the DocPlayer animation + `<JsonView>`
stylesheet. `@bendyline/squisq-react/standalone-source` exports a single
constant, `PLAYER_BUNDLE: string` — an IIFE that boots a complete player into a
host page (consumed by `formats/html` and `squisq-cli`). The runtime IIFE at
`@bendyline/squisq-react/standalone` exposes a global `SquisqPlayer` with
`mount`, `getHandle`, `unmount`, and `version`. `mount()` returns an
instance-scoped `SquisqPlayerHandle`; in render mode, await
`handle.renderAPI`. `getHandle(element)` retrieves that exact mounted instance.
`mode: 'dashboard'` mounts the one-canvas Dashboard rendition sized to the
host element's box; in render mode it publishes a minimal render API whose
`seekTo` resolves once assets have settled (the single-frame capture
contract), with `getDuration() === 0` and no cover.

### Graph viewer (`squisq-react/graph`)

Draws a graph laid out by `@bendyline/squisq-graph` as boxes and routed
arrows, with pan, zoom, selection, hover emphasis and keyboard navigation. A
subpath of its own: the root entry and the standalone players never load it.

```ts
<DiagramViewer
  layout={layout}                 // LayoutResult from layoutGraph / useGraphLayout
  nodes={[{ id, label, detail?, badge?, tone?, fill?, expandable?, expanded?, title? }]}
  edges={[{ id, weight?, dashed?, bidirectional?, tone?, title? }]}
  selectedIds={ids} onSelectionChange={setIds}   // click; shift/⌘ adds; background clears
  onNodeActivate={open}           // double-click or Enter
  onContainerToggle={(id, expanded) => …}        // chevron click or Space
  onEdgeClick={…} onHoverChange={…}
  highlightIds={hits}             // keep these bright, dim the rest
  wheel="zoom"                    // or 'scroll-unless-modifier' inside a scrolling page
  ariaLabel="Dependencies" describeNode={(id) => …}
/>
// ref: { fit(), focus(ids), reveal(id), keepInPlace(id), zoomBy(factor) } — a toggled node
// is held where it was on screen through the next layout

useGraphLayout(graph, options?, { engine?, slowAfterMs? })
//  → { layout, pending, slow, error, signature } — cached by graphSignature,
//    superseded layouts aborted, the previous layout kept while a new one runs
graphNodeSize({ label, detail?, badge?, expandable? }, { minWidth?, maxWidth? }) // → { width, height }
estimateTextWidth(text, fontSize?); truncateToWidth(text, maxWidth, fontSize?)
```

Keys: arrows move the selection, `]` / `[` follow outgoing / incoming edges,
Enter opens, Space toggles, Escape clears, `f` or `0` fits, `+` / `-` zoom.
Panning and zooming re-render nothing inside the drawing, and hover and
selection are a generated stylesheet, so neither re-renders it either. Above
600 nodes only what is near the screen is drawn. Labels, details and badges
drop out as the drawing shrinks. Colors are custom properties with light
fallbacks (`--squisq-graph-node-bg`, `--squisq-graph-text`,
`--squisq-graph-edge`, `--squisq-graph-container-bg`,
`--squisq-graph-tone-<tone>`, …) that a host sets on an ancestor.

---

## `@bendyline/squisq-grid-react`

Virtualized data grid for sidecar tables. Depends on `@bendyline/squisq`
(core) + `@tanstack/react-virtual`; peers `react`/`react-dom` (^18 || ^19).
The editor's data card imports it lazily — hosts can also mount it directly.

**Import:** `@bendyline/squisq-grid-react`
**Styles:** `@bendyline/squisq-grid-react/styles` (every color and shadow is a `var(--squisq-grid-*, <literal>)` token; the editor's chrome palette aliases them)

```tsx
// The component: row-virtualized, sticky sortable/filterable header,
// rectangular selection + TSV/HTML clipboard, inline editor with kind
// coercion, dirty/save bar, staleView refresh, ARIA grid roles.
function DataGrid(props: {
  provider: TableQueryProvider; // from @bendyline/squisq/table
  journal?: EditJournal; // present = editable
  view: TableViewState;
  onViewChange?: (view: TableViewState) => void;
  viewPersisted?: boolean; // false → "view not saved to document" hint
  onSave?: () => void | Promise<void>;
  saving?: boolean;
  height?: number; // default 420, drag-resizable
  readOnlyReason?: string; // whole-grid lock (e.g. parquet)
  isCellLocked?: (rowId: number, col: number) => boolean; // per-cell lock (XLSX formula/date)
  lockedReason?: string;
  formulaSupport?: FormulaSupport; // engine-backed =formula editing
  onCellEdited?: (edit: TableCellEdit) => void; // mirror value edits into an engine
  // Subscribe to edits that reach the provider without this grid (another grid over the same
  // cells and journal), so that it shows them; returns the unsubscribe function
  onOutsideEdits?: (
    listener: (edits: readonly TableCellEdit[], result: TableEditResult) => void,
  ) => () => void;
  extraDirtyCount?: number; // unsaved formula edits, for the save bar
  onDiscardExtra?: () => void | Promise<void>;
  className?: string;
}): ReactElement;

// Formula editing seam: a cell with a formula edits as `=source`; committed
// `=` drafts route through commitFormula, whose updates (edited cell +
// recalculated dependents) apply to the provider and the visible cache.
interface FormulaSupport {
  getFormula(rowId: number, col: number): string | undefined;
  commitFormula(rowId: number, col: number, formula: string): Promise<FormulaCommitResult>;
}
interface FormulaCommitResult {
  ok: boolean;
  error?: string;
  updates?: TableCellEdit[];
}

// The store: in-house columnar engine implementing TableQueryProvider.
// Runs in a Web Worker built from a zero-import kernel shipped via
// Function.prototype.toString → Blob URL (CSP: worker-src blob:), or
// in-process via { forceLocal: true } (SSR/tests).
class TableStoreClient implements TableQueryProvider {
  constructor(table: IngestTable, options?: { forceLocal?: boolean });
}
interface IngestTable {
  headers: string[];
  cells: IngestCell[][]; // IngestCell = string|number|boolean|null
  hints?: ({ kind: 'number' | 'boolean' | 'date' } | undefined)[];
}

// Unsaved edits, keyed by immutable source rowId; batches are the undo unit.
class EditJournal {
  get dirtyCount(): number;
  get canUndo(): boolean;
  get canRedo(): boolean;
  isDirty(rowId: number, col: number): boolean;
  commit(entries: JournalEntry[]): void;
  undo(): (TableCellEdit & { formula?: string })[]; // inverse edits for the store
  redo(): (TableCellEdit & { formula?: string })[]; // `formula`: enter it too
  entries(): JournalEntry[]; // value edits to save; the host saves formulas
  clear(): void;
}
function journalFor(path: string, revision: number): EditJournal; // module cache — widget
function discardJournal(path: string): void; //   remounts keep edits
```

---

## `@bendyline/squisq-graph`

Graph layout: a compound layered layout with orthogonal edge routing. Zero
runtime dependencies; browser + Node; deterministic (ties broken by input
order).

**Import:** `@bendyline/squisq-graph` (worker script: `@bendyline/squisq-graph/worker`)

```ts
interface LayoutGraph {
  nodes: { id: string; width: number; height: number; parent?: string }[]; // parent → container
  edges: { id: string; source: string; target: string; weight?: number }[];
}
interface LayoutOptions {
  direction?: 'right' | 'down'; // default 'right'
  nodeSpacing?: number; // 20 — between neighbors in one layer
  layerSpacing?: number; // 48 — minimum gap between layers (widened for routing tracks)
  edgeSpacing?: number; // 8 — between parallel edge runs
  componentSpacing?: number; // 40 — between unconnected parts
  containerPadding?: Partial<{ top: number; right: number; bottom: number; left: number }>;
  aspectRatio?: number; // 1.6 — target when packing unconnected parts
  orderingSweeps?: number; // 24
  placementSweeps?: number; // 12
  portSharing?: 'neighbor' | 'container'; // border ports per outside neighbor, or one per side; edges against the flow take their own
  integerCoordinates?: boolean; // character grids
}
function layoutGraph(graph: LayoutGraph, options?: LayoutOptions): LayoutResult;
//  → { nodes: { id, x, y, width, height, container }[],   // absolute top-left, input order
//      edges: { id, source, target, points, reversed }[], // axis-aligned, source → target
//      width, height, stats: { crossings, reversedEdges, dummyNodes, droppedEdges } }

function graphSignature(graph: LayoutGraph, options?: LayoutOptions): string; // cache key
function polylinePath(points: Point[], options?: { radius?: number; precision?: number }): string;
function pointAlongPolyline(points: Point[], fraction: number): { x; y; angle };
function polylineLength(points: Point[]): number;

// Same layout behind a promise; the worker engine spawns lazily, runs one
// request at a time, ends the worker on abort or timeout (default 20 s), and
// falls back to the calling thread when no worker can start.
interface GraphLayoutEngine {
  readonly mode: 'inline' | 'worker';
  layout(graph, options?, request?: { signal?: AbortSignal }): Promise<LayoutResult>;
  dispose(): void;
}
function createInlineLayoutEngine(): GraphLayoutEngine;
function createWorkerLayoutEngine(options?: {
  workerFactory?: () => Worker; // e.g. Vite: new (await import('…/worker?worker')).default()
  transport?: () => GraphWorkerTransport; // tests: createLocalLayoutTransport
  requestTimeoutMs?: number;
}): GraphLayoutEngine;
```

Edges a layout cannot draw — unknown endpoints, self-loops, a container linked
to its own contents — are dropped and counted in `stats.droppedEdges`.

---

## `@bendyline/squisq-calc`

Spreadsheet calculation: the engine adapter contract, an Excel formula
parser, and the pure-TS in-house evaluator tier. Zero runtime dependencies;
browser + Node. The high-fidelity IronCalc backend implements the same contract
behind its own [subpath](#subpath-ironcalc).

**Import:** `@bendyline/squisq-calc`

```ts
// Values: null = empty cell; errors are branded objects, never strings.
type CalcValue = number | string | boolean | CalcErrorValue | null;
type CalcErrorCode =
  '#DIV/0!' | '#N/A' | '#NAME?' | '#NULL!' | '#NUM!' | '#REF!' | '#VALUE!' | '#SPILL!' | '#CALC!';
function calcError(code: CalcErrorCode): CalcErrorValue;
function isCalcError(value: unknown): value is CalcErrorValue;

// The adapter contract (Formualizer vocabulary). Budgets are mandatory:
// evaluation stops honestly at maxEvalTimeMs/maxWorkUnits and reports
// dirtyRemaining instead of hanging the host.
type Staleness = 'current' | 'dirty' | 'neverEvaluated';
type SpillRole = 'anchor' | 'member' | 'none';
interface CalcEngine {
  readonly capabilities: CalcEngineCapabilities; // functions, landmines declared
  loadWorkbook(seed: CalcWorkbookSeed): Promise<void>;
  setCellValue(addr: CalcCellAddress, value: CalcScalar | null): void;
  setCellFormula(addr: CalcCellAddress, formula: string): void; // no leading '='
  clearCell(addr: CalcCellAddress): void;
  // Reads are async so an engine can live in a worker.
  getCell(addr: CalcCellAddress): Promise<CalcCellState>; // value, staleness, spillRole, volatile
  getCells(addrs: readonly CalcCellAddress[]): Promise<CalcCellState[]>;
  evaluateAll(budgets?: CalcBudgets): Promise<CalcEvaluationResult>;
  //  → { status: 'complete'|'budget-exceeded'|'cycle-error', dirtyRemaining, cycleCells, … }
  evaluateFormula(formula: string, context?: CalcCellAddress): Promise<CalcValue>; // values-context
  precedentsOf(addr: CalcCellAddress): Promise<CalcRangeAddress[]>;
  dependentsOf(addr: CalcCellAddress): Promise<CalcCellAddress[]>;
  dispose(): void;
}

// The in-house tier: ~120 functions (lookup/aggregate/logical/text/info/date),
// explicit-stack topological recalc (no recursion overflow), whole-column
// ranges clamped to used extent, cyclePolicy 'error' (#CALC!) | 'iterate'
// (Excel defaults 100 × 0.001), injectable clock for NOW/TODAY.
function createInHouseEngine(config?: CalcEngineConfig): CalcEngine;
interface CalcEngineConfig {
  date1904?: boolean; // epoch; 1900 system keeps the leap bug
  cyclePolicy?: 'error' | 'iterate';
  iterateMaxIterations?: number;
  iterateMaxChange?: number;
  budgets?: CalcBudgets; // { maxEvalTimeMs?, maxWorkUnits? }
  now?: () => Date;
}

// The same tier behind a Web Worker. `workerFactory` is for bundlers, such as Vite's
// `@bendyline/squisq-calc/worker?worker`; `transport` replaces the worker altogether
// (createLocalCalcTransport runs it in-process).
function createWorkerCalcEngine(options?: WorkerCalcEngineOptions): Promise<CalcEngine>;
interface WorkerCalcEngineOptions extends SerializableEngineConfig {
  transport?: CalcWorkerTransport;
  workerFactory?: () => Worker;
  requestTimeoutMs?: number;
}
function createLocalCalcTransport(): CalcWorkerTransport;

// Formula language (exposed for tooling)
function parseFormula(source: string): Expr; // throws CalcParseError
function collectReferences(
  expr: Expr,
  defaultSheet: string,
): { ranges: CalcRangeAddress[]; names: string[] };

// Value semantics shared with adapters + the oracle
function compareValues(a: CalcValue, b: CalcValue): number | CalcErrorValue;
function toNumber(v: CalcValue): number | CalcErrorValue; // Excel coercion
function serialFromDateParts(y: number, m: number, d: number, date1904: boolean): number | null;
function isoFromSerial(serial: number, date1904: boolean): string | null;
function serialFromIso(text: string, date1904: boolean): number | null;
```

In the editor, the data card's XLSX formula sessions run on this contract:
`EditorShell`'s `calcEngineFactory?: (config: CalcEngineConfig) =>
Promise<CalcEngine>` swaps the backend (default: `createInHouseEngine`; a
factory failure falls back to it). The dev site's Advanced options dialog
demonstrates the switch with IronCalc.

The corpus cached-value oracle (`tests/corpus/calcOracle.test.ts`) is the
release gate: every eligible real-world formula evaluates in values context
and must match its cached result (relative ε 5e-8).

---

### Subpath: IronCalc backend {#subpath-ironcalc}

IronCalc behind the same `CalcEngine` contract, in the same package.
`@ironcalc/wasm` is an **optional peer** of this subpath reached only via
dynamic import — zero wasm bytes until a host creates an engine, and the
ROOT entry never references it (guardrail-tested like harper.js).

**Import:** `@bendyline/squisq-calc/ironcalc`

```ts
function createIronCalcEngine(options?: IronCalcEngineOptions): Promise<CalcEngine>;
function isIronCalcAvailable(): Promise<boolean>;
interface IronCalcEngineOptions extends CalcEngineConfig {
  wasmSource?: unknown; // wasm bytes/URL; Node hosts MUST pass bytes
  locale?: string; // default 'en'; a non-English locale rejects
  timezone?: string; // default 'UTC'
  date1904?: boolean; // true rejects: IronCalc knows only the 1900 epoch
  now?: () => Date; // ignored: NOW and TODAY read the system clock
  cyclePolicy?: 'error' | 'iterate'; // ignored, like the iteration limits: always 'error'
}
```

Adapter facts: budgets are PRE-FLIGHT (`maxWorkUnits` caps the dirty-formula
count; a measured `maxEvalTimeMs` overrun makes the NEXT batch refuse — a
wasm `evaluate()` in flight cannot be interrupted); graph queries derive
from squisq-calc's parser; defined names must be sheet-qualified absolute
references (`Sheet1!$A$1`); numbers from formulas have 15 significant digits;
`loadWorkbook` rejects a 1904 workbook; `evaluateFormula` uses a scratch cell
and costs a full recalculation — prefer the in-house tier for preview workloads.

---

## `@bendyline/squisq-formats`

Document format converters. Uses `MarkdownDocument` from core as the pivot
representation: imports parse a file into a `MarkdownDocument` (plus extracted
assets via the `xxxToContainer` variants), exports serialize from one.
Conversions preserve structure and most of the flavor of a document — they are
**not** lossless round-trips. Convenience `docToXxx` / `xxxToDoc` wrappers
convert through `MarkdownDocument`.

Every export that accepts `themeId` (DOCX, PDF, EPUB, PPTX, plain HTML) falls
back to the doc's frontmatter theme (`squisq-theme` / `themeId` / `theme` keys)
when the option is omitted.

> The package root (`@bendyline/squisq-formats`) re-exports the common
> converters. `./container`, the plain-HTML/bundle functions (including
> `collectLinkRefs`), `docxToContainer`, `pdfToContainer`, and the image
> utilities (`inferMimeType`, `arrayBufferToBase64DataUrl`, `extractFilename`)
> are **subpath-only**.

### Subpath: DOCX

**Import:** `@bendyline/squisq-formats/docx`

Import covers headings (style + outline-level detection), paragraphs, inline
formatting (bold, italic, strikethrough, inline code), hyperlinks, lists,
tables, blockquotes, code blocks, footnotes, and — with `extractImages` —
embedded images as data URIs. `docxToContainer` always extracts images,
writing them under `images/` in the returned container. On export, images are
only embedded when provided via `options.images`; otherwise they render as
placeholder text.

```ts
function markdownDocToDocx(
  doc: MarkdownDocument,
  options?: DocxExportOptions,
): Promise<ArrayBuffer>;
function docToDocx(doc: Doc, options?: DocxExportOptions): Promise<ArrayBuffer>;
function docxToMarkdownDoc(
  data: ArrayBuffer | Blob,
  options?: DocxImportOptions,
): Promise<MarkdownDocument>;
function docxToDoc(data: ArrayBuffer | Blob, options?: DocxImportOptions): Promise<Doc>;
function docxToContainer(
  data: ArrayBuffer | Blob,
  options?: DocxImportOptions,
): Promise<ContentContainer>;

interface DocxExportOptions {
  title?: string;
  author?: string;
  description?: string;
  defaultFont?: string; // default 'Calibri'
  defaultFontSize?: number; // default 11
  themeId?: string;
  themeRegistry?: ThemeRegistry;
  images?: Map<string, { data: ArrayBuffer | Uint8Array; contentType: string }>;
  now?: Date; // "today" for `{[date]}`
  // Paged documents (see docs/guide/paged-documents.md)
  paper?: PaperDefaults; // settings for what the document leaves open; also turns paging on
  fonts?: Record<string, PaperFontFiles>; // typefaces by name, to measure lines with
  template?: ArrayBuffer | Uint8Array; // a .docx or .dotx whose styles, headers and sections stay
  onWarning?: (message: string) => void; // default console.warn
}
interface DocxImportOptions extends OoxmlOpenOptions {
  // default false: an image becomes the text `[Image: alt]` (`[Image]` without alt text)
  extractImages?: boolean;
  trackedChanges?: 'accept' | 'reject' | 'mark'; // default 'accept'; 'mark' writes <ins> and <del>
  keepPaper?: boolean; // default false: page setup, styles, sections, contents tables and sources too
  onWarning?: (message: string) => void; // once for each kind of thing left out or changed
}
```

```ts
// The document with its tracked changes, its comments and a list of what it lacks
function readDocxDocument(
  data: ArrayBuffer | Blob,
  options?: DocxImportOptions,
): Promise<DocxReading>;
// A Word file's pages and styles, as the `paper` option of a PDF export
function readDocxPaper(
  bytes: ArrayBuffer | Uint8Array,
  options?: { signal?: AbortSignal },
): Promise<PaperDefaults>;

interface DocxReading {
  doc: MarkdownDocument;
  changes: DocxChange[];
  comments: DocxComment[];
  losses: DocxLoss[];
  images: ReadonlyMap<string, { data: ArrayBuffer; mimeType: string }>;
}
interface DocxChange {
  kind: 'insertion' | 'deletion' | 'move' | 'formatting';
  author: string | null;
  date: string | null;
  text: string;
  block: number | null; // index into doc.children
}
interface DocxComment {
  id: string;
  author: string | null;
  initials: string | null;
  date: string | null;
  text: string;
  quote: string; // the words it is about
  replyTo: string | null;
  resolved: boolean;
  block: number | null;
}
interface DocxLoss {
  what: DocxLossKind; // 'comments' | 'charts' | 'merged-cells' | …
  count: number;
  message: string; // "2 comments were left out."
}
```

### Subpath: PDF

**Import:** `@bendyline/squisq-formats/pdf`

Export uses pdf-lib (standard 14 fonts — `themeId` affects colors only). Text
those fonts cannot encode — Greek, Cyrillic, Vietnamese, arrows, math, box
drawing, symbols, emoji, Chinese, Japanese, Korean — is drawn with embedded
Unicode fonts: the bundled DejaVu Sans faces, plus monochrome Noto Emoji, Noto
Sans SC and Noto Sans KR, each loaded and subset only for a document that needs
it. Chinese and Japanese lines break between characters. Scripts none of these
cover (Thai and Devanagari, for example) are still replaced and reported once
through `onWarning`.
Import uses pdfjs-dist with heuristic structure detection (headings by font
size relative to `bodyFontSize`, plus the `detect*` flags below) — results are
best-effort. `pdfToMarkdownDoc` is text-only; `pdfToContainer` additionally
extracts embedded images to `images/` in the returned container. Extracted
images are placed **by page** — each image is inserted after the last content
block that originated from its page (image-only pages fall back to the nearest
preceding page with content, or the document end). Placement is page-level
only; vertical ordering within a page is not yet recovered. Image extraction
works in browsers and in Node, and an image that several pages draw is stored
once. Call `configurePdfWorker` before importing in environments that need an
explicit pdf.js worker URL.

```ts
function markdownDocToPdf(doc: MarkdownDocument, options?: PdfExportOptions): Promise<ArrayBuffer>;
function docToPdf(doc: Doc, options?: PdfExportOptions): Promise<ArrayBuffer>;
function pdfToMarkdownDoc(
  data: ArrayBuffer | Uint8Array | Blob,
  options?: PdfImportOptions,
): Promise<MarkdownDocument>;
function pdfToDoc(data: ArrayBuffer | Uint8Array | Blob, options?: PdfImportOptions): Promise<Doc>;
function pdfToContainer(
  data: ArrayBuffer | Uint8Array | Blob,
  options?: PdfImportOptions,
): Promise<ContentContainer>;
function configurePdfWorker(workerSrc: string): void;

interface PdfExportOptions {
  title?: string;
  author?: string;
  pageSize?: 'letter' | 'a4'; // default 'letter'
  margin?: number; // default 72 (points)
  defaultFontSize?: number; // default 11
  themeId?: string; // colours only (pdf-lib standard fonts)
  themeRegistry?: ThemeRegistry;
  onWarning?: (message: string) => void; // default console.warn
  now?: Date; // "today" for `{[date]}`
  // Paged documents (see docs/guide/paged-documents.md)
  paper?: PaperDefaults; // settings for what the document leaves open; also turns paging on
  fonts?: Record<string, PaperFontFiles>; // typefaces by name, embedded as subsets
  // Faces for text the standard fonts cannot encode. Default: bundled DejaVu
  // Sans (regular, bold, mono), plus Noto Emoji, Noto Sans SC and Noto Sans KR
  // for text in their scripts; `false` keeps the standard fonts alone.
  unicodeFonts?:
    | {
        regular: Uint8Array | ArrayBuffer;
        bold?: Uint8Array | ArrayBuffer;
        mono?: Uint8Array | ArrayBuffer;
        emoji?: Uint8Array | ArrayBuffer; // first for emoji-style characters
        fallbacks?: readonly (Uint8Array | ArrayBuffer)[]; // tried in order after the rest
      }
    | false;
}
interface PdfImportOptions {
  bodyFontSize?: number;
  detectTables?: boolean; // default true
  detectCodeBlocks?: boolean; // default true
  detectBlockquotes?: boolean; // default true
  detectLinks?: boolean; // default true
}
```

### Subpath: Layout

**Import:** `@bendyline/squisq-formats/layout`

Documents as pages: how long they are, where things are in them, and what stands on each page. The PDF
and DOCX exporters and the editor's page preview read the same pages.

```ts
// Takes the options of a PDF export; counts any document, paged or not
function measureDocument(
  doc: MarkdownDocument,
  options?: PdfExportOptions,
): Promise<DocumentMeasure>;

interface TextAmount { lines: number; words: number; noteLines: number; noteWords: number }
interface MeasuredPage { index: number; label: string } // from 1; as printed, such as 'iv'
interface DocumentMeasure extends TextAmount {
  pages: number;
  sections: Array<TextAmount & { pages: number; first: MeasuredPage; last: MeasuredPage }>;
  headings: Array<{ id: string; text: string; depth: number; number: string | null; page: MeasuredPage }>;
  sources: Array<{ id: string; kind: string | null; text: string; pages: MeasuredPage[] }>;
  warnings: string[];
}

// Every line, rule, fill and picture with its place, in points from the page's top left corner
function layoutPaper(doc: MarkdownDocument, options?: PaperLayoutOptions): Promise<PaperLayout>;

interface PaperLayout {
  pages: PaperPage[]; // { width, height, label, items, lines, … }
  sections: PaperSectionPlace[];
  headings: PaperHeadingPlace[];
  sources: PaperSourcePlace[];
  blocks: ReadonlyMap<MarkdownNode, PaperBlockPlace>;
  warnings: string[];
}
interface PaperFontFiles {
  regular: Uint8Array | ArrayBuffer; // TrueType or OpenType
  bold?: Uint8Array | ArrayBuffer;
  italic?: Uint8Array | ArrayBuffer;
  boldItalic?: Uint8Array | ArrayBuffer;
}
```

### Subpath: OOXML

**Import:** `@bendyline/squisq-formats/ooxml` — shared infrastructure for all
Office Open XML formats (DOCX, PPTX, XLSX).

```ts
// package reader
function openPackage(data: ArrayBuffer | Blob, options?: OoxmlOpenOptions): Promise<OoxmlPackage>;
function getPartRelationships(pkg: OoxmlPackage, partPath: string): Promise<Relationship[]>;
function getPartXml(pkg: OoxmlPackage, partPath: string): Promise<Document | null>;
function getPartBinary(pkg: OoxmlPackage, partPath: string): Promise<ArrayBuffer | null>;
function getCoreProperties(pkg: OoxmlPackage): Promise<CoreProperties>;

// package writer
function createPackage(): OoxmlPackageBuilder; // addPart / addBinaryPart / addRelationship / setCoreProperties / toBlob / toArrayBuffer

// XML utilities
function xmlDeclaration(): string;
function escapeXml(text: string): string;
function attrString(attrs?: Record<string, string | undefined>): string;
function selfClosingElement(tag: string, attrs?): string;
function xmlElement(tag: string, attrs?, ...children: string[]): string;
function textElement(tag: string, attrs?, text?: string): string;
```

`OoxmlOpenOptions` is `ZipSafetyLimits`; DOCX, PPTX, and XLSX import option
types inherit the same fields. All part access above shares one JSZip-backed,
actual-byte budget. Repeated reads are cached and charged once. Content-types
metadata is capped at 1 MiB and each relationships part at 4 MiB before DOM
parsing, independently of the larger allowance for document/media parts.
`OoxmlPackage` is opaque and can only be created by `openPackage()`; its JSZip
archive is intentionally not exposed, so advanced callers cannot bypass the
bounded part readers.

```ts
interface ZipSafetyLimits {
  maxEntries?: number; // default 10,000; includes directory records
  maxEntryUncompressedBytes?: number; // default maxUncompressedBytes
  maxUncompressedBytes?: number; // default 512 MiB, aggregate actual output
  maxCompressionRatio?: number; // default 1,000:1 per member
}
```

Archive failures throw `ZipSafetyError` with `code` plus optional `path`,
`limit`, `actual`, and `cause`. The class/types are exported from the package
root and `/ooxml`. Codes: `invalid-limit`, `invalid-archive`, `unsafe-path`,
`invalid-entry-metadata`, `too-many-entries`, `entry-too-large`,
`archive-too-large`, `compression-ratio-exceeded`, `size-mismatch`,
`crc-mismatch`, and `decompression-failed`.

Plus ~40 namespace / content-type / relationship constants (`NS_WML`, `NS_PML`,
`NS_SML`, `NS_DRAWINGML`, `REL_IMAGE`, `REL_SLIDE`, `CONTENT_TYPE_DOCX_DOCUMENT`,
`CONTENT_TYPE_PPTX_SLIDE`, `CONTENT_TYPE_XLSX_WORKBOOK`, …).

### Subpath: Text

**Import:** `@bendyline/squisq-formats/text` (also re-exported from the package
root) — every piece of text in a DOCX, XLSX, PPTX or PDF file, for search, indexing
and inspection. The importers return what a reader sees; this returns what the
file contains.

```ts
function extractDocumentText(
  data: ArrayBuffer | Uint8Array | Blob,
  options?: DocumentTextOptions,
): Promise<DocumentText>;

interface DocumentTextOptions extends ZipSafetyLimits {
  maxTextLength?: number; // characters across all pieces; default DEFAULT_MAX_TEXT_LENGTH (64 Mi)
  maxPartBytes?: number; // largest part to unpack; default DEFAULT_MAX_PART_BYTES (64 MiB)
  maxPages?: number; // most PDF pages to read; default DEFAULT_MAX_PAGES (10,000)
  cMapUrl?: string; // folder of pdfjs-dist/cmaps/, for browsers and bundles
}

interface DocumentText {
  format: 'docx' | 'xlsx' | 'pptx' | 'pdf';
  pieces: DocumentTextPiece[]; // the main part, then slides, sheets or pages in order, then the rest
  unread: UnreadPart[]; // every part that was not read in full
}

interface DocumentTextPiece {
  source: string; // 'Slide 3', 'Sheet "Costs" (hidden)', 'Page 2 (outside the page)'
  kind: 'text' | 'deleted' | 'formula' | 'script' | 'link' | 'detail'; // DOCUMENT_TEXT_KINDS
  part: string; // 'word/comments.xml', 'ppt/embeddings/Book1.xlsx!/xl/workbook.xml', 'pages/2'
  text: string; // one line per paragraph or row
}

interface UnreadPart {
  source: string;
  part: string; // '' when it is about the archive itself
  reason: 'picture' | 'macros' | 'binary' | 'malformed' | 'unsupported' | 'limit';
}
```

Parts are recognized by content, not by name, and parts that nothing refers to
are read too. Embedded files are read up to three levels deep, within the
same byte and text limits. A part above `maxPartBytes` is listed as unread and
the rest is read; parsing needs up to 200 times a part's size in memory, so lower
the limit for files from strangers. A paragraph with tracked changes is returned as it
reads now (`text`) and as it read before (`deleted`).

Of a PDF you also get text outside the page, invisible text, notes, form fields,
scripts, bookmarks, properties, attached files, and lines that only an earlier
saved version in the file has (`deleted`). `ActualText` is not available from
pdf.js and is not listed in `unread` either. `maxPartBytes` applies only to the
attached files of a PDF: pdf.js unpacks the rest without a limit, so read PDFs
from strangers in a process with a limit on memory and time.

Throws `ConversionError` with `unsupported-input` for password-protected files and
pre-2007 Office files, `invalid-input` for other archives and damaged PDFs, and
`ZipSafetyError` when the archive is damaged or passes a limit. Both classes are exported from
`/text` too.

### Subpath: EPUB

**Import:** `@bendyline/squisq-formats/epub` — EPUB 3 export (no import).
Chapters split at H1/H2 boundaries; images embedded when provided; audio +
`audioSegments` enable EPUB 3 Media Overlays (SMIL).

```ts
function markdownDocToEpub(
  doc: MarkdownDocument,
  options?: EpubExportOptions,
): Promise<ArrayBuffer>;
function docToEpub(doc: Doc, options?: EpubExportOptions): Promise<ArrayBuffer>;

interface EpubExportOptions {
  title?: string; // default 'Untitled'
  author?: string;
  description?: string;
  language?: string; // BCP-47, default 'en'
  publisher?: string;
  themeId?: string;
  themeRegistry?: ThemeRegistry;
  images?: Map<string, ArrayBuffer>;
  coverImage?: ArrayBuffer; // JPEG or PNG
  audio?: Map<string, ArrayBuffer>;
  audioSegments?: AudioSegment[];
  totalDuration?: number;
}
```

### Subpath: PPTX

**Import:** `@bendyline/squisq-formats/pptx`

Import reads slide order from `ppt/presentation.xml` and turns each slide into a
heading with its title, its text as paragraphs and lists (text in a body
placeholder is a list, as it is bulleted by default, unless its paragraph or its
text box switches the bullets off), and its tables (`<a:tbl>`). The deck's theme and distinctive layouts come along as custom
themes and templates; `inferTheme: false` / `inferLayouts: false` leave them out.

`docToPptx` has a visual-deck path for template-backed/player-ready Docs. It
uses the same renderable-block flattening and `expandDocBlocks` scheduling as
slideshow view, includes the managed cover by default, and maps the resulting
materialized layers to a 16:9 deck. This keeps slide counts, themes, and
transitions aligned with the player. `markdownDocToPptx` retains the semantic
heading-delimited path documented by `slideBreak`.

**Slide-image extraction (v1.5):** import can now extract slide-level embedded
images — the bitmaps referenced by a slide's `<p:pic>` shapes — into `images/`
as image nodes. `pptxToContainer` returns a `ContentContainer` with those files
and forces `extractImages: true`; `pptxToMarkdownDoc` leaves it off by default
(so the markdown never carries dangling image references with no backing
container). Honest limits: only slide-level `<p:pic>` bitmaps are extracted —
**layout/master images, charts, SmartArt, and picture-fills are not**.

```ts
function markdownDocToPptx(
  doc: MarkdownDocument,
  options?: PptxExportOptions,
): Promise<ArrayBuffer>;
function docToPptx(doc: Doc, options?: PptxExportOptions): Promise<ArrayBuffer>;
function pptxToMarkdownDoc(
  data: ArrayBuffer | Blob,
  options?: PptxImportOptions,
): Promise<MarkdownDocument>;
function pptxToDoc(data: ArrayBuffer | Blob, options?: PptxImportOptions): Promise<Doc>;
function pptxToContainer(
  data: ArrayBuffer | Blob,
  options?: PptxImportOptions,
): Promise<ContentContainer>; // forces extractImages: true

interface PptxExportOptions {
  title?: string;
  author?: string;
  description?: string;
  slideBreak?: 'h1' | 'h2' | 'heading'; // default 'h2'
  defaultFont?: string; // body font; default: the theme's, else 'Calibri'
  defaultFontSize?: number; // default 18; docToPptx sizes text as the slideshow does
  themeId?: string;
  themeRegistry?: ThemeRegistry;
  images?: Map<string, ArrayBuffer>;
  includeCoverSlide?: boolean; // Doc export: frontmatter setting, then true
}
interface PptxImportOptions {
  extractImages?: boolean; // default false (pptxToMarkdownDoc); forced true in pptxToContainer
  inferTheme?: boolean; // default true
  inferLayouts?: boolean; // default true
}
```

### Subpath: CSV

**Import:** `@bendyline/squisq-formats/csv` — a self-contained RFC-4180
converter (not OOXML). Both directions are implemented. Import produces a
single-table `MarkdownDocument`; export serializes **one** table node — the
first by default, or `options.tableIndex` (zero-based) to select another; tables
inside quotes and lists count too, in reading order. An
explicit out-of-range `tableIndex` throws; a table-less document exports to an
empty string.

```ts
function parseCsv(text: string, delimiter?: string): string[][]; // default ','
function csvToMarkdownDoc(
  data: ArrayBuffer | Blob | string,
  options?: CsvImportOptions,
): Promise<MarkdownDocument>;
function csvToDoc(data: ArrayBuffer | Blob | string, options?: CsvImportOptions): Promise<Doc>;
function markdownDocToCsv(doc: MarkdownDocument, options?: CsvExportOptions): string;

interface CsvImportOptions {
  delimiter?: string;
  hasHeader?: boolean;
} // defaults ',' , true
interface CsvExportOptions {
  delimiter?: string; // default ','
  tableIndex?: number; // default 0 (first table)
}
```

### Subpath: XLSX

**Import:** `@bendyline/squisq-formats/xlsx` — both directions are implemented
(v1.5). Export is **tables-only fidelity**: a markdown `table` becomes a
worksheet of its own, named after the nearest preceding heading (auto-named
`Sheet1`, `Sheet2`, … otherwise; sheet names are sanitized and capped at 31
chars), while tables whose heading names the same `sheet=` share that
worksheet, each at its `anchor=`. All non-table content is dropped. Cells are written as text; plain
numbers become numeric cells only with `inferNumericCells`, which is on by
default for a table that came from an XLSX import (it carries a `sheet=`
anchor). A document with no tables yields a single empty (but valid, openable)
sheet; one over `maxCells` throws a `RangeError`. Import turns each separate
block of cells on a worksheet into its own table, with a companion table for its
formulas; `regions: false` gives one table per sheet.

> **v1.5 breaking:** `markdownDocToXlsx` / `docToXlsx` now return
> `Promise<ArrayBuffer>` (previously `Promise<Blob>`, and previously threw
> `"XLSX export is not yet implemented"`).

```ts
function xlsxToMarkdownDoc(
  data: ArrayBuffer | Blob,
  options?: XlsxImportOptions,
): Promise<MarkdownDocument>;
function xlsxToDoc(data: ArrayBuffer | Blob, options?: XlsxImportOptions): Promise<Doc>;
function markdownDocToXlsx(
  doc: MarkdownDocument,
  options?: XlsxExportOptions,
): Promise<ArrayBuffer>;
function docToXlsx(doc: Doc, options?: XlsxExportOptions): Promise<ArrayBuffer>;

interface XlsxImportOptions {
  sheet?: number | string; // 0-based index or sheet name; default: all sheets
  sheetHeadings?: boolean; // default true — a level-1 heading per sheet
  regions?: boolean; // default true; xlsxToTables and gridToTables take it too
  formulas?: boolean; // default true — companion tables for formulas
  maxRegionsPerSheet?: number; // default 64 — the rest fold into loose cells
  minRegionCells?: number; // default 2 — smaller blocks become loose cells
  // xlsxToContainer only: when a region moves to a data file
  sidecar?: 'auto' | 'always' | 'never'; // default 'auto': past either limit below
  maxInlineRows?: number; // default 100
  maxInlineCells?: number; // default 2000
  /* plus the package size limits every OOXML import takes */
}
interface XlsxExportOptions {
  title?: string; // core properties
  author?: string; // core properties
  sheetNamePrefix?: string; // default 'Sheet' — used when no heading precedes a table
  inferNumericCells?: boolean; // default: only for tables with a `sheet=` anchor
  maxCells?: number; // default 100,000
  onWarning?: (message: string) => void; // a table that could not take its anchor
  signal?: AbortSignal;
}

// In-place cell-value patching — the grid's XLSX save path. Only touched
// worksheet parts (+ xl/workbook.xml's calc flag) are rewritten, and the
// calculation chain is dropped when a formula goes away; every other archive
// member keeps byte-identical uncompressed content. All-or-nothing:
// a refused cell throws XlsxPatchRefusal before any output exists.
function patchXlsxCellValues(
  bytes: ArrayBuffer,
  patches: readonly XlsxCellPatch[],
  options?: XlsxPatchOptions, // zip safety limits, same contract as import
): Promise<ArrayBuffer>;
interface XlsxCellPatch {
  sheet: string; // sheet name, exactly as the workbook lists it
  ref: string; // A1-style cell reference
  // Exactly ONE of value/formula:
  value?: number | boolean | string | null; // null clears content, keeps style
  formula?: string; // replace the cell's <f> (shared MASTER refused; a
  //   FOLLOWER may leave its group)
  cachedValue?: number | boolean | string; // engine result stored beside formula
}
class XlsxPatchRefusal extends Error {
  code:
    | 'sheet-missing'
    | 'cell-ref-invalid'
    | 'formula-cell'
    | 'shared-formula-follower'
    | 'shared-formula-master'
    | 'date-value-unsupported'
    | 'number-not-finite'
    | 'patch-invalid'; // not exactly one of value and formula, or an empty formula
  sheet: string;
  ref: string;
}
function listSheetParts(pkg: OoxmlPackage, mainPart: string): Promise<SheetRef[]>;
function formatCellRef(row: number, col: number): string; // 0-based → "B1"
function parseCellRef(ref: string): { row: number; col: number } | null;
```

### Subpath: HTML

**Import:** `@bendyline/squisq-formats/html` — two families: the interactive
player export (`docToHtml` / `docToHtmlZip`, which inline `PLAYER_BUNDLE`), and
the static plain-HTML export (`markdownDocToPlainHtml` and bundle variants).
Plus HTML import.

```ts
// Interactive player export
function docToHtml(doc: Doc, options: HtmlExportOptions): string; // single self-contained file
function docToHtmlZip(doc: Doc, options: HtmlZipExportOptions): Promise<Blob>; // multi-file ZIP + audio
// Relative picture, audio and video files the player will ask for, as written in the document
function collectImagePaths(doc: Doc): Set<string>;
function inferMimeType(filename: string): string;
function arrayBufferToBase64DataUrl(buffer: ArrayBuffer, mimeType: string): string;
function extractFilename(path: string): string;

interface HtmlExportOptions {
  playerScript: string; // PLAYER_BUNDLE from @bendyline/squisq-react/standalone-source
  playerScriptPath?: string; // docToHtml: load this player file instead of embedding playerScript
  images?: Map<string, ArrayBuffer>;
  audio?: Map<string, ArrayBuffer>; // data URIs in single HTML, files in the ZIP
  mode?: 'slideshow' | 'video' | 'static'; // default 'slideshow'
  title?: string; // default 'Squisq Document'
  autoPlay?: boolean; // default false
  themeId?: string;
  themeRegistry?: ThemeRegistry;
}
interface HtmlZipExportOptions extends HtmlExportOptions {}

// Static plain-HTML export
function markdownDocToPlainHtml(doc: MarkdownDocument, options?: PlainHtmlExportOptions): string;
// Body + functional CSS only (no page shell or theme page styles), for page templates
function markdownDocToPlainHtmlParts(
  doc: MarkdownDocument,
  options?: PlainHtmlExportOptions,
): PlainHtmlParts; // { title, bodyHtml, headerHtml, footerHtml, featureHeadHtml }; header and footer are not in bodyHtml
function markdownDocsToPlainHtmlBundle(options: PlainHtmlBundleOptions): Promise<Blob>;
function markdownDocsToHtmlBundle(options: HtmlBundleOptions): Promise<Blob>; // player-embedded multi-doc bundle
function collectLinkRefs(doc: MarkdownDocument): Set<string>;

interface PlainHtmlIcon {
  width: number; // the outline's box: `0 0 width height`, height drawn at 1em
  height: number;
  path: string; // SVG path data
}

// Page templates: an author's HTML page whose unnamed <slot> receives the body,
// <slot name="title"> the title, <slot name="og-image"> the social preview
// picture as an <img>, and <slot name="KEY"> values[KEY] as text.
// Unfilled slots keep their fallback children; <title> slots are matched as
// text; declared og:/twitter: title, description, and image metas are filled;
// relative URLs are rebased from templatePath to outputPath; everything
// else is copied byte for byte. Throws HtmlPageTemplateError for an unusable template.
function applyHtmlPageTemplate(
  template: string,
  content: {
    bodyHtml: string;
    headHtml?: string;
    title: string;
    values?: Record<string, string | undefined>;
    image?: HtmlPageTemplateImage; // social preview picture
  },
  options?: { templatePath?: string; outputPath?: string },
): string;
interface HtmlPageTemplateImage {
  url: string; // for og:image / twitter:image; absolute for social sites
  src?: string; // for the og-image slot's <img>; default url
  width?: number;
  height?: number;
  alt?: string;
  type?: string; // og:image:type
}
function inspectHtmlPageTemplate(html: string): HtmlPageTemplateInspection; // slots, usesImage, errors (with lines)
function isHtmlPageTemplate(html: string): boolean; // has a <slot> outside <template>
function extractHtmlPageTemplateContent(html: string): string | null; // body between the content markers

// HTML import (a templated page imports only the body between its content markers)
function htmlToMarkdownDocSync(html: string, options?: HtmlImportOptions): MarkdownDocument;
function htmlToMarkdownDoc(
  data: ArrayBuffer | Uint8Array | string,
  options?: HtmlImportOptions,
): Promise<MarkdownDocument>;
function htmlToMarkdown(html: string, options?: HtmlImportOptions): string;
function htmlToPlainText(html: string, options?: HtmlImportOptions): string; // images → alt text by default

interface PlainHtmlExportOptions {
  title?: string;
  images?: Map<string, string>; // src URL → emitted URL
  links?: Map<string, string>; // href URL → emitted URL (e.g. .md → .html)
  theme?: Theme; // wins over themeId, then doc frontmatter themeId
  themeId?: string;
  themeRegistry?: ThemeRegistry;
  iconsCss?: string; // inline FontAwesome CSS instead of a CDN <link>
  icons?: ReadonlyMap<string, PlainHtmlIcon>; // `family:name` → outline; drawn as inline SVG, no FA CSS
  htmlPolicy?: HtmlPolicy; // default 'sanitize'
}
interface HtmlImportOptions {
  sanitize?: boolean; // default true
  headMetadata?: boolean; // default true: <title> / <meta name="description"> → frontmatter
  maxInputChars?: number; // default 16 MiB
  oversize?: 'throw' | 'truncate'; // default 'throw'; 'truncate' converts the first maxInputChars
  dropHidden?: boolean; // default false: hidden attr, display:none, visibility:hidden, mso-hide:all, opacity:0, zero size + overflow:hidden
  dropTrackingPixels?: boolean; // default false: images declared ≤ 1 px wide or tall
  layoutTables?: 'table' | 'unwrap'; // default 'table'
  images?: 'keep' | 'alt' | 'drop' | HtmlImageResolver; // default 'keep'
  baseUrl?: string; // resolve relative href/src/poster to http(s)
  embeddedDocs?: boolean; // default true: an embedded <script data-squisq-doc> replaces the page
  signal?: AbortSignal;
}
interface HtmlImageInfo {
  src: string; // as written, before sanitizing (cid: included), resolved against baseUrl
  alt: string; // collapsed; '' for a decorative image
  title?: string;
  width?: number; // declared CSS px, attribute else inline style
  height?: number;
}
type HtmlImageDecision =
  | { action: 'image'; url: string; alt?: string } // url written as given
  | { action: 'text'; text: string } // nothing when blank
  | { action: 'drop' };
type HtmlImageResolver = (image: HtmlImageInfo) => HtmlImageDecision;
```

The import flags are independent; mail and other untrusted HTML wants most of
them at once:

```ts
htmlToMarkdown(html, {
  headMetadata: false,
  embeddedDocs: false,
  dropHidden: true, // preview lines, duplicate mobile copy
  dropTrackingPixels: true,
  layoutTables: 'unwrap', // nested presentation tables → content
  images: (image) =>
    image.src.startsWith('cid:') ? keepPart(image) : { action: 'text', text: image.alt },
  oversize: 'truncate',
});
```

`layoutTables: 'unwrap'` reads a table as layout when it is marked
`role="presentation"` or `"none"`, holds another table, has a single column
(and no `<caption>` or `<thead>`), or has a cell holding a heading, list,
quote, rule or more than one block; its cells' content follows in reading
order, and rows left empty are dropped from the tables that remain. With
`images` other than `'keep'`, a link or heading whose only content was an
image that is gone is dropped. A resolver sees each image before the
sanitizer runs, so `cid:` sources reach it; the URL it returns is written as
given (a `javascript:` or `vbscript:` one is refused), and it is never asked
about an image `dropHidden` or `dropTrackingPixels` removed.

HTML import never turns head content into body text: `<head>`, `<title>`,
`<script>`, `<style>` and similar elements are removed before sanitizing (the
sanitizer would otherwise unwrap `<title>` and keep its text). With
`headMetadata` (the default), the page's `<title>` and
`<meta name="description">` become frontmatter `title` / `description`
(whitespace collapsed, control characters removed, at most 1,024 characters);
pass `false` where frontmatter is unwanted, such as an email body. Inline
whitespace is laid out the way a browser shows it — runs collapse across
element boundaries, block edges are trimmed, and edge spaces sit outside
emphasis and links — so pretty-printed HTML imports without `&#x20;` escapes
or `** bold **` runs. A list whose items hold no paragraphs of their own comes
out without blank lines between them.

Import also reads what a page leaves to its scripts and styles:

- **Pictures.** An `<img>` with no `src`, or with only a `data:` stand-in, takes
  its address from `data-src`, `data-lazy-src`, `data-original`, its `srcset` or
  the `<source>` beside it in a `<picture>`. Of several widths it takes the
  narrowest of at least 1,200 pixels.
- **Code languages.** Besides `language-…`, a fence gets its language from what
  highlight.js, Pandoc, SyntaxHighlighter, Sphinx, Jekyll and GitHub write, and
  from `data-lang` or `data-language`, also when it stands on an element around
  the one code block.
- **Permalinks.** A link from a heading to a place in the page is dropped when it
  shows only a sign such as `#` or `¶`, and so is an empty one anywhere.

### Subpaths: HTML preparation and icons

**Import:** `@bendyline/squisq-formats/html-prepare` and
`@bendyline/squisq-formats/html-icons` — what a plain page needs settled before
it is rendered. They are separate from `/html` because they reach the data
readers and the Font Awesome faces (with fontkit, ~2.5 MB), which a host that
bundles `/html` only to render pages, such as an editor-extension host, must not
carry.

```ts
// html-prepare: settle what a script-free page cannot draw, before rendering it:
// data references get their first rows, Mermaid / ASCII diagrams / timelines /
// drawing, layout, and diagram blocks / charts become pictures (file trees stay
// text), and inline icons become SVG outlines (given `outlineIcons`). Render the
// returned markdownDoc with `images` merged into the renderer's `images` option
// and `icons` as its `icons` option.
function prepareMarkdownDocForPlainHtml(
  doc: MarkdownDocument,
  options?: PlainHtmlPreparationOptions,
): Promise<PreparedPlainHtmlDocument>; // { markdownDoc, images: Map<url, data: URL>, icons }
// Whether the step above would change anything — a live preview renders at once when not.
function needsPlainHtmlPreparation(
  doc: MarkdownDocument,
  options?: {
    renderDiagram?: DiagramRasterizer;
    outlineIcons?: PlainHtmlIconOutliner;
    container?: ContentContainer | null;
  },
): boolean;
interface PlainHtmlPreparationOptions {
  renderDiagram?: DiagramRasterizer; // browser: createDiagramPictureRenderer(); without it diagrams stay source
  outlineIcons?: PlainHtmlIconOutliner; // plainHtmlIcons from /html-icons; without it icons keep Font Awesome markup
  container?: ContentContainer | null; // the data sidecars; without it a data reference keeps only its link
  maxDataRows?: number; // default 100; a block's own previewRows wins
  dataTableCache?: Map<string, Promise<DataSourceTable>>; // caller-owned memo of data-file reads
  signal?: AbortSignal;
  onWarning?: (message: string) => void;
}
type PlainHtmlIconOutliner = (doc: MarkdownDocument) => Promise<Map<string, PlainHtmlIcon>>;

// html-icons: outline each icon `doc` uses, keyed `family:name`; needs no browser.
function plainHtmlIcons(doc: MarkdownDocument): Promise<Map<string, PlainHtmlIcon>>;
```

### Subpath: Container

**Import:** `@bendyline/squisq-formats/container` — `ContentContainer` ↔ ZIP.

```ts
function containerToZip(container: ContentContainer): Promise<Blob>;
function zipToContainer(
  zipData: ArrayBuffer | Uint8Array | Blob,
  options?: ZipSafetyLimits,
): Promise<MemoryContentContainer>;
```

`zipToContainer` skips directories and rejects path-traversal (absolute paths,
backslashes, `..` segments). It applies the same defaults and structured
`ZipSafetyError` contract documented under OOXML above. Reads use JSZip's
incremental stream, enforce per-entry/aggregate actual-byte and compression
ratio bounds while inflating, and release each member cache after the
`MemoryContentContainer` takes its owned copy.

JSZip pause is cooperative: a failure prevents future compressed-input ticks,
while pako may synchronously finish the current tick. Any chunks emitted after
the failure are discarded and are never retained or written.

### Subpath: Registry & `convert()`

**Import:** `@bendyline/squisq-formats/registry` (also re-exported from the
package root). A uniform, format-agnostic front door over every converter.

**Mental model.** Each format is a `FormatDefinition` that knows how to _import_
raw bytes into core's `MarkdownDocument` (the pivot representation) and/or
_export_ a normalized input back out. `convert()` ties it together: it
normalizes any source into a `Doc` (+ `MarkdownDocument` + `ContentContainer`),
optionally applies a theme/transform, then hands off to the target format's
exporter. Every result comes back as the same `ConversionResult` shape —
`bytes` + `mimeType` + `suggestedFilename` + `warnings`. The per-format
functions (`markdownDocToDocx`, `pptxToMarkdownDoc`, …) still exist for direct
use; the registry is the layer that makes them interchangeable. Converter
modules are loaded lazily via `import()`, so pulling in the registry never
eagerly bundles a heavy converter.

```ts
async function convert(
  source: ConvertSource,
  to: FormatId,
  options?: ConvertOptions,
): Promise<ConversionResult>;

type ConvertSource =
  | { kind: 'bytes'; data: ArrayBuffer | Uint8Array; filename?: string }
  | {
      kind: 'markdown';
      markdown: string | MarkdownDocument;
      container?: ContentContainer;
      baseName?: string;
    }
  | { kind: 'doc'; doc: Doc; container?: ContentContainer; baseName?: string };

interface ConvertOptions {
  registry?: FormatRegistry; // defaults to defaultRegistry()
  from?: FormatId; // explicit source format (skips extension/byte sniffing)
  themeId?: string; // applied only when the doc has no theme of its own
  themeRegistry?: ThemeRegistry; // explicit host-owned custom themes
  transformStyle?: TransformStyleInput; // applied before export
  transformRegistry?: TransformStyleRegistry; // resolves custom transform ids
  autoTemplates?: boolean; // content-aware auto-templating when deriving a Doc from markdown
  title?: string; // title hint for exporters that support one (epub, html)
  resolvePlayerScript?: () => Promise<string>; // required for player-embedding HTML export
  formatOptions?: Record<FormatId, Record<string, unknown>>; // per-format escape hatch
  onWarning?: (message: string) => void; // what reading the source left out; `warnings` has it too
}

interface ConversionResult {
  bytes: Uint8Array;
  mimeType: string;
  suggestedFilename: string; // `<baseName>.<ext>`
  warnings: string[]; // non-fatal notes (may be empty)
}

// Format definitions + registry
interface FormatDefinition {
  id: FormatId;
  label: string;
  mimeType: string;
  extensions: readonly string[];
  importDoc?(data: ArrayBuffer, options: ConvertOptions): Promise<MarkdownDocument>;
  importContainer?(data: ArrayBuffer, options: ConvertOptions): Promise<ContentContainer>;
  exportDoc?(input: NormalizedInput, options: ConvertOptions): Promise<ConversionResult>;
}
interface FormatRegistry {
  register(def: FormatDefinition): void;
  get(id: FormatId): FormatDefinition | undefined;
  byExtension(ext: string): FormatDefinition | undefined;
  list(): FormatDefinition[];
}
function createRegistry(): FormatRegistry; // empty; register() is last-write-wins by id
function defaultRegistry(): FormatRegistry; // preloaded with every built-in format
function defaultFormats(): FormatDefinition[];

type FormatId = string;
const BUILTIN_FORMAT_IDS: readonly [
  'md',
  'docx',
  'pdf',
  'pptx',
  'xlsx',
  'csv',
  'html',
  'htmlzip',
  'epub',
  'dbk',
];
```

**Errors.** Every failure path throws a structured `ConversionError` with a
stable machine-readable `code` (never string-matched messages) plus an optional
human `hint` and the underlying `cause`.

```ts
type ConversionErrorCode =
  | 'unknown-format' // no format registered for the id
  | 'unsupported-input' // source format is export-only
  | 'unsupported-output' // target format is import-only
  | 'invalid-input' // bytes were not a readable file of the detected kind
  | 'missing-dependency' // a required capability wasn't provided (see below)
  | 'conversion-failed'; // the underlying converter threw

class ConversionError extends Error {
  readonly code: ConversionErrorCode;
  readonly format?: FormatId;
  readonly hint?: string;
}
```

**Player-embedding HTML export (`html` / `htmlzip`).** These entries embed the
standalone player, so they need the player IIFE bundle. Pass `resolvePlayerScript`;
without it `convert()` throws `ConversionError` with `code:
'missing-dependency'` and a hint. The bundle lives in `@bendyline/squisq-react`:

```ts
const result = await convert({ kind: 'markdown', markdown: src }, 'html', {
  resolvePlayerScript: () =>
    import('@bendyline/squisq-react/standalone-source').then((m) => m.PLAYER_BUNDLE),
});
```

Byte sources are format-sniffed by magic bytes + filename extension (`%PDF`,
the ZIP magic — with `[Content_Types].xml` disambiguating docx/pptx/xlsx vs a
`.dbk` container — else assumed UTF-8 markdown); pass `from` to skip sniffing.

---

## `@bendyline/squisq-editor-react`

Rich markdown editor shell with Raw (Monaco), WYSIWYG (Tiptap), Preview, and
block/timeline layouts, plus an image editor and browser recorder.

**Import:** `@bendyline/squisq-editor-react`
**Styles:** `@bendyline/squisq-editor-react/styles`
**Peer dependencies:** `react`, `react-dom`, `monaco-editor`, and the optional
`harper.js` (proofing).

### `EditorShell`

The top-level component. Its props interface is large; the notable props:

> **v1.5 breaking:** the shell's `theme` prop is now `colorScheme` (type
> `EditorTheme` → `EditorColorScheme`). It picks the editor chrome's light/dark
> UI, distinct from the document `Theme`. `RawEditor`'s own `theme` prop was
> likewise renamed to `monacoTheme`.

```ts
interface EditorShellProps {
  initialMarkdown?: string; // default ''
  initialView?: EditorView; // default 'wysiwyg'
  hostMode?: EditorHostMode; // 'document' (default) | 'chat'; chat uses Write without document controls
  articleId?: string; // default 'untitled'
  basePath?: string; // default '/'
  onChange?: (source: string) => void;
  onLinkClick?: (href: string) => boolean | undefined; // false allows browser navigation
  linkSafety?: LinkSafety; // ask before a web link opens; see below
  showCodeCopyButton?: boolean; // default false; Document/Page preview fences
  onCopyCode?: CodeBlockCopyHandler; // Electron/native clipboard bridge; browser fallback.
  // Also backs the Copy button on Write-view code snippets, which is always shown
  // (it is editor chrome, not a rendered-document affordance, so showCodeCopyButton
  // does not gate it).
  colorScheme?: EditorColorScheme; // 'light' | 'dark', default 'light'
  className?: string;
  height?: string; // default '100vh'
  minHeight?: string; // set min+max → auto-grow mode
  maxHeight?: string;
  // Content container & media
  mediaProvider?: MediaProvider | null; // enables the Attachments panel
  workspaceContainer?: ContentContainer | null; // doc folder: audio map, versions, siblings, sidecars
  showFilesToggle?: boolean; // default: true when mediaProvider was passed
  allowBinaryDownloads?: boolean; // default true; hides Files-panel download actions when false
  // Versioning
  allowVersioning?: boolean; // default false
  versionBasename?: string;
  versioningPrunePolicy?: PrunePolicy; // default keep-last-50
  versioningAutoSaveIdleMs?: number; // default 5000; 0 disables
  onSaveVersion?: (result: SaveVersionResult) => void;
  // Recording, mentions, links
  allowRecording?: boolean; // default true (needs mediaProvider)
  mentionProvider?: MentionProvider | null;
  documentLinkProvider?: DocumentLinkProvider | null;
  // Panels & layout
  inlinePreview?: boolean;
  inlinePreviewWidth?: number; // default 320
  outline?: boolean;
  outlineWidth?: number; // omit → responsive 260–460px
  navigationSheet?: NavigationSheetPanel | null; // 'outline' | 'previews'; omit to leave it to the shell
  onNavigationSheetChange?: (panel: NavigationSheetPanel | null) => void;
  showStatusBar?: boolean; // default true
  showPlayTab?: boolean; // default true
  hostViews?: readonly HostView[]; // your own views under Use: { key, label, shortLabel?, icon, summary, render }
  showViewTabs?: boolean; // default true; false keeps the editor in initialView
  blockTags?: boolean; // default true
  blockTagVisibility?: BlockTagVisibility; // 'none' | 'active' | 'always'; overrides blockTags
  allowBlockTools?: boolean; // default true; false for documents that are only read as text
  allowStatusBarToggle?: boolean; // default true
  allowDocumentSettings?: boolean; // default true; false drops Document settings and Header and footer from the toolbar
  editingTools?: readonly EditingTool[]; // formatting buttons and Insert entries; default DEFAULT_EDITING_TOOLS: all but 'footnote' and 'pageBreak'
  statusBarSlotDocument?: ReactNode; // in place of the status bar's word, char, line and block counts
  imageDisplayMode?: ImageDisplayMode; // 'inline' (default) | 'thumbnail'
  thinMargins?: boolean;
  fullWidth?: boolean;
  writeCanvasSettings?: WriteCanvasSettings; // { textSize?: px; lineSpacing?: unitless }
  // File-kind / read-only / image mode
  fileName?: string;
  saveCoverImageOutput?: (blob: Blob, filename: string) => boolean | void | Promise<boolean | void>; // host save flow for cover images
  language?: string;
  findMode?: boolean; // controlled; no built-in trigger button
  onFindModeChange?: (active: boolean) => void;
  findRequest?: FindRequest | null; // { query, matchCase?, wholeWord?, occurrence? }
  findShortcut?: boolean; // default false; Ctrl/Cmd+F and Ctrl+H / Cmd+Option+F
  readOnly?: boolean; // no edits from any surface; attachments are listed only
  imageSrc?: string;
  imageAlt?: string;
  imageMode?: 'view' | 'edit';
  imageEditorContainer?: ContentContainer;
  onImageExport?: (blob: Blob, format: 'png' | 'jpeg' | 'webp') => void;
  // Outside-in image editing: Save, and leaving with unsaved edits, write the
  // flattened picture back over the file (PNG/JPEG/WebP, from fileName)
  onImageWriteBack?: (
    blob: Blob,
    format: 'png' | 'jpeg' | 'webp',
    context: { reason: 'save' | 'leave' }, // report 'leave' failures yourself
  ) => Promise<void>;
  // Paged documents: the `paper` and `fonts` the host's exports get
  paperPreview?: PaperPreviewOptions;
  // Theming & view preferences
  themeInheritance?: ThemeInheritance; // default 'fonts'
  themeOverride?: Theme | null;
  defaultThemeId?: string; // host fallback theme for docs whose frontmatter names none
  defaultThemeLabel?: string; // picker label for that fallback; default 'Default'
  // Document settings gains a Page template field (squisq-output-template)
  pageTemplates?: {
    listTemplates: () => Promise<readonly { value: string; label: string }[]>; // called on open
    defaultLabel?: string; // e.g. 'Workspace default (_templates/post.html)'
  } | null;
  uxFont?: string; // font stack for the editor chrome (toolbar/tabs/status bar/menus/dialogs)
  viewPreferences?: ViewPreferences;
  onViewPreferencesChange?: (prefs: ViewPreferences) => void;
  // Toolbar slots & chat-composer mode
  toolbarSlotLeft?: ReactNode;
  toolbarSlotAfterActions?: ReactNode;
  toolbarSlotQuickTools?: ReactNode; // stays on the row: after dictation
  toolbarSlotDocumentActions?: ReactNode; // folds with Document settings etc. (useToolbarDocumentAction)
  toolbarSlotRight?: ReactNode;
  toolbarPosition?: 'top' | 'bottom'; // default 'top'; 'bottom' puts the toolbar under the content
  placeholder?: string;
  submitOnEnter?: () => void;
}
```

```ts
interface LinkSafety {
  open: (href: string) => void; // open an address the reader agreed to
  isTrusted?: (host: string) => boolean; // lowercase host; true opens without asking
  trust?: (host: string) => void; // remember "Always open links to <host>"; omit to not offer it
}
```

With `linkSafety`, every web (`http:`, `https:`, `//host`) link the shell can
follow — in Write, Preview, a plain-HTML preview, or the proofing card — asks
first. The dialog names the site the browser contacts and shows the full
address, and it warns when the address starts with a user name dressed as a
site (`https://paypal.com@evil.test`), when the link's text names a different
site, when a redirect parameter passes the reader on to another site, when the
site's name is in another alphabet (shown in its `xn--` form), and when the
page is not encrypted. Cancel has the focus. Squisq stores nothing: the host
opens the address and keeps the trusted sites. Other links go to
`onLinkClick` as before, or to the browser without one, and the link's address
shows as its tooltip on hover.

`defaultThemeId` is a host default for the document theme with fallback
semantics: a document whose frontmatter names no theme (`squisq-theme`, legacy
`themeId` / `theme`) renders with it, while a document's own theme always wins
(`themeOverride`, by contrast, replaces the document's theme). Built-in and
custom-theme ids are accepted. While it is set, the theme pickers offer a
`"<defaultThemeLabel> (<theme name>)"` entry that removes the document's theme
key, and choosing any concrete theme — `standard` included — writes it so the
document stays pinned. Without it, choosing `standard` removes the key as
before. `usePreviewSettings()` exposes the resolved `inheritedThemeId`,
`inheritedThemeLabel`, and the document's own `explicitThemeId`.

`writeCanvasSettings` controls only the WYSIWYG Write canvas and can be updated
live by the host without changing document markdown. `textSize` is a CSS-pixel
base size (headings remain relative to it); `lineSpacing` is a unitless body-text
line-height multiplier. Custom layouts using `WysiwygEditor` directly can pass
the same prop. The equivalent CSS variables are `--squisq-write-text-size` and
`--squisq-write-line-spacing`.

`findMode` is an opt-in toolbar state controlled by the host. While active, a
search box appears immediately after the view button; formatting and
middle-slot controls are cleared while the normal right-side toolbar items stay
available. Matches update as the query changes, the active match receives a
stronger highlight, and Enter / Shift+Enter or the arrow buttons navigate the
results. Handle `onFindModeChange` so the X button can close a controlled Find
mode. Descendants rendered inside `EditorProvider` can instead call
`setFindMode(true)` from `useEditorContext()`.

The same literal matcher runs in Write, Source, and Use, so counts agree across
views. **Match case** and **Match whole word** toggle beside the field; whole
word only constrains the ends of the query that are word characters, so `c++`
still matches. Opening Find seeds the query from a single-line editor
selection, with the match at that selection current. Moving between matches
selects the match in the editor, so closing Find (Esc or X) returns focus to
the editor with the match selected; editing the document while Find is open
updates the highlights without moving the caret. In an editable document the
chevron before the field opens **Replace**: Enter replaces the current match
and moves to the next one after the inserted text, and Ctrl/Cmd+Enter or
**Replace all** replaces every match in one undo step. Replace is not offered
when `readOnly` is set or in the Use view.

`findRequest` shows particular results — for example, a host opening a
document at a workspace-search hit. Its `query`, `matchCase`, and `wholeWord`
replace the bar's state, and `occurrence` (0-based, in document order) selects
that match once it exists. It applies when Find opens and whenever a new
request object is passed; set `findMode` as well. `findShortcut` binds
Ctrl/Cmd+F (find) and Ctrl+H, or Cmd+Option+F on Apple platforms (replace),
while focus is inside this editor, ahead of Monaco's own find widget. It is off
by default so hosts that bind their own shortcut keep control. Hosts restyle
the highlights in every view with `--squisq-find-match`,
`--squisq-find-match-current`, `--squisq-find-match-ring`, and
`--squisq-find-match-text`.

In the Use view, the Presentation split button can fill only the current
`EditorShell`, open a read-only audience window synchronized to the main
playback/scroll position, or take over the entire screen. This is ephemeral UI
state and is not written to document frontmatter.

### Proofing (grammar + spellcheck)

**Import:** `@bendyline/squisq-editor-react/proofing` (also re-exported from
the root). Squiggle underlines (red = spelling, green = grammar, blue dotted =
style) in the Write and Source views, a right-click suggestions menu (apply /
Ignore / Add to dictionary / Add to document word list), a findings panel with
navigation, a StatusBar count, and a Document Settings section (enable +
dialect).

The capability is host-injected — the `ffmpegWasm` semantics: no provider, no
proofing UI, no engine bytes. **harper.js is an optional peer dependency**
reached only through dynamic `import('harper.js')`; hosts install it, serve
BOTH of its WASM binaries same-origin, and pass a provider. Full host guide
(serving, CSP `'wasm-unsafe-eval'` + `worker-src blob:`, docblocks/gezel
notes): `docs/proofing.md`.

```ts
// The engine adapter contract — plain data; no harper types anywhere public.
interface ProofingProvider {
  setup(): Promise<void>; // idempotent; retryable on rejection
  lint(text: string, o?: { language?: 'plaintext' | 'markdown' }): Promise<ProofFinding[]>;
  ignoreFinding(findingId: string): Promise<void>; // iterates stacked same-span rules
  addWord(word: string): Promise<void>; // APP scope — fires onDictionaryWord
  addWords(words: readonly string[]): Promise<void>; // session/doc scope — no callback
  exportIgnored(): Promise<string>; // OPAQUE — never JSON.parse
  importIgnored(json: string): Promise<void>;
  setDialect(dialect: ProofDialect): Promise<void>;
  /** For documents that name no dialect; `undefined` means American. */
  readonly defaultDialect?: ProofDialect;
  dispose(): void;
  /** False ⇒ the editor hides "Add to dictionary" (host stores nothing). */
  readonly hasAppDictionary?: boolean;
}
type ProofingCapability = ProofingProvider | (() => ProofingProvider);

function createHarperProofingProvider(config?: {
  wasmUrl?: string; // root-relative OK — absolutized for the blob worker
  dialect?: ProofDialect;
  initialWords?: readonly string[];
  ignoredLintsJson?: string;
  onDictionaryWord?: (word: string) => void;
  onIgnoredLintsChange?: (json: string) => void;
  binary?: unknown; // escape hatch (Node tests pass harper's binaryInlined)
}): ProofingProvider;
```

`EditorShell` props: `proofing?: ProofingCapability | null` (an _instance_ is
host-owned and survives shell remounts — keep one warm across `key=` swaps;
a _factory_ is created on first use and disposed on unmount) and
`proofingDefaultEnabled?: boolean` (default `true`). Effective enable state
resolves `session toggle ?? doc frontmatter squisq-proofing ?? host default`,
and the engine loads only once a markdown doc is actually active with proofing
effective. While active, the editor suppresses Chrome's native spellcheck
squiggles (restored on disable).

`proofingSpellingEnabled?: boolean` and `proofingGrammarEnabled?: boolean`
(both default `true`) filter findings by tier — spelling (red) and
grammar + style (green/blue) respectively. They are app preferences, so they
sit outside the enable stack and frontmatter does not override them; with both
off the shell behaves exactly as if no capability were passed (nothing loads
and the proofing UI hides), and flipping either re-lints the active document.

Dismissing a finding ("Ignore") is host-persisted, never document-persisted:
the editor calls `proofingIgnoreStore.save(docRef, opaqueJson)` and restores
through `load`, keeping the engine's ignore set matched to the active
document even when one warm provider is shared across documents and shells.

Accepting a word is scope-explicit: **"Add to dictionary"** hands it to the
host via `onDictionaryWord` and touches no document, while **"Add to document
word list"** appends to the doc's `squisq-proof-dictionary` frontmatter so it
travels with the file. The first item is hidden when the provider reports
`hasAppDictionary: false`.

Findings are computed **per view** — the Write pass lints the Tiptap
document's own text (one joined plaintext engine call across textblocks,
skipping code fences and atoms), the Source pass lints `model.getValue()` in
markdown mode with `{[…]}` spans blanked — because wrap policy makes
Write-view text differ from the source. Suggestions apply as one undo step in
either view, guarded against stale text.

### Speech input (dictation)

**Import:** `@bendyline/squisq-editor-react/speech` (also re-exported from the
root). A toolbar microphone in the Write and Source views that inserts each
recognized phrase at the caret as literal text, one undo step per phrase, with
an interim caret marker that never touches the document. Squisq ships no
recognizer: the host passes one through `EditorShell`'s `speechInput` prop
(instance = host-owned, factory = shell-owned); absent, no button renders and
no capture code loads. Full host guide: `docs/speech-input.md`.

```ts
interface SpeechInputProvider {
  readonly id: string;
  readonly label: string;
  status(): Promise<{
    state: 'ready' | 'download-required' | 'unavailable' | 'permission-required';
    reason?: string;
  }>;
  onStatus?(listener: (readiness: SpeechInputReadiness) => void): () => void;
  prepare?(signal: AbortSignal): Promise<void>; // warm-up, concurrent with the mic request
  requestSetup?(): void; // clicked while 'download-required'
  // One self-contained take: mono 16-bit PCM WAV at 16 kHz (SPEECH_INPUT_SAMPLE_RATE).
  transcribe(
    wav: ArrayBuffer,
    o: { prompt?: string; language?: string; signal: AbortSignal },
  ): Promise<{ text: string }>;
  dispose?(): void;
}
type SpeechInputCapability = SpeechInputProvider | (() => SpeechInputProvider);
function resolveSpeechInputProvider(capability: SpeechInputCapability): SpeechInputProvider;

// On the editor context, for host menus rendered inside the shell's slots:
useEditorContext().dictation; // { active: boolean; available: boolean; toggle(): void } | null
```

### Context

```ts
function EditorProvider(props: EditorProviderProps): JSX.Element;
function useEditorContext(): EditorContextValue; // markdown/doc state, theme, versioning, insertion helpers

type EditorView = 'raw' | 'wysiwyg' | 'preview';
type EditorColorScheme = 'light' | 'dark'; // v1.5: renamed from `EditorTheme`
type EditorHostMode = 'document' | 'chat';
type EditorMode = 'markdown' | 'code' | 'image';
type LayoutMode = 'document' | 'block' | 'timeline' | 'summary' | 'study';
type ThemeInheritance = 'none' | 'fonts' | 'fonts-colors';
type BlockTagVisibility = 'none' | 'active' | 'always';
```

`blockTagVisibility: 'active'` shows inline template/property tags for the
heading-defined block containing the caret and for the block under the pointer.
Legacy `blockTags` booleans remain supported (`false` = `none`, `true` =
`always`). View-preference snapshots include both fields.

`EditorContextValue` is flat — it extends `EditorState` (e.g. `markdownSource`,
`markdownDoc`, `doc`, `activeView`, `parseError`) and `EditorActions` (e.g.
`setMarkdownSource`, `getMarkdownSource` (the source as it is now, for work that
outlives a render), `setEditorSource`, `setActiveView`, `setLayoutMode`), plus
the live `tiptapEditor` / `monacoEditor` instances. `readOnly` (also an
`EditorProvider` prop) tells the shell's controls to change nothing;
`setMarkdownSource` and `replaceAll` still work, so a host can load new text.

`layoutMode` is a Write mode. While `blockScoped` is true (a `'block'` or
`'timeline'` layout with Write as the `editingView`), `editorSource` is the
active block's slice and `setEditorSource` splices it back. Source binds the
whole file in every layout.

### Individual editors & panels

`RawEditor` (Monaco), `WysiwygEditor` (Tiptap), `PreviewPanel`, `PaperPreview`,
`PlainHtmlPreview`, `Toolbar`, `StatusBar`, `ViewSwitcher`, `ViewMenu`,
`OutlinePanel`, `MediaBin`, `TooltipLayer`, `FolderView`, plus:

- `PreviewSettingsProvider`, `PreviewToolbarControls`, `usePreviewSettings`
- `ThemePicker`, `ThemeCustomizerPanel`, `TemplatePicker`, `templateLabel`
- `TransitionPicker` + catalog (`TRANSITION_GROUPS`, `TRANSITION_ENTRIES`, `transitionLabel`, `findTransitionEntry`)
- `DocumentSettingsDialog`, `EmojiPicker` (+ `PICKER_CATEGORIES`, `ALL_PICKER_ENTRIES`, `searchPickerEntries`)
- `VersionHistoryPanel`, `InlinePreviewGutter`, `DropZoneOverlay`, `BlockPropertiesPopover`
- `JsonEditor` — editable form for JSON bound to a Squisq-annotated schema (a small Tiptap field for `richtext`)

`RawEditor` takes a `monacoTheme?: string` prop (default `'vs'`; accepts
Monaco's built-in ids `'vs'` / `'vs-dark'` / `'hc-black'`, transparently mapped
to Squisq-tinted variants, or a host-defined Monaco theme) — distinct from the
shell's `colorScheme`.

### Monaco loader & custom theme / template providers

```ts
// Share the load-once Monaco bootstrap when embedding RawEditor-like surfaces.
function useMonacoLoader(): UseMonacoLoaderResult;

// Custom themes — provider stack over doc frontmatter + a browser-local library.
function CustomThemeProvider(props: CustomThemeProviderProps): JSX.Element;
function useCustomThemes(): CustomThemeContextValue | null; // null without a provider
function useDocCustomThemes(): DocCustomThemes;

// Custom templates — the parallel provider stack.
function CustomTemplateProvider(props: CustomTemplateProviderProps): JSX.Element;
function useCustomTemplates(): CustomTemplateContextValue | null; // null without a provider
function useDocCustomTemplates(): DocCustomTemplates;
```

### Block-at-a-time / Timeline primitives

Reusable over any `(source, setSource)` pair, no `EditorShell` dependency:

```ts
function useBlockNavigator(
  source: string,
  setSource: (s: string) => void,
  opts?: { enabled?: boolean },
): BlockNavigator;
function BlockCardView(props: BlockCardViewProps): JSX.Element;
function TimelineTrack(props: TimelineTrackProps): JSX.Element;

// pure source-slicing
function getBlockSlices(fullSource: string): BlockSlice[];
function spliceBlock(fullSource: string, range: BlockRange, newText: string): string;
function lineToOffset(source: string, line: number): number;
function offsetToLine(source: string, offset: number): number;
function sliceIndexAtOffset(slices: BlockSlice[], offset: number): number;

// line-level write-back for timeline edits
function formatSeconds(seconds: number): string;
function setBlockDurationInSource(source: string, line: number, seconds: number): string | null;
function setMediaClipInSource(source: string, line: number, patch: MediaClipPatch): string | null;
```

Plus block-property (Pandoc-attr) read/write helpers used by
`BlockPropertiesPopover`: `readBlockAttrsParams`, `readBlockAttrsValue`,
`setBlockAttrsValue`, and `summarizeBlockProps` — and heading-transition
read/write helpers used by `TransitionPicker`: `readHeadingLineTransition`,
`setHeadingLineTransition`, `readBlockAttrsTransition`,
`setHeadingAttrsTransition`, and the `EMPTY_TRANSITION` constant
(`HeadingTransitionAttrs` / `TransitionFields` types).

### File-kind & drag-and-drop

```ts
function resolveFileKind(fileName?: string, language?: string): FileKind; // { mode: 'markdown'|'code'|'image'|'data'; language }
function detectLanguageFromFileName(fileName: string): string | null;

function useFileDrop(opts: {
  onDrop: (files: File[], target: DropTarget) => void;
  enabled?: boolean;
}): UseFileDropResult;
function classifyFile(file: { name: string; type: string }): FileCategory; // 'media'|'text'|'data'|'unknown'
function partitionFiles(files: File[]): {
  media: File[];
  text: File[];
  data: File[];
  other: File[];
};
```

Plus `processMediaFiles`, `processDataFiles`, `processTextFile`, and
`processTextFiles` — upload dropped media and data files into a `MediaProvider` /
read dropped text files into strings.
An upload never replaces a stored file: a name that is taken gets a number
(`photo-1.png`). Pass the text functions a `MediaProvider` as their second
argument to store the pictures of a Word file; without one they stay in the
text as `data:` URLs.

### Bridge & Tiptap extensions

```ts
function markdownToTiptap(markdown: string): string; // markdown → Tiptap HTML, NOT sanitized (see below)
function tiptapToMarkdown(html: string): string; // Tiptap HTML → markdown
function buildPreviewDoc(doc: Doc): Doc; // shared block-flattening builder (parsed doc → preview slides)

const HeadingWithTemplate: Extension; // recognises `{[tpl key=value]}` in headings, round-trips
```

> **Warning:** the HTML from `markdownToTiptap` is not sanitized. It keeps what the
> author wrote, such as a `javascript:` link or an `onerror` on a `<video>`, so that
> `tiptapToMarkdown` can turn it back into the same Markdown. Give it only to a Tiptap
> editor, whose schema and Link extension drop those. Never put it into a page yourself
> (`innerHTML`, `dangerouslySetInnerHTML`). For a page, use `markdownDocToPlainHtml` from
> `@bendyline/squisq-formats/html`, which sanitizes by default.

### Diagram editor

ASCII `diagram` fences are the authored format. `AsciiDiagramExtension` mounts
an interactive `AsciiDiagramWidget` over qualifying fences while keeping the
fence text as the source of truth. The public surface includes
`DiagramCanvas`, `DiagramCommand`, `DiagramData`, `DiagramNode`, `DiagramEdge`,
`useAsciiDiagramData`, `asciiDiagramToCanvas`, `applyAsciiDiagramCommand`,
`replaceAsciiFenceText`, the pure node/edge operations, paste gate, and
position/source-visibility helpers. The toolbar's **Arrange** action dispatches
`{ kind: 'autoArrange', direction? }`, which runs core's `arrangeAsciiDiagram`
(squisq-graph placement, verified by render + re-parse) as one undo step. The obsolete React Flow-derived
`DiagramRFNode` / `DiagramRFEdge` names were removed.

Legacy heading-based `{[diagram]}` documents still render through core, but
their former `DiagramExtension`, `DiagramWidget`, `useDiagramData`, and heading
command exports are no longer an editable canvas API.

### Authored tree and timeline editors

`TreeViewExtension` and `TimelineViewExtension` are peers to the diagram
extension. They hide qualifying authored fences in WYSIWYG mode and mount
interactive editors while preserving regenerated fence text as the canonical
Markdown. The timeline canvas uses one shared horizontal scale across tracks,
shows existing branch curves, adds points by clicking the rail or activating an
always-available per-track Add button, and opens a form for the selected point's
label, callout, side, marker, and visibility.

```ts
const TimelineViewExtension: Extension;
function useTimelineData(editor: Editor, blockId: string): TimelineViewData | null;
function applyTimelineCommand(
  editor: Editor,
  blockId: string,
  command: TimelineCommand,
): TimelineCommandResult;
function isTimelineSourceSafeForSemanticEdit(source: string, timeline: AsciiTimeline): boolean;

function addTimelineEventOp(
  timeline: AsciiTimeline,
  trackId: string,
  position: number,
  options?: AddTimelineEventOptions,
): AddTimelineEventResult | null;
function updateTimelineEventOp(
  timeline: AsciiTimeline,
  eventId: string,
  patch: TimelineEventPatch,
): AsciiTimeline;
function removeTimelineEventOp(timeline: AsciiTimeline, eventId: string): AsciiTimeline;
```

Successful semantic edits promote the fence language to `timeline` and update
the code-block text in the same ProseMirror transaction, so each field commit
or point operation is one undo step. Edits fail closed with `reason:
'unsafe-source'` when an unresolved branch, ignored line, or unknown attribute
could be lost; stale controls also return `reason: 'read-only'`. The WYSIWYG
surface disables mutation and directs authors to Source view in the unsafe
case. Bare high-confidence timeline art is handled by
`shouldPasteAsTimelineFence` before generic Markdown paste handling.

### Teleprompter (`src/teleprompter`)

The **Narrate** display mode among the Use views: a voice-paced teleprompter
(silence halts the scroll; speech rate drives it via the core
`@bendyline/squisq/narration` engine on AudioWorklet PCM hops), a 3-tier
always-on-top float ladder, and an in-place narration recorder whose takes
re-time the document to the recorded voice.

```ts
// Mode surface (PreviewPanel mounts it for DisplayMode 'narrate';
// gate with the EditorShell `allowNarrate` prop, default true)
function TeleprompterView(props: TeleprompterViewProps): JSX.Element;
// props: { doc, theme, workspaceContainer?, basePath?, recording?: TeleprompterRecordingDeps | null }
// recording: { mediaProvider, container, markdownSource, getMarkdownSource?, setMarkdownSource,
//   bumpMediaRevision } — getMarkdownSource reads the document as it is now; without it, a save that
//   outlives the view keeps its files but does not add them to the document
function TeleprompterSurface(props: TeleprompterSurfaceProps): JSX.Element; // prop-driven, portal-able
function TeleprompterControls(props: TeleprompterControlsProps): JSX.Element;

// Controller + mic pipeline
function useTeleprompter(opts: { doc: Doc | null }): TeleprompterController;
function useMicAnalysis(): MicAnalysisHandle; // start() RESOLVES with the live stream
function vadConfigForSensitivity(sensitivity: number): Partial<VadConfig>;
const PCM_WORKLET_SOURCE: string; // inline AudioWorklet tap (clone, not transfer)
function registerPcmWorklet(ctx: AudioContext): Promise<void>;

// Floating window (document-pip → video-pip canvas → popup → docked)
function detectFloatTiers(): FloatTier[];
function createFloatingWindowManager(deps: { styleCss: string }): FloatingWindowManager;
function useFloatingWindow(styleCss: string): FloatingWindowHandle;

// Recording (record the analysis stream + optional camera; live trace →
// core alignNarration → v3 sidecar; ONE markdown write inserts/replaces
// the `{[audio src=… anchor=document]}` preamble)
function useNarrationRecorder(options: UseNarrationRecorderOptions): NarrationRecorderController;
function buildNarrationSavePlan(args: NarrationSavePlanArgs): NarrationSavePlan;
// args: { script, alignment | null, durationSec, audioExt, cameraExt | null,
//   baseWpm?, cameraOffsetSec?, audioBasename?,
//   generator?: NarrationTimingGenerator } — generator defaults to the aligner;
//   a TTS host passes { name: 'my-tts', method: 'tts' }
function executeNarrationSave(
  plan: NarrationSavePlan,
  take: { audioBlob: Blob; audioMime: string; cameraBlob: Blob | null; cameraMime: string | null },
  deps: ExecuteNarrationSaveDeps, // { mediaProvider, container, getMarkdownSource, setMarkdownSource, bumpMediaRevision }
  progress?: NarrationSaveProgress, // pass back on retry to reuse written audio
): Promise<NarrationSaveResult>;
function insertNarrationPreamble(
  source: string,
  audioPath: string,
  cameraPath: string | null,
): string;
```

### Recorder (`src/recorder`)

`RecorderModal`, `RecorderButton`, `RecorderPanel` — configure-and-capture UI
built on `MediaRecorder` + `getUserMedia`/`getDisplayMedia`.

```ts
function useMediaRecorder(options?: UseMediaRecorderOptions): UseMediaRecorderResult; // source defaults to 'mic'
function useStreamPreview(
  ref: RefObject<HTMLVideoElement | null>,
  stream: MediaStream | null,
): void; // shows the stream in that <video>
function getCaptureKind(source: RecorderSource): CaptureKind;

function requestMicStream(constraints?: MediaTrackConstraints): Promise<MediaStream>; // default: any microphone
function requestCameraStream(options?: CameraStreamOptions): Promise<MediaStream>;
function requestScreenStream(options?: ScreenStreamOptions): Promise<ScreenStreamHandle>; // optional mic mix

function resolveFormat(kind: CaptureKind, preferred?: string): ResolvedFormat; // { mimeType, extension, directory }; `preferred` is a MIME type to try first
function supportsMediaRecorder(): boolean;
function supportsUserMedia(): boolean;
function supportsDisplayMedia(): boolean;
function supportsScreenCapture(): boolean; // getDisplayMedia on a desktop; false on phones, tablets and their WebViews
function buildFilename(
  kind: CaptureKind,
  extension: string,
  basename?: string,
  seed?: RecordingFilenameSeed,
): string;

// narration timing sidecar (so resolveAudioMapping auto-links the recording)
function buildTimingJson(sourceText: string, durationSec: number): TimingJson;
function encodeTimingJson(timing: TimingJson): Uint8Array;
function timingPathFor(audioRelativePath: string): string; // `${path}.timing.json`
```

### Image editor

`ImageEditor`, `ImageFileEditor`, `ImageViewer`, `useImageEditor`,
`imageEditorReducer`, `initialImageEditorState`, plus state types
`ImageEditorState`, `ImageEditorAction`, `ImageEditorTool`, `CanvasRect`.
Pairs with the `<basename>_files/` sidecar convention and `core/imageEdit`.
`useImageEditor` returns `error` for a picture or layers that could not be
loaded, and `persistError` for the last failed write of the layers.

`ImageFileEditor` edits an image file outside-in, and is what `EditorShell`
mounts for `imageMode: 'edit'` with `onImageWriteBack`. The picture stays the
file. Its layers live in the sidecar container. Save flattens them back over
the file in its own format, and leaving the editor writes back any edits the
file still lacks. `writeback.json` records the layer signature and a digest
of the bytes written. A picture replaced outside the editor no longer matches
that digest, so its stale layers are dropped and re-seeded from the file
instead of being flattened over it. Animated images and formats that cannot
be saved back (GIF, SVG, AVIF, BMP, ICO) render the `fallback`. When Save
writes back (`saveBehavior: 'export'`), the Export menu downloads a copy
rather than calling `onExport`.

---

## `@bendyline/squisq-video`

Cross-runtime render-HTML, timeline, quality, and GIF-palette helpers plus a
browser-only ffmpeg.wasm MP4 encoder. Node MP4/GIF export uses the native frame
encoders from `@bendyline/squisq-cli/api`.

**Import:** `@bendyline/squisq-video`

```ts
// Generate a self-contained HTML page that mounts the standalone player in
// renderMode (images/audio embedded as base64 data URIs). Headless callers use
// SquisqPlayer.getHandle(root).renderAPI for frame capture.
function generateRenderHtml(doc: Doc, options: RenderHtmlOptions): string;

// Encode PNG frame screenshots in a browser runtime via ffmpeg.wasm
// (H.264 + optional AAC). Throws a clear unsupported-runtime error in Node.
function framesToMp4Wasm(
  frames: Uint8Array[],
  audio: Uint8Array | null,
  options?: VideoExportOptions,
): Promise<EncoderResult>;
interface FfmpegWasmLoadConfig {
  coreURL?: string;
  wasmURL?: string;
  workerURL?: string;
  classWorkerURL?: string;
}

function resolveDimensions(options: VideoExportOptions): { width: number; height: number };
function validateVideoExportOptions(options: VideoExportOptions): void;
const fetchFile: typeof import('@ffmpeg/util').fetchFile; // re-export

// Target H.264 bitrate = width * height * preset.bitsPerPixel. Single source of
// truth shared by every WebCodecs encode path (draft/normal/high → 2/4/8 bpp).
function bitrateForQuality(q: VideoQuality, width: number, height: number): number;

// AAC mux flags that pad short audio before `-shortest`, preserving the full
// video timeline while trimming narration that runs beyond it.
function ffmpegAudioMuxArgs(bitrate: string | number): string[];

// Global diff palette + changed-rectangle application used consistently by
// native and browser animated-GIF exporters.
function ffmpegGifFilterGraph(options: GifFilterOptions): string;
function ffmpegGifOutputArgs(options: GifOutputOptions): string[];
function ffmpegGifPaletteGenerationFilter(options: GifFilterOptions): string;
function ffmpegGifPaletteApplicationGraph(options: GifFilterOptions): string;
function ffmpegGifPaletteApplicationArgs(options: GifOutputOptions): string[];
type GifDither = 'bayer' | 'sierra2_4a' | 'none';
interface GifFilterOptions {
  width: number;
  height: number;
  maxColors?: number; // 2–256, default 256
  dither?: GifDither; // default sierra2_4a
  bayerScale?: number; // 0–5, default 3
}
interface GifOutputOptions extends GifFilterOptions {
  loop?: number; // 0 forever, -1 no loop
}

const QUALITY_PRESETS: Record<VideoQuality, QualityPreset>; // draft/normal/high → ffmpeg preset + crf + bitsPerPixel + audioBitrate
const ORIENTATION_DIMENSIONS: Record<VideoOrientation, { width: number; height: number }>;

type VideoQuality = 'draft' | 'normal' | 'high';
type VideoOrientation = 'landscape' | 'portrait';
interface QualityPreset {
  preset: string; // ffmpeg -preset (ultrafast / medium / slow)
  crf: number; // ffmpeg -crf (28 / 23 / 18)
  bitsPerPixel: number; // WebCodecs bitrate targeting (2 / 4 / 8)
  audioBitrate: number; // target AAC bits/sec (96k / 128k / 192k)
}
interface EncoderResult {
  data: Uint8Array;
  duration: number;
}

// Flatten a doc's narration + timed-media audio into absolute-timed clips.
// Pure and Node-testable; the single source of truth both the browser MP4 export
// and the CLI mix use to place audio.
// `coverPreRoll` (default 0) shifts every start to keep audio in sync with a
// silent cover pre-roll. Returns [] for a doc with no audio.
function computeAudioTimeline(doc: Doc, coverPreRoll?: number): AudioTimelineClip[];
interface AudioTimelineClip {
  src: string; // path relative to the doc's media dir (mp3/webm/mp4/…)
  startSec: number; // absolute second on the export timeline
  sourceInSec: number; // in-point within the source file
  durationSec: number; // trimmed played length
}

interface VideoExportOptions {
  fps?: number; // default 30
  width?: number; // default per orientation
  height?: number;
  quality?: VideoQuality; // default 'normal'
  orientation?: VideoOrientation; // default 'landscape'
  onProgress?: (percent: number, phase: string) => void;
}

interface RenderHtmlOptions {
  playerScript: string; // PLAYER_BUNDLE IIFE source
  images?: Map<string, ArrayBuffer>;
  audio?: Map<string, ArrayBuffer>;
  width?: number; // default 1920
  height?: number; // default 1080
  captionStyle?: 'standard' | 'social';
  animationsEnabled?: boolean; // default true
  displayMode?: 'slideshow' | 'dashboard'; // default 'slideshow'
  dashboard?: { layout?: string; title?: boolean; style?: string; documentTitle?: string };
}

// Dashboard image export presets — shared by `squisq image` and the browser
// export dialog so both accept identical input. These are EXPORT resolutions
// (physical pixels); `family` names the VIEWPORT_PRESETS aspect they imply.
const DASHBOARD_RESOLUTIONS: readonly DashboardResolutionPreset[]; // hd, fhd, 4k, square, square-2k, portrait, portrait-4k, standard
const DEFAULT_DASHBOARD_RESOLUTION: DashboardResolutionId; // 'fhd' (1920×1080)
interface DashboardResolutionPreset {
  id: string;
  label: string;
  width: number;
  height: number;
  family: ViewportPreset;
}
// Cover-image ruleset (whole pixels, 64–7680 per axis, ≤33,177,600 px) — NOT
// the H.264 even-dimension rule; odd dimensions are legal for a PNG.
function validateDashboardImageDimensions(width: number, height: number): string | null;
function resolveDashboardDimensions(input?: {
  resolution?: string;
  width?: number;
  height?: number;
}): { width: number; height: number; family: ViewportPreset }; // preset XOR both-custom; throws RangeError
function dashboardFamilyForDimensions(width: number, height: number): ViewportPreset;
```

---

## `@bendyline/squisq-video-react`

React components for browser-based MP4 and animated-GIF export. MP4 uses
WebCodecs primarily with an ffmpeg.wasm worker fallback; GIF palette-transcodes
the compact video-only MP4 intermediate through ffmpeg.wasm. Depends on
`@bendyline/squisq-video`, `@bendyline/squisq-react`, `@ffmpeg/ffmpeg`, the
pinned `@ffmpeg/core` runtime, `mp4-muxer`, and `html2canvas`.

**Import:** `@bendyline/squisq-video-react`

The browser MP4 export muxes an **audio** track (narration + timed media). Audio that cannot be included
fails the export by default (`audioPolicy: 'require'`); with `'best-effort'` the
video completes and the result reports what is missing (see `audioIncluded` /
`audioSkippedReason` below). `playerScript` is deprecated and without effect on
every surface: the browser path captures frames from a live in-page `DocPlayer`.
The `defaultConfig?: Partial<VideoExportConfig>` prop seeds the
modal's initial settings and is merged as a base into the export config.

Browser MP4 export defaults to 30 fps to match typical camera and screen recordings.

Animated GIF export defaults to 10 fps, 960×540 landscape (540×960 portrait),
and `animationsEnabled: false` for compact output. It skips audio entirely and
uses ffmpeg.wasm for the final palette pass. The single-threaded `@ffmpeg/core`
runs on any page; only a multithreaded core (`ffmpegWasm.workerURL`) needs
cross-origin isolation / `SharedArrayBuffer`.

**`ffmpegWasm.coreURL` is required for every ffmpeg.wasm path** (the encoder
fallback, the GIF palette pass, and tier-2 audio muxing). Publish
`node_modules/@ffmpeg/core/dist/esm/ffmpeg-core.{js,wasm}` from the same origin
and provide those URLs through `VideoExportConfig.ffmpegWasm`. The demo site's
Vite build does this automatically.

Omitting it throws an actionable error rather than falling back to
`@ffmpeg/ffmpeg`'s hard-coded `https://unpkg.com/@ffmpeg/core@<version>/…` URL —
a silent remote-code fetch that breaks offline/CSP hosts and is a supply-chain
surface. A GIF export with no `ffmpegWasm` fails immediately, before capturing
any frames, rather than at the final palette pass. To use a remote core
deliberately, name that URL as `coreURL` explicitly.

Video `width`/`height` must be **even** and are rejected (never rounded) when
odd: H.264's `yuv420p` cannot encode odd dimensions, and GIF export muxes an
H.264 intermediate. Validation happens before capture starts.

### Components

```ts
interface VideoExportButtonProps {
  doc: Doc;
  playerScript?: string; // deprecated; has no effect
  mediaProvider?: MediaProvider;
  images?: Map<string, ArrayBuffer>;
  audio?: Map<string, ArrayBuffer>;
  defaultConfig?: Partial<VideoExportConfig>; // seeds + merges into export config
  label?: string; // default 'Export Video'
  style?: React.CSSProperties;
  disabled?: boolean;
}
function VideoExportButton(props: VideoExportButtonProps): JSX.Element;

interface VideoExportModalProps {
  doc: Doc;
  playerScript?: string; // deprecated; has no effect
  mediaProvider?: MediaProvider;
  images?: Map<string, ArrayBuffer>;
  audio?: Map<string, ArrayBuffer>;
  defaultConfig?: Partial<VideoExportConfig>; // seeds initial selections; explicit props win
  onClose: () => void;
}
function VideoExportModal(props: VideoExportModalProps): JSX.Element;

interface CoverImageExportModalProps {
  doc: Doc;
  mediaProvider?: MediaProvider | null;
  theme?: Theme;
  coverSlideTemplate?: 'cover' | 'title' | 'sectionHeader' | 'imageWithCaption';
  defaultWidth?: number;
  defaultHeight?: number;
  defaultFileName?: string;
  colorScheme?: 'light' | 'dark';
  onClose: () => void;
}
function CoverImageExportModal(props: CoverImageExportModalProps): JSX.Element;

// From '@bendyline/squisq-video-react/dashboard-image', not from the package root:
interface DashboardImageExportModalProps {
  doc: Doc;
  mediaProvider?: MediaProvider | null;
  theme?: Theme;
  defaultResolution?: DashboardResolutionId; // default 'fhd'
  defaultLayout?: string; // default 'auto'
  defaultShowTitle?: boolean; // default true
  defaultFileName?: string;
  colorScheme?: 'light' | 'dark';
  saveOutput?: (blob: Blob, filename: string) => boolean | void | Promise<boolean | void>;
  onClose: () => void;
}
function DashboardImageExportModal(props: DashboardImageExportModalProps): JSX.Element;
```

Cover-only editor surfaces should import this component from
`@bendyline/squisq-video-react/cover-image`; that focused entry point excludes
the MP4/GIF encoder worker graph. The dashboard export dialog has the same
split at `@bendyline/squisq-video-react/dashboard-image` (which also re-exports
`DASHBOARD_RESOLUTIONS` and `validateDashboardImageDimensions`); it renders the
doc's Dashboard rendition through the capture pipeline and offers named
resolutions, custom pixels, the layout picker, the title toggle, and
PNG/JPEG/WebP output.

### Hooks

```ts
function useVideoExport(): VideoExportResult;
function useFrameCapture(): FrameCaptureHandle;

type VideoExportState = 'idle' | 'preparing' | 'capturing' | 'encoding' | 'complete' | 'error';
type VideoOutputFormat = 'mp4' | 'gif';
interface VideoExportConfig {
  outputFormat?: VideoOutputFormat; // default 'mp4'
  audioPolicy?: 'require' | 'best-effort' | 'omit'; // MP4 audio; default 'require'
  animationsEnabled?: boolean; // MP4 default true; GIF default false
  quality?: VideoQuality; // default 'normal'
  fps?: number; // MP4 default 30; GIF default 10
  orientation?: VideoOrientation; // default 'landscape'
  width?: number; // GIF default 960 landscape / 540 portrait
  height?: number; // GIF default 540 landscape / 960 portrait
  images?: Map<string, ArrayBuffer>;
  audio?: Map<string, ArrayBuffer>;
  mediaProvider?: MediaProvider;
  captionMode?: CaptionMode; // MP4 default 'off'; GIF default 'standard'
  showCoverSlide?: boolean; // defaults to document frontmatter
  coverDuration?: number; // defaults to squisq-cover-duration, then 2
  coverPlayback?: 'overlay' | 'preroll'; // defaults to document frontmatter, then preroll
  coverPreRoll?: number; // deprecated compatibility alias for preroll duration
  playerScript?: string; // deprecated; has no effect
  ffmpegWasm?: FfmpegWasmLoadConfig; // REQUIRED for GIF + any ffmpeg.wasm path
}
interface FfmpegWasmLoadConfig {
  coreURL?: string; // required at use time; no CDN fallback
  wasmURL?: string;
  workerURL?: string;
  classWorkerURL?: string;
}
interface VideoExportResult {
  state: VideoExportState;
  progress: number;
  phase: string;
  duration: number;
  outputFormat: VideoOutputFormat;
  backend: 'webcodecs' | 'ffmpeg-wasm' | null;
  downloadUrl: string | null;
  fileSize: number;
  audioIncluded: boolean; // MP4 audio result; always false for GIF
  audioSkippedReason: string | null; // null = nothing missing; string = why audio, or part of it, is absent
  error: string | null;
  elapsed: number;
  estimatedRemaining: number;
  startExport(doc: Doc, config: VideoExportConfig): Promise<void>;
  cancel(): void;
  reset(): void;
}

interface FrameCaptureHandle {
  init(
    doc: Doc,
    renderOptions: FrameCaptureRenderOptions, // RenderHtmlOptions minus playerScript, plus cover and mediaProvider options
    captionMode?: CaptionMode,
  ): Promise<number>;
  setCoverVisible(visible: boolean): Promise<void>;
  captureFrame(time: number, options?: { reuseIfUnchanged?: boolean }): Promise<ImageBitmap>;
  captureCanvasFrame(
    time: number,
    options?: { reuseIfUnchanged?: boolean },
  ): Promise<HTMLCanvasElement>;
  discardCachedFrames(): void;
  destroy(): void;
}
```

### Encoder utilities

```ts
function supportsWebCodecs(): boolean; // VideoEncoder/VideoFrame present
function supportsWebCodecsH264(config: EncoderConfig): Promise<boolean>; // H.264 config reported as supported (capability check only)
// Test-encodes one export-sized batch and returns the H.264 profile that actually drains, or null.
// WebKit reports High as supported but stalls once five frames are pending; it gets 'baseline'.
function probeWebCodecsH264(
  config: EncoderConfig,
  options?: { flushTimeoutMs?: number },
): Promise<{ profile: 'high' | 'baseline' } | null>;
function supportsWebCodecsAac(sampleRate?: number, channels?: number): Promise<boolean>; // AAC audio encode supported (defaults to the export sample rate / channels)
function createEncoder(config: EncoderConfig): MainThreadEncoder; // throws if WebCodecs unavailable
interface EncoderConfig {
  width: number;
  height: number;
  fps: number;
  quality: VideoQuality;
  h264Profile?: 'high' | 'baseline'; // default 'high'; pass probeWebCodecsH264()'s choice
}
interface MainThreadEncoder {
  encodeFrame(bitmap: ImageBitmap, frameIndex: number): Promise<void>;
  addAudioChunk?(chunk: EncodedAudioChunk, meta?: EncodedAudioChunkMetadata): void;
  finalize(): Promise<ArrayBuffer>;
  close(): void;
}
```

### Audio export

Also exported from `@bendyline/squisq-video-react/encoder`. Host guide:
`docs/narration-and-audio-export.md`.

```ts
type AudioFileFormat = 'm4a' | 'opus-webm' | 'wav';
interface AudioFileEncoderOptions {
  readonly format: AudioFileFormat;
  readonly sampleRate: number; // input PCM rate; resampled in-stream when the codec needs it
  readonly channels: 1 | 2;
  readonly bitrate?: number; // lossy only
}
interface AudioFileEncoder {
  readonly format: AudioFileFormat;
  readonly mimeType: string; // 'audio/mp4' | 'audio/webm' | 'audio/wav'
  readonly extension: string; // 'm4a' | 'webm' | 'wav'
  append(channels: readonly Float32Array[]): Promise<void>; // planar, streams
  finish(): Promise<Blob>;
  cancel(): Promise<void>;
}
// WAV always; m4a = WebCodecs AAC (absent on Linux Chromium); opus-webm = WebCodecs Opus.
function supportedAudioFileFormats(): Promise<readonly AudioFileFormat[]>;
// Rejects for a format the runtime cannot encode (never switches format).
function createAudioFileEncoder(options: AudioFileEncoderOptions): Promise<AudioFileEncoder>;

interface RenderDocumentAudioOptions {
  readMedia(src: string): Promise<ArrayBuffer | null>;
  readonly sampleRate?: number; // default 48000
  readonly signal?: AbortSignal;
  readonly processedAudio?: (clip: MediaClip) => string | undefined; // media-edit renders
  readonly missingMedia?: 'error' | 'skip'; // files not found or not decodable; default 'error'
}
// Mix of every clip the doc schedules, spanning the doc's duration (stereo). Null when silent.
function renderDocumentAudio(
  doc: Doc,
  options: RenderDocumentAudioOptions,
): Promise<AudioBuffer | null>;
// The underlying OfflineAudioContext mixer (shared with MP4 export).
function renderAudioTimeline(
  clips: AudioTimelineClip[],
  buffers: Map<string, ArrayBuffer>,
  totalDurationSec: number,
  sampleRate?: number,
  onUndecodable?: (src: string) => void, // told of each file left out of the mix
): Promise<AudioBuffer | null>;
```

---

## `@bendyline/squisq-cli`

Command-line tool and programmatic API for converting Squisq documents and
rendering them to MP4 or animated GIF.

**Install:** `npm install -g @bendyline/squisq-cli`

### CLI Commands

#### `squisq convert <input>`

Convert a document to one or more formats. Input can now be a **binary**
document as well as markdown: `.md`, `.docx`, `.pptx`, `.pdf`, `.xlsx`, `.csv`,
`.html`, a `.zip`/`.dbk` container, or a folder. Output formats now include
`md`, `xlsx`, `csv`, `mp4`, `gif`, and `png` alongside the originals.

| Option                | Description                                                                                | Default       |
| --------------------- | ------------------------------------------------------------------------------------------ | ------------- |
| `-o, --output <file>` | **Single** output file; format inferred from its extension                                 | —             |
| `-d, --output-dir`    | Output directory (multi-format mode)                                                       | same as input |
| `-f, --formats`       | Comma-separated: `docx, pptx, pdf, html, htmlzip, epub, dbk, md, xlsx, csv, mp4, gif, png` | default set   |
| `-t, --theme`         | Squisq theme id (built-in or in-doc custom)                                                | none          |
| `--transform`         | Transform style before export (documentary, magazine, …)                                   | none          |
| `--no-auto-templates` | Disable content-aware auto template picking                                                | (auto on)     |
| `--keep-paper`        | DOCX input: read page setup, styles and sections too                                       | text only     |
| `--tracked-changes`   | DOCX input: `accept`, `reject` or `mark`                                                   | `accept`      |
| `--template <file>`   | DOCX and PDF output: take styles, headers and sections from a `.docx` or `.dotx`           | none          |

> **v1.5 breaking flag change:** `-o` is now the **single-file** output
> (`squisq convert in.md -o out.docx`, format inferred from the extension). The
> old `-o` output-**directory** behavior moved to `-d, --output-dir`. `-o`
> cannot be combined with `--formats`. A bare `convert <input>` with no
> `-o`/`--formats` writes a default set to the output dir that
> deliberately excludes `md`/`xlsx`/`csv`/`mp4`/`gif`/`png`.

The `html` / `htmlzip` formats embed the standalone player (static mode); the
`htmlzip` output is written as `<name>.html.zip`. `dbk` re-serializes the input
container as a ZIP.

#### `squisq video <input> [output]`

Render a document to MP4 or animated GIF (Playwright headless frame capture +
native ffmpeg encode). In addition to markdown/container/folder input, accepts
a pre-built Doc as a `.json` file.

| Option                                 | Description                                      | Default               |
| -------------------------------------- | ------------------------------------------------ | --------------------- |
| `-o, --output`                         | Output `.mp4` or `.gif` path                     | `<input>.mp4`         |
| `--format`                             | `mp4` or `gif`                                   | inferred / mp4        |
| `--fps`                                | Frames per second (MP4 1–120; GIF 1–100)         | MP4 30; GIF 10        |
| `--quality`                            | MP4 only: draft, normal, or high                 | normal                |
| `--orientation`                        | landscape or portrait                            | landscape             |
| `--captions`                           | off, standard, or social                         | MP4 off; GIF standard |
| `--animations` / `--no-animations`     | Layer animations and block transitions           | MP4 on; GIF off       |
| `--loop` / `--max-colors` / `--dither` | GIF loop and palette controls                    | 0 / 256 / sierra2_4a  |
| `-t, --theme`                          | Squisq theme id to apply                         | none                  |
| `--transform`                          | Transform style to apply before rendering        | none                  |
| `--cover-preroll`                      | Seconds of cover-slide pre-roll before the story | doc's own, else 2     |
| `--width` / `--height`                 | Dimension overrides                              | auto                  |
| `--no-auto-templates`                  | Disable auto template pick                       | (auto on)             |

**Requires:** ffmpeg and Playwright (chromium). ffmpeg is resolved from the
`SQUISQ_FFMPEG` env var, then `PATH`, then an optionally-installed `ffmpeg-static`
package. Run `squisq doctor` to check the toolchain.

#### `squisq image <input> [output]`

Render a document's **Dashboard** rendition — every block arranged on one
canvas — to a PNG image (Playwright headless single-frame capture). Needs
Chromium only; no ffmpeg. Layout, style, and title default to the doc's
`squisq-dashboard-layout` / `squisq-dashboard-style` / `squisq-dashboard-title`
frontmatter.

| Option                   | Description                                                                                   | Default       |
| ------------------------ | --------------------------------------------------------------------------------------------- | ------------- |
| `-o, --output`           | Output `.png` path                                                                            | `<input>.png` |
| `--resolution`           | Named preset: `hd`, `fhd`, `4k`, `square`, `square-2k`, `portrait`, `portrait-4k`, `standard` | `fhd`         |
| `--width` / `--height`   | Custom pixels (both together; excludes `--resolution`; 64–7680 per axis, ≤33 MP; odd is fine) | preset        |
| `--layout`               | Dashboard layout id (built-in or doc-defined custom), or `auto`                               | `auto`        |
| `--style`                | Cell style variant: `basic`, `card`, `panel`, `accent`                                        | doc setting   |
| `--title` / `--no-title` | Show/hide the document-title band                                                             | shown         |
| `--format`               | Output format (`png`)                                                                         | `png`         |
| `-t, --theme`            | Squisq theme id to apply                                                                      | none          |
| `--transform`            | Transform style to apply before rendering                                                     | none          |
| `--overwrite`            | Replace an existing output file                                                               | off           |
| `--no-auto-templates`    | Disable auto template pick                                                                    | (auto on)     |

The same export is available as the registry format `png`
(`squisq convert <input> -f png`).

#### `squisq doctor`

Preflight check for the rendering toolchain: reports the resolved ffmpeg path,
version, and which source it came from (env / PATH / `ffmpeg-static`) — with an
actionable install hint when missing — attempts a headless Chromium launch,
reports the Node version, and summarizes per-feature readiness (video/GIF need
ffmpeg + Chromium; the dashboard PNG image needs Chromium only).

#### `squisq validate <input>`

Structurally validate a `.md` file, `.zip`/`.dbk` container, or folder. Reports
unknown templates (with did-you-mean), unparsed `{[…]}`, malformed heading
attributes, unresolved connections, duplicate ids, bad data fences, unreadable
data files, missing asset references, and a saved presentation that cannot be
used — with line numbers where there is one.

| Option     | Description                               |
| ---------- | ----------------------------------------- |
| `--json`   | Emit diagnostics as machine-readable JSON |
| `--strict` | Exit non-zero on warnings too             |

Diagnostics are reported at three severities — `error`, `warning`, and `info`
(the info tier is counted and shown separately). Exit codes depend on **errors**
only: `0` clean, warnings-only, or info-only; `1` errors (or any warning with
`--strict`); `2` input unreadable.

#### `squisq transform <input>`

Apply one-time markdown **source** transforms (from core's
`MARKDOWN_SOURCE_TRANSFORMS` registry) to a `.md` file, in the order given.
Distinct from the `--transform <style>` slideshow-style flag on
`convert`/`video` — this rewrites the markdown text itself. Output goes to
stdout by default; status goes to stderr.

| Option         | Description                                                                            |
| -------------- | -------------------------------------------------------------------------------------- |
| `--ops <list>` | Comma-separated transforms, applied in order (`unwrap`, `wrap`, `cleanup`, `condense`) |
| `--width <n>`  | Column width for `wrap` (20–500, default 80)                                           |
| `-o <file>`    | Write the result to a file (guarded by `--overwrite`)                                  |
| `--in-place`   | Rewrite the input file (conflicts with `-o`)                                           |
| `--overwrite`  | Allow `-o` to replace an existing file                                                 |

Transforms run strict: each reparses its output and structurally compares it
against the input; on any mismatch the command exits `1` without emitting.
Exit codes: `0` success, `1` transform/output failure, `2` input unreadable.

### Programmatic API

**Import:** `@bendyline/squisq-cli/api`

The API surfaces a pre-bound `convert()` — a thin wrapper over
`@bendyline/squisq-formats`' `convert()` that injects the CLI's format registry
(every built-in exporter plus the CLI-only `mp4`, `gif`, and `png` formats) and
a default `resolvePlayerScript` (so HTML/player-embedding exports work out of
the box). Both are overridable via `options`. `createCliRegistry()` returns
that same registry for direct use.

```ts
// Pre-bound convert(): CLI registry (+ mp4/gif/png) + default player script injected.
function convert(
  source: ConvertSource,
  to: FormatId, // 'docx' | 'pdf' | 'pptx' | 'xlsx' | 'csv' | 'html' | 'epub' | 'md' | 'mp4' | 'gif' | 'png' | …
  options?: CliConvertOptions,
): Promise<ConversionResult>;
type CliConvertOptions = Omit<ConvertOptions, 'formatOptions'> & {
  formatOptions?: ConvertOptions['formatOptions'] & {
    mp4?: Mp4FormatOptions;
    gif?: GifFormatOptions;
    png?: PngFormatOptions;
  };
};
interface Mp4FormatOptions {
  fps?: number;
  quality?: VideoQuality;
  orientation?: VideoOrientation;
  coverPreRoll?: number;
  animationsEnabled?: boolean; // default true
}
interface GifFormatOptions {
  fps?: number; // default 10
  orientation?: VideoOrientation;
  coverPreRoll?: number;
  animationsEnabled?: boolean; // default false
  loop?: number;
  maxColors?: number;
  dither?: GifDither;
  bayerScale?: number;
}
interface PngFormatOptions {
  resolution?: DashboardResolutionId; // default 'fhd'
  width?: number; // custom pixels (with height; excludes resolution)
  height?: number;
  layout?: string; // dashboard layout id or 'auto'
  title?: boolean; // title band (default: doc frontmatter, then true)
}
function createCliRegistry(): FormatRegistry; // defaultRegistry() + mp4/gif/png exporters

// Render the Dashboard rendition to a single PNG (Chromium only — no ffmpeg).
// Apply a theme upstream ({ ...doc, themeId }) like the video renderers.
function renderDocToDashboardPng(
  doc: Doc,
  container: ContentContainer,
  options?: RenderDashboardPngOptions,
): Promise<RenderDashboardPngResult>;
interface RenderDashboardPngOptions {
  signal?: AbortSignal;
  outputPath?: string; // optional file; bytes are always returned
  resolution?: DashboardResolutionId; // default 'fhd'
  width?: number; // custom pixels (with height; excludes resolution)
  height?: number;
  layout?: string; // dashboard layout id or 'auto' (default)
  title?: boolean; // title band override
  style?: DashboardStyleId; // 'basic' | 'card' | 'panel' | 'accent'; default: the doc's setting
  documentTitle?: string; // title fallback when the doc has no frontmatter title
  onProgress?: (phase: string, percent: number) => void;
}
interface RenderDashboardPngResult {
  bytes: Uint8Array;
  width: number;
  height: number;
  outputPath?: string; // absolute path written, when requested
  warnings: string[]; // outside files (map tiles, linked pictures) that were not fetched
}
// Re-exports: ConversionError, the ConvertSource/ConvertOptions/ConversionResult/
// FormatId/FormatRegistry/FormatDefinition/NormalizedInput types, plus readInput.

// Encode already-captured PNG frames with native FFmpeg. The bytes variant
// returns the MP4 in memory; the path variant writes directly to outputPath.
function framesToMp4Native(
  ffmpegPath: string,
  frames: Uint8Array[],
  audio: Uint8Array | null,
  outputPath: string,
  options?: VideoExportOptions,
): Promise<void>;
function framesToMp4NativeBytes(
  ffmpegPath: string,
  frames: Uint8Array[],
  audio: Uint8Array | null,
  options?: VideoExportOptions,
): Promise<Uint8Array>;

function framesToGifNative(
  ffmpegPath: string,
  frames: Uint8Array[],
  outputPath: string,
  options?: GifExportOptions,
): Promise<void>;
function framesToGifNativeBytes(
  ffmpegPath: string,
  frames: Uint8Array[],
  options?: GifExportOptions,
): Promise<Uint8Array>;

function renderDocToMp4(
  doc: Doc,
  container: MemoryContentContainer,
  options: RenderDocToMp4Options,
): Promise<RenderDocToMp4Result>;

interface RenderDocToMp4Options {
  outputPath: string;
  fps?: number; // default 30
  quality?: 'draft' | 'normal' | 'high'; // default 'normal'
  orientation?: 'landscape' | 'portrait'; // default 'landscape'
  width?: number;
  height?: number;
  captionStyle?: 'off' | 'standard' | 'social'; // default 'off'
  animationsEnabled?: boolean; // default true
  coverPreRoll?: number; // seconds shown only when a cover exists, default 0
  coverPlayback?: 'preroll' | 'overlay'; // 'overlay': the story runs under the cover
  onProgress?: (phase: string, percent: number) => void;
}
interface RenderDocToMp4Result {
  duration: number;
  coverPreRoll: number; // seconds of cover before the story in this video
  frameCount: number;
  outputPath: string;
  warnings: string[]; // audio left out, outside files that were not fetched
}

function renderDocToGif(
  doc: Doc,
  container: MemoryContentContainer,
  options: RenderDocToGifOptions,
): Promise<RenderDocToGifResult>;
interface RenderDocToGifOptions {
  outputPath: string;
  fps?: number; // default 10
  orientation?: VideoOrientation;
  width?: number; // default 960 landscape / 540 portrait
  height?: number; // default 540 landscape / 960 portrait
  captionStyle?: 'off' | 'standard' | 'social'; // default 'standard'
  coverPreRoll?: number;
  coverPlayback?: 'preroll' | 'overlay';
  animationsEnabled?: boolean; // default false
  loop?: number; // default 0 (forever)
  maxColors?: number; // default 256
  dither?: GifDither;
  bayerScale?: number;
  onProgress?: (phase: string, percent: number) => void;
}
interface RenderDocToGifResult extends RenderDocToMp4Result {
  warnings: string[]; // includes omitted-audio warning when applicable
}

// Extract JPEG thumbnails from the first frame of an MP4.
function extractThumbnails(options: ExtractThumbnailsOptions): Promise<void>;
interface ExtractThumbnailsOptions {
  videoPath: string;
  outputDir: string;
  slug: string;
  sizes: ThumbnailSpec[];
  force?: boolean;
}
interface ThumbnailSpec {
  name: string;
  width: number;
  height: number;
  filter: string;
}

// Read a .md file, .zip/.dbk container, folder, or Doc .json into a container.
function readInput(inputPath: string): Promise<ReadInputResult>;
interface ReadInputResult {
  doc: Doc; // always normalized and ready for conversion or rendering
  container: ContentContainer;
  markdownDoc?: MarkdownDocument; // present when the source was markdown-shaped
  sourceFormat: FormatId; // detected registry id, or md/json/dbk/folder
  diagnostics: DocDiagnostic[]; // unreadable data files, skipped audio
}

// Re-exports
export { MemoryContentContainer } from '@bendyline/squisq/storage';
export type { GifDither, VideoQuality, VideoOrientation } from '@bendyline/squisq-video';
```

`renderDocToMp4` and `renderDocToGif` require Playwright chromium and ffmpeg (`SQUISQ_FFMPEG`,
`PATH`, or an installed `ffmpeg-static`).

## Wiki article links

`EditorShell` accepts an optional `wikiLinks: WikiLinkSupport` from
`@bendyline/squisq/markdown`. It resolves `[[foo]]` to a neighboring `foo.md`
and `[[reference/blah]]` to a descendant article. Hosts may also resolve HTML
articles; explicit `.md`, `.html`, and `.htm` names are preserved. This capability is separate
from `workspaceContainer`: hosts commonly scope that container to media and
history, rather than neighboring documents.

The host implements `exists(target): Promise<boolean>` and
`open(target, { create }): Promise<void>`. Optional
`resolve(target): Promise<string | null>` supplies the encoded public URL
for an existing article, overriding the default `.md` mapping. A missing
article returns null. Lookup must never mutate; only a
Write-mode activation requests creation. The host must validate the target,
flush the current document, create exclusively, and navigate. Failed reads
must reject instead of returning false. A host can adapt a `ContentContainer`
rooted at the document folder, but must use its exclusive-create operation
and own the save/navigation lifecycle. Do not use an upsert for creation.

Core exposes `wikiLinkPath(target)` (a validated relative `.md` path or null)
and `resolveWikiLinks(markdownDocument, lookup)` (a non-mutating presentation
projection, at most 256 distinct sequential lookups; lookup may return a
boolean or an encoded host URL/null). Parsing produces a
`MarkdownLink` with `wikiTarget` and an empty `url`; resolution fills a URL only
for an existing article. `[[target|label]]` adds a literal friendly name in
`wikiLabel`; only the target is passed to host lookups or navigation. Stringification
preserves both parts, escaping the pipe inside Markdown tables.
`parseWikiLink(value)` validates and separates the target and optional label.
Without resolution, renderers show the label as plain text. The editor resolves
its slideshow, Page and Document previews; standalone export callers can
resolve the AST explicitly when they have article access.

Names are literal, with spaces and Unicode allowed. Parent/absolute paths,
URLs, percent escapes, backslashes, controls, reserved Windows names,
and fragments are unsupported. Code and escaped brackets retain their normal
Markdown meaning. Host filesystem containment remains authoritative.

Optional `suggest(query): Promise<readonly WikiLinkSuggestion[]>` enables article
and folder completion in Write and Source. Return at most 20 entries shaped as
`{ target, label, kind: 'article' | 'folder' }`, with document-relative targets
and a trailing `/` for folders. Selecting a folder continues completion inside
it; selecting an article inserts a complete wiki link. Arrow keys navigate,
Enter or Tab accepts, and Escape dismisses. Completion stops after the alias
separator and is disabled inside code. It never opens or creates articles.
The editor ignores stale responses and validates target paths before insertion.

Completed wiki links remain editable through Ctrl+K (Cmd+K on macOS) beside
the link, or the **Edit wiki link** context-menu action. The dialog identifies
an internal article link and edits **Article target** separately from the optional
**Friendly name**, preserving `[[target|name]]` in Write and Source. An empty
friendly name restores `[[target]]`. Targets retain the same workspace-relative
validation; editing never follows or creates the article.
