/** The parts of a paged document put together as a Word file. */

import { createPackage } from '../../ooxml/writer.js';
import type { Relationship } from '../../ooxml/types.js';
import { escapeXml, xmlDeclaration } from '../../ooxml/xmlUtils.js';
import {
  CONTENT_TYPE_DOCX_DOCUMENT,
  CONTENT_TYPE_DOCX_FONT_TABLE,
  CONTENT_TYPE_DOCX_FOOTER,
  CONTENT_TYPE_DOCX_FOOTNOTES,
  CONTENT_TYPE_DOCX_HEADER,
  CONTENT_TYPE_DOCX_NUMBERING,
  CONTENT_TYPE_DOCX_OBFUSCATED_FONT,
  CONTENT_TYPE_DOCX_SETTINGS,
  CONTENT_TYPE_DOCX_STYLES,
  NS_R,
  NS_WML,
  NS_WP_DRAWING,
  REL_FONT,
  REL_FONT_TABLE,
  REL_FOOTER,
  REL_FOOTNOTES,
  REL_HEADER,
  REL_NUMBERING,
  REL_OFFICE_DOCUMENT,
  REL_SETTINGS,
  REL_STYLES,
} from '../../ooxml/namespaces.js';
import { wordFontName } from '../../layout/faces.js';
import {
  fontAwesomeFaces,
  fontAwesomeFontData,
  obfuscateDocxFont,
  type IconFamily,
} from '../../shared/fontAwesome.js';
import { numberingXml, stylesXml, type StyleSheetInput, type WordNumbering } from './styles.js';
import type { StoryFile } from './sections.js';
import { paragraphProps, spacer, type ParagraphProps } from './wordml.js';

export interface PaperPieces {
  /** Everything inside `w:body` but the settings of the last section. */
  body: string;
  lastSection: string;
  /** Every `w:footnote` with words of its own. */
  notes: string;
  /** How tall the space with the line above notes is. */
  noteGap: number;
  styleSheet: StyleSheetInput;
  numbering: WordNumbering;
  stories: StoryFile[];
  images: Array<{ name: string; data: ArrayBuffer | Uint8Array; contentType: string }>;
  /** Links and pictures, each with the part it is in, within `word/`. */
  relationships: Array<Relationship & { part: string }>;
  icons: ReadonlySet<IconFamily>;
  /** A relationship id free in the document part. */
  allocate(): string;
  properties: { title?: string; creator?: string; description?: string };
  now: Date;
}

export const DOCUMENT_NAMESPACES = ` xmlns:w="${NS_WML}" xmlns:r="${NS_R}" xmlns:wp="${NS_WP_DRAWING}"`;

export async function buildPackage(pieces: PaperPieces): Promise<ArrayBuffer> {
  const pkg = createPackage();
  pkg.addRelationship('', { id: 'rId1', type: REL_OFFICE_DOCUMENT, target: 'word/document.xml' });
  const add = (name: string, type: string, rel: string, xml: string, id?: string): void => {
    pkg.addPart(`word/${name}`, xml, type);
    pkg.addRelationship('word/document.xml', {
      id: id ?? pieces.allocate(),
      type: rel,
      target: name,
    });
  };

  pkg.addPart(
    'word/document.xml',
    `${xmlDeclaration()}<w:document${DOCUMENT_NAMESPACES}><w:body>${pieces.body}${pieces.lastSection}</w:body></w:document>`,
    CONTENT_TYPE_DOCX_DOCUMENT,
  );
  add('styles.xml', CONTENT_TYPE_DOCX_STYLES, REL_STYLES, stylesXml(pieces.styleSheet));
  add('numbering.xml', CONTENT_TYPE_DOCX_NUMBERING, REL_NUMBERING, numberingXml(pieces.numbering));
  add('settings.xml', CONTENT_TYPE_DOCX_SETTINGS, REL_SETTINGS, settingsXml(Boolean(pieces.notes)));
  if (pieces.notes) {
    add('footnotes.xml', CONTENT_TYPE_DOCX_FOOTNOTES, REL_FOOTNOTES, footnotesXml(pieces));
  }
  for (const { kind, name, xml, relId } of pieces.stories) {
    const isHeader = kind === 'header';
    add(
      name,
      isHeader ? CONTENT_TYPE_DOCX_HEADER : CONTENT_TYPE_DOCX_FOOTER,
      isHeader ? REL_HEADER : REL_FOOTER,
      xml,
      relId,
    );
  }
  const icons = await iconFonts(pieces.icons);
  const iconEntries = icons.map((icon, index) => icon.xml(`rId${index + 1}`)).join('');
  add(
    'fontTable.xml',
    CONTENT_TYPE_DOCX_FONT_TABLE,
    REL_FONT_TABLE,
    fontTableWith(textFonts(pieces.styleSheet) + iconEntries),
  );
  icons.forEach(({ name, data }, index) => {
    pkg.addBinaryPart(`word/fonts/${name}`, data, CONTENT_TYPE_DOCX_OBFUSCATED_FONT);
    pkg.addRelationship('word/fontTable.xml', {
      id: `rId${index + 1}`,
      type: REL_FONT,
      target: `fonts/${name}`,
    });
  });
  for (const { part, ...relationship } of pieces.relationships) {
    pkg.addRelationship(`word/${part}`, relationship);
  }
  for (const { name, data, contentType } of pieces.images) {
    pkg.addBinaryPart(`word/media/${name}`, data, contentType);
  }
  const stamp = pieces.now.toISOString();
  pkg.setCoreProperties({ ...pieces.properties, created: stamp, modified: stamp });
  return pkg.toArrayBuffer();
}

/** The notes part: the lines above notes, then the notes. */
export function footnotesXml(pieces: Pick<PaperPieces, 'notes' | 'noteGap'>): string {
  const gap: ParagraphProps = {
    style: 'FootnoteText',
    spacing: spacer(pieces.noteGap).props.spacing,
  };
  const rule = (type: string, id: number, mark: string): string =>
    `<w:footnote w:type="${type}" w:id="${id}"><w:p>${paragraphProps(gap)}` +
    `<w:r><w:${mark}/></w:r></w:p></w:footnote>`;
  return (
    `${xmlDeclaration()}<w:footnotes${DOCUMENT_NAMESPACES}>` +
    rule('separator', -1, 'separator') +
    rule('continuationSeparator', 0, 'continuationSeparator') +
    `${pieces.notes}</w:footnotes>`
  );
}

function settingsXml(hasNotes: boolean): string {
  const compat = (name: string, value: number): string =>
    `<w:compatSetting w:name="${name}" w:uri="http://schemas.microsoft.com/office/word" w:val="${value}"/>`;
  return (
    `${xmlDeclaration()}<w:settings xmlns:w="${NS_WML}"><w:defaultTabStop w:val="720"/>` +
    `<w:characterSpacingControl w:val="doNotCompress"/>` +
    (hasNotes ? '<w:footnotePr><w:footnote w:id="-1"/><w:footnote w:id="0"/></w:footnotePr>' : '') +
    `<w:compat>${compat('compatibilityMode', 15)}` +
    compat('overrideTableStyleFontSizeAndJustification', 1) +
    compat('enableOpenTypeFeatures', 1) +
    compat('doNotFlipMirrorIndents', 1) +
    compat('differentiateMultirowTableHeaders', 1) +
    `</w:compat></w:settings>`
  );
}

const FAMILIES: Readonly<Record<string, string>> = {
  serif: 'roman',
  sans: 'swiss',
  mono: 'modern',
};

function textFonts({ styles }: StyleSheetInput): string {
  const names = new Set(['body', 'code', ...styles.custom].map((name) => styles.get(name).font));
  return [...names]
    .map(
      (font) =>
        `<w:font w:name="${escapeXml(wordFontName(font))}"><w:charset w:val="00"/>` +
        `<w:family w:val="${FAMILIES[font] ?? 'auto'}"/>` +
        `<w:pitch w:val="${font === 'mono' ? 'fixed' : 'variable'}"/></w:font>`,
    )
    .join('');
}

/** A typeface that is put into the file, since few computers have it. */
export interface EmbeddedFont {
  /** Within `fonts/`. */
  name: string;
  data: Uint8Array;
  /** Its entry in the font table, with the relationship that leads to it. */
  xml(relId: string): string;
}

export async function iconFonts(families: ReadonlySet<IconFamily>): Promise<EmbeddedFont[]> {
  return Promise.all(
    fontAwesomeFaces(families).map(async (face) => ({
      name: `${face.fileStem}.odttf`,
      data: obfuscateDocxFont(face, await fontAwesomeFontData(face)),
      xml: (relId) =>
        `<w:font w:name="${escapeXml(face.typeface)}"><w:charset w:val="00"/>` +
        `<w:family w:val="decorative"/><w:pitch w:val="variable"/>` +
        `<w:embedRegular r:id="${relId}" w:fontKey="{${face.docxFontKey}}"/></w:font>`,
    })),
  );
}

export function fontTableWith(entries: string): string {
  return `${xmlDeclaration()}<w:fonts xmlns:w="${NS_WML}" xmlns:r="${NS_R}">${entries}</w:fonts>`;
}
