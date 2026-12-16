/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { jsPDF } from 'jspdf';
import QRCode from 'qrcode';
import {
  PathologyReport,
  LabSettings,
  PageSetupConfig,
  ColumnConfig,
  WatermarkConfig,
} from '../types';
import {
  paginateReportTests,
  resolveTestCategory,
  ReportPageData,
} from './reportPaginator';
import {
  getHydratedPageSetup,
  getHydratedReportSettings,
} from '../data/defaultErpSettings';
import { buildReportDirectDownloadUrl } from '../components/common/ReportQRCode';
import { syncPayloadWithRemoteCloud } from './cloudSyncQueue';
import { authFetch } from './authSession';
import { getAuthenticatedExpressUserId, getUserLetterheadAsset } from './storageManager';

export interface GenerateReportPdfOptions {
  skipCanonicalSync?: boolean;
  variant?: 'preview' | 'qr';
  ownerUserId?: string | null;
  pageSelection?: 'all' | 'first';
}

type RgbTuple = [number, number, number];
type PdfFontName = 'times' | 'helvetica' | 'courier';
type PdfFontStyle = 'normal' | 'bold' | 'italic' | 'bolditalic';

/**
 * Resolves the canonical authenticated Express user ID for canonical PDF cloud mirroring/queueing.
 * Prefers an explicitly supplied Express user ID and otherwise reads the canonical active Express session
 * (`pathoxpert_current_user_v6` + active non-super_admin token). Never falls back to any stale unversioned
 * current-user key, `firebaseUid`, email, or a shared default scope.
 */
export function resolveCanonicalPdfOwnerUserId(explicitOwnerUserId?: string | null): string | null {
  const trimmed = typeof explicitOwnerUserId === 'string' ? explicitOwnerUserId.trim() : '';
  if (trimmed) return trimmed;
  return getAuthenticatedExpressUserId();
}

/**
 * Returns true if the preview/normal print configuration currently prints software lab header text.
 */
export function hasLabTextHeaderInPreview(settings?: Partial<LabSettings> | null): boolean {
  if (!settings) return false;
  return Boolean(
    (settings.detailedReportSettings?.header?.printLabHeader ?? false) &&
    (settings.pageSetup?.showHeader !== false)
  );
}

/**
 * Builds settings for QR-downloaded PDFs:
 * - Strictly disables software lab header text (`printLabHeader: false`, `showHeader: false`)
 * - Uses uploaded letterhead (`letterheadUrl`) if present
 * - Otherwise leaves top letterhead space blank while preserving every other report setting
 */
export function buildQrOnlySettings(settings: LabSettings): LabSettings {
  const cloned: LabSettings = JSON.parse(JSON.stringify(settings));
  const rawLh =
    cloned.detailedReportSettings?.header?.letterheadUrl ||
    (cloned.detailedReportSettings as any)?.headerFooter?.letterheadUrl ||
    cloned.detailedPageSetup?.headerFooter?.letterheadUrl ||
    cloned.letterheadUrl ||
    (cloned as any).letterhead ||
    '';

  const cleanLh =
    typeof rawLh === 'string' &&
    rawLh !== '__INDEXED_DB__' &&
    rawLh !== '__SAVED_IN_SETTINGS__' &&
    rawLh.trim().length > 0
      ? rawLh.trim()
      : '';

  const wasLabHeaderEnabled = hasLabTextHeaderInPreview(cloned);
  const letterheadHeight =
    cloned.detailedReportSettings?.header?.letterheadHeight ||
    cloned.detailedPageSetup?.headerFooter?.headerHeight ||
    cloned.pageSetup?.headerHeight ||
    35;

  if (!cloned.pageSetup) {
    cloned.pageSetup = {} as any;
  }
  cloned.pageSetup.showHeader = false;
  cloned.pageSetup.useLetterhead = Boolean(cleanLh);

  if (!cloned.detailedReportSettings) {
    cloned.detailedReportSettings = {} as any;
  }
  if (!cloned.detailedReportSettings!.header) {
    cloned.detailedReportSettings!.header = {} as any;
  }
  cloned.detailedReportSettings!.header.printLabHeader = false;
  cloned.detailedReportSettings!.header.useLetterhead = Boolean(cleanLh);
  cloned.detailedReportSettings!.header.letterheadUrl = cleanLh;
  cloned.detailedReportSettings!.header.letterheadMode = cleanLh ? 'digital' : 'none';

  if (cloned.detailedPageSetup?.headerFooter) {
    cloned.detailedPageSetup.headerFooter.useLetterhead = Boolean(cleanLh);
    cloned.detailedPageSetup.headerFooter.letterheadUrl = cleanLh;
  }

  cloned.useLetterhead = Boolean(cleanLh);
  cloned.letterheadUrl = cleanLh;

  // If preview had software text header with a small top margin and no uploaded letterhead,
  // ensure top margin reserves blank letterhead space on QR download.
  if (wasLabHeaderEnabled && !cleanLh) {
    const currentTop =
      cloned.detailedPageSetup?.margins?.top ?? cloned.pageSetup.marginTop ?? 30;
    const blankHeaderTop = Math.max(currentTop, Math.min(letterheadHeight, 35));
    cloned.pageSetup.marginTop = blankHeaderTop;
    if (cloned.detailedPageSetup?.margins) {
      cloned.detailedPageSetup.margins.top = blankHeaderTop;
    }
  }

  return cloned;
}

/**
 * Normalizes strings for standard PDF WinAnsi fonts so every character renders cleanly
 * and remains 100% selectable/searchable across Adobe Acrobat, Chrome, Edge, and mobile viewers.
 */
function sanitizePdfText(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/[\u2014\u2013]/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2022/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/\u2192/g, '->')
    .replace(/\u2190/g, '<-')
    .replace(/\u2191/g, '^')
    .replace(/\u2193/g, 'v')
    .replace(/\u2264/g, '<=')
    .replace(/\u2265/g, '>=')
    .replace(/\u2260/g, '!=')
    .replace(/\u03BC/g, '\u00B5') // Greek mu -> WinAnsi micro sign µ
    .replace(/\u00A0/g, ' ')
    .replace(/[^\x0A\x20-\x7E\xA0-\xFF]/g, '');
}

function mapPdfFontFamily(_font?: string): PdfFontName {
  // Standard PDF Helvetica is the exact metric-compatible Arial sans-serif font in PDF Type-1 core fonts
  return 'helvetica';
}

function resolveFontStyle(bold?: boolean, italic?: boolean): PdfFontStyle {
  if (bold && italic) return 'bolditalic';
  if (bold) return 'bold';
  if (italic) return 'italic';
  return 'normal';
}

function parseColorRgb(color?: string, fallback: RgbTuple = [0, 0, 0], isNonColour = false): RgbTuple {
  if (isNonColour) return [0, 0, 0];
  if (!color || typeof color !== 'string') return fallback;
  const trimmed = color.trim();

  if (trimmed.startsWith('#')) {
    const hex = trimmed.slice(1);
    if (hex.length === 3) {
      const r = parseInt(hex[0] + hex[0], 16);
      const g = parseInt(hex[1] + hex[1], 16);
      const b = parseInt(hex[2] + hex[2], 16);
      if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) return [r, g, b];
    } else if (hex.length === 6) {
      const r = parseInt(hex.slice(0, 2), 16);
      const g = parseInt(hex.slice(2, 4), 16);
      const b = parseInt(hex.slice(4, 6), 16);
      if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) return [r, g, b];
    }
  }

  const rgbMatch = trimmed.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
  if (rgbMatch) {
    return [
      Math.min(255, Math.max(0, Number(rgbMatch[1]))),
      Math.min(255, Math.max(0, Number(rgbMatch[2]))),
      Math.min(255, Math.max(0, Number(rgbMatch[3]))),
    ];
  }

  return fallback;
}

function parseBgRgb(color?: string, fallback: RgbTuple = [255, 255, 255], isNonColour = false): RgbTuple {
  if (isNonColour) return [255, 255, 255];
  if (!color || color === 'transparent') return fallback;
  return parseColorRgb(color, fallback, false);
}

function parsePx(value: string | number | undefined, fallback: number): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const parsed = parseFloat(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function pxToPt(px: number): number {
  return Math.max(6, Math.min(26, px * 0.75));
}

function pxToMm(px: number): number {
  return px / 3.7795;
}

function applyTextTransform(text: string, transform?: string): string {
  const clean = sanitizePdfText(text);
  if (transform === 'uppercase') return clean.toUpperCase();
  if (transform === 'lowercase') return clean.toLowerCase();
  if (transform === 'capitalize') {
    return clean.replace(/\b\w/g, (ch) => ch.toUpperCase());
  }
  return clean;
}

/**
 * Loads an optional graphical image asset (letterhead / footer banner) into a data URL for jsPDF.
 * Never used for rasterizing text — only for explicit user-uploaded letterhead images.
 */
async function resolveImageAsset(
  url?: string
): Promise<{ dataUrl: string; format: 'PNG' | 'JPEG' } | null> {
  if (!url || typeof url !== 'string') return null;
  const trimmed = url.trim();
  if (
    !trimmed ||
    trimmed === '__INDEXED_DB__' ||
    trimmed === '__SAVED_IN_SETTINGS__'
  ) {
    return null;
  }

  if (trimmed.startsWith('data:image/')) {
    const isPng = trimmed.toLowerCase().startsWith('data:image/png');
    return { dataUrl: trimmed, format: isPng ? 'PNG' : 'JPEG' };
  }

  if (typeof window === 'undefined' || typeof fetch === 'undefined') {
    return null;
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2500);
    const res = await fetch(trimmed, { mode: 'cors', signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return null;
    const blob = await res.blob();
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(String(reader.result || ''));
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
    if (!dataUrl.startsWith('data:image/')) return null;
    const isPng = dataUrl.toLowerCase().startsWith('data:image/png');
    return { dataUrl, format: isPng ? 'PNG' : 'JPEG' };
  } catch {
    return null;
  }
}

/**
 * Draws a crisp, resolution-independent vector QR code directly in jsPDF using filled vector rects.
 */
function drawVectorQrCode(
  pdf: jsPDF,
  url: string,
  xMm: number,
  yMm: number,
  sizeMm: number
): void {
  try {
    const qr = QRCode.create(url, { errorCorrectionLevel: 'M' });
    const count = qr.modules.size;
    const quietZone = 1;
    const totalModules = count + quietZone * 2;
    const moduleMm = sizeMm / totalModules;

    pdf.setFillColor(255, 255, 255);
    pdf.rect(xMm, yMm, sizeMm, sizeMm, 'F');

    pdf.setFillColor(0, 0, 0);
    for (let row = 0; row < count; row++) {
      for (let col = 0; col < count; col++) {
        if (qr.modules.get(row, col)) {
          pdf.rect(
            xMm + (col + quietZone) * moduleMm,
            yMm + (row + quietZone) * moduleMm,
            moduleMm + 0.03,
            moduleMm + 0.03,
            'F'
          );
        }
      }
    }

    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(5.5);
    pdf.setTextColor(0, 0, 0);
    pdf.text('SCAN PDF', xMm + sizeMm / 2, yMm + sizeMm + 2.1, { align: 'center' });
  } catch {
    // Non-critical if QR encoding fails
  }
}

/**
 * Draws a crisp vector up/down arrow indicator beside abnormal observed results.
 */
function drawVectorArrow(
  pdf: jsPDF,
  xMm: number,
  baselineYMm: number,
  direction: 'up' | 'down',
  color: RgbTuple
): void {
  const topY = baselineYMm - 2.3;
  const bottomY = baselineYMm - 0.1;
  const midX = xMm + 0.9;
  const head = 0.75;

  pdf.setDrawColor(color[0], color[1], color[2]);
  pdf.setLineWidth(0.35);
  pdf.line(midX, topY, midX, bottomY);

  if (direction === 'up') {
    pdf.line(midX - head, topY + head, midX, topY);
    pdf.line(midX + head, topY + head, midX, topY);
  } else {
    pdf.line(midX - head, bottomY - head, midX, bottomY);
    pdf.line(midX + head, bottomY - head, midX, bottomY);
  }
}

function drawStyledHorizontalLine(
  pdf: jsPDF,
  x1: number,
  y: number,
  x2: number,
  thicknessMm: number,
  style: string,
  color: RgbTuple
): void {
  if (style === 'none' || thicknessMm <= 0) return;
  pdf.setDrawColor(color[0], color[1], color[2]);
  pdf.setLineWidth(Math.max(0.15, thicknessMm));

  const s = (style || 'solid').toLowerCase();
  if (s === 'dashed' && typeof (pdf as any).setLineDashPattern === 'function') {
    (pdf as any).setLineDashPattern([2, 1.5], 0);
    pdf.line(x1, y, x2, y);
    (pdf as any).setLineDashPattern([], 0);
  } else if (s === 'dotted' && typeof (pdf as any).setLineDashPattern === 'function') {
    (pdf as any).setLineDashPattern([0.6, 1.2], 0);
    pdf.line(x1, y, x2, y);
    (pdf as any).setLineDashPattern([], 0);
  } else if (s === 'double') {
    pdf.line(x1, y - 0.35, x2, y - 0.35);
    pdf.line(x1, y + 0.35, x2, y + 0.35);
  } else {
    pdf.line(x1, y, x2, y);
  }
}

function truncateTextToWidth(pdf: jsPDF, text: string, maxWidthMm: number): string {
  const clean = sanitizePdfText(text);
  if (!clean) return '';
  if (pdf.getTextWidth(clean) <= maxWidthMm) return clean;
  let out = clean;
  while (out.length > 1 && pdf.getTextWidth(`${out}...`) > maxWidthMm) {
    out = out.slice(0, -1);
  }
  return `${out}...`;
}

interface ActiveColumnSpec {
  key: 'parameter' | 'result' | 'unit' | 'referenceRange' | 'flag';
  label: string;
  x: number;
  width: number;
  align: 'left' | 'center' | 'right';
}

function computeAlignedX(
  colX: number,
  colW: number,
  align: 'left' | 'center' | 'right',
  padX = 2.0
): number {
  if (align === 'center') return colX + colW / 2;
  if (align === 'right') return colX + colW - padX;
  return colX + padX;
}

/**
 * Renders a 100% vector text-form PDF directly from `(report, settings)` matching the
 * ReportA4Sheet pagination, typography, borders, QR code, letterhead, comments, and footer.
 * Every visible word is native searchable/selectable PDF text (zero DOM rasterization).
 */
async function renderVectorTextReportPdf(
  report: PathologyReport,
  settings: LabSettings,
  options?: GenerateReportPdfOptions
): Promise<jsPDF> {
  const detailed = getHydratedPageSetup(settings);
  const detailedReport = getHydratedReportSettings(settings);
  const pageSetup: PageSetupConfig = settings.pageSetup || ({} as PageSetupConfig);
  const columns: ColumnConfig = settings.columns || {
    parameter: { show: true, width: 35, align: 'left' },
    result: { show: true, width: 22, align: 'left' },
    unit: { show: true, width: 15, align: 'left' },
    referenceRange: { show: true, width: 28, align: 'left' },
    flag: { show: false, width: 0, align: 'center' },
  };
  const watermark: WatermarkConfig = settings.watermark || {
    enabled: false,
    type: 'None',
    text: '',
    opacity: 0.1,
    rotation: -35,
  };

  const isA5 = (detailed.paper?.paperSize || pageSetup.paperSize) === 'A5';
  const paperFormat = isA5 ? 'a5' : 'a4';
  const pdfWidthMm = isA5 ? 148 : 210;
  const pdfHeightMm = isA5 ? 210 : 297;

  const marginTop = Number(detailed.margins?.top ?? pageSetup.marginTop ?? 15);
  const marginBottom = Number(detailed.margins?.bottom ?? pageSetup.marginBottom ?? 15);
  const marginLeft = Number(detailed.margins?.left ?? pageSetup.marginLeft ?? 12);
  const marginRight = Number(detailed.margins?.right ?? pageSetup.marginRight ?? 12);
  const contentWidth = Math.max(60, pdfWidthMm - marginLeft - marginRight);

  const isNonColour = Boolean(
    pageSetup.previewColorMode === 'non-colour' ||
    (settings as any).previewColorMode === 'non-colour'
  );
  const hideFlagTitle = settings.hideFlagTitle !== false && pageSetup.hideFlagTitle !== false;
  const showResultArrow = settings.showResultArrow !== false && pageSetup.showResultArrow !== false;
  const baseFont = mapPdfFontFamily(pageSetup.fontFamily || 'arial');

  const ownerTenantId =
    report.userId?.trim() ||
    resolveCanonicalPdfOwnerUserId(options?.ownerUserId) ||
    undefined;

  // Resolve optional letterhead image assets (never rasterizes report text)
  let rawLetterheadUrl =
    detailedReport.header?.letterheadUrl ||
    detailed.headerFooter?.letterheadUrl ||
    settings.letterheadUrl ||
    (settings as any).letterhead ||
    '';

  if (rawLetterheadUrl === '__INDEXED_DB__' && typeof window !== 'undefined') {
    try {
      const idbAsset = await getUserLetterheadAsset(ownerTenantId);
      if (idbAsset && idbAsset.trim().length > 0) {
        rawLetterheadUrl = idbAsset;
      }
    } catch {
      // Ignore IndexedDB lookup failure; proceed without letterhead image
    }
  }

  const cleanLetterheadUrl =
    typeof rawLetterheadUrl === 'string' &&
    rawLetterheadUrl !== '__INDEXED_DB__' &&
    rawLetterheadUrl !== '__SAVED_IN_SETTINGS__' &&
    rawLetterheadUrl.trim().length > 0
      ? rawLetterheadUrl.trim()
      : '';

  const isLetterheadEnabled = Boolean(
    cleanLetterheadUrl &&
    (detailedReport.header?.useLetterhead === true ||
      detailed.headerFooter?.useLetterhead === true ||
      settings.useLetterhead === true ||
      pageSetup.useLetterhead === true ||
      detailedReport.header?.letterheadMode === 'digital' ||
      detailedReport.header?.letterheadMode !== 'none')
  );

  const letterheadAsset = isLetterheadEnabled
    ? await resolveImageAsset(cleanLetterheadUrl)
    : null;

  const rawFooterLetterheadUrl =
    detailedReport.header?.letterheadFooterUrl ||
    detailedReport.footer?.letterheadFooterUrl ||
    detailed.headerFooter?.letterheadFooterUrl ||
    '';
  const useFooterLetterhead = Boolean(
    detailedReport.header?.useFooterLetterhead ||
    detailedReport.footer?.useLetterheadFooter ||
    detailed.headerFooter?.useFooterLetterhead
  );
  const footerLetterheadHeight = Number(
    detailedReport.header?.letterheadFooterHeight ||
    detailedReport.footer?.letterheadFooterHeight ||
    detailed.headerFooter?.letterheadFooterHeight ||
    20
  );
  const footerLetterheadAsset =
    rawFooterLetterheadUrl && rawFooterLetterheadUrl !== '__INDEXED_DB__'
      ? await resolveImageAsset(rawFooterLetterheadUrl)
      : null;

  const hasFooterLetterheadSpace = Boolean(useFooterLetterhead || footerLetterheadAsset);
  const footerReserveMm =
    (pageSetup.showFooter && !detailedReport.footer?.hideFooterOnLetterhead ? 9 : 2) +
    (hasFooterLetterheadSpace ? footerLetterheadHeight + 2 : 0);

  const allPages = paginateReportTests(report, pageSetup);
  const selectedPages: ReportPageData[] =
    options?.pageSelection === 'first' && allPages.length > 0
      ? [{ ...allPages[0], totalPages: 1, isLastPage: true }]
      : allPages;

  const pdf = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: paperFormat,
    compress: true,
  });

  // Set clean PDF document metadata
  pdf.setProperties({
    title: `${sanitizePdfText(report.patientName || 'Patient')} - Pathology Report ${sanitizePdfText(report.reportNo || '')}`,
    subject: 'Clinical Pathology Diagnostic Report',
    creator: sanitizePdfText(settings.labName || 'LabNexus Pro'),
  });

  // Compute active table columns matching ReportA4Sheet
  const headerCfg = detailed.tableBorder?.tableHeaderConfig || detailed.tableHeaderConfig;
  const tblHeaderBorder = detailed.tableBorder?.tableHeader;
  const showTblHeaderBorder =
    tblHeaderBorder?.enabled !== false && detailed.tableBorder?.showHeaderBorder !== false;

  const paramLabel = sanitizePdfText(headerCfg?.labels?.parameter || 'Investigation');
  const resultLabel = sanitizePdfText(headerCfg?.labels?.result || 'Observed Result');
  const unitLabel = sanitizePdfText(headerCfg?.labels?.unit || 'Unit');
  const refRangeLabel = sanitizePdfText(
    headerCfg?.labels?.referenceRange || 'Biological Ref. Range'
  );

  const rawCols: Array<{
    key: ActiveColumnSpec['key'];
    label: string;
    weight: number;
    align: 'left' | 'center' | 'right';
  }> = [];

  if (columns?.parameter?.show !== false) {
    rawCols.push({
      key: 'parameter',
      label: paramLabel,
      weight: columns?.parameter?.width ?? 35,
      align: columns?.parameter?.align || 'left',
    });
  }
  if (columns?.result?.show !== false) {
    rawCols.push({
      key: 'result',
      label: resultLabel,
      weight: columns?.result?.width ?? 22,
      align: columns?.result?.align || 'left',
    });
  }
  if (columns?.unit?.show !== false) {
    rawCols.push({
      key: 'unit',
      label: unitLabel,
      weight: columns?.unit?.width ?? 15,
      align: columns?.unit?.align || 'left',
    });
  }
  if (columns?.referenceRange?.show !== false) {
    rawCols.push({
      key: 'referenceRange',
      label: refRangeLabel,
      weight: columns?.referenceRange?.width ?? 28,
      align: columns?.referenceRange?.align || 'left',
    });
  }
  if (columns?.flag?.show && !showResultArrow) {
    rawCols.push({
      key: 'flag',
      label: hideFlagTitle ? '' : 'Flag',
      weight: columns?.flag?.width || 10,
      align: columns?.flag?.align || 'center',
    });
  }

  const totalColWeight = rawCols.reduce((sum, c) => sum + Math.max(5, c.weight), 0) || 100;
  let runningX = marginLeft;
  const activeColumns: ActiveColumnSpec[] = rawCols.map((c) => {
    const w = (Math.max(5, c.weight) / totalColWeight) * contentWidth;
    const col: ActiveColumnSpec = {
      key: c.key,
      label: c.label,
      x: runningX,
      width: w,
      align: c.align,
    };
    runningX += w;
    return col;
  });

  const showColLines = Boolean(
    headerCfg?.showColumnLines || detailed.tableBorder?.borderStyle === 'Full Border'
  );
  const colLineColor = parseColorRgb(
    detailed.tableBorder?.borderColor,
    [203, 213, 225],
    isNonColour
  );
  const showRowBorder = Boolean(
    detailed.tableBorder?.showRowBorder || detailed.tableBorder?.parameterWise?.enabled
  );
  const rowBorderColor = parseColorRgb(
    detailed.tableBorder?.parameterWise?.color || detailed.tableBorder?.borderColor,
    [203, 213, 225],
    isNonColour
  );
  const rowBorderThickness = Math.max(
    0.15,
    pxToMm(parsePx(detailed.tableBorder?.parameterWise?.thickness, 0.5))
  );
  const showOuterTableBorder =
    detailed.tableBorder?.borderStyle === 'Full Border' ||
    detailed.tableBorder?.borderStyle === 'Outer Border';
  const outerBorderColor = parseColorRgb(
    detailed.tableBorder?.borderColor,
    [0, 0, 0],
    isNonColour
  );
  const outerBorderThickness = Math.max(
    0.2,
    pxToMm(parsePx(detailed.tableBorder?.borderThickness, 1))
  );

  // Helper: Draw page background (letterhead, watermark, full-page border)
  const drawPageChrome = (pageNum: number) => {
    const shouldDrawLetterhead =
      isLetterheadEnabled &&
      Boolean(letterheadAsset) &&
      (pageNum === 1 || detailedReport.header?.repeatLetterheadOnContinuation !== false);

    if (shouldDrawLetterhead && letterheadAsset) {
      try {
        const isTopOnly = detailedReport.header?.letterheadPosition === 'top';
        const lhHeightMm = isTopOnly
          ? Math.max(Number(detailedReport.header?.letterheadHeight || 35), 37)
          : pdfHeightMm;
        pdf.addImage(
          letterheadAsset.dataUrl,
          letterheadAsset.format,
          0,
          0,
          pdfWidthMm,
          lhHeightMm,
          undefined,
          'FAST'
        );
      } catch {
        // Ignore broken letterhead image without blocking text PDF
      }
    }

    if (watermark.enabled && watermark.text) {
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(isA5 ? 32 : 44);
      pdf.setTextColor(225, 228, 232);
      const angle = -(Number(watermark.rotation) || -35);
      pdf.text(sanitizePdfText(watermark.text).toUpperCase(), pdfWidthMm / 2, pdfHeightMm / 2, {
        align: 'center',
        angle,
      });
    }

    if (pageSetup.borderType === 'Full' && detailed.tableBorder?.fullPage?.style !== 'none') {
      const fp = detailed.tableBorder?.fullPage;
      const col = parseColorRgb(fp?.color, [0, 77, 64], isNonColour);
      const thick = Math.max(0.25, pxToMm(parsePx(fp?.thickness || pageSetup.borderThickness, 1)));
      const rad = pxToMm(fp?.radius ?? detailed.tableBorder?.borderRadius ?? 0);
      pdf.setDrawColor(col[0], col[1], col[2]);
      pdf.setLineWidth(thick);
      const inset = 4;
      if (rad > 0) {
        pdf.roundedRect(inset, inset, pdfWidthMm - inset * 2, pdfHeightMm - inset * 2, rad, rad, 'S');
      } else {
        pdf.rect(inset, inset, pdfWidthMm - inset * 2, pdfHeightMm - inset * 2, 'S');
      }
    }
  };

  // Helper: Draw mini patient header on pages 2+
  const drawMiniHeader = (pageNumber: number, totalPages: number, startY: number): number => {
    const miniHeight = 8.5;
    pdf.setFillColor(255, 255, 255);
    pdf.setDrawColor(0, 0, 0);
    pdf.setLineWidth(0.45);
    pdf.rect(marginLeft, startY, contentWidth, miniHeight, 'FD');

    const miniPt = pxToPt(pageSetup.patientInfoFontSize || 10);
    const fullName = sanitizePdfText(
      `${report.patientTitle ? `${report.patientTitle.toUpperCase()} ` : ''}${(report.patientName || '').toUpperCase()}`
    );
    const leftText = sanitizePdfText(
      `Patient: ${fullName} (${report.patientAge || ''} ${report.patientAgeUnit || ''} / ${report.patientGender || ''})  |  Reg: ${report.patientRegNo || ''}  |  Date: ${report.reportDate || ''}`
    );
    const rightText = sanitizePdfText(
      `Ref: ${report.refDoctorName || ''}   Page ${pageNumber} of ${totalPages}`
    );

    pdf.setFont(baseFont, 'bold');
    pdf.setFontSize(Math.min(8.5, miniPt));
    pdf.setTextColor(0, 0, 0);
    const textY = startY + miniHeight / 2 + 1.1;
    const rightWidth = pdf.getTextWidth(rightText) + 3;
    pdf.text(truncateTextToWidth(pdf, leftText, contentWidth - rightWidth - 4), marginLeft + 2.2, textY);
    pdf.text(rightText, marginLeft + contentWidth - 2.2, textY, { align: 'right' });

    return startY + miniHeight + 3.5;
  };

  // Helper: Draw category heading
  const drawCategoryHeader = (categoryText: string, startY: number): number => {
    const catBorder = detailed.tableBorder?.testCategory;
    const catBorderStyle = catBorder?.style;
    const hasCatBox = Boolean(catBorderStyle && catBorderStyle !== 'none');
    const catFont = detailed.fonts?.testCategory;
    const catFontName = catFont?.fontFamily ? mapPdfFontFamily(catFont.fontFamily) : baseFont;
    const catFontSizePt = pxToPt(catFont?.fontSize || 11);
    const catColor = parseColorRgb(catFont?.color, [0, 0, 0], isNonColour);
    const catBold =
      catFont?.fontWeight === 'black' ||
      catFont?.fontWeight === 'bold' ||
      catFont?.bold !== false;
    const catItalic = Boolean(catFont?.italic);
    const catTransform =
      catFont?.textTransform === 'capitalize'
        ? 'capitalize'
        : catFont?.textTransform === 'none'
        ? 'none'
        : 'uppercase';
    const isCatUnderlined = detailed.fonts?.testCategory?.underline !== false;
    const gapAbove = pxToMm(catBorder?.gapAbove ?? 6);
    const gapBelow = pxToMm(catBorder?.gapBelow ?? 6);

    const displayCat = applyTextTransform(categoryText, catTransform);
    const yText = startY + gapAbove + 3.5;

    pdf.setFont(catFontName, resolveFontStyle(catBold, catItalic));
    pdf.setFontSize(catFontSizePt);
    const textW = pdf.getTextWidth(displayCat);
    const centerX = marginLeft + contentWidth / 2;

    if (hasCatBox) {
      const boxW = Math.min(contentWidth, textW + 10);
      const boxH = 6.2;
      const boxX = centerX - boxW / 2;
      const boxY = yText - 4.3;
      const bgRgb = parseBgRgb(catBorder?.bgFill || catFont?.bgColor, [255, 255, 255], isNonColour);
      const borderRgb = parseColorRgb(catBorder?.color, [0, 0, 0], isNonColour);
      const thick = Math.max(0.25, pxToMm(parsePx(catBorder?.thickness, 1)));
      const rad = pxToMm(catBorder?.radius ?? 4);
      pdf.setFillColor(bgRgb[0], bgRgb[1], bgRgb[2]);
      pdf.setDrawColor(borderRgb[0], borderRgb[1], borderRgb[2]);
      pdf.setLineWidth(thick);
      if (rad > 0) {
        pdf.roundedRect(boxX, boxY, boxW, boxH, rad, rad, 'FD');
      } else {
        pdf.rect(boxX, boxY, boxW, boxH, 'FD');
      }
    }

    pdf.setTextColor(catColor[0], catColor[1], catColor[2]);
    pdf.text(displayCat, centerX, yText, { align: 'center' });

    if (isCatUnderlined) {
      pdf.setDrawColor(catColor[0], catColor[1], catColor[2]);
      pdf.setLineWidth(0.35);
      pdf.line(centerX - textW / 2, yText + 0.9, centerX + textW / 2, yText + 0.9);
    }

    return yText + 2.2 + gapBelow;
  };

  // Helper: Draw table column header row
  const drawTableHeaderRow = (startY: number): number => {
    const hasTopBorder = headerCfg?.showTopBorder ?? true;
    const topThickness = pxToMm(parsePx(headerCfg?.topBorderThickness, 1));
    const topStyle = headerCfg?.topBorderStyle || 'solid';
    const topColor = parseColorRgb(headerCfg?.topBorderColor, [0, 0, 0], isNonColour);

    const hasBottomBorder = headerCfg?.showBottomBorder ?? showTblHeaderBorder;
    const btmThickness = pxToMm(
      parsePx(headerCfg?.bottomBorderThickness || tblHeaderBorder?.thickness, 1.5)
    );
    const btmStyle = headerCfg?.bottomBorderStyle || tblHeaderBorder?.style || 'solid';
    const btmColor = parseColorRgb(
      headerCfg?.bottomBorderColor || tblHeaderBorder?.color,
      [0, 0, 0],
      isNonColour
    );

    const headerBg = parseBgRgb(headerCfg?.bgColor, [255, 255, 255], isNonColour);
    const headerTextColor = parseColorRgb(headerCfg?.textColor, [0, 0, 0], isNonColour);
    const headerFontSizePt = pxToPt(headerCfg?.fontSize || pageSetup.tableHeaderFontSize || 11);
    const headerBold = headerCfg?.fontWeight !== 'normal';
    const headerTransform = headerCfg?.textTransform || 'uppercase';
    const padY = Math.max(1.2, pxToMm(headerCfg?.paddingY ?? 3));
    const rowH = Math.max(6.2, headerFontSizePt * 0.38 + padY * 2 + 1.2);

    if (headerBg[0] !== 255 || headerBg[1] !== 255 || headerBg[2] !== 255) {
      pdf.setFillColor(headerBg[0], headerBg[1], headerBg[2]);
      pdf.rect(marginLeft, startY, contentWidth, rowH, 'F');
    }

    if (hasTopBorder) {
      drawStyledHorizontalLine(pdf, marginLeft, startY, marginLeft + contentWidth, topThickness, topStyle, topColor);
    }
    if (hasBottomBorder) {
      drawStyledHorizontalLine(pdf, marginLeft, startY + rowH, marginLeft + contentWidth, btmThickness, btmStyle, btmColor);
    }

    const headerFontName = headerCfg?.fontFamily ? mapPdfFontFamily(headerCfg.fontFamily) : baseFont;
    pdf.setFont(headerFontName, headerBold ? 'bold' : 'normal');
    pdf.setFontSize(headerFontSizePt);
    pdf.setTextColor(headerTextColor[0], headerTextColor[1], headerTextColor[2]);

    const baselineY = startY + rowH / 2 + headerFontSizePt * 0.12;
    activeColumns.forEach((col, cIdx) => {
      if (col.label) {
        const displayLabel = applyTextTransform(col.label, headerTransform);
        const tx = computeAlignedX(col.x, col.width, col.align, 2.2);
        pdf.text(truncateTextToWidth(pdf, displayLabel, col.width - 4), tx, baselineY, {
          align: col.align,
        });
      }
      if (showColLines && cIdx < activeColumns.length - 1) {
        pdf.setDrawColor(colLineColor[0], colLineColor[1], colLineColor[2]);
        pdf.setLineWidth(0.15);
        pdf.line(col.x + col.width, startY, col.x + col.width, startY + rowH);
      }
    });

    return startY + rowH;
  };

  // Helper: Draw footer at bottom of a page
  const drawPageFooter = (pageNumber: number, totalPages: number, isLastPage: boolean) => {
    const bottomLimitY = pdfHeightMm - marginBottom;

    if (hasFooterLetterheadSpace && footerLetterheadAsset) {
      try {
        const fImgH = Math.max(footerLetterheadHeight, 16);
        const fImgY = pdfHeightMm - fImgH - 2;
        pdf.addImage(
          footerLetterheadAsset.dataUrl,
          footerLetterheadAsset.format,
          marginLeft,
          fImgY,
          contentWidth,
          fImgH,
          undefined,
          'FAST'
        );
      } catch {
        // Ignore broken footer image
      }
    }

    if (!pageSetup.showFooter || detailedReport.footer?.hideFooterOnLetterhead) {
      return;
    }

    const footerY = hasFooterLetterheadSpace
      ? Math.min(bottomLimitY, pdfHeightMm - footerLetterheadHeight - 6)
      : bottomLimitY;

    const borderColor: RgbTuple = isNonColour ? [0, 0, 0] : [203, 213, 225];
    pdf.setDrawColor(borderColor[0], borderColor[1], borderColor[2]);
    pdf.setLineWidth(0.25);
    pdf.line(marginLeft, footerY - 3.5, marginLeft + contentWidth, footerY - 3.5);

    const footerFont = detailed.fonts?.footer;
    const fFontName = footerFont?.fontFamily ? mapPdfFontFamily(footerFont.fontFamily) : baseFont;
    const fSizePt = pxToPt(footerFont?.fontSize || 9);
    const fColor = parseColorRgb(footerFont?.color, [0, 0, 0], isNonColour);
    const fBold = Boolean(footerFont?.bold);
    const fItalic = Boolean(footerFont?.italic);

    pdf.setTextColor(fColor[0], fColor[1], fColor[2]);
    pdf.setFontSize(fSizePt);

    let pageLabel = '';
    if (pageSetup.showPageNumber !== false) {
      if (pageSetup.pageNumberFormat === 'Page 1 of 2') {
        pageLabel = `Page ${pageNumber} of ${totalPages}`;
      } else if (pageSetup.pageNumberFormat === '1 / 2') {
        pageLabel = `${pageNumber} / ${totalPages}`;
      } else {
        pageLabel = `Page ${pageNumber}`;
      }
    }

    let pageLabelWidth = 0;
    if (pageLabel) {
      pdf.setFont(baseFont, 'bold');
      pageLabelWidth = pdf.getTextWidth(pageLabel) + 4;
      pdf.text(pageLabel, marginLeft + contentWidth, footerY, { align: 'right' });
    }

    const leftFooterText = isLastPage
      ? sanitizePdfText(
          `${settings.footerNote || ''}${settings.footerDisclaimer ? ` | ${settings.footerDisclaimer}` : ''}`.trim()
        )
      : sanitizePdfText(`Report continued on next sheet (Page ${pageNumber + 1}) ->`);

    if (leftFooterText) {
      pdf.setFont(
        fFontName,
        isLastPage ? resolveFontStyle(fBold, fItalic) : 'bolditalic'
      );
      pdf.text(
        truncateTextToWidth(pdf, leftFooterText, contentWidth - pageLabelWidth - 2),
        marginLeft,
        footerY
      );
    }
  };

  // Track PDF pages that need a mini-header stamped once final total page count is known
  const miniHeaderPages = new Set<number>();
  const allowOverflowPages = options?.pageSelection !== 'first';
  const MINI_HEADER_RESERVED_MM = 12; // 8.5mm mini-header box + 3.5mm gap

  for (let pIdx = 0; pIdx < selectedPages.length; pIdx++) {
    const page = selectedPages[pIdx];
    if (pIdx > 0) {
      pdf.addPage(paperFormat, 'portrait');
    }

    drawPageChrome(pdf.getNumberOfPages());

    let y = marginTop;
    const footerTopY = pdfHeightMm - marginBottom - footerReserveMm;

    // 1. Page 1 Header (Lab Details or Reserved Letterhead Space)
    if (page.hasFullHeader) {
      const isLabHeaderTicked = Boolean(
        (detailedReport.header?.printLabHeader ?? false) && pageSetup.showHeader !== false
      );
      const letterheadHeight = Number(
        detailedReport.header?.letterheadHeight ||
        detailed.headerFooter?.headerHeight ||
        35
      );

      if (!isLabHeaderTicked && isLetterheadEnabled) {
        y += letterheadHeight + pxToMm(pageSetup.headerToInfoGap || 10);
      } else if (isLabHeaderTicked) {
        const align = settings.headerAlignment || 'center';
        const headerX =
          align === 'left'
            ? marginLeft
            : align === 'right'
            ? marginLeft + contentWidth
            : marginLeft + contentWidth / 2;

        const labTitlePt = pxToPt(pageSetup.headerFontSize || 24);
        pdf.setFont(baseFont, 'bold');
        pdf.setFontSize(labTitlePt);
        const titleColor: RgbTuple = isNonColour ? [0, 0, 0] : [19, 78, 74];
        pdf.setTextColor(titleColor[0], titleColor[1], titleColor[2]);
        y += labTitlePt * 0.36;
        pdf.text(sanitizePdfText(settings.labName || '').toUpperCase(), headerX, y, { align });

        if (settings.tagline) {
          y += 4.2;
          pdf.setFont(baseFont, 'bold');
          pdf.setFontSize(8.5);
          const tagColor: RgbTuple = isNonColour ? [0, 0, 0] : [15, 118, 110];
          pdf.setTextColor(tagColor[0], tagColor[1], tagColor[2]);
          pdf.text(sanitizePdfText(settings.tagline).toUpperCase(), headerX, y, { align });
        }

        const contactLine = sanitizePdfText(
          `${settings.address || ''} | Helpline: ${settings.phone || ''}${settings.email ? ` | ${settings.email}` : ''}`
        ).trim();
        if (contactLine) {
          y += 3.8;
          pdf.setFont(baseFont, 'normal');
          pdf.setFontSize(8);
          const contactColor: RgbTuple = isNonColour ? [0, 0, 0] : [71, 85, 105];
          pdf.setTextColor(contactColor[0], contactColor[1], contactColor[2]);
          const contactLines = pdf.splitTextToSize(contactLine, contentWidth);
          pdf.text(contactLines, headerX, y, { align });
          y += (contactLines.length - 1) * 3.4;
        }

        if (settings.regDetails) {
          y += 3.5;
          pdf.setFont(baseFont, 'normal');
          pdf.setFontSize(7.5);
          const regColor: RgbTuple = isNonColour ? [0, 0, 0] : [100, 116, 139];
          pdf.setTextColor(regColor[0], regColor[1], regColor[2]);
          pdf.text(
            sanitizePdfText(
              `ISO 9001:2015 & NABL Compliant Quality Diagnostic Center | ${settings.regDetails}`
            ),
            headerX,
            y,
            { align }
          );
        }

        const headerDiv = detailed.tableBorder?.headerDivider;
        const showHeaderLine =
          headerDiv?.enabled ??
          (detailedReport.header?.showHeaderLine ?? pageSetup.headerBottomLine ?? true);
        const headerLineThickness = pxToMm(
          parsePx(headerDiv?.thickness || detailedReport.header?.headerLineThickness, 1.5)
        );
        const headerLineStyle =
          headerDiv?.style ||
          (detailedReport.header?.headerLineStyle?.toLowerCase() as string) ||
          'solid';
        const headerLineColor = parseColorRgb(
          headerDiv?.color || detailedReport.header?.headerLineColor,
          [0, 0, 0],
          isNonColour
        );
        const gapAbove = pxToMm(headerDiv?.gapAbove ?? 2);
        const gapBelow = pxToMm(headerDiv?.gapBelow ?? pageSetup.headerToInfoGap ?? 8);

        y += 2.2 + gapAbove;
        if (showHeaderLine && headerLineStyle !== 'none') {
          drawStyledHorizontalLine(
            pdf,
            marginLeft,
            y,
            marginLeft + contentWidth,
            headerLineThickness,
            headerLineStyle,
            headerLineColor
          );
        }
        y += gapBelow;
      }
    }

    // 2. Subsequent Page Mini Header (Page 2+ — space reserved here, stamped in final pass with exact Page X of Y)
    if (page.hasMiniHeader) {
      miniHeaderPages.add(pdf.getNumberOfPages());
      y = marginTop + MINI_HEADER_RESERVED_MM;
    }

    // 3. Patient Info Box (Page 1)
    if (page.hasPatientBox) {
      const ptBoxBorder = detailed.tableBorder?.patientBox;
      const ptBoxBorderStyle = ptBoxBorder?.style;
      const hasBoxBorder = ptBoxBorderStyle !== 'none';
      const boxBorderColor = parseColorRgb(ptBoxBorder?.color, [0, 0, 0], isNonColour);
      const boxBorderThickness = Math.max(0.25, pxToMm(parsePx(ptBoxBorder?.thickness, 1)));
      const boxRadius = hasBoxBorder ? pxToMm(ptBoxBorder?.radius ?? 8) : 0;
      const boxBg = parseBgRgb(ptBoxBorder?.bgFill, [255, 255, 255], isNonColour);

      const boxWidthPct = Math.min(100, Math.max(60, Number(pageSetup.patientBoxWidth || 100)));
      const boxWidthMm = (contentWidth * boxWidthPct) / 100;
      const boxX = marginLeft + (contentWidth - boxWidthMm) / 2;
      const boxHeightMm = Math.max(
        18,
        Math.min(60, Number(pageSetup.patientBoxHeight ?? detailed.patientBox?.heightMm ?? 25))
      );

      pdf.setFillColor(boxBg[0], boxBg[1], boxBg[2]);
      if (hasBoxBorder) {
        pdf.setDrawColor(boxBorderColor[0], boxBorderColor[1], boxBorderColor[2]);
        pdf.setLineWidth(boxBorderThickness);
      }
      if (boxRadius > 0) {
        pdf.roundedRect(boxX, y, boxWidthMm, boxHeightMm, boxRadius, boxRadius, hasBoxBorder ? 'FD' : 'F');
      } else {
        pdf.rect(boxX, y, boxWidthMm, boxHeightMm, hasBoxBorder ? 'FD' : 'F');
      }

      const showQrCode =
        pageSetup.showQrCode !== false && detailed.patientBox?.showQrCode !== false;
      const rawQrSizeMm = Number(
        pageSetup.qrCodeSizeMm ?? detailed.patientBox?.qrCodeSizeMm ?? 20
      );
      const safeQrSizeMm = Math.min(Math.max(12, rawQrSizeMm), Math.max(14, boxHeightMm - 6));
      const qrAreaWidthMm = showQrCode ? safeQrSizeMm + 5 : 0;

      if (showQrCode) {
        const dividerX = boxX + boxWidthMm - qrAreaWidthMm;
        pdf.setDrawColor(isNonColour ? 180 : 203, isNonColour ? 180 : 213, isNonColour ? 180 : 225);
        pdf.setLineWidth(0.2);
        pdf.line(dividerX, y + 2, dividerX, y + boxHeightMm - 2);

        const qrX = dividerX + (qrAreaWidthMm - safeQrSizeMm) / 2;
        const qrY = y + Math.max(1.5, (boxHeightMm - safeQrSizeMm - 2.5) / 2);
        const downloadUrl = buildReportDirectDownloadUrl(
          report.reportNo || report.id,
          settings.cloudServerUrl,
          ownerTenantId
        );
        drawVectorQrCode(pdf, downloadUrl, qrX, qrY, safeQrSizeMm);
      }

      const ptFont = detailed.fonts?.patientInfo;
      const ptFontName = ptFont?.fontFamily ? mapPdfFontFamily(ptFont.fontFamily) : baseFont;
      const ptSizePt = pxToPt(ptFont?.fontSize || pageSetup.patientInfoFontSize || 10);
      const ptColor = parseColorRgb(ptFont?.color, [0, 0, 0], isNonColour);
      const ptLabelColor = parseColorRgb(ptFont?.labelColor || ptFont?.color, [0, 0, 0], isNonColour);
      const ptBold = ptFont?.fontWeight === 'bold' || Boolean(ptFont?.bold);
      const ptLabelBold =
        ptFont?.labelFontWeight === 'bold' ||
        ptFont?.labelFontWeight === 'semibold' ||
        ptFont?.bold !== false;
      const ptItalic = Boolean(ptFont?.italic);

      const innerLeft = boxX + 2.8;
      const innerWidth = boxWidthMm - qrAreaWidthMm - 5.2;
      const col1W = innerWidth * 0.22;
      const col2W = innerWidth * 0.28;
      const col3W = innerWidth * 0.20;
      const col4W = innerWidth * 0.30;

      const c1X = innerLeft;
      const c2X = c1X + col1W;
      const c3X = c2X + col2W;
      const c4X = c3X + col3W;

      const patientFullName = sanitizePdfText(
        `${report.patientTitle ? `${report.patientTitle.toUpperCase()} ` : ''}${(report.patientName || '').toUpperCase()}`
      );
      const ageGenderText = sanitizePdfText(
        `${report.patientAge ?? ''} ${report.patientAgeUnit || ''} / ${report.patientGender || ''}`.trim()
      );

      const rows: Array<{
        l1: string;
        v1: string;
        v1Bold?: boolean;
        v1Mono?: boolean;
        l2: string;
        v2: string;
        v2Mono?: boolean;
      }> = [
        {
          l1: 'Registration No.:',
          v1: sanitizePdfText(report.patientRegNo || ''),
          v1Mono: true,
          l2: 'Sample Date:',
          v2: sanitizePdfText(report.sampleDate || ''),
          v2Mono: true,
        },
        {
          l1: 'Patient Name:',
          v1: patientFullName,
          v1Bold: true,
          l2: 'Report Date:',
          v2: sanitizePdfText(report.reportDate || ''),
          v2Mono: true,
        },
        {
          l1: 'Age/Gender:',
          v1: ageGenderText,
          l2: 'Centre:',
          v2: sanitizePdfText(report.centre || 'Main Lab'),
        },
        {
          l1: 'Referred By:',
          v1: sanitizePdfText(report.refDoctorName || ''),
          l2: 'Bill. No.:',
          v2: sanitizePdfText(report.billNo || ''),
          v2Mono: true,
        },
      ];

      const rowStep = (boxHeightMm - 3.6) / 4;
      pdf.setFontSize(ptSizePt);

      rows.forEach((row, rIdx) => {
        const rowY = y + 2.2 + rowStep * rIdx + rowStep * 0.62;

        pdf.setFont(ptFontName, resolveFontStyle(ptLabelBold, ptItalic));
        pdf.setTextColor(ptLabelColor[0], ptLabelColor[1], ptLabelColor[2]);
        pdf.text(truncateTextToWidth(pdf, row.l1, col1W - 1), c1X, rowY);

        pdf.setFont(
          ptFontName,
          resolveFontStyle(Boolean(row.v1Bold || ptBold), ptItalic)
        );
        pdf.setTextColor(ptColor[0], ptColor[1], ptColor[2]);
        pdf.text(truncateTextToWidth(pdf, row.v1, col2W - 1.5), c2X, rowY);

        pdf.setFont(ptFontName, resolveFontStyle(ptLabelBold, ptItalic));
        pdf.setTextColor(ptLabelColor[0], ptLabelColor[1], ptLabelColor[2]);
        pdf.text(truncateTextToWidth(pdf, row.l2, col3W - 1), c3X, rowY);

        pdf.setFont(
          ptFontName,
          resolveFontStyle(ptBold, ptItalic)
        );
        pdf.setTextColor(ptColor[0], ptColor[1], ptColor[2]);
        pdf.text(truncateTextToWidth(pdf, row.v2, col4W - 1), c4X, rowY);
      });

      y += boxHeightMm + pxToMm(pageSetup.infoToTestGap || 8);

      // Optional Patient Divider Line (unticked by default)
      if (detailed.tableBorder?.patientDivider?.enabled === true) {
        const ptDiv = detailed.tableBorder?.patientDivider;
        const ptDivStyle = ptDiv?.style || 'none';
        if (ptDivStyle !== 'none') {
          const ptDivThick = pxToMm(parsePx(ptDiv?.thickness, 1));
          const ptDivColor = parseColorRgb(ptDiv?.color, [203, 213, 225], isNonColour);
          const gapAbove = pxToMm(ptDiv?.gapAbove ?? 4);
          const gapBelow = pxToMm(ptDiv?.gapBelow ?? 8);
          y += gapAbove;
          drawStyledHorizontalLine(
            pdf,
            marginLeft,
            y,
            marginLeft + contentWidth,
            ptDivThick,
            ptDivStyle,
            ptDivColor
          );
          y += gapBelow;
        }
      }
    }

    // 4. First Category Header
    const firstCategory =
      page.testGroups && page.testGroups.length > 0
        ? resolveTestCategory(page.testGroups[0], (settings as any).tests).toUpperCase()
        : 'CLINICAL PATHOLOGY';
    y = drawCategoryHeader(firstCategory, y);

    // 5. Results Table Header & Body
    let tableStartY = y;
    y = drawTableHeaderRow(y);

    const paramFont = detailed.fonts?.parameter;
    const paramFontName = paramFont?.fontFamily ? mapPdfFontFamily(paramFont.fontFamily) : baseFont;
    const paramSizePt = pxToPt(paramFont?.fontSize || pageSetup.tableBodyFontSize || 11);
    const paramColor = parseColorRgb(paramFont?.color, [0, 0, 0], isNonColour);
    const paramBold = paramFont?.fontWeight === 'bold' || Boolean(paramFont?.bold);
    const paramItalic = Boolean(paramFont?.italic);

    const resultFont = detailed.fonts?.result;
    const resultFontName = resultFont?.fontFamily ? mapPdfFontFamily(resultFont.fontFamily) : paramFontName;
    const resultSizePt = pxToPt(
      resultFont?.fontSize || pageSetup.resultFontSize || paramFont?.fontSize || 11
    );
    const normalResultColor = parseColorRgb(resultFont?.color, [0, 0, 0], isNonColour);
    const highResultColor = parseColorRgb(
      detailed.colors?.highResult || detailedReport.abnormalCritical?.highTextColor,
      [185, 28, 28],
      isNonColour
    );
    const lowResultColor = parseColorRgb(
      detailed.colors?.lowResult || detailedReport.abnormalCritical?.lowTextColor,
      [194, 65, 12],
      isNonColour
    );

    const unitFont = detailed.fonts?.unit;
    const unitFontName = unitFont?.fontFamily ? mapPdfFontFamily(unitFont.fontFamily) : paramFontName;
    const unitSizePt = pxToPt(unitFont?.fontSize || paramFont?.fontSize || 11);
    const unitColor = parseColorRgb(unitFont?.color, [0, 0, 0], isNonColour);
    const unitBold = unitFont?.fontWeight === 'bold' || Boolean(unitFont?.bold);

    const rangeFont = detailed.fonts?.referenceRange;
    const rangeFontName = rangeFont?.fontFamily ? mapPdfFontFamily(rangeFont.fontFamily) : paramFontName;
    const rangeSizePt = pxToPt(rangeFont?.fontSize || paramFont?.fontSize || 11);
    const rangeColor = parseColorRgb(rangeFont?.color, [0, 0, 0], isNonColour);
    const rangeBold = rangeFont?.fontWeight === 'bold' || Boolean(rangeFont?.bold);

    const headingFont = detailed.fonts?.testHeading || detailed.fonts?.testName;
    const headingFontName = headingFont?.fontFamily
      ? mapPdfFontFamily(headingFont.fontFamily)
      : baseFont;
    const headingSizePt = pxToPt(headingFont?.fontSize || pageSetup.tableHeaderFontSize || 12);
    const headingColor = parseColorRgb(headingFont?.color, [0, 0, 0], isNonColour);
    const headingBold = headingFont?.bold !== false;
    const headingItalic = Boolean(headingFont?.italic);
    const headingTransform =
      headingFont?.textTransform === 'none'
        ? 'none'
        : headingFont?.textTransform === 'capitalize'
        ? 'capitalize'
        : pageSetup.testHeadingUppercase
        ? 'uppercase'
        : 'capitalize';
    const isHeadingUnderlined =
      headingFont?.underline ?? detailed.fonts?.testHeading?.underline ?? true;

    const commentsFont = detailed.fonts?.comments;
    const commentsFontName = commentsFont?.fontFamily
      ? mapPdfFontFamily(commentsFont.fontFamily)
      : baseFont;
    const commentsSizePt = pxToPt(commentsFont?.fontSize || 10);
    const commentsColor = parseColorRgb(commentsFont?.color, [0, 0, 0], isNonColour);
    const commentsBold = Boolean(commentsFont?.bold);
    const commentsItalic = commentsFont?.italic !== false;

    const baseLineStepMm =
      pageSetup.rowSpacing === 'compact'
        ? 3.7
        : pageSetup.rowSpacing === 'spacious'
        ? 5.0
        : 4.3;

    // Close table border helper when ending a page
    const closeTableOuterBorder = (endY: number) => {
      if (showOuterTableBorder && endY > tableStartY) {
        pdf.setDrawColor(outerBorderColor[0], outerBorderColor[1], outerBorderColor[2]);
        pdf.setLineWidth(outerBorderThickness);
        pdf.rect(marginLeft, tableStartY, contentWidth, endY - tableStartY, 'S');
      }
    };

    // Overflow continuation helper so dense multi-line ranges, comments, or clinical notes
    // never get clipped or collide with the page footer.
    const startOverflowPage = (repeatTableHeader: boolean) => {
      if (repeatTableHeader) {
        closeTableOuterBorder(y);
      }
      pdf.addPage(paperFormat, 'portrait');
      const newPageNo = pdf.getNumberOfPages();
      drawPageChrome(newPageNo);
      miniHeaderPages.add(newPageNo);
      y = marginTop + MINI_HEADER_RESERVED_MM;
      if (repeatTableHeader) {
        tableStartY = y;
        y = drawTableHeaderRow(y);
      }
    };

    for (let tIdx = 0; tIdx < page.testGroups.length; tIdx++) {
      const testGroup = page.testGroups[tIdx];
      const currentCategory = resolveTestCategory(testGroup, (settings as any).tests).toUpperCase();
      const prevCategory =
        tIdx > 0
          ? resolveTestCategory(page.testGroups[tIdx - 1], (settings as any).tests).toUpperCase()
          : firstCategory;

      // Mid-page category change
      if (tIdx > 0 && currentCategory !== prevCategory) {
        if (allowOverflowPages && y + 14 > footerTopY - 1) {
          startOverflowPage(true);
        }
        y = drawCategoryHeader(currentCategory, y + 1);
      }

      // Test Name heading
      if (allowOverflowPages && y + 11 > footerTopY - 1) {
        startOverflowPage(true);
      }
      const displayTestName = applyTextTransform(testGroup.testName || '', headingTransform);
      pdf.setFont(headingFontName, resolveFontStyle(headingBold, headingItalic));
      pdf.setFontSize(headingSizePt);
      pdf.setTextColor(headingColor[0], headingColor[1], headingColor[2]);
      const testHeadingY = y + 4.4;
      pdf.text(displayTestName, marginLeft + 2.2, testHeadingY);

      if (isHeadingUnderlined && displayTestName) {
        const w = pdf.getTextWidth(displayTestName);
        pdf.setDrawColor(headingColor[0], headingColor[1], headingColor[2]);
        pdf.setLineWidth(0.32);
        pdf.line(marginLeft + 2.2, testHeadingY + 0.85, marginLeft + 2.2 + w, testHeadingY + 0.85);
      }
      y = testHeadingY + 2.4;

      // Parameters
      for (const param of testGroup.parameters || []) {
        const isHeading =
          param.resultType === 'Heading' ||
          (param.paramName || '').trim().toLowerCase().includes('differential leukocyte count') ||
          (param.paramName || '').trim().toLowerCase() === 'rbc indices';

        if (isHeading) {
          if (allowOverflowPages && y + 7 > footerTopY - 1) {
            startOverflowPage(true);
          }
          const subText = sanitizePdfText(param.paramName || '').toUpperCase();
          pdf.setFont(baseFont, 'bold');
          pdf.setFontSize(pxToPt(11));
          pdf.setTextColor(0, 0, 0);
          const subY = y + 3.6;
          pdf.text(subText, marginLeft + 2.2, subY);
          const subW = pdf.getTextWidth(subText);
          pdf.setDrawColor(148, 163, 184);
          pdf.setLineWidth(0.25);
          pdf.line(marginLeft + 2.2, subY + 0.7, marginLeft + 2.2 + subW, subY + 0.7);
          y = subY + 1.8;
          continue;
        }

        const isAbnormal =
          param.status === 'High' || param.status === 'Low' || param.status === 'Abnormal';

        // Pre-wrap text per column so multi-line reference ranges or names never clip or overlap
        const cellLines: Record<ActiveColumnSpec['key'], string[]> = {
          parameter: [],
          result: [],
          unit: [],
          referenceRange: [],
          flag: [],
        };

        for (const col of activeColumns) {
          const maxCellW = Math.max(8, col.width - 4.4);
          if (col.key === 'parameter') {
            pdf.setFont(paramFontName, resolveFontStyle(paramBold, paramItalic));
            pdf.setFontSize(paramSizePt);
            cellLines.parameter = pdf.splitTextToSize(sanitizePdfText(param.paramName || ''), maxCellW);
          } else if (col.key === 'result') {
            const resBold =
              (isAbnormal && settings.showAbnormalBold !== false) ||
              resultFont?.fontWeight === 'bold' ||
              Boolean(resultFont?.bold);
            pdf.setFont(resultFontName, resolveFontStyle(resBold, paramItalic));
            pdf.setFontSize(resultSizePt);
            const arrowSpace = showResultArrow && isAbnormal ? 4 : 0;
            cellLines.result = pdf.splitTextToSize(
              sanitizePdfText(param.result || '-'),
              Math.max(8, maxCellW - arrowSpace)
            );
          } else if (col.key === 'unit') {
            pdf.setFont(unitFontName, resolveFontStyle(unitBold, paramItalic));
            pdf.setFontSize(unitSizePt);
            cellLines.unit = pdf.splitTextToSize(sanitizePdfText(param.unit || '-'), maxCellW);
          } else if (col.key === 'referenceRange') {
            pdf.setFont(rangeFontName, resolveFontStyle(rangeBold, paramItalic));
            pdf.setFontSize(rangeSizePt);
            cellLines.referenceRange = pdf.splitTextToSize(
              sanitizePdfText(param.referenceRange || '-'),
              maxCellW
            );
          } else if (col.key === 'flag') {
            let flagText = '';
            if (param.status === 'High') {
              flagText =
                settings.highLowStyle === 'ArrowWithText'
                  ? 'HIGH'
                  : settings.highLowStyle === 'TextOnly'
                  ? 'H'
                  : 'H';
            } else if (param.status === 'Low') {
              flagText =
                settings.highLowStyle === 'ArrowWithText'
                  ? 'LOW'
                  : settings.highLowStyle === 'TextOnly'
                  ? 'L'
                  : 'L';
            } else if (param.status === 'Abnormal') {
              flagText = '* ABNORMAL';
            }
            cellLines.flag = flagText ? [flagText] : [];
          }
        }

        const maxLineCount = Math.max(
          1,
          cellLines.parameter.length,
          cellLines.result.length,
          cellLines.unit.length,
          cellLines.referenceRange.length,
          cellLines.flag.length
        );
        const rowH = Math.max(baseLineStepMm + 0.8, maxLineCount * 3.6 + 1.5);
        if (allowOverflowPages && y + rowH > footerTopY - 1) {
          startOverflowPage(true);
        }
        const rowStartY = y;
        const firstBaselineY = rowStartY + 3.4;

        activeColumns.forEach((col, cIdx) => {
          const lines = cellLines[col.key] || [];
          const tx = computeAlignedX(col.x, col.width, col.align, 2.2);

          if (col.key === 'parameter') {
            pdf.setFont(paramFontName, resolveFontStyle(paramBold, paramItalic));
            pdf.setFontSize(paramSizePt);
            pdf.setTextColor(paramColor[0], paramColor[1], paramColor[2]);
            lines.forEach((line, lIdx) => {
              pdf.text(line, tx, firstBaselineY + lIdx * 3.6, { align: col.align });
            });
          } else if (col.key === 'result') {
            const resBold =
              (isAbnormal && settings.showAbnormalBold !== false) ||
              resultFont?.fontWeight === 'bold' ||
              Boolean(resultFont?.bold);
            const resColor: RgbTuple = isAbnormal
              ? param.status === 'High'
                ? highResultColor
                : lowResultColor
              : normalResultColor;
            pdf.setFont(resultFontName, resolveFontStyle(resBold, paramItalic));
            pdf.setFontSize(resultSizePt);
            pdf.setTextColor(resColor[0], resColor[1], resColor[2]);
            lines.forEach((line, lIdx) => {
              pdf.text(line, tx, firstBaselineY + lIdx * 3.6, { align: col.align });
            });

            if (showResultArrow && isAbnormal && lines.length > 0) {
              const firstLineW = pdf.getTextWidth(lines[0]);
              const arrowX =
                col.align === 'center'
                  ? tx + firstLineW / 2 + 1.2
                  : col.align === 'right'
                  ? tx + 0.8
                  : tx + firstLineW + 1.4;
              if (param.status === 'High') {
                drawVectorArrow(pdf, arrowX, firstBaselineY, 'up', resColor);
              } else if (param.status === 'Low') {
                drawVectorArrow(pdf, arrowX, firstBaselineY, 'down', resColor);
              } else if (param.status === 'Abnormal') {
                pdf.text('*', arrowX, firstBaselineY);
              }
            }
          } else if (col.key === 'unit') {
            pdf.setFont(unitFontName, resolveFontStyle(unitBold, paramItalic));
            pdf.setFontSize(unitSizePt);
            pdf.setTextColor(unitColor[0], unitColor[1], unitColor[2]);
            lines.forEach((line, lIdx) => {
              pdf.text(line, tx, firstBaselineY + lIdx * 3.6, { align: col.align });
            });
          } else if (col.key === 'referenceRange') {
            pdf.setFont(rangeFontName, resolveFontStyle(rangeBold, paramItalic));
            pdf.setFontSize(rangeSizePt);
            pdf.setTextColor(rangeColor[0], rangeColor[1], rangeColor[2]);
            lines.forEach((line, lIdx) => {
              pdf.text(line, tx, firstBaselineY + lIdx * 3.6, { align: col.align });
            });
          } else if (col.key === 'flag' && lines.length > 0) {
            const flagColor: RgbTuple =
              param.status === 'High'
                ? highResultColor
                : param.status === 'Low'
                ? lowResultColor
                : highResultColor;
            pdf.setFont(paramFontName, 'bold');
            pdf.setFontSize(paramSizePt);
            pdf.setTextColor(flagColor[0], flagColor[1], flagColor[2]);
            if (settings.highLowStyle === 'ArrowOnly' && (param.status === 'High' || param.status === 'Low')) {
              drawVectorArrow(
                pdf,
                col.x + col.width / 2 - 0.9,
                firstBaselineY,
                param.status === 'High' ? 'up' : 'down',
                flagColor
              );
            } else {
              pdf.text(lines[0], tx, firstBaselineY, { align: col.align });
            }
          }

          if (showColLines && cIdx < activeColumns.length - 1) {
            pdf.setDrawColor(colLineColor[0], colLineColor[1], colLineColor[2]);
            pdf.setLineWidth(0.15);
            pdf.line(col.x + col.width, rowStartY, col.x + col.width, rowStartY + rowH);
          }
        });

        y = rowStartY + rowH;

        if (showRowBorder) {
          pdf.setDrawColor(rowBorderColor[0], rowBorderColor[1], rowBorderColor[2]);
          pdf.setLineWidth(rowBorderThickness);
          pdf.line(marginLeft, y, marginLeft + contentWidth, y);
        }

        // Parameter-level notes
        if (param.notes?.trim()) {
          pdf.setFont(baseFont, 'italic');
          pdf.setFontSize(7.5);
          pdf.setTextColor(isNonColour ? 0 : 71, isNonColour ? 0 : 85, isNonColour ? 0 : 105);
          const noteLines = pdf.splitTextToSize(
            sanitizePdfText(`Note: ${param.notes.trim()}`),
            contentWidth - 5
          );
          for (const nl of noteLines) {
            if (y + 3.4 > footerTopY - 1) {
              if (!allowOverflowPages) break;
              startOverflowPage(true);
              pdf.setFont(baseFont, 'italic');
              pdf.setFontSize(7.5);
              pdf.setTextColor(isNonColour ? 0 : 71, isNonColour ? 0 : 85, isNonColour ? 0 : 105);
            }
            y += 3.2;
            pdf.text(nl, marginLeft + 2.5, y);
          }
          y += 1.0;
        }
      }

      // Test-specific Comments / Clinical Interpretation
      if (testGroup.comments?.trim() && testGroup.showComments !== false) {
        y += 2.2;
        if (allowOverflowPages && y + 7 > footerTopY - 1) {
          startOverflowPage(true);
        }
        const labelSize = Math.max(6.5, commentsSizePt - 0.75);
        pdf.setFont(commentsFontName, 'bold');
        pdf.setFontSize(labelSize);
        pdf.setTextColor(commentsColor[0], commentsColor[1], commentsColor[2]);
        if (y + 3.4 <= footerTopY) {
          y += 2.6;
          pdf.text('INTERPRETATION / COMMENT:', marginLeft + 2.2, y);
        }

        pdf.setFont(commentsFontName, resolveFontStyle(commentsBold, commentsItalic));
        pdf.setFontSize(commentsSizePt);
        const commentParagraphs = sanitizePdfText(testGroup.comments.trim()).split('\n');
        for (const para of commentParagraphs) {
          const wrapped = pdf.splitTextToSize(para || ' ', contentWidth - 4.4);
          for (const line of wrapped) {
            if (y + 3.6 > footerTopY - 1) {
              if (!allowOverflowPages) break;
              startOverflowPage(true);
              pdf.setFont(commentsFontName, resolveFontStyle(commentsBold, commentsItalic));
              pdf.setFontSize(commentsSizePt);
              pdf.setTextColor(commentsColor[0], commentsColor[1], commentsColor[2]);
            }
            y += 3.4;
            pdf.text(line, marginLeft + 2.2, y);
          }
        }
        y += 1.8;
      }
    }

    closeTableOuterBorder(y);

    // 6. Clinical Notes Box (final page — flows safely onto continuation page if space is tight)
    if (page.hasNotes && report.clinicalNotes?.trim()) {
      const secDiv = detailed.tableBorder?.sectionDivider;
      const secColor = parseColorRgb(secDiv?.color, [0, 0, 0], isNonColour);
      const secThick = Math.max(0.25, pxToMm(parsePx(secDiv?.thickness, 1)));
      const gapAbove = pxToMm(secDiv?.gapAbove ?? 10);
      const gapBelow = pxToMm(secDiv?.gapBelow ?? 6);

      pdf.setFont(commentsFontName, resolveFontStyle(commentsBold, commentsItalic));
      pdf.setFontSize(commentsSizePt);
      const noteWrapped = pdf.splitTextToSize(
        sanitizePdfText(report.clinicalNotes.trim()),
        contentWidth - 6
      );
      const boxH = 6.5 + noteWrapped.length * 3.6;

      if (allowOverflowPages && y + gapAbove + boxH > footerTopY - 1) {
        startOverflowPage(false);
      }

      if (y + gapAbove + boxH <= footerTopY) {
        y += gapAbove;
        pdf.setFillColor(255, 255, 255);
        pdf.setDrawColor(secColor[0], secColor[1], secColor[2]);
        pdf.setLineWidth(secThick);
        pdf.rect(marginLeft, y, contentWidth, boxH, 'FD');

        pdf.setFont(commentsFontName, 'bold');
        pdf.setFontSize(Math.max(6.5, commentsSizePt - 0.75));
        pdf.setTextColor(commentsColor[0], commentsColor[1], commentsColor[2]);
        pdf.text('CLINICAL NOTES:', marginLeft + 3, y + 4.2);

        pdf.setFont(commentsFontName, resolveFontStyle(commentsBold, commentsItalic));
        pdf.setFontSize(commentsSizePt);
        noteWrapped.forEach((line: string, lIdx: number) => {
          pdf.text(line, marginLeft + 3, y + 8.0 + lIdx * 3.6);
        });
        y += boxH + gapBelow;
      } else if (allowOverflowPages) {
        // Ultra-long clinical notes spanning multiple pages: render line-by-line cleanly
        pdf.setFont(commentsFontName, 'bold');
        pdf.setFontSize(Math.max(6.5, commentsSizePt - 0.75));
        pdf.setTextColor(commentsColor[0], commentsColor[1], commentsColor[2]);
        y += 4;
        pdf.text('CLINICAL NOTES:', marginLeft + 3, y);
        y += 1.5;
        pdf.setFont(commentsFontName, resolveFontStyle(commentsBold, commentsItalic));
        pdf.setFontSize(commentsSizePt);
        for (const line of noteWrapped) {
          if (y + 3.8 > footerTopY - 1) {
            startOverflowPage(false);
            pdf.setFont(commentsFontName, resolveFontStyle(commentsBold, commentsItalic));
            pdf.setFontSize(commentsSizePt);
            pdf.setTextColor(commentsColor[0], commentsColor[1], commentsColor[2]);
          }
          y += 3.6;
          pdf.text(line, marginLeft + 3, y);
        }
        y += gapBelow;
      }
    }

    // 7. End of Report Marker (final page)
    if (page.isLastPage) {
      const endBorder = detailed.tableBorder?.endOfReportLine;
      const showEndLine = endBorder?.enabled !== false;
      const endThick = pxToMm(parsePx(endBorder?.thickness, 1));
      const endStyle = endBorder?.style || 'solid';
      const endColor = parseColorRgb(endBorder?.color, [148, 163, 184], isNonColour);
      const endGapAbove = pxToMm(endBorder?.gapAbove ?? 10);

      if (allowOverflowPages && y + endGapAbove + 6 > footerTopY) {
        startOverflowPage(false);
      }

      const markerY = Math.min(footerTopY - 2, y + endGapAbove + 3.5);
      const markerText = '- END OF REPORT -';
      pdf.setFont(baseFont, 'bold');
      pdf.setFontSize(7.5);
      pdf.setTextColor(0, 0, 0);
      const centerX = marginLeft + contentWidth / 2;
      const textW = pdf.getTextWidth(markerText);
      pdf.text(markerText, centerX, markerY, { align: 'center' });

      if (showEndLine && endStyle !== 'none') {
        const wingLen = Math.min(37, (contentWidth - textW) / 2 - 4);
        if (wingLen > 4) {
          drawStyledHorizontalLine(
            pdf,
            centerX - textW / 2 - 3 - wingLen,
            markerY - 0.9,
            centerX - textW / 2 - 3,
            endThick,
            endStyle,
            endColor
          );
          drawStyledHorizontalLine(
            pdf,
            centerX + textW / 2 + 3,
            markerY - 0.9,
            centerX + textW / 2 + 3 + wingLen,
            endThick,
            endStyle,
            endColor
          );
        }
      }
    }
  }

  // 8. Final pass: stamp accurate Page X of Y on every continuation mini-header and pinned page footer
  const actualTotalPages = pdf.getNumberOfPages();
  for (let pageNo = 1; pageNo <= actualTotalPages; pageNo++) {
    pdf.setPage(pageNo);
    if (miniHeaderPages.has(pageNo)) {
      drawMiniHeader(pageNo, actualTotalPages, marginTop);
    }
    drawPageFooter(pageNo, actualTotalPages, pageNo === actualTotalPages);
  }

  return pdf;
}

/**
 * Generates an authentic 100% vector text-form A4/A5 PDF directly from report data and settings.
 * Every text element is native selectable/searchable PDF text (no rasterized page screenshots).
 */
export async function generateReportPdf(
  target: PathologyReport | HTMLElement | HTMLElement[],
  settingsOrFilename?: LabSettings | string,
  maybeFilename?: string,
  reportObj?: PathologyReport,
  options?: GenerateReportPdfOptions
): Promise<{ blob: Blob; file: File }> {
  let report: PathologyReport | null = reportObj || null;
  let settings: LabSettings | null = null;
  let filename = 'Pathology_Report.pdf';

  if (target && typeof target === 'object' && 'reportNo' in target && 'tests' in target) {
    report = target as PathologyReport;
    settings =
      settingsOrFilename && typeof settingsOrFilename === 'object'
        ? (settingsOrFilename as LabSettings)
        : null;
    filename =
      maybeFilename ||
      `${(report.patientName || 'Patient').replace(/[^a-zA-Z0-9]/g, '_')}_Report_${report.reportNo}.pdf`;
  } else {
    if (settingsOrFilename && typeof settingsOrFilename === 'object') {
      settings = settingsOrFilename as LabSettings;
    } else if (typeof settingsOrFilename === 'string') {
      filename = settingsOrFilename;
    }
    if (maybeFilename) {
      filename = maybeFilename;
    }
  }

  const cleanFilename = filename.endsWith('.pdf') ? filename : `${filename}.pdf`;

  if (!report || !settings) {
    throw new Error('Cannot generate text-form PDF without report data and lab settings.');
  }

  const pdf = await renderVectorTextReportPdf(report, settings, options);
  const pdfBlob = pdf.output('blob');
  const pdfFile =
    typeof File !== 'undefined'
      ? new File([pdfBlob], cleanFilename, { type: 'application/pdf' })
      : (Object.assign(pdfBlob, { name: cleanFilename }) as unknown as File);

  // Sync canonical PDF to server storage asynchronously unless caller handles sync explicitly
  const resolvedReportNo = report.reportNo;
  if (resolvedReportNo && !options?.skipCanonicalSync && typeof window !== 'undefined') {
    syncCanonicalPdfToServer(resolvedReportNo, pdfBlob, options?.variant || 'preview', {
      cloudServerUrl: settings.cloudServerUrl,
      autoCloudSync: settings.autoCloudSync,
      ownerUserId: options?.ownerUserId,
    }).catch(() => {});
  }

  return { blob: pdfBlob, file: pdfFile };
}

/**
 * Uploads/caches the generated canonical PDF to the local server and mirrors to remote cloud if configured.
 */
export async function syncCanonicalPdfToServer(
  reportNo: string,
  blob: Blob,
  variant: 'preview' | 'qr' = 'preview',
  syncConfig?: { cloudServerUrl?: string; autoCloudSync?: boolean; ownerUserId?: string | null }
): Promise<boolean> {
  try {
    if (!reportNo) return false;
    const reader = new FileReader();
    const base64 = await new Promise<string>((resolve, reject) => {
      reader.onloadend = () => {
        const res = reader.result as string;
        const b64 = res.includes(',') ? res.split(',')[1] : res;
        resolve(b64);
      };
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });

    const endpoint = `/api/reports/${encodeURIComponent(reportNo)}/canonical-pdf`;
    const payload = { base64, variant };

    const activeOwnerUserId = resolveCanonicalPdfOwnerUserId(syncConfig?.ownerUserId);

    const res = await authFetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    if (activeOwnerUserId) {
      syncPayloadWithRemoteCloud(
        syncConfig?.cloudServerUrl,
        syncConfig?.autoCloudSync,
        `canonical-pdf:${reportNo}:${variant}`,
        'canonical-pdf',
        endpoint,
        payload,
        activeOwnerUserId
      ).catch(() => {});
    }

    return res.ok;
  } catch (err) {
    console.warn('Silent sync of canonical PDF to server failed (non-critical):', err);
    return false;
  }
}

/**
 * Generates and uploads the preview canonical PDF, plus a QR letterhead-only canonical PDF
 * whenever the preview uses a software lab text header (`printLabHeader: true`).
 */
export async function syncAllCanonicalPdfs(
  report: PathologyReport,
  settings: LabSettings,
  _previewPageElements?: HTMLElement[],
  ownerUserId?: string | null
): Promise<void> {
  if (!report?.reportNo || !settings) return;

  const cleanName = (report.patientName || 'Patient').replace(/[^a-zA-Z0-9]/g, '_');
  const filename = `${cleanName}_Report_${report.reportNo}.pdf`;
  const syncConfig = {
    cloudServerUrl: settings.cloudServerUrl,
    autoCloudSync: settings.autoCloudSync,
    ownerUserId,
  };

  const { blob: previewBlob } = await generateReportPdf(
    report,
    settings,
    filename,
    report,
    { skipCanonicalSync: true, variant: 'preview', ownerUserId }
  );
  await syncCanonicalPdfToServer(report.reportNo, previewBlob, 'preview', syncConfig);

  if (hasLabTextHeaderInPreview(settings)) {
    const qrSettings = buildQrOnlySettings(settings);
    const { blob: qrBlob } = await generateReportPdf(
      report,
      qrSettings,
      filename,
      report,
      { skipCanonicalSync: true, variant: 'qr', ownerUserId }
    );
    await syncCanonicalPdfToServer(report.reportNo, qrBlob, 'qr', syncConfig);
  }
}

/**
 * Downloads the report directly as a 100% vector text-form A4/A5 PDF file.
 */
export async function downloadReportAsPdf(
  target: PathologyReport | HTMLElement | HTMLElement[],
  settingsOrFilename?: LabSettings | string,
  maybeFilename?: string,
  reportObj?: PathologyReport,
  options?: GenerateReportPdfOptions
): Promise<void> {
  const { blob, file } = await generateReportPdf(
    target,
    settingsOrFilename,
    maybeFilename,
    reportObj,
    options
  );
  const filename = file.name;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/**
 * Shares report as an original 100% text-form printable PDF on WhatsApp.
 */
export async function shareReportOnWhatsApp(
  report: PathologyReport,
  labSettings: LabSettings,
  _fallbackElements?: HTMLElement | HTMLElement[]
): Promise<{ success: boolean; method: 'web-share-file' | 'download-and-chat'; error?: string }> {
  try {
    const cleanPatientName = (report.patientName || 'Patient').replace(/[^a-zA-Z0-9]/g, '_');
    const filename = `${cleanPatientName}_Report_${report.reportNo || report.id.slice(-6)}.pdf`;

    const { file, blob } = await generateReportPdf(report, labSettings, filename, report);

    const cleanPhone = (report.patientMobile || '').replace(/\D/g, '');
    const phoneParam = cleanPhone.length === 10 ? `91${cleanPhone}` : cleanPhone;
    const ownerTenantId = report.userId?.trim() || resolveCanonicalPdfOwnerUserId() || undefined;
    const reportUrl = buildReportDirectDownloadUrl(
      report.reportNo || report.id,
      labSettings.cloudServerUrl,
      ownerTenantId
    );

    const shareTitle = `${report.patientName} - Diagnostic Pathology Report (${labSettings.labName})`;
    const shareMessage =
      `*${labSettings.labName.toUpperCase()}*\n` +
      `*DIAGNOSTIC PATHOLOGY REPORT (PDF)*\n\n` +
      `Patient: ${report.patientTitle} ${report.patientName}\n` +
      `Reg No: ${report.patientRegNo}\n` +
      `Date: ${report.reportDate}\n` +
      `Ref By: ${report.refDoctorName}\n\n` +
      `Attached Document: ${filename} (Original Printable A4 Report)\n` +
      `Online View & Download: ${reportUrl}\n\n` +
      `_This is an authentic diagnostic report. Thank you for choosing ${labSettings.labName}._\n` +
      `Helpline: ${labSettings.phone}`;

    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({
          files: [file],
          title: shareTitle,
          text: shareMessage,
        });
        return { success: true, method: 'web-share-file' };
      } catch (shareErr: unknown) {
        if (shareErr instanceof Error && shareErr.name === 'AbortError') {
          return { success: true, method: 'web-share-file' };
        }
      }
    }

    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 2000);

    const waUrl = `https://api.whatsapp.com/send?phone=${phoneParam}&text=${encodeURIComponent(shareMessage)}`;
    window.open(waUrl, '_blank');

    return { success: true, method: 'download-and-chat' };
  } catch (err: unknown) {
    const errorMsg = err instanceof Error ? err.message : 'Unknown error generating PDF';
    return { success: false, method: 'download-and-chat', error: errorMsg };
  }
}
