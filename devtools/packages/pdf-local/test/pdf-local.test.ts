import { describe, expect, it } from 'vitest';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { createBoard, renderBoardToPng } from '@naksa/engine';
import {
  addWatermark,
  boardSvgToPdf,
  getPdfInfo,
  mergePdfs,
  rotatePdf,
  splitPdf,
  stampSignature,
} from '../src/index.js';

async function makeSamplePdf(pageCount: number, title: string): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(title);
  doc.setAuthor('Naksa Test');
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < pageCount; i++) {
    const page = doc.addPage([612, 792]);
    page.drawText(`${title} — Page ${i + 1}`, { x: 50, y: 740, size: 16, font });
  }
  return doc.save();
}

describe('@naksa/pdf-local', () => {
  it('reads info, merges, splits, rotates, stamps signature, watermarks, and converts board to PDF', async () => {
    const pdfA = await makeSamplePdf(2, 'Contract Part A');
    const pdfB = await makeSamplePdf(3, 'Contract Part B');

    const infoA = await getPdfInfo(pdfA);
    expect(infoA.pageCount).toBe(2);
    expect(infoA.title).toBe('Contract Part A');
    expect(infoA.author).toBe('Naksa Test');
    expect(infoA.sizes[0]).toEqual({ page: 1, width: 612, height: 792 });

    const merged = await mergePdfs([pdfA, pdfB]);
    const mergedInfo = await getPdfInfo(merged);
    expect(mergedInfo.pageCount).toBe(5);

    const split = await splitPdf(merged, '1-2,5');
    const splitInfo = await getPdfInfo(split);
    expect(splitInfo.pageCount).toBe(3);

    const rotated = await rotatePdf(split, 90, [1]);
    const rotDoc = await PDFDocument.load(rotated);
    expect(rotDoc.getPages()[0].getRotation().angle).toBe(90);
    expect(rotDoc.getPages()[1].getRotation().angle).toBe(0);

    const signedText = await stampSignature(rotated, {
      page: 3,
      signerName: 'Jane Doe',
      includeTimestamp: true,
    });
    expect(signedText.byteLength).toBeGreaterThan(rotated.byteLength);

    const watermarked = await addWatermark(signedText, {
      text: 'CONFIDENTIAL',
      opacity: 0.25,
      fontSize: 48,
      angle: 35,
    });
    expect(watermarked.byteLength).toBeGreaterThan(signedText.byteLength);

    // Render a real board to PNG and convert to PDF + stamp PNG image signature
    const board = createBoard({
      title: 'System Overview',
      mermaid: 'flowchart LR\n  A[Client] --> B[(DB)]',
    });
    const png = await renderBoardToPng(board.snapshot, { theme: 'light', scale: 2 });
    const boardPdf = await boardSvgToPdf(png, board.meta.title);
    const boardPdfInfo = await getPdfInfo(boardPdf);
    expect(boardPdfInfo.pageCount).toBe(1);
    expect(boardPdfInfo.title).toBe('System Overview');

    const signedWithPng = await stampSignature(boardPdf, {
      page: 1,
      signerName: 'Ops Lead',
      imagePngBytes: png,
      width: 140,
      includeTimestamp: true,
    });
    expect(signedWithPng.byteLength).toBeGreaterThan(boardPdf.byteLength);
  });
});
