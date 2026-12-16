/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { LabSettings } from '../types';

export interface PrintReportSheetsOptions {
  paperSize: 'A4' | 'A5';
  documentTitle?: string;
  onAfterPrint?: () => void;
}

/**
 * Produces a clean cloned LabSettings configured strictly for either:
 * - `includeLetterhead: false` ("Print (no letterhead)"): hides both uploaded digital letterhead/footer
 *   and software lab text header, preserving top/bottom blank margins for physical pre-printed stationery.
 * - `includeLetterhead: true` ("Print (With letterhead)"): shows uploaded digital letterhead artwork/footer
 *   when present, or enables the full Lab Text Header when no uploaded letterhead image is configured.
 */
export function applyPrintLetterheadMode(
  settings: LabSettings,
  includeLetterhead: boolean,
  colorMode: 'colour' | 'non-colour'
): LabSettings {
  const cloned: any = JSON.parse(JSON.stringify(settings || {}));
  if (!cloned.pageSetup) cloned.pageSetup = {};
  if (!cloned.detailedReportSettings) cloned.detailedReportSettings = {};
  if (!cloned.detailedReportSettings.header) cloned.detailedReportSettings.header = {};
  if (!cloned.detailedReportSettings.footer) cloned.detailedReportSettings.footer = {};
  if (!cloned.detailedPageSetup) cloned.detailedPageSetup = {};
  if (!cloned.detailedPageSetup.headerFooter) cloned.detailedPageSetup.headerFooter = {};

  const rawLhUrl =
    cloned.detailedReportSettings.header.letterheadUrl ||
    cloned.detailedPageSetup.headerFooter.letterheadUrl ||
    cloned.letterheadUrl ||
    cloned.letterhead ||
    '';
  const cleanLhUrl =
    typeof rawLhUrl === 'string' &&
    rawLhUrl !== '__INDEXED_DB__' &&
    rawLhUrl !== '__SAVED_IN_SETTINGS__' &&
    rawLhUrl.trim().length > 0
      ? rawLhUrl.trim()
      : '';

  const rawFooterLhUrl =
    cloned.detailedReportSettings.header.letterheadFooterUrl ||
    cloned.detailedReportSettings.footer.letterheadFooterUrl ||
    cloned.detailedPageSetup.headerFooter.letterheadFooterUrl ||
    '';
  const cleanFooterLhUrl =
    typeof rawFooterLhUrl === 'string' &&
    rawFooterLhUrl !== '__INDEXED_DB__' &&
    rawFooterLhUrl !== '__SAVED_IN_SETTINGS__' &&
    rawFooterLhUrl.trim().length > 0
      ? rawFooterLhUrl.trim()
      : '';

  if (!includeLetterhead) {
    // Print (no letterhead): suppress digital letterhead image, footer letterhead image, and lab text header
    cloned.detailedReportSettings.header.printLabHeader = false;
    cloned.pageSetup.showHeader = false;
    cloned.detailedReportSettings.header.useLetterhead = false;
    cloned.detailedReportSettings.header.letterheadMode = 'none';
    cloned.detailedReportSettings.header.letterheadUrl = '';
    cloned.detailedReportSettings.header.useFooterLetterhead = false;
    cloned.detailedReportSettings.header.letterheadFooterUrl = '';
    cloned.detailedReportSettings.footer.useLetterheadFooter = false;
    cloned.detailedReportSettings.footer.letterheadFooterUrl = '';
    cloned.detailedPageSetup.headerFooter.useLetterhead = false;
    cloned.detailedPageSetup.headerFooter.letterheadUrl = '';
    cloned.detailedPageSetup.headerFooter.useFooterLetterhead = false;
    cloned.detailedPageSetup.headerFooter.letterheadFooterUrl = '';
    cloned.useLetterhead = false;
    cloned.letterheadUrl = '';
    cloned.pageSetup.useLetterhead = false;
  } else if (cleanLhUrl) {
    // Print (With letterhead) with uploaded digital letterhead artwork
    cloned.detailedReportSettings.header.useLetterhead = true;
    cloned.detailedReportSettings.header.letterheadMode = 'digital';
    cloned.detailedReportSettings.header.letterheadUrl = cleanLhUrl;
    cloned.detailedPageSetup.headerFooter.useLetterhead = true;
    cloned.detailedPageSetup.headerFooter.letterheadUrl = cleanLhUrl;
    cloned.useLetterhead = true;
    cloned.letterheadUrl = cleanLhUrl;
    cloned.pageSetup.useLetterhead = true;
    if (cleanFooterLhUrl) {
      cloned.detailedReportSettings.header.useFooterLetterhead = true;
      cloned.detailedReportSettings.footer.useLetterheadFooter = true;
      cloned.detailedPageSetup.headerFooter.useFooterLetterhead = true;
    }
  } else {
    // Print (With letterhead) using full Laboratory Text Header (no uploaded digital letterhead image)
    cloned.detailedReportSettings.header.printLabHeader = true;
    cloned.pageSetup.showHeader = true;
    cloned.detailedReportSettings.header.useLetterhead = false;
    cloned.detailedReportSettings.header.letterheadMode = 'none';
    if (cleanFooterLhUrl) {
      cloned.detailedReportSettings.header.useFooterLetterhead = true;
      cloned.detailedReportSettings.footer.useLetterheadFooter = true;
      cloned.detailedPageSetup.headerFooter.useFooterLetterhead = true;
    }
  }

  cloned.previewColorMode = colorMode;
  cloned.pageSetup.previewColorMode = colorMode;
  return cloned as LabSettings;
}

/**
 * Prints ONLY the exact previewed `.report-a4-page` DOM elements using a pristine,
 * isolated hidden same-origin iframe.
 *
 * Why this guarantees zero blank pages and zero extra pages:
 * - Excludes the entire SPA shell (header, sidebar, status bar, modals, PrintDialog, h-screen wrappers).
 * - Copies all active stylesheets from the parent document so typography, tables, colors, and borders
 *   match the on-screen preview 1:1.
 * - Uses viewport-relative printable page bounds (`98.5vh` height, `100%` width capped at A4/A5)
 *   so each previewed sheet ALWAYS fits strictly within 1 physical/PDF page regardless of A4/Letter
 *   or default printer margins, with explicit page breaks ONLY between non-last sheets.
 */
export async function printReportPreviewSheets(
  sheetElements: HTMLElement[],
  options: PrintReportSheetsOptions
): Promise<boolean> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return false;
  }

  const validSheets = sheetElements.filter(Boolean);
  if (validSheets.length === 0) {
    return false;
  }

  const isA5 = options.paperSize === 'A5';
  const pageSizeCss = isA5 ? '148mm 210mm' : '210mm 297mm';
  const maxWidthCss = isA5 ? '148mm' : '210mm';

  // Clean up any leftover print iframe from an aborted previous print
  const existing = document.getElementById('labnexus-isolated-print-frame');
  if (existing && existing.parentNode) {
    existing.parentNode.removeChild(existing);
  }

  const iframe = document.createElement('iframe');
  iframe.id = 'labnexus-isolated-print-frame';
  iframe.setAttribute('aria-hidden', 'true');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.style.opacity = '0';
  iframe.style.pointerEvents = 'none';
  iframe.style.visibility = 'hidden';

  document.body.appendChild(iframe);

  const iframeDoc = iframe.contentDocument || iframe.contentWindow?.document;
  const iframeWin = iframe.contentWindow;
  if (!iframeDoc || !iframeWin) {
    iframe.remove();
    return false;
  }

  // Collect stylesheets & <style> blocks from parent document (excluding any dynamic @page rules we override)
  const styleNodes = Array.from(
    document.querySelectorAll('link[rel="stylesheet"], style')
  );
  const clonedHeadStyles = styleNodes
    .map((node) => {
      if (node.tagName === 'LINK') {
        const href = (node as HTMLLinkElement).href;
        return href ? `<link rel="stylesheet" href="${href.replace(/"/g, '&quot;')}" />` : '';
      }
      const text = node.textContent || '';
      if (text.includes('@page')) {
        // Strip conflicting @page declarations from parent inline styles; our exact @page rule follows
        return `<style>${text.replace(/@page\s*\{[^}]*\}/g, '')}</style>`;
      }
      return `<style>${text}</style>`;
    })
    .join('\n');

  const safeTitle = (options.documentTitle || 'Pathology Report')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

  const sheetsHtml = validSheets
    .map((el, idx) => {
      const isLast = idx === validSheets.length - 1;
      const clone = el.cloneNode(true) as HTMLElement;
      // Strip screen-only transform/zoom/shadow/height inline locks that could cause overflow
      clone.style.removeProperty('min-height');
      clone.style.removeProperty('max-height');
      clone.style.removeProperty('height');
      clone.style.removeProperty('min-width');
      clone.style.removeProperty('max-width');
      clone.style.removeProperty('width');
      clone.style.removeProperty('box-shadow');
      return `<div class="labnexus-print-page ${isLast ? 'is-last' : 'has-next'}">${clone.outerHTML}</div>`;
    })
    .join('\n');

  const isolatedPrintCss = `
    @page {
      size: ${pageSizeCss};
      margin: 0;
    }

    *, *::before, *::after {
      box-sizing: border-box !important;
      box-shadow: none !important;
      text-shadow: none !important;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }

    html, body {
      margin: 0 !important;
      padding: 0 !important;
      width: 100% !important;
      height: auto !important;
      min-height: 0 !important;
      max-height: none !important;
      background: #ffffff !important;
      color: #000000 !important;
      font-size: 100% !important;
      overflow: visible !important;
    }

    .no-print,
    .print\\:hidden {
      display: none !important;
      visibility: hidden !important;
      height: 0 !important;
      width: 0 !important;
      margin: 0 !important;
      padding: 0 !important;
    }

    .labnexus-print-page {
      display: block !important;
      width: 100% !important;
      height: auto !important;
      min-height: 0 !important;
      margin: 0 !important;
      padding: 0 !important;
      background: #ffffff !important;
      page-break-inside: avoid !important;
      break-inside: avoid !important;
    }

    .labnexus-print-page.has-next {
      page-break-after: always !important;
      break-after: page !important;
    }

    .labnexus-print-page.is-last {
      page-break-after: auto !important;
      break-after: auto !important;
    }

    .labnexus-print-page > .report-a4-page {
      display: flex !important;
      flex-direction: column !important;
      justify-content: space-between !important;
      position: relative !important;
      width: 100% !important;
      min-width: 0 !important;
      max-width: ${maxWidthCss} !important;
      height: 98.5vh !important;
      min-height: 0 !important;
      max-height: 98.5vh !important;
      margin: 0 auto !important;
      border-radius: 0 !important;
      box-shadow: none !important;
      background-color: #ffffff !important;
      overflow: hidden !important;
      page-break-before: auto !important;
      break-before: auto !important;
      page-break-after: auto !important;
      break-after: auto !important;
      page-break-inside: avoid !important;
      break-inside: avoid !important;
    }

    .labnexus-print-page > .report-a4-page {
      font-family: Arial, Helvetica, sans-serif;
    }

    .labnexus-print-page > .report-a4-page > div {
      min-height: 0 !important;
      height: 100% !important;
    }

    .report-letterhead-bg {
      display: block !important;
      visibility: visible !important;
    }

    .report-a4-page table {
      width: 100% !important;
      border-collapse: collapse !important;
    }

    .report-a4-page tr {
      page-break-inside: avoid !important;
      break-inside: avoid !important;
    }
  `;

  iframeDoc.open();
  iframeDoc.write(`<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>${safeTitle}</title>
    ${clonedHeadStyles}
    <style>${isolatedPrintCss}</style>
  </head>
  <body>
    ${sheetsHtml}
  </body>
</html>`);
  iframeDoc.close();

  // Wait for fonts and all images (QR code, letterhead, footer) inside the print iframe to finish decoding
  try {
    if ((iframeDoc as any).fonts?.ready) {
      await Promise.race([
        (iframeDoc as any).fonts.ready,
        new Promise((resolve) => setTimeout(resolve, 600)),
      ]);
    }
  } catch {}

  const imgs = Array.from(iframeDoc.querySelectorAll('img'));
  if (imgs.length > 0) {
    await Promise.all(
      imgs.map(
        (img) =>
          new Promise<void>((resolve) => {
            if (img.complete) {
              if (typeof img.decode === 'function') {
                img.decode().catch(() => {}).finally(() => resolve());
              } else {
                resolve();
              }
              return;
            }
            const done = () => resolve();
            img.addEventListener('load', done, { once: true });
            img.addEventListener('error', done, { once: true });
            setTimeout(done, 800);
          })
      )
    );
  }

  // Wait one paint cycle before opening system print dialog
  await new Promise<void>((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
  );

  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    try {
      iframeWin.removeEventListener('afterprint', cleanup);
    } catch {}
    try {
      window.removeEventListener('focus', handleParentFocus);
    } catch {}
    setTimeout(() => {
      if (iframe.parentNode) {
        iframe.parentNode.removeChild(iframe);
      }
      options.onAfterPrint?.();
    }, 200);
  };

  const handleParentFocus = () => {
    setTimeout(cleanup, 350);
  };

  try {
    iframeWin.addEventListener('afterprint', cleanup, { once: true });
    window.addEventListener('focus', handleParentFocus, { once: true });
    iframeWin.focus();
    iframeWin.print();
    // In Chromium, iframeWin.print() blocks synchronously until dialog closes;
    // keep a generous fallback timer for non-blocking browsers without aborting active print preview.
    setTimeout(cleanup, 60000);
    return true;
  } catch (err) {
    console.warn('Isolated print iframe failed, falling back to window.print:', err);
    try {
      window.removeEventListener('focus', handleParentFocus);
    } catch {}
    if (iframe.parentNode) {
      iframe.parentNode.removeChild(iframe);
    }
    return false;
  }
}
