/**
 * @bendyline/squisq Markdown Module
 *
 * Provides a complete JSON representation of markdown documents. Converting
 * markdown → JSON → markdown keeps the content and normalizes its spelling.
 *
 * Supports CommonMark + GFM (tables, strikethrough, task lists, footnotes) +
 * math ($...$, $$...$$) + directives (:::container, ::leaf, :text).
 * Raw HTML is parsed into a structured HtmlNode sub-DOM.
 *
 * @example
 * ```ts
 * import { parseMarkdown, stringifyMarkdown } from '@bendyline/squisq/markdown';
 *
 * // Parse markdown to JSON
 * const doc = parseMarkdown('# Hello\n\nWorld **bold** and *italic*');
 *
 * // Inspect the tree
 * console.log(doc.children[0].type); // 'heading'
 *
 * // Serialize back to markdown
 * const md = stringifyMarkdown(doc);
 * ```
 */

// Types (all interfaces + union types)
export type {
  // Position tracking
  MarkdownPoint,
  MarkdownSourcePosition,

  // Heading template annotation
  HeadingTemplateAnnotation,

  // Pandoc-style heading attributes
  HeadingAttributes,

  // HTML sub-DOM
  HtmlElement,
  HtmlText,
  HtmlComment,
  HtmlNode,

  // Document root
  MarkdownDocument,

  // Block content
  MarkdownHeading,
  MarkdownParagraph,
  MarkdownBlockquote,
  MarkdownList,
  MarkdownListItem,
  MarkdownCodeBlock,
  MarkdownThematicBreak,
  MarkdownTable,
  MarkdownTableRow,
  MarkdownTableCell,
  MarkdownHtmlBlock,
  MarkdownMathBlock,
  MarkdownLinkDefinition,
  MarkdownFootnoteDefinition,
  MarkdownContainerDirective,
  MarkdownLeafDirective,
  MarkdownDefinitionList,
  MarkdownDefinitionTerm,
  MarkdownDefinitionDescription,

  // Inline content
  MarkdownText,
  MarkdownEmphasis,
  MarkdownStrong,
  MarkdownStrikethrough,
  MarkdownSuperscript,
  MarkdownSubscript,
  MarkdownInlineCode,
  MarkdownLink,
  MarkdownImage,
  MarkdownBreak,
  MarkdownInlineHtml,
  MarkdownInlineMath,
  MarkdownFootnoteReference,
  MarkdownLinkReference,
  MarkdownImageReference,
  MarkdownTextDirective,
  MarkdownMention,
  MarkdownInlineIcon,

  // Union types
  MarkdownBlockNode,
  MarkdownInlineNode,
  MarkdownNode,

  // Options
  ParseOptions,
  StringifyOptions,
} from './types.js';

// Parser + serializer
export { parseMarkdown } from './parse.js';
export { stringifyMarkdown } from './stringify.js';
export { plainTextToMarkdown, plainTextToMarkdownDoc } from './plainText.js';
export type { PlainTextToMarkdownOptions } from './plainText.js';
export { readRichTableCell, RICH_TABLE_CELL_OPEN } from './richTableCell.js';
export { resolveReferenceNodes, resolveReferences } from './references.js';

// Quotes with remarks: marked passages in a section of a file, found again in the text.
export {
  addQuote,
  findQuotes,
  quotableRange,
  readQuotes,
  removeQuote,
  setQuoteRemark,
} from './quotes.js';
export type { MarkdownQuote, QuoteSection, TextRange } from './quotes.js';

// Alerts: `> [!NOTE]` quotes and `:::note` directives, read one way.
export {
  MARKDOWN_ALERT_KINDS,
  MARKDOWN_ALERT_LABELS,
  alertMarkerLine,
  markdownAlertKind,
  readAlert,
} from './alerts.js';
export type { MarkdownAlert, MarkdownAlertKind } from './alerts.js';

// Conversion layer (for advanced use: working with remark plugins directly)
export { fromMdast, toMdast } from './convert.js';

// Pandoc-style heading attribute helpers — exposed so editor-react can
// mutate `data-block-attrs` strings without reimplementing the tokenizer.
export { parsePandocAttrTokens, serializePandocAttributes } from './convert.js';

// Shared key=value attribute machinery for both annotation forms
// (`{[templateName key=value]}` and Pandoc `{#id .class key=value}`) —
// exposed so editor-react's tiptap bridge tokenizes and matches headings
// with the exact same grammar as the parser, by import rather than by copy.
export {
  tokenizeAttrTokens,
  splitKeyValueToken,
  unquoteAttrValue,
  needsQuoting,
  quoteAttrValue,
  matchTrailingTemplateAnnotation,
  matchTrailingPandocAttr,
} from './attrTokens.js';
export type { TrailingAnnotationMatch } from './attrTokens.js';

// Known `{[name key=value]}` block-meta keys and their editor-facing
// descriptors — exposed so the markdown editor's attribute autocomplete
// suggests keys and (where closed) values from the same registry the parser
// coerces against, rather than a hand-maintained copy.
export {
  KNOWN_BLOCK_META_KEYS,
  BLOCK_META_KEY_DESCRIPTORS,
  parseTimeSeconds,
} from './annotationCoercion.js';
export type { KnownBlockMetaKey, BlockMetaKeyDescriptor } from './annotationCoercion.js';

// HTML sub-DOM utilities
export { parseHtmlToNodes, stringifyHtmlNodes } from './htmlParse.js';
export { enclosedMarkdown, nestHtmlBlocks } from './htmlBlockNesting.js';
export { sanitizeHtmlNodes, sanitizeUrl } from './sanitize.js';
export type { HtmlPolicy, SanitizeUrlOptions, UrlKind } from './sanitize.js';

// Hosted-video embeds: a paragraph that is only a link (or bare URL) to a
// YouTube/Vimeo/Loom/Wistia page renders as the provider's player.
export {
  VIDEO_EMBED_PROVIDERS,
  VIDEO_EMBED_IFRAME_ALLOW,
  parseVideoEmbedUrl,
  parseVideoEmbedInput,
  parseVideoStartTime,
  isVideoEmbedUrl,
  videoEmbedFromIframe,
  videoEmbedIframeAttributes,
  findBlockVideoEmbed,
} from './videoEmbed.js';
export type {
  VideoEmbed,
  VideoEmbedProviderId,
  VideoEmbedProviderInfo,
  BlockVideoEmbed,
} from './videoEmbed.js';

// SVG islands: a ```svg fence renders as a picture — only ever core's
// sanitized re-serialization, shown as an image.
export {
  SVG_ISLAND_LIMITS,
  isSvgIslandLang,
  isSvgIslandFence,
  isSvgImageSource,
  svgSourceFromBytes,
  svgSourceFromDataUrl,
  parseSvgIsland,
  svgIslandMarkup,
  svgIslandDataUrl,
} from './svgIsland.js';
export type {
  SvgIsland,
  SvgIslandResult,
  SvgIslandDiagnostic,
  SvgIslandFailureReason,
  ParseSvgIslandOptions,
  SvgIslandMarkupOptions,
} from './svgIsland.js';
export {
  DEFAULT_MARKDOWN_SAFETY_LIMITS,
  MarkdownLimitError,
  assertMarkdownSourceWithinLimits,
  assertMarkdownDocumentWithinLimits,
  resolveMarkdownSafetyLimits,
} from './limits.js';
export type { MarkdownSafetyLimits } from './limits.js';
export {
  DEFAULT_INTERACTIVE_RESOURCE_POLICY,
  LOCAL_ONLY_RESOURCE_POLICY,
  DEFAULT_RESOURCE_MAX_BYTES,
  DEFAULT_RESOURCE_TIMEOUT_MS,
  ResourcePolicyError,
  isResourceUrlAllowed,
  fetchResourceBytes,
} from './resourcePolicy.js';
export type {
  ResourcePolicy,
  FetchResourceBytesOptions,
  FetchedResource,
} from './resourcePolicy.js';

// Tree utilities
export {
  getChildren,
  walkMarkdownTree,
  findNodesByType,
  extractPlainText,
  isHtmlLineBreak,
  softBreaksAsSpaces,
  countNodes,
  createDocument,
  parseFrontmatter,
  splitFrontmatterBlock,
  formatBlockScalar,
  formatFrontmatterValue,
  formatFrontmatterYaml,
  setFrontmatterValues,
  renameFrontmatterKeys,
  readFrontmatterScalar,
  inferDocumentTitle,
  readFrontmatterThemeId,
  plainTextFromInlineHtml,
} from './utils.js';
export type { FrontmatterUpdateValue } from './utils.js';

// Source transforms (unwrap / wrap / cleanup / condense) + wrap-state detection.
// Distinct from `@bendyline/squisq/transform` (slideshow style pipeline):
// these rewrite markdown SOURCE TEXT.
export {
  MARKDOWN_SOURCE_TRANSFORMS,
  DEFAULT_WRAP_WIDTH,
  applyMarkdownSourceTransform,
  unwrapMarkdownSource,
  wrapMarkdownSource,
  cleanupMarkdownSource,
  detectMarkdownWrapState,
} from './sourceTransforms.js';
export type {
  MarkdownSourceTransform,
  MarkdownSourceTransformId,
  MarkdownSourceTransformOptions,
  MarkdownSourceTransformResult,
  MarkdownSourceEdit,
  MarkdownWrapState,
} from './sourceTransforms.js';

// Content ingestion: source-preserving reference and image policies.
export { rewriteMarkdownReferences } from './contentReferences.js';
export type { MarkdownReferenceOptions } from './contentReferences.js';

export { normalizeDocfxMarkdown } from './docfxMarkdown.js';
export type { DocfxMarkdownOptions } from './docfxMarkdown.js';

export { condenseMarkdownSource } from './condenseMarkdown.js';

export { mediaKindForUrl } from './mediaReference.js';
export type { MediaReferenceKind } from './mediaReference.js';

export { setHeadingLineParams } from './headingTags.js';
export {
  applySourceTextEdits,
  minimalSourceTextEdit,
  sortSourceTextEdits,
  coalesceSourceTextEdits,
  type SourceTextEdit,
} from './sourceTextEdits.js';

// Accessory sections (`### Headline {[summary]}`): side information that
// exporters and renderers leave out — see doc/accessoryBlocks.ts.
// The registry of accessory types is exported from `@bendyline/squisq/doc`.
export {
  isAccessoryHeading,
  withoutAccessorySections,
  withoutAccessorySectionNodes,
} from './accessorySections.js';

export {
  wikiLinkPath,
  parseWikiLink,
  resolveWikiLinks,
  type WikiLinkSupport,
  type WikiLinkSuggestion,
} from './wikiLinks.js';
