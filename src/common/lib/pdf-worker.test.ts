import { pdfjs } from 'react-pdf';
import workerSrc from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { expect, it } from 'vitest';

it('configures the PDF worker to use the bundled worker URL', async () => {
  const previousWorkerSrc = pdfjs.GlobalWorkerOptions.workerSrc;

  try {
    pdfjs.GlobalWorkerOptions.workerSrc = 'previous-worker.mjs';
    await import('./pdf-worker.ts');

    expect(pdfjs.GlobalWorkerOptions.workerSrc).toBe(workerSrc);
    expect(workerSrc).toContain('pdf.worker.min.mjs');
  } finally {
    pdfjs.GlobalWorkerOptions.workerSrc = previousWorkerSrc;
  }
});
