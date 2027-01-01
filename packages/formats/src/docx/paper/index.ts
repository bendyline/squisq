/**
 * Word files from documents with paper settings.
 *
 * The document is laid out first, as for a PDF. Word breaks lines and pages by
 * itself, but the layout gives its fields the numbers they show until Word
 * works them out, and the spaces that keep lines level with margin numbers.
 */

import { isPaperLeaf, isPaperMark, mergePaperDefaults } from '@bendyline/squisq/doc';
import { RelIdAllocator } from '../../ooxml/relIds.js';
import type { Relationship } from '../../ooxml/types.js';
import { REL_HYPERLINK, REL_IMAGE } from '../../ooxml/namespaces.js';
import { contentsHang } from '../../layout/flow.js';
import { layoutPreparedPaper, preparePaper, type LaidOutPaper } from '../../layout/layout.js';
import { sanitizeOfficeHyperlink } from '../../shared/officeHyperlinks.js';
import type { IconFamily } from '../../shared/fontAwesome.js';
import type { MarkdownDocument, MarkdownNode } from '@bendyline/squisq/markdown';
import type { DocxExportOptions } from '../export.js';
import { WordBlocks, type WordHost, type WordParts } from './blocks.js';
import {
  TemplateText,
  fillTemplate,
  folderOf,
  freeNumbers,
  freeRelationshipPrefix,
} from './fillTemplate.js';
import { buildPackage, type PaperPieces } from './package.js';
import { WordPictures } from './pictures.js';
import { WordSections, type StoryFile } from './sections.js';
import { WordNumbering, type StyleSheetInput } from './styles.js';
import { WordTemplate } from './template.js';
import { spacer, storyXml, type WordBlock } from './wordml.js';

const IMAGE_ENDINGS: Readonly<Record<string, string>> = {
  'image/jpeg': 'jpg',
  'image/svg+xml': 'svg',
  'image/x-icon': 'ico',
};

/** Convert a document with paper settings to a Word file. */
export async function paperDocToDocx(
  source: MarkdownDocument,
  options: DocxExportOptions,
): Promise<ArrayBuffer> {
  const now = options.now ?? new Date();
  const template = options.template
    ? await WordTemplate.open(options.template, options.signal)
    : null;
  const free = template && freeNumbers(template);
  const given = {
    ...options,
    now,
    paper: mergePaperDefaults(template?.paper, options.paper),
  };
  const paper = preparePaper(source, { ...given, images: undefined }, (url) =>
    Boolean(options.images?.has(url)),
  );
  const pictures = await WordPictures.load(paper.doc.children, options, paper.ink);
  const laidOut = await layoutPreparedPaper(paper, { ...given, images: pictures.sizes() });
  options.signal?.throwIfAborted();
  const { layout, context } = laidOut;

  const ids = new RelIdAllocator(template ? freeRelationshipPrefix(template) : undefined);
  const supplied = new Set(template?.pkg.contentTypes.overrides.keys());
  const folder = folderOf(template?.mainPath ?? 'word/document.xml');
  /** A name for a new part that a supplied file has not used. */
  const freeName = (name: (index: number) => string): string => {
    let index = 1;
    while (supplied.has(`${folder}${name(index)}`) || used.has(name(index))) index++;
    used.add(name(index));
    return name(index);
  };
  const used = new Set<string>();
  const relationships: Array<Relationship & { part: string }> = [];
  const images: PaperPieces['images'] = [];
  const stories: StoryFile[] = [];
  const icons = new Set<IconFamily>();
  let part = 'document.xml';
  let drawing = free?.drawing ?? 1;
  const relate = (type: string, target: string, external = false): string => {
    const id = ids.alloc(part);
    relationships.push({
      part,
      id,
      type,
      target,
      ...(external ? { targetMode: 'External' as const } : {}),
    });
    return id;
  };

  const numbering = new WordNumbering(context.styles, free?.list, free?.abstractList, (name) =>
    Boolean(template?.has(name)),
  );
  const parts: WordParts = {
    hyperlink: (url) => {
      const target = sanitizeOfficeHyperlink(url, {
        allowRelative: options.allowRelativeHyperlinks ?? false,
      });
      return target ? relate(REL_HYPERLINK, target, true) : null;
    },
    picture: (url, size, alt) =>
      pictures.run(url, size, alt, {
        add: (data, contentType) => {
          // A picture shown twice is in the file once.
          const known = images.find((image) => image.data === data);
          if (known) return relate(REL_IMAGE, `media/${known.name}`);
          const ending = IMAGE_ENDINGS[contentType] ?? contentType.split('/')[1] ?? 'png';
          const name = `${template ? 'content' : 'image'}${images.length + 1}.${ending}`;
          images.push({ name, data, contentType });
          return relate(REL_IMAGE, `media/${name}`);
        },
        nextDrawing: () => drawing++,
      }),
    useIcons: (family) => icons.add(family),
  };
  const host: WordHost | null = template &&
    free && {
      styles: template.sheet,
      has: (name) => template.has(name),
      note: free.note,
      bookmark: free.bookmark,
    };
  const blocks = new WordBlocks(paper, laidOut, numbering, parts, host);
  const sections = new WordSections(
    blocks,
    laidOut,
    {
      open: (kind) => {
        const relId = ids.alloc('document.xml');
        part = freeName((index) => `${kind}${index}.xml`);
        return { name: part, relId };
      },
      close: (story) => {
        stories.push(story);
        part = 'document.xml';
      },
    },
    now,
    template,
  );

  const textWidth = (index: number): number => {
    const { setup } = layout.sections[index]!;
    return setup.width - setup.margins.left - setup.margins.right;
  };
  const body = laidOut.sections.map((nodes, index): { blocks: WordBlock[]; end: string } => {
    const { setup } = layout.sections[index]!;
    const height = setup.height - setup.margins.top - setup.margins.bottom;
    return {
      blocks: blocks.section(nodes, textWidth(index), height),
      end: sections.section(index),
    };
  });
  const last = body.pop()!;
  for (const { blocks: inside, end } of body) {
    if (template?.isEnclosed) {
      if (inside[inside.length - 1]?.kind === 'table') inside.push(spacer(1));
      continue;
    }
    // A section ends in its last paragraph, and a table is none.
    const final = inside[inside.length - 1];
    // Word takes the space under it out of the one the next section begins with.
    if (final?.kind === 'paragraph') {
      final.props.section = end;
      final.props.spacing = { ...final.props.spacing, after: 0 };
    } else inside.push(spacer(1, { section: end }));
  }
  const bodyXml = body.map(({ blocks: inside }) => storyXml(inside, false)).join('');
  const documentBody = blocks.withNoteBookmarks(bodyXml + storyXml(last.blocks, true));

  part = 'footnotes.xml';
  const notes = blocks.notes(textWidth(0));
  part = 'document.xml';

  const contents = paper.headings
    .filter((heading) => !heading.unlisted)
    .map((heading) => ({ heading, page: '' }));
  const styleSheet: StyleSheetInput = {
    styles: context.styles,
    ink: paper.ink,
    link: context.spans.link,
    width: context.width,
    hangs: contentsHang(contents, context),
    unlisted: blocks.unlistedDepths,
    alerts: blocks.alertKinds,
    alertColors: paper.alertColors,
    language: textValue(paper.doc.frontmatter?.lang),
    headingNumbering: numbering.headings,
    ...(template ? { usual: template.sheet.get(template.has('normal') ? 'normal' : 'body') } : {}),
  };
  const pieces: PaperPieces = {
    body: documentBody,
    lastSection: last.end,
    notes,
    noteGap: context.styles.get('footnote').line,
    styleSheet,
    numbering,
    stories,
    images,
    relationships,
    icons,
    allocate: () => ids.alloc('document.xml'),
    properties: {
      title: options.title ?? textValue(paper.doc.frontmatter?.title) ?? undefined,
      creator: options.author,
      description: options.description,
    },
    now,
  };
  const text = new TemplateText(paper.doc, { title: options.title, author: options.author }, now);
  const bytes = template
    ? await fillTemplate(template, { ...pieces, text })
    : await buildPackage(pieces);
  const warnings = [
    // Word draws the text with the typefaces it has.
    ...layout.warnings.filter((warning) => !laidOut.faceWarnings.includes(warning)),
    ...pageWarnings(paper.doc, laidOut, template),
    ...text.warnings,
  ];
  for (const warning of warnings) {
    if (options.onWarning) options.onWarning(warning);
    else console.warn(warning);
  }
  return bytes;
}

/** What an author should know about the sections and page numbers of the file. */
function pageWarnings(
  doc: MarkdownDocument,
  { layout, substituted }: LaidOutPaper,
  template: WordTemplate | null,
): string[] {
  const warnings: string[] = [];
  if (template?.isEnclosed && layout.sections.length > 1) {
    warnings.push(
      'The template has its {[content]} in a table or a text box, where Word allows no sections, so they were left out.',
    );
  }
  if (!namesPages(doc.children)) return warnings;
  const until = 'until Word updates them (Ctrl+A, then F9)';
  if (substituted.size > 0) {
    const names = [...substituted.keys()].map((name) => `"${name}"`).join(' or ');
    warnings.push(
      `No font file was given for ${names}, so page numbers in the text may be wrong ${until}.`,
    );
  }
  if (template?.hasTextBefore && layout.sections[0]!.setup.start === null) {
    warnings.push(
      `The template has text before the document, so page numbers in the text may be too low ${until}.`,
    );
  }
  return warnings;
}

function namesPages(nodes: readonly MarkdownNode[]): boolean {
  return nodes.some(
    (node) =>
      isPaperLeaf(node, 'toc') ||
      isPaperLeaf(node, 'citations') ||
      (isPaperMark(node, 'ref') && node.attributes?.show === 'page') ||
      ('children' in node && namesPages(node.children as MarkdownNode[])),
  );
}

function textValue(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}
