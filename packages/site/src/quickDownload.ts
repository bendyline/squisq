/**
 * The Download menu's files: the document as it is, with no theme, transform
 * or diagram pictures. Everything else it shows (pictures, data rows,
 * narration, video lengths) goes in like it does from the Export dialog.
 */

import {
  inferDocumentTitle,
  parseMarkdown,
  readFrontmatterThemeId,
} from '@bendyline/squisq/markdown';
import { markdownToDoc } from '@bendyline/squisq/doc';
import type { MediaProvider } from '@bendyline/squisq/schemas';
import type { ContentContainer } from '@bendyline/squisq/storage';
import {
  attachmentImages,
  pictureSvgAttachments,
  withDataPreviews,
  withDataTables,
} from './exportDiagrams';
import {
  collectAudioForHtmlExport,
  collectContentContainer,
  collectImagesForHtmlExport,
  collectMediaBytes,
} from './exportHelpers';
import type { ExportWarningHandler } from './exportHelpers';
import { prepareRenderedDoc } from './exportPreparation';

export type DownloadFormat = 'md' | 'docx' | 'pptx' | 'pdf' | 'txt' | 'zip' | 'html' | 'htmlzip';

export interface QuickDownloadOptions {
  mediaProvider: MediaProvider | null;
  workspaceContainer?: ContentContainer | null;
  /** Called for each thing the file leaves out. */
  onWarning: ExportWarningHandler;
}

const OFFICE_TYPE = 'application/vnd.openxmlformats-officedocument';

/** Build the file one Download menu entry saves. */
export async function buildQuickDownload(
  format: DownloadFormat,
  source: string,
  { mediaProvider, workspaceContainer, onWarning }: QuickDownloadOptions,
): Promise<Blob> {
  switch (format) {
    case 'md':
    case 'txt':
      return new Blob([source], { type: 'text/plain;charset=utf-8' });
    case 'docx': {
      const { markdownDocToDocx } = await import('@bendyline/squisq-formats/docx');
      const attachments = await collectMediaBytes(mediaProvider, onWarning);
      const buffer = await markdownDocToDocx(
        await withDataTables(parseMarkdown(source), workspaceContainer, onWarning),
        { images: await attachmentImages(attachments) },
      );
      return new Blob([buffer], { type: `${OFFICE_TYPE}.wordprocessingml.document` });
    }
    case 'pptx': {
      // The deck is the slideshow rendition: `docToPptx` runs the same
      // projection the preview player does, so every authored block becomes a
      // slide.
      const { docToPptx } = await import('@bendyline/squisq-formats/pptx');
      const doc = markdownToDoc(parseMarkdown(source));
      const buffer = await docToPptx(await withDataPreviews(doc, workspaceContainer, onWarning), {
        images: await collectMediaBytes(mediaProvider, onWarning),
        onWarning,
      });
      return new Blob([buffer], { type: `${OFFICE_TYPE}.presentationml.presentation` });
    }
    case 'pdf': {
      const { markdownDocToPdf } = await import('@bendyline/squisq-formats/pdf');
      const attachments = await collectMediaBytes(mediaProvider, onWarning);
      const buffer = await markdownDocToPdf(
        await withDataTables(parseMarkdown(source), workspaceContainer, onWarning),
        {
          images: await attachmentImages(
            attachments,
            await pictureSvgAttachments(attachments, onWarning),
          ),
          onWarning,
        },
      );
      return new Blob([buffer], { type: 'application/pdf' });
    }
    case 'zip': {
      const { containerToZip } = await import('@bendyline/squisq-formats/container');
      return containerToZip(
        await collectContentContainer(source, workspaceContainer, mediaProvider, onWarning),
      );
    }
    case 'html':
    case 'htmlzip': {
      const [{ docToHtml, docToHtmlZip }, { PLAYER_BUNDLE }] = await Promise.all([
        import('@bendyline/squisq-formats/html'),
        import('@bendyline/squisq-react/standalone-source'),
      ]);
      const markdown = parseMarkdown(source);
      const doc = await prepareRenderedDoc(markdown, {
        workspaceContainer,
        mediaProvider,
        onWarning,
      });
      const options = {
        playerScript: PLAYER_BUNDLE,
        images: await collectImagesForHtmlExport(doc, mediaProvider, onWarning),
        audio: await collectAudioForHtmlExport(doc, workspaceContainer, onWarning),
        mode: 'static' as const,
        title: inferDocumentTitle(markdown),
        themeId: readFrontmatterThemeId(markdown.frontmatter),
      };
      return format === 'html'
        ? new Blob([docToHtml(doc, options)], { type: 'text/html;charset=utf-8' })
        : docToHtmlZip(doc, options);
    }
  }
}
