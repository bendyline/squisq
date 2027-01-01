/**
 * Recursive rendered-HTML bundle export.
 *
 * `markdownDocsToHtmlBundle` is the rendered-pipeline counterpart of
 * `markdownDocsToPlainHtmlBundle`. Starting from a single entry markdown
 * file, it walks every relative `[…](other.md)` link, builds a Doc for
 * each visited page via `markdownToDoc`, rewrites cross-doc link URLs
 * inside the Doc tree from `.md` → relative `.html`, then renders each
 * Doc to a SquisqPlayer-backed HTML page sharing one `squisq-player.js`.
 * Images, audio and video preserve their authored relative paths so per-doc
 * folders (`resume_files/hero.png`, etc.) sit beside the rendered HTML.
 *
 * The rewrite happens on the Doc, *before* JSON serialization, because
 * the rendered HTML embeds the Doc as JSON and SquisqPlayer emits the
 * `<a href>` at runtime — there is no post-render link rewrite hook in
 * the player path.
 */

import JSZip from 'jszip';
import {
  parseMarkdown,
  inferDocumentTitle,
  rewriteMarkdownReferences,
  resolveReferences,
} from '@bendyline/squisq/markdown';
import type {
  MarkdownDocument,
  MarkdownBlockNode,
  MarkdownHeading,
  MarkdownInlineNode,
  HtmlNode,
} from '@bendyline/squisq/markdown';
import {
  HEADER_FOOTER_FRONTMATTER_KEYS,
  markdownToDoc,
  withoutPaperDirectives,
} from '@bendyline/squisq/doc';
import type { Block, Doc, ThemeRegistry } from '@bendyline/squisq/schemas';
import { collectImagePaths, generateExternalHtml } from './htmlTemplate.js';
import { shippedImageBytes } from './imageUtils.js';
import {
  collectImageRefs,
  collectLinkRefs,
  encodeRelativeUrl,
  isBundledDataAssetPath,
  isInScope,
  normalizePath,
  parseLocalRef,
  posixDirname,
  relativeFrom,
  resolveRelative,
  sanitizeZipPath,
} from './plainHtmlBundle.js';

// ── Public Types ───────────────────────────────────────────────────

export interface HtmlBundleOptions {
  /** Entry document path relative to the container root (e.g. `'home.md'`). */
  entryPath: string;
  /** Reads a UTF-8 markdown file from the container. Returns null when absent. */
  readDocument: (path: string) => Promise<string | null>;
  /** Reads a binary asset (image) from the container. Returns null when absent. */
  readBinary: (path: string) => Promise<ArrayBuffer | null>;
  /** SquisqPlayer IIFE bundle. Written once as `squisq-player.js` in the zip. */
  playerScript: string;
  /** Optional document title for the entry. Other pages derive from filename. */
  title?: string;
  /** Theme id applied uniformly to every page. */
  themeId?: string;
  /** Explicit caller-owned registry for non-document custom themes. */
  themeRegistry?: ThemeRegistry;
  /** Rendering mode for every page (default: 'static' — scrollable, link-friendly). */
  mode?: 'slideshow' | 'static';
  /** Show Copy controls on ordinary fenced code blocks (default: false). */
  showCodeCopyButton?: boolean;
  /** Maximum recursion depth (default: unlimited). A link past it stays as written. */
  maxDepth?: number;
  /**
   * Emit the entry doc as `index.html` (preserving its parent directory)
   * instead of `<basename>.html`. Cross-doc links pointing at the entry
   * also rewrite to `index.html`, so a sibling `resume.md → home.md`
   * link doesn't 404 after the rename. Convenient for static-site
   * deploys where the landing page must be named `index.html`.
   * Default: false.
   */
  entryAsIndex?: boolean;
}

// ── Public API ─────────────────────────────────────────────────────

/**
 * Render an entry markdown document and every reachable sibling/child
 * `.md` document it links to, bundled as a single ZIP with one rendered
 * HTML page per doc, per-document asset folders, a shared
 * `squisq-player.js`, and cross-doc `<a href>` references rewritten
 * from `.md` to `.html` inside each Doc's serialized AST.
 */
export async function markdownDocsToHtmlBundle(options: HtmlBundleOptions): Promise<Blob> {
  const {
    entryPath,
    readDocument,
    readBinary,
    playerScript,
    title,
    themeId,
    themeRegistry,
    mode = 'static',
    showCodeCopyButton = false,
    maxDepth = Infinity,
    entryAsIndex = false,
  } = options;

  const entry = normalizePath(entryPath);
  if (!entry) {
    throw new Error('markdownDocsToHtmlBundle: entryPath is required');
  }
  const scopeRoot = posixDirname(entry);
  // When `entryAsIndex`, the entry doc writes to `<entryDir>/index.html`
  // and every cross-doc link pointing at it rewrites to that path too.
  // Other docs keep the `<basename>.html` convention.
  const entryHtmlPath = entryAsIndex
    ? scopeRoot
      ? `${scopeRoot}/index.html`
      : 'index.html'
    : entry.slice(0, -3) + '.html';
  const htmlPathFor = (mdPath: string): string =>
    mdPath === entry ? entryHtmlPath : mdPath.slice(0, -3) + '.html';

  const zip = new JSZip();
  zip.file('squisq-player.js', playerScript);

  /** Every document that gets a page: written, or waiting in the queue. */
  const pages = new Set([entry]);
  const queue: Array<{ path: string; depth: number }> = [{ path: entry, depth: 0 }];

  while (queue.length > 0) {
    const { path, depth } = queue.shift()!;

    const source = await readDocument(path);
    if (source === null) {
      throw new Error(`markdownDocsToHtmlBundle: failed to read "${path}"`);
    }
    const mdDoc = resolveReferences(parseMarkdown(source));

    const docDir = posixDirname(path);
    const linkMap = new Map<string, string>();
    for (const raw of collectLinkRefs(mdDoc)) {
      const parsed = parseLocalRef(raw);
      if (!parsed) continue;
      const resolved = resolveRelative(docDir, parsed.path);
      if (resolved === null) continue;
      if (!isInScope(resolved, scopeRoot)) continue;
      // Carry linked data sidecars at their authored paths (same convention
      // as the plain bundle) so the links resolve after unzip.
      if (isBundledDataAssetPath(resolved)) {
        const data = await readBinary(resolved);
        const safe = data ? sanitizeZipPath(resolved) : null;
        if (data && safe) zip.file(safe, data);
        continue;
      }
      if (!resolved.toLowerCase().endsWith('.md')) continue;

      if (!pages.has(resolved)) {
        // Past the depth limit there is no page to point at.
        if (depth + 1 > maxDepth) continue;
        pages.add(resolved);
        queue.push({ path: resolved, depth: depth + 1 });
      }
      const htmlTarget = htmlPathFor(resolved);
      const relHref = encodeRelativeUrl(relativeFrom(docDir, htmlTarget)) + parsed.fragment;
      linkMap.set(raw, relHref);
    }

    let doc = markdownToDoc(withoutPaperDirectives(mdDoc));

    // Gather and stash images and clips per doc. Same convention as the
    // plain bundle: keep authored relative paths so `<img src>` paths inside
    // the Doc still resolve after unzip. Missing assets are non-fatal. The
    // Doc adds what only the player draws, such as a heading's `imageSrc=`.
    const imageRewriteMap = new Map<string, string>();
    for (const authored of new Set([...collectImageRefs(mdDoc), ...collectImagePaths(doc)])) {
      const parsed = parseLocalRef(authored);
      const resolvedImg = parsed && resolveRelative(docDir, parsed.path);
      if (!parsed || !resolvedImg) continue;
      const read = await readBinary(resolvedImg);
      const data = read && shippedImageBytes(resolvedImg, read, 'markdownDocsToHtmlBundle');
      if (!data) continue;
      const safe = sanitizeZipPath(resolvedImg);
      if (!safe) continue;
      zip.file(safe, data);
      imageRewriteMap.set(
        authored,
        encodeRelativeUrl(relativeFrom(docDir, resolvedImg)) + parsed.fragment,
      );
    }

    // markdownToDoc embeds the markdown AST in `block.contents`, so the
    // link rewrite must walk that tree on every Doc before we serialize
    // it into the rendered HTML.
    if (linkMap.size > 0) {
      doc = rewriteDocLinks(doc, linkMap);
    }

    const pageTitle = depth === 0 ? (title ?? titleForDoc(path, mdDoc)) : titleForDoc(path, mdDoc);
    const htmlPath = htmlPathFor(path);
    const playerScriptPath = relativeFrom(docDir, 'squisq-player.js');

    const html = generateExternalHtml(doc, {
      playerScriptPath,
      // Convert Map → plain record for the template (which expects a
      // record). The renderer reads this map at runtime to swap image
      // sources before rendering each block.
      imagePathMap:
        imageRewriteMap.size > 0 ? Object.fromEntries(imageRewriteMap.entries()) : undefined,
      mode,
      showCodeCopyButton,
      title: pageTitle,
      themeId,
      themeRegistry,
    });
    zip.file(htmlPath, html);
  }

  return zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });
}

// ── Link rewriting ─────────────────────────────────────────────────

/**
 * Return a deep-cloned Doc with every `[text](url)` link URL in a block's
 * heading and `contents` rewritten through `linkMap`, including raw HTML
 * `<a href="…">` tags carried inside `htmlBlock`/`htmlInline` nodes, and
 * every link of the header and footer its frontmatter holds.
 * Authoring keys that aren't in the map pass through untouched.
 */
function rewriteDocLinks(doc: Doc, linkMap: Map<string, string>): Doc {
  if (linkMap.size === 0) return doc;

  function rewriteHtmlNodes(nodes: HtmlNode[]): HtmlNode[] {
    return nodes.map((n) => {
      if (n.type !== 'htmlElement') return n;
      const tag = n.tagName.toLowerCase();
      const nextAttrs =
        tag === 'a' && typeof n.attributes.href === 'string' && linkMap.has(n.attributes.href)
          ? { ...n.attributes, href: linkMap.get(n.attributes.href)! }
          : n.attributes;
      return {
        ...n,
        attributes: nextAttrs,
        children: rewriteHtmlNodes(n.children),
      };
    });
  }

  function rewriteInline(node: MarkdownInlineNode): MarkdownInlineNode {
    if (node.type === 'link') {
      const nextUrl = linkMap.get(node.url) ?? node.url;
      return {
        ...node,
        url: nextUrl,
        children: node.children.map(rewriteInline),
      };
    }
    if (node.type === 'htmlInline') {
      const withChildren = node as MarkdownInlineNode & { htmlChildren?: HtmlNode[] };
      if (Array.isArray(withChildren.htmlChildren)) {
        return {
          ...node,
          htmlChildren: rewriteHtmlNodes(withChildren.htmlChildren),
        } as MarkdownInlineNode;
      }
      return node;
    }
    if ('children' in node && Array.isArray((node as { children?: unknown }).children)) {
      const children = (node as { children: MarkdownInlineNode[] }).children.map(rewriteInline);
      return { ...node, children } as MarkdownInlineNode;
    }
    return node;
  }

  function rewriteBlockNode(node: MarkdownBlockNode): MarkdownBlockNode {
    if (node.type === 'htmlBlock') {
      const withChildren = node as MarkdownBlockNode & { htmlChildren?: HtmlNode[] };
      if (Array.isArray(withChildren.htmlChildren)) {
        return {
          ...node,
          htmlChildren: rewriteHtmlNodes(withChildren.htmlChildren),
        } as MarkdownBlockNode;
      }
      return node;
    }
    if ('children' in node && Array.isArray((node as { children?: unknown }).children)) {
      const rewritten = (node as { children: unknown[] }).children.map((c) => {
        const child = c as { type?: string };
        if (child && typeof child === 'object' && 'type' in child) {
          if (isBlockNodeType(child.type as string)) {
            return rewriteBlockNode(c as MarkdownBlockNode);
          }
          return rewriteInline(c as MarkdownInlineNode);
        }
        return c;
      });
      return { ...node, children: rewritten } as MarkdownBlockNode;
    }
    return node;
  }

  function rewriteBlock(block: Block): Block {
    const next: Block = { ...block };
    if (block.sourceHeading) {
      next.sourceHeading = rewriteBlockNode(block.sourceHeading) as MarkdownHeading;
    }
    if (Array.isArray(block.contents)) {
      next.contents = block.contents.map(rewriteBlockNode);
    }
    if (Array.isArray(block.children)) {
      next.children = block.children.map(rewriteBlock);
    }
    return next;
  }

  const running: Record<string, string> = {};
  for (const key of Object.values(HEADER_FOOTER_FRONTMATTER_KEYS)) {
    const source = doc.frontmatter?.[key];
    if (typeof source !== 'string') continue;
    running[key] = rewriteMarkdownReferences(source, {
      rewriteUrl: (url, kind) => (kind === 'link' ? linkMap.get(url) : undefined),
    });
  }

  return {
    ...doc,
    ...(doc.frontmatter ? { frontmatter: { ...doc.frontmatter, ...running } } : {}),
    blocks: doc.blocks.map(rewriteBlock),
  };
}

/** Block-level markdown node `type` discriminator. Inline node types are
 *  everything else (text, link, emphasis, strong, image, etc.). Keeps
 *  the recursive rewrite from mistakenly applying block logic to inline
 *  link descendants. */
function isBlockNodeType(t: string): boolean {
  return (
    t === 'paragraph' ||
    t === 'heading' ||
    t === 'list' ||
    t === 'listItem' ||
    t === 'blockquote' ||
    t === 'containerDirective' ||
    t === 'code' ||
    t === 'thematicBreak' ||
    t === 'table' ||
    t === 'tableRow' ||
    t === 'tableCell' ||
    t === 'htmlBlock'
  );
}

// ── Helpers ────────────────────────────────────────────────────────

function titleForDoc(path: string, mdDoc: MarkdownDocument): string {
  const inferred = inferDocumentTitle(mdDoc);
  if (inferred) return inferred;
  const base = path.split('/').pop() ?? path;
  return base.replace(/\.md$/i, '');
}
