/** Reads exported Word files back, and checks what Word is strict about. */

import JSZip from 'jszip';

const NS_W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const NS_R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

export interface DocxParts {
  names: string[];
  text(name: string): Promise<string>;
  xml(name: string): Promise<Document>;
}

export async function readDocx(bytes: ArrayBuffer | Uint8Array): Promise<DocxParts> {
  const zip = await JSZip.loadAsync(bytes);
  const text = async (name: string): Promise<string> => {
    const file = zip.file(name);
    if (!file)
      throw new Error(`The file has no ${name}; it has ${Object.keys(zip.files).join(', ')}`);
    return file.async('text');
  };
  return {
    names: Object.keys(zip.files).filter((name) => !zip.files[name]!.dir),
    text,
    xml: async (name) => {
      const doc = new DOMParser().parseFromString(await text(name), 'application/xml');
      const problem = doc.getElementsByTagName('parsererror')[0];
      if (problem) throw new Error(`${name} is not well formed: ${problem.textContent}`);
      return doc;
    },
  };
}

export const elements = (parent: Document | Element, local: string): Element[] =>
  Array.from(parent.getElementsByTagNameNS(NS_W, local));

export const child = (parent: Element | undefined, local: string): Element | undefined =>
  parent && Array.from(parent.children).find((element) => element.localName === local);

export const value = (element: Element | undefined, name = 'val'): string | null =>
  element?.getAttributeNS(NS_W, name) ?? null;

/** A paragraph's own words, with tabs and breaks as one space. */
export function words(paragraph: Element): string {
  return Array.from(paragraph.getElementsByTagNameNS(NS_W, '*'))
    .map((element) =>
      element.localName === 't'
        ? element.textContent
        : /^(tab|br)$/.test(element.localName)
          ? ' '
          : '',
    )
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
}

/** The paragraph of the body that begins with these words. */
export async function paragraphOf(docx: DocxParts, start: string): Promise<Element> {
  const all = elements(await docx.xml('word/document.xml'), 'p');
  const found = all.find((paragraph) => words(paragraph).startsWith(start));
  if (!found) throw new Error(`No paragraph begins with "${start}"`);
  return found;
}

/** The orders ECMA-376 gives for the children of elements that Word checks. */
const ORDERS: Readonly<Record<string, readonly string[]>> = {
  sectPr: [
    'headerReference footerReference',
    ...'footnotePr endnotePr type pgSz pgMar paperSrc pgBorders lnNumType pgNumType cols formProt vAlign noEndnote titlePg textDirection bidi rtlGutter docGrid printerSettings sectPrChange'.split(
      ' ',
    ),
  ],
  tblPr:
    'tblStyle tblpPr tblOverlap bidiVisual tblStyleRowBandSize tblStyleColBandSize tblW jc tblCellSpacing tblInd tblBorders shd tblLayout tblCellMar tblLook tblCaption tblDescription'.split(
      ' ',
    ),
  trPr: [
    'cnfStyle divId gridBefore gridAfter wBefore wAfter cantSplit trHeight tblHeader tblCellSpacing jc hidden',
  ],
  tcPr: 'cnfStyle tcW gridSpan hMerge vMerge tcBorders shd noWrap tcMar textDirection tcFitText vAlign hideMark'.split(
    ' ',
  ),
  style:
    'name aliases basedOn next link autoRedefine hidden uiPriority semiHidden unhideWhenUsed qFormat locked personal personalCompose personalReply rsid pPr rPr tblPr trPr tcPr tblStylePr'.split(
      ' ',
    ),
  lvl: 'start numFmt lvlRestart pStyle isLgl suff lvlText lvlPicBulletId legacy lvlJc pPr rPr'.split(
    ' ',
  ),
  abstractNum: 'nsid multiLevelType tmpl name styleLink numStyleLink lvl'.split(' '),
  numbering: 'numPicBullet abstractNum num numIdMacAtCleanup'.split(' '),
  settings:
    'writeProtection view zoom removePersonalInformation embedTrueTypeFonts mirrorMargins trackRevisions documentProtection defaultTabStop autoHyphenation evenAndOddHeaders characterSpacingControl footnotePr endnotePr compat docVars rsids mathPr themeFontLang clrSchemeMapping decimalSymbol listSeparator'.split(
      ' ',
    ),
};

function outOfOrder(element: Element, order: readonly string[]): string | null {
  const rank = new Map(
    order.flatMap((names, index) => names.split(' ').map((name) => [name, index])),
  );
  let last = -1;
  for (const { localName } of Array.from(element.children)) {
    const at = rank.get(localName);
    if (at === undefined)
      return `<${element.localName}> has <${localName}>, which is not known here`;
    if (at < last) return `<${element.localName}>: <${localName}> comes too late`;
    last = at;
  }
  return null;
}

/**
 * What would make Word repair a file or refuse it: parts that are missing or
 * have no type, ids that lead nowhere or are used twice, styles and lists that
 * nobody defines, elements out of order, and cells that don't end in a paragraph.
 */
export async function docxProblems(docx: DocxParts): Promise<string[]> {
  const problems: string[] = [];
  const types = await docx.xml('[Content_Types].xml');
  const overrides = Array.from(types.getElementsByTagName('Override')).map((element) =>
    element.getAttribute('PartName')!,
  );
  const endings = new Set(
    Array.from(types.getElementsByTagName('Default')).map((element) =>
      element.getAttribute('Extension')!.toLowerCase(),
    ),
  );
  if (new Set(overrides).size !== overrides.length) problems.push('A part is described twice.');
  for (const name of docx.names) {
    if (name === '[Content_Types].xml') continue;
    const ending = name.slice(name.lastIndexOf('.') + 1).toLowerCase();
    if (!overrides.includes(`/${name}`) && !endings.has(ending))
      problems.push(`${name} has no type.`);
  }
  for (const name of overrides) {
    if (!docx.names.includes(name.slice(1))) problems.push(`${name} is described, but not there.`);
  }

  const styles = docx.names.includes('word/styles.xml') ? await docx.xml('word/styles.xml') : null;
  const styleIds = (styles ? elements(styles, 'style') : []).map((style) =>
    value(style, 'styleId')!,
  );
  if (new Set(styleIds).size !== styleIds.length) problems.push('Two styles share an id.');
  const numbering = docx.names.includes('word/numbering.xml')
    ? await docx.xml('word/numbering.xml')
    : null;
  const lists = new Set(
    (numbering ? elements(numbering, 'num') : []).map((num) => value(num, 'numId')),
  );
  const notes = docx.names.includes('word/footnotes.xml')
    ? elements(await docx.xml('word/footnotes.xml'), 'footnote').map((note) => value(note, 'id'))
    : [];
  if (new Set(notes).size !== notes.length) problems.push('Two notes share an id.');

  const parts = docx.names.filter((name) => /^word\/[^/]+\.xml$/.test(name));
  for (const name of parts) {
    const doc = await docx.xml(name);
    const relationships = `word/_rels/${name.slice(5)}.rels`;
    const ids = docx.names.includes(relationships)
      ? Array.from((await docx.xml(relationships)).getElementsByTagName('Relationship'))
      : [];
    const known = new Set(ids.map((element) => element.getAttribute('Id')));
    if (known.size !== ids.length) problems.push(`${name} has two relationships with one id.`);
    for (const element of ids) {
      if (element.getAttribute('TargetMode') === 'External') continue;
      const target = element.getAttribute('Target')!;
      const path = target.startsWith('/') ? target.slice(1) : `word/${target}`;
      if (!docx.names.includes(path)) problems.push(`${name} needs ${path}, which is not there.`);
    }
    for (const element of Array.from(doc.getElementsByTagName('*'))) {
      for (const { namespaceURI, localName, value: id } of Array.from(element.attributes)) {
        if (
          namespaceURI === NS_R &&
          ['id', 'embed', 'link'].includes(localName) &&
          !known.has(id)
        ) {
          problems.push(`${name}: ${element.nodeName} leads to ${id}, which is not there.`);
        }
      }
      if (element.namespaceURI !== NS_W) continue;
      const order = ORDERS[element.localName];
      const wrong = order && outOfOrder(element, order);
      if (wrong) problems.push(`${name}: ${wrong}`);
      if (/^(pStyle|rStyle|tblStyle|basedOn|next|link)$/.test(element.localName)) {
        if (!styleIds.includes(value(element)!))
          problems.push(`${name}: no style ${value(element)}.`);
      }
      if (element.localName === 'numId' && element.parentElement?.localName === 'numPr') {
        const id = value(element);
        if (id !== '0' && !lists.has(id)) problems.push(`${name}: no list ${id}.`);
      }
      if (element.localName === 'footnoteReference' && !notes.includes(value(element, 'id'))) {
        problems.push(`${name}: no note ${value(element, 'id')}.`);
      }
      if (element.localName === 'tc' && element.lastElementChild?.localName !== 'p') {
        problems.push(`${name}: a cell ends without a paragraph.`);
      }
    }
    const bookmarks = elements(doc, 'bookmarkStart');
    const ends = elements(doc, 'bookmarkEnd').map((element) => value(element, 'id'));
    const names = bookmarks.map((element) => value(element, 'name'));
    if (new Set(names).size !== names.length) problems.push(`${name}: two bookmarks share a name.`);
    for (const start of bookmarks) {
      if (ends.filter((id) => id === value(start, 'id')).length !== 1) {
        problems.push(`${name}: the bookmark ${value(start, 'name')} does not end once.`);
      }
    }
    const kinds = elements(doc, 'fldChar').map((element) => value(element, 'fldCharType'));
    let depth = 0;
    for (const kind of kinds) depth += kind === 'begin' ? 1 : kind === 'end' ? -1 : 0;
    if (depth !== 0) problems.push(`${name}: a field is not closed.`);
  }
  return [...new Set(problems)];
}

const NAMESPACES =
  `xmlns:w="${NS_W}" xmlns:r="${NS_R}"` +
  ' xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"' +
  ' xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml"' +
  ' xmlns:w15="http://schemas.microsoft.com/office/word/2012/wordml"';

/** Parts a Word file may have beside its text, by the name of the part. */
export type DocxExtras = Partial<
  Record<
    | 'styles'
    | 'numbering'
    | 'comments'
    | 'commentsExtended'
    | 'footnotes'
    | 'endnotes'
    | 'header1'
    | 'footer1',
    string
  >
>;

/** A Word file with this body. Each part is given as what is inside its root element. */
export async function buildDocx(body: string, parts: DocxExtras = {}): Promise<ArrayBuffer> {
  const zip = new JSZip();
  const types = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml';
  zip.file(
    '[Content_Types].xml',
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      `<Override PartName="/word/document.xml" ContentType="${types}"/></Types>`,
  );
  const relationships = 'http://schemas.openxmlformats.org/package/2006/relationships';
  const office = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  zip.file(
    '_rels/.rels',
    `<Relationships xmlns="${relationships}"><Relationship Id="rId1" Type="${office}/officeDocument" Target="word/document.xml"/></Relationships>`,
  );
  const names = Object.keys(parts) as Array<keyof DocxExtras>;
  zip.file(
    'word/_rels/document.xml.rels',
    `<Relationships xmlns="${relationships}">${names
      .map((name) => {
        const type =
          name === 'commentsExtended'
            ? 'http://schemas.microsoft.com/office/2011/relationships/commentsExtended'
            : `${office}/${name.replace(/\d+$/, '')}`;
        return `<Relationship Id="${name}" Type="${type}" Target="${name}.xml"/>`;
      })
      .join('')}</Relationships>`,
  );
  const roots: Record<string, string> = {
    header1: 'w:hdr',
    footer1: 'w:ftr',
    commentsExtended: 'w15:commentsEx',
  };
  for (const name of names) {
    const root = roots[name] ?? `w:${name}`;
    zip.file(`word/${name}.xml`, `<${root} ${NAMESPACES}>${parts[name]}</${root}>`);
  }
  zip.file('word/document.xml', `<w:document ${NAMESPACES}><w:body>${body}</w:body></w:document>`);
  return zip.generateAsync({ type: 'arraybuffer' });
}

/** A run of text. */
export const run = (text: string, props = ''): string =>
  `<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ''}<w:t xml:space="preserve">${text}</w:t></w:r>`;

export const paragraph = (inside: string, props = ''): string =>
  `<w:p>${props ? `<w:pPr>${props}</w:pPr>` : ''}${inside}</w:p>`;
