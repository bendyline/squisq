/** Without its worker, pdf.js can read no file. In a file of its own: it keeps a worker once loaded. */

import { expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { configurePdfWorker } from '../pdf/index.js';
import { extractDocumentText } from '../text/index.js';

it('says that the worker is missing, not that the file is damaged', async () => {
  const pdf = await PDFDocument.create();
  pdf.addPage();
  const bytes = await pdf.save();

  configurePdfWorker('file:///not/here/pdf.worker.mjs');
  await expect(extractDocumentText(bytes)).rejects.toMatchObject({
    code: 'missing-dependency',
    message: 'pdf.js could not load its worker file.',
    format: 'pdf',
  });
});
