import { PDFDocument, StandardFonts, degrees as pdfDegrees, rgb } from 'pdf-lib';

export interface PdfPageSize {
  page: number;
  width: number;
  height: number;
}

export interface PdfInfo {
  pageCount: number;
  title: string | undefined;
  author: string | undefined;
  subject: string | undefined;
  creator: string | undefined;
  sizes: PdfPageSize[];
}

export interface StampSignatureOptions {
  /** 1-based page number. Defaults to the last page. */
  page?: number;
  signerName?: string;
  imagePngBytes?: Uint8Array;
  x?: number;
  y?: number;
  width?: number;
  includeTimestamp?: boolean;
}

export interface WatermarkOptions {
  text: string;
  opacity?: number;
  fontSize?: number;
  angle?: number;
}

/**
 * Parses a 1-based page range string such as "1-3,5,7-9" into 0-based page indices.
 */
export function parsePageRanges(pageRanges: string, pageCount: number): number[] {
  if (pageCount <= 0) {
    throw new Error('PDF has no pages');
  }
  const indices: number[] = [];
  const parts = pageRanges
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  if (parts.length === 0) {
    throw new Error(`Invalid page range: "${pageRanges}"`);
  }

  for (const part of parts) {
    const rangeMatch = part.match(/^(\d+)\s*-\s*(\d*)$/);
    if (rangeMatch) {
      const start = Number(rangeMatch[1]);
      const end = rangeMatch[2] ? Number(rangeMatch[2]) : pageCount;
      if (start < 1 || end < start || end > pageCount) {
        throw new Error(`Page range "${part}" out of bounds (1..${pageCount})`);
      }
      for (let p = start; p <= end; p++) {
        indices.push(p - 1);
      }
      continue;
    }
    if (/^\d+$/.test(part)) {
      const p = Number(part);
      if (p < 1 || p > pageCount) {
        throw new Error(`Page ${p} out of bounds (1..${pageCount})`);
      }
      indices.push(p - 1);
      continue;
    }
    throw new Error(`Invalid page range segment: "${part}"`);
  }

  return indices;
}

/**
 * Reads metadata and page dimensions of a local PDF file.
 */
export async function getPdfInfo(bytes: Uint8Array): Promise<PdfInfo> {
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const pages = doc.getPages();
  const sizes: PdfPageSize[] = pages.map((p, idx) => {
    const { width, height } = p.getSize();
    return {
      page: idx + 1,
      width: Math.round(width * 100) / 100,
      height: Math.round(height * 100) / 100,
    };
  });

  return {
    pageCount: pages.length,
    title: doc.getTitle() || undefined,
    author: doc.getAuthor() || undefined,
    subject: doc.getSubject() || undefined,
    creator: doc.getCreator() || undefined,
    sizes,
  };
}

/**
 * Merges multiple PDF buffers in order into a single PDF.
 */
export async function mergePdfs(inputs: Uint8Array[]): Promise<Uint8Array> {
  if (inputs.length === 0) {
    throw new Error('mergePdfs requires at least one PDF input');
  }
  const merged = await PDFDocument.create();
  for (const input of inputs) {
    const src = await PDFDocument.load(input);
    const copied = await merged.copyPages(src, src.getPageIndices());
    for (const page of copied) {
      merged.addPage(page);
    }
  }
  return merged.save();
}

/**
 * Extracts pages specified by a 1-based range string (e.g. "1-3,5") into a new PDF.
 */
export async function splitPdf(bytes: Uint8Array, pageRanges: string): Promise<Uint8Array> {
  const src = await PDFDocument.load(bytes);
  const indices = parsePageRanges(pageRanges, src.getPageCount());
  const out = await PDFDocument.create();
  const copied = await out.copyPages(src, indices);
  for (const page of copied) {
    out.addPage(page);
  }
  return out.save();
}

/**
 * Rotates specified 1-based pages (or all pages if omitted) clockwise by 90, 180, or 270 degrees.
 */
export async function rotatePdf(
  bytes: Uint8Array,
  degrees: 90 | 180 | 270,
  pages?: number[],
): Promise<Uint8Array> {
  const doc = await PDFDocument.load(bytes);
  const allPages = doc.getPages();
  const targetIndices =
    pages && pages.length > 0
      ? pages.map((p) => {
          if (p < 1 || p > allPages.length) {
            throw new Error(`Page ${p} out of bounds (1..${allPages.length})`);
          }
          return p - 1;
        })
      : allPages.map((_, i) => i);

  for (const idx of targetIndices) {
    const page = allPages[idx];
    const current = page.getRotation().angle;
    page.setRotation(pdfDegrees((current + degrees) % 360));
  }
  return doc.save();
}

/**
 * Stamps a crisp visual ink signature box (or embedded PNG signature image) with optional UTC timestamp.
 */
export async function stampSignature(
  bytes: Uint8Array,
  opts: StampSignatureOptions = {},
): Promise<Uint8Array> {
  const doc = await PDFDocument.load(bytes);
  const pages = doc.getPages();
  if (pages.length === 0) {
    throw new Error('Cannot stamp signature on an empty PDF');
  }

  const pageNum = opts.page ?? pages.length;
  if (pageNum < 1 || pageNum > pages.length) {
    throw new Error(`Page ${pageNum} out of bounds (1..${pages.length})`);
  }
  const page = pages[pageNum - 1];
  const { width: pageW } = page.getSize();

  const boxW = opts.width ?? 210;
  const x = opts.x ?? Math.max(36, pageW - boxW - 44);
  const y = opts.y ?? 44;
  const signerName = opts.signerName?.trim() || 'Authorized Signer';
  const includeTimestamp = opts.includeTimestamp ?? true;
  const timestamp = new Date().toISOString().replace(/\.\d{3}Z$/, ' UTC');

  const fontRegular = await doc.embedFont(StandardFonts.Helvetica);
  const fontItalic = await doc.embedFont(StandardFonts.HelveticaOblique);
  const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);

  if (opts.imagePngBytes && opts.imagePngBytes.byteLength > 0) {
    const img = await doc.embedPng(opts.imagePngBytes);
    const scale = boxW / Math.max(1, img.width);
    const imgH = img.height * scale;
    const footerH = includeTimestamp ? 26 : 16;
    const totalH = imgH + footerH + 12;

    page.drawRectangle({
      x: x - 6,
      y: y - 6,
      width: boxW + 12,
      height: totalH,
      color: rgb(0.985, 0.99, 1),
      borderColor: rgb(0.31, 0.27, 0.9),
      borderWidth: 1,
      opacity: 0.96,
    });

    page.drawImage(img, {
      x,
      y: y + footerH,
      width: boxW,
      height: imgH,
    });

    page.drawText(`Signed by ${signerName}`, {
      x,
      y: y + (includeTimestamp ? 12 : 4),
      size: 8.5,
      font: fontBold,
      color: rgb(0.12, 0.16, 0.24),
    });

    if (includeTimestamp) {
      page.drawText(timestamp, {
        x,
        y: y + 1,
        size: 7.5,
        font: fontRegular,
        color: rgb(0.39, 0.45, 0.55),
      });
    }
  } else {
    const boxH = includeTimestamp ? 64 : 52;
    page.drawRectangle({
      x,
      y,
      width: boxW,
      height: boxH,
      color: rgb(0.985, 0.99, 1),
      borderColor: rgb(0.31, 0.27, 0.9),
      borderWidth: 1.15,
      opacity: 0.96,
    });

    // Subtle accent bar on the left
    page.drawRectangle({
      x,
      y,
      width: 4,
      height: boxH,
      color: rgb(0.31, 0.27, 0.9),
    });

    // Visual ink signature name
    page.drawText(signerName, {
      x: x + 12,
      y: y + boxH - 24,
      size: 15,
      font: fontItalic,
      color: rgb(0.08, 0.12, 0.32),
    });

    // Signature baseline
    page.drawLine({
      start: { x: x + 12, y: y + boxH - 30 },
      end: { x: x + boxW - 12, y: y + boxH - 30 },
      thickness: 0.75,
      color: rgb(0.75, 0.8, 0.88),
    });

    page.drawText(`Signed by ${signerName}`, {
      x: x + 12,
      y: y + (includeTimestamp ? 18 : 10),
      size: 8.5,
      font: fontBold,
      color: rgb(0.2, 0.25, 0.33),
    });

    if (includeTimestamp) {
      page.drawText(timestamp, {
        x: x + 12,
        y: y + 7,
        size: 7.5,
        font: fontRegular,
        color: rgb(0.39, 0.45, 0.55),
      });
    }
  }

  return doc.save();
}

/**
 * Applies a centered diagonal text watermark across every page of a PDF.
 */
export async function addWatermark(
  bytes: Uint8Array,
  opts: WatermarkOptions,
): Promise<Uint8Array> {
  const doc = await PDFDocument.load(bytes);
  const font = await doc.embedFont(StandardFonts.HelveticaBold);
  const text = opts.text;
  const opacity = opts.opacity ?? 0.2;
  const fontSize = opts.fontSize ?? 44;
  const angle = opts.angle ?? 35;

  const textWidth = font.widthOfTextAtSize(text, fontSize);
  const textHeight = font.heightAtSize(fontSize);
  const rad = (angle * Math.PI) / 180;

  for (const page of doc.getPages()) {
    const { width, height } = page.getSize();
    const cx = width / 2;
    const cy = height / 2;
    const dx = (textWidth / 2) * Math.cos(rad) - (textHeight / 2) * Math.sin(rad);
    const dy = (textWidth / 2) * Math.sin(rad) + (textHeight / 2) * Math.cos(rad);
    page.drawText(text, {
      x: cx - dx,
      y: cy - dy,
      size: fontSize,
      font,
      color: rgb(0.35, 0.4, 0.48),
      opacity,
      rotate: pdfDegrees(angle),
    });
  }

  return doc.save();
}

/**
 * Embeds a rendered Naksa board PNG cleanly onto a sized single-page PDF.
 */
export async function boardSvgToPdf(
  pngBytes: Uint8Array,
  title?: string,
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  if (title) {
    doc.setTitle(title);
  }
  doc.setCreator('Naksa Local Engine');

  const png = await doc.embedPng(pngBytes);
  // Assume 2x retina PNG -> convert to points (72 DPI equivalent, capped nicely)
  const margin = 36;
  const headerH = title ? 26 : 0;
  const imgW = Math.max(200, Math.min(1100, png.width / 2));
  const imgH = (png.height / Math.max(1, png.width)) * imgW;

  const pageW = imgW + margin * 2;
  const pageH = imgH + margin * 2 + headerH;
  const page = doc.addPage([pageW, pageH]);

  if (title) {
    const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);
    page.drawText(title, {
      x: margin,
      y: pageH - margin - 14,
      size: 13,
      font: fontBold,
      color: rgb(0.1, 0.14, 0.22),
    });
  }

  page.drawImage(png, {
    x: margin,
    y: margin,
    width: imgW,
    height: imgH,
  });

  return doc.save();
}
