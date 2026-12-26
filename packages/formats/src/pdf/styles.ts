/**
 * PDF Style / Layout Constants
 *
 * Shared constants used by both PDF export and import. Defines page
 * dimensions, margins, font sizes, colours, and spacing for rendering
 * MarkdownDocument content as a paginated PDF.
 */

// ============================================
// Page Layout
// ============================================

/** Standard US Letter page width in points (8.5 in × 72 pt/in). */
export const PAGE_WIDTH_LETTER = 612;

/** Standard US Letter page height in points (11 in × 72 pt/in). */
export const PAGE_HEIGHT_LETTER = 792;

/** A4 page width in points (210 mm ≈ 595 pt). */
export const PAGE_WIDTH_A4 = 595.28;

/** A4 page height in points (297 mm ≈ 842 pt). */
export const PAGE_HEIGHT_A4 = 841.89;

/** Default page margins in points (1 inch = 72 pt). */
export const DEFAULT_MARGIN = 72;

// ============================================
// Font Sizes
// ============================================

/** Default body font size in points. */
export const DEFAULT_FONT_SIZE = 11;

/** Heading font sizes indexed by depth (1-based). */
export const HEADING_SIZES: Record<number, number> = {
  1: 24,
  2: 20,
  3: 16,
  4: 14,
  5: 13,
  6: 12,
};

/** Font size used for code blocks and inline code. */
export const CODE_FONT_SIZE = 10;

// ============================================
// Spacing (in points)
// ============================================

/** Line height multiplier (leading). */
export const LINE_HEIGHT_FACTOR = 1.4;

export const HEADING_SPACE_BEFORE = 18;

export const HEADING_SPACE_AFTER = 6;

export const PARAGRAPH_SPACING = 8;

/** Extra indent per list nesting level. */
export const LIST_INDENT = 24;

export const BULLET_CHAR = '\u2022'; // •

export const BLOCKQUOTE_INDENT = 24;

export const BLOCKQUOTE_BAR_WIDTH = 3;

/** An alert's panel: its text stands this far in from the coloured bar… */
export const ALERT_INDENT = 16;

/** …and from its top and right edges. */
export const ALERT_PADDING = 8;

// ============================================
// Colours (RGB 0-1)
// ============================================

export const COLOR_TEXT = { r: 0.12, g: 0.12, b: 0.14 };
export const COLOR_HEADING = { r: 0.08, g: 0.08, b: 0.1 };
export const COLOR_LINK = { r: 0.05, g: 0.27, b: 0.73 };
export const COLOR_CODE_TEXT = { r: 0.2, g: 0.2, b: 0.22 };
export const COLOR_BLOCKQUOTE_BAR = { r: 0.75, g: 0.75, b: 0.78 };
export const COLOR_BLOCKQUOTE_TEXT = { r: 0.35, g: 0.35, b: 0.38 };
export const COLOR_THEMATIC_BREAK = { r: 0.78, g: 0.78, b: 0.8 };
export const COLOR_TABLE_BORDER = { r: 0.75, g: 0.75, b: 0.78 };
export const COLOR_TABLE_HEADER_BG = { r: 0.93, g: 0.93, b: 0.95 };

// ============================================
// Table Constants
// ============================================

/** Table cell horizontal padding in points. */
export const TABLE_CELL_PAD_X = 6;

/** Table cell vertical padding in points. */
export const TABLE_CELL_PAD_Y = 4;

export const TABLE_BORDER_WIDTH = 0.5;

// ============================================
// Import Heuristic Thresholds
// ============================================

/**
 * Minimum font size (in PDF points) to consider as a heading.
 * Anything ≥ this and more than 1pt over the body size is a heading.
 */
export const IMPORT_HEADING_MIN_SIZE = 13;

/**
 * Font size ranges mapped to heading depth for import heuristics.
 * Applied when a text item's font size exceeds the body size.
 */
export const IMPORT_HEADING_SIZE_RANGES: Array<{ min: number; depth: number }> = [
  { min: 22, depth: 1 },
  { min: 18, depth: 2 },
  { min: 15, depth: 3 },
  { min: 13.5, depth: 4 },
  { min: 12.5, depth: 5 },
  { min: 12, depth: 6 },
];

/**
 * Y-distance (in points) between lines that implies a paragraph break
 * rather than a continuation of the same paragraph.
 */
export const IMPORT_PARAGRAPH_GAP = 4;

/**
 * Characters that are a list bullet wherever they start a line.
 */
export const IMPORT_BULLET_CHARS = new Set([
  '\u2022',
  '\u2023',
  '\u25E6',
  '\u2043',
  '\u25AA',
  '\u25AB',
]);

/**
 * A hyphen, an asterisk or a dash used as a bullet. A space must follow it:
 * "-5" and "*Prices" are text.
 */
export const IMPORT_DASH_BULLET = /^[-*\u2013\u2014]\s/;

/**
 * An ordered list prefix (e.g. "1.", "2)", "b.", "iv."): a number of up to
 * three digits, one letter, or a Roman numeral up to 39. Longer runs of
 * letters or digits are the end of a sentence ("budget.", "1999.").
 */
export const IMPORT_ORDERED_PREFIX =
  /^(?:(\d{1,3})|([a-z])|(?=[ivx]{2})(x{0,3}(?:ix|iv|v?i{0,3})))([.)])\s+/i;

/**
 * Column alignment tolerance — text items whose x-positions differ by
 * less than this are considered to be in the same column (for table detection).
 */
export const IMPORT_COLUMN_TOLERANCE = 8;

/**
 * Minimum number of consecutive rows with the same column count to
 * consider them a table.
 */
export const IMPORT_TABLE_MIN_ROWS = 2;

/**
 * URL pattern for detecting links in extracted text. The punctuation of the
 * sentence can follow the URL in a match.
 */
export const IMPORT_URL_PATTERN = /https?:\/\/[^\s>\]]+/g;
