/**
 * Regression verification for:
 * 1. 100% true vector text-form PDF downloads (no html2canvas raster page screenshots)
 * 2. Exact previewed report printing without blank or extra pages
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { generateReportPdf } from './src/utils/pdfGenerator';
import { paginateReportTests } from './src/utils/reportPaginator';
import { DEFAULT_SETTINGS } from './src/data/seedData';
import type { PathologyReport, LabSettings } from './src/types';

function extractDecompressedPdfTextStreams(pdfBuffer: Buffer): string {
  const raw = pdfBuffer.toString('latin1');
  let combined = raw;
  const streamRegex = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let match: RegExpExecArray | null;
  while ((match = streamRegex.exec(raw)) !== null) {
    const chunk = Buffer.from(match[1], 'latin1');
    try {
      const inflated = zlib.inflateSync(chunk).toString('latin1');
      combined += '\n' + inflated;
    } catch {
      // Uncompressed stream already present in raw
    }
  }
  return combined;
}

function countPdfPages(pdfBuffer: Buffer): number {
  const raw = pdfBuffer.toString('latin1');
  const matches = raw.match(/\/Type\s*\/Page\b/g) || [];
  return matches.length;
}

function makeSampleSettings(overrides: Partial<LabSettings> = {}): LabSettings {
  return {
    ...JSON.parse(JSON.stringify(DEFAULT_SETTINGS)),
    labName: 'APEX DIAGNOSTIC LABORATORY',
    tagline: 'ACCURATE CLINICAL PATHOLOGY',
    address: '101 Medical Plaza, Main Road',
    phone: '9876543210',
    email: 'lab@apexdiag.test',
    useLetterhead: false,
    letterheadUrl: '',
    ...overrides,
  };
}

function makeSampleReport(paramCount: number): PathologyReport {
  const parameters = Array.from({ length: paramCount }, (_, i) => ({
    paramId: `p-${i + 1}`,
    paramName: i === 0 ? 'Hemoglobin' : `Clinical Parameter ${i + 1}`,
    result: i === 0 ? '15.8' : String((10 + i * 0.5).toFixed(1)),
    unit: i === 0 ? 'g/dL' : 'mg/dL',
    referenceRange: i === 0 ? '13.0 - 17.0' : '5.0 - 25.0',
    maleRange: i === 0 ? '13.0 - 17.0' : '5.0 - 25.0',
    femaleRange: i === 0 ? '12.0 - 15.5' : '5.0 - 25.0',
    resultType: 'Number' as const,
    status: (i === 1 ? 'High' : i === 2 ? 'Low' : 'Normal') as 'High' | 'Low' | 'Normal',
  }));

  return {
    id: 'rep-test-text-pdf-1',
    reportNo: 'LAB-2026-9001',
    billNo: 'BILL-9001',
    patientId: 'pat-1',
    patientRegNo: 'REG-2026-4455',
    patientTitle: 'Mr.',
    patientName: 'Rajesh Kumar Sharma',
    patientAge: 42,
    patientAgeUnit: 'Years',
    patientGender: 'Male',
    patientMobile: '9988776655',
    refDoctorId: 'doc-1',
    refDoctorName: 'Dr. S. K. Verma',
    centre: 'Main Lab',
    sampleDate: '14-12-2026 09:30 AM',
    reportDate: '14-12-2026 02:15 PM',
    status: 'Verified',
    totalAmount: 850,
    discount: 0,
    paidAmount: 850,
    dueAmount: 0,
    paymentMode: 'Cash',
    technicianName: 'Tech A. Kumar',
    pathologistName: 'Dr. R. Mehta (MD)',
    createdAt: '2026-12-14T09:30:00.000Z',
    updatedAt: '2026-12-14T14:15:00.000Z',
    active: true,
    clinicalNotes: 'Correlate clinically with patient history and follow-up if symptoms persist.',
    tests: [
      {
        testId: 'test-cbc-1',
        testName: 'Complete Blood Count (CBC)',
        category: 'Hematology',
        type: 'TEST',
        price: 850,
        parameters,
        comments: 'Mild elevation noted in secondary marker. Repeat after 2 weeks if indicated.',
        showComments: true,
      },
    ],
  };
}

async function run() {
  // 1. Source verification: zero html2canvas usage in pdfGenerator.ts
  const pdfGenSource = fs.readFileSync(path.resolve('src/utils/pdfGenerator.ts'), 'utf8');
  assert.equal(
    /html2canvas/i.test(pdfGenSource),
    false,
    'pdfGenerator.ts must not use html2canvas rasterization'
  );
  assert.equal(
    pdfGenSource.includes('3 Tr'),
    false,
    'pdfGenerator.ts must not use invisible overlay text hack (3 Tr); all text must be real visible PDF text'
  );

  // 2. Single-page report generates 100% pure vector text PDF with exact page count and zero raster page images
  const settings = makeSampleSettings();
  const singleReport = makeSampleReport(5);
  const expectedSinglePages = paginateReportTests(singleReport, settings.pageSetup);
  assert.equal(expectedSinglePages.length, 1, 'Expected 5-parameter report to paginate to 1 page');

  const singleResult = await generateReportPdf(singleReport, settings, 'single.pdf', singleReport, {
    skipCanonicalSync: true,
  });
  const singleBuffer = Buffer.from(await singleResult.blob.arrayBuffer());
  assert.equal(singleBuffer.subarray(0, 5).toString('ascii'), '%PDF-', 'Output must be valid PDF binary');
  assert.equal(countPdfPages(singleBuffer), 1, 'Single-page report PDF must have exactly 1 page (no extra blank page)');

  const singleStreams = extractDecompressedPdfTextStreams(singleBuffer);
  assert.ok(singleStreams.includes('BT') && singleStreams.includes('ET'), 'PDF must contain native text stream operators');
  assert.equal(
    /\/Subtype\s*\/Image\b/.test(singleStreams),
    false,
    'Plain text report PDF (no uploaded letterhead) must contain ZERO rasterized image objects'
  );
  assert.ok(singleStreams.includes('RAJESH KUMAR SHARMA'), 'PDF text stream must include patient name as selectable text');
  assert.ok(singleStreams.includes('REG-2026-4455'), 'PDF text stream must include registration number');
  assert.ok(singleStreams.includes('Hemoglobin'), 'PDF text stream must include parameter name');
  assert.ok(singleStreams.includes('15.8'), 'PDF text stream must include observed result');
  assert.ok(singleStreams.includes('13.0 - 17.0'), 'PDF text stream must include biological reference range');
  assert.ok(singleStreams.includes('- END OF REPORT -'), 'PDF text stream must include End of Report marker');
  assert.ok(singleStreams.includes('Correlate clinically'), 'PDF text stream must include clinical notes');

  // 3. Multi-page report matches paginateReportTests page count AND respects pageSelection: 'first'
  const multiReport = makeSampleReport(26);
  const expectedMultiPages = paginateReportTests(multiReport, settings.pageSetup);
  assert.ok(expectedMultiPages.length >= 2, 'Expected 26-parameter report to span multiple pages');

  const multiResult = await generateReportPdf(multiReport, settings, 'multi.pdf', multiReport, {
    skipCanonicalSync: true,
  });
  const multiBuffer = Buffer.from(await multiResult.blob.arrayBuffer());
  assert.equal(
    countPdfPages(multiBuffer),
    expectedMultiPages.length,
    'Multi-page PDF page count must exactly match paginateReportTests'
  );

  const firstOnlyResult = await generateReportPdf(multiReport, settings, 'first.pdf', multiReport, {
    skipCanonicalSync: true,
    pageSelection: 'first',
  });
  const firstOnlyBuffer = Buffer.from(await firstOnlyResult.blob.arrayBuffer());
  assert.equal(
    countPdfPages(firstOnlyBuffer),
    1,
    'pageSelection: "first" must generate exactly 1 PDF page'
  );

  // 3b. Overflow-safe long interpretation comments + compact pure-text PDF (QR disabled) retain 100% text without dropping lines
  const denseReport = makeSampleReport(12);
  denseReport.tests[0].comments = Array.from(
    { length: 45 },
    (_, idx) => `Interpretation line ${idx + 1}: Clinical correlation required for marker group ${idx + 1}.`
  ).join('\n');
  denseReport.clinicalNotes = 'Final clinical note marker: OVERFLOW-PRESERVED-991.';

  const denseResult = await generateReportPdf(denseReport, settings, 'dense.pdf', denseReport, {
    skipCanonicalSync: true,
  });
  const denseBuffer = Buffer.from(await denseResult.blob.arrayBuffer());
  const denseStreams = extractDecompressedPdfTextStreams(denseBuffer);
  assert.ok(
    denseStreams.includes('Interpretation line 45:'),
    'Long multi-line interpretation comments must flow onto continuation pages without dropping any lines'
  );
  assert.ok(
    denseStreams.includes('OVERFLOW-PRESERVED-991'),
    'Clinical notes after dense comments must never be clipped or dropped'
  );
  assert.ok(
    denseStreams.includes('- END OF REPORT -'),
    'End of Report marker must remain present after overflow continuation'
  );

  const compactNoQrSettings = makeSampleSettings({
    pageSetup: {
      ...JSON.parse(JSON.stringify(DEFAULT_SETTINGS.pageSetup)),
      showQrCode: false,
    },
  });
  const compactResult = await generateReportPdf(singleReport, compactNoQrSettings, 'compact.pdf', singleReport, {
    skipCanonicalSync: true,
  });
  const compactBuffer = Buffer.from(await compactResult.blob.arrayBuffer());
  assert.equal(compactBuffer.subarray(0, 5).toString('ascii'), '%PDF-', 'Compact pure-text PDF must have valid %PDF- header');
  assert.ok(compactBuffer.length >= 800, 'Compact pure-text PDF must pass server canonical PDF minimum size (800 bytes)');

  // 4. Isolated iframe print engine & zero-blank-page CSS invariants
  const previewModalSource = fs.readFileSync(path.resolve('src/components/report/ReportPreviewModal.tsx'), 'utf8');
  const patientViewSource = fs.readFileSync(path.resolve('src/components/report/PatientReportDownloadView.tsx'), 'utf8');
  const statusBarSource = fs.readFileSync(path.resolve('src/components/layout/DesktopStatusBar.tsx'), 'utf8');
  const printDialogSource = fs.readFileSync(path.resolve('src/components/common/PrintDialog.tsx'), 'utf8');
  const printHelperSource = fs.readFileSync(path.resolve('src/utils/reportPrintHelper.ts'), 'utf8');
  const cssSource = fs.readFileSync(path.resolve('src/index.css'), 'utf8');
  const serverSource = fs.readFileSync(path.resolve('server.ts'), 'utf8');

  assert.equal(previewModalSource.includes('stagingAreaRef'), false, 'ReportPreviewModal must not render duplicate hidden staging sheets');
  assert.equal(patientViewSource.includes('stagingAreaRef'), false, 'PatientReportDownloadView must not render duplicate hidden staging sheets');
  assert.ok(previewModalSource.includes('printReportPreviewSheets'), 'ReportPreviewModal must print exact preview sheets via isolated print helper');
  assert.ok(patientViewSource.includes('printReportPreviewSheets'), 'PatientReportDownloadView must print exact preview sheets via isolated print helper');
  assert.ok(previewModalSource.includes('activeSettings'), 'ReportPreviewModal must paginate using activeSettings (including print overrides)');
  assert.ok(previewModalSource.includes('report-print-last-page'), 'ReportPreviewModal must mark final printable page slot');
  assert.ok(previewModalSource.includes('report-print-break-after'), 'ReportPreviewModal must break only between non-last page slots');
  assert.ok(previewModalSource.includes("addEventListener('afterprint'"), 'ReportPreviewModal must clean up print overrides on afterprint');
  assert.ok(printHelperSource.includes('height: 98.5vh !important;'), 'Isolated print helper must constrain each sheet to 98.5vh so no printer margin creates a blank page');
  assert.ok(printHelperSource.includes('.labnexus-print-page.is-last'), 'Isolated print helper must suppress break-after on the final page');
  assert.ok(statusBarSource.includes('print:hidden') && statusBarSource.includes('no-print'), 'DesktopStatusBar must be hidden during print');
  assert.ok(printDialogSource.includes('print:hidden') && printDialogSource.includes('no-print'), 'PrintDialog backdrop must be hidden during print');
  assert.ok(cssSource.includes('body:has(#report-preview-modal) #root > div > *:not(#report-preview-modal)'), 'CSS must hide all non-preview siblings when printing preview modal');
  assert.ok(cssSource.includes('height: 98.5vh !important;'), 'Direct Ctrl+P print CSS must bound sheet height to 98.5vh to prevent trailing blank pages across A4/Letter');
  assert.ok(cssSource.includes('min-height: 0 !important;'), 'html/body/#root must not force min-height: 100% during print');
  assert.ok(serverSource.includes("subarray(0, 5).toString('ascii') !== '%PDF-'"), 'server.ts must validate canonical PDF %PDF- header so compact text-form PDFs are accepted');

  // 5. Patient Demographics Box height setting in Report Settings -> Border & Line
  const borderLineSource = fs.readFileSync(path.resolve('src/components/settings/report/BorderLineSection.tsx'), 'utf8');
  assert.ok(
    borderLineSource.includes('Patient Box Height (mm)') && borderLineSource.includes('patientBoxHeight'),
    'BorderLineSection Patient Demographics Box must include Patient Box Height setting wired to patientBoxHeight'
  );

  // 6. Auto-Offline Mode prevention: hosted ais-dev-* must NOT mirror cross-origin to ais-pre-* DEFAULT_CLOUD_SERVER_URL
  const { shouldMirrorToRemoteCloud } = await import('./src/utils/cloudSyncQueue');
  const { DEFAULT_CLOUD_SERVER_URL } = await import('./src/data/seedData');
  const prevWindow = (globalThis as any).window;
  try {
    (globalThis as any).window = {
      location: { origin: 'https://ais-dev-2c2vnmrryggio3wxh5gtbq-889665398064.asia-southeast1.run.app' },
    };
    assert.equal(
      shouldMirrorToRemoteCloud(DEFAULT_CLOUD_SERVER_URL),
      false,
      'Hosted AI Studio dev origin must NOT trigger cross-origin remote mirror to ais-pre (prevents false Offline Mode)'
    );
    (globalThis as any).window = {
      location: { origin: 'http://localhost:3000' },
    };
    assert.equal(
      shouldMirrorToRemoteCloud(DEFAULT_CLOUD_SERVER_URL),
      true,
      'Localhost workstation may still mirror to configured remote cloud URL'
    );
  } finally {
    (globalThis as any).window = prevWindow;
  }

  // 7. Full generated report Arial font & checkbox-only preview left sidebar (no editable comments)
  const reportSheetSource = fs.readFileSync(path.resolve('src/components/report/ReportA4Sheet.tsx'), 'utf8');
  assert.ok(
    reportSheetSource.includes("REPORT_ARIAL_FONT = 'Arial, Helvetica, sans-serif'"),
    'ReportA4Sheet must define and apply Arial font across the full generated report'
  );
  assert.equal(
    reportSheetSource.includes('font-mono'),
    false,
    'ReportA4Sheet must not override Arial with font-mono'
  );
  assert.ok(
    printHelperSource.includes('font-family: Arial, Helvetica, sans-serif;'),
    'reportPrintHelper must default isolated print output to Arial while allowing custom header fontFamily'
  );
  assert.equal(
    /setFont\s*\(\s*['"](?:courier|times)['"]/.test(pdfGenSource),
    false,
    'pdfGenerator.ts must not hardcode courier or times fonts'
  );
  assert.equal(
    previewModalSource.includes('handleOpenCommentEditor') ||
      previewModalSource.includes('editingCommentTestId') ||
      previewModalSource.includes('<textarea'),
    false,
    'ReportPreviewModal left sidebar must not include editable comment controls or comment editor textarea'
  );
  assert.ok(
    previewModalSource.includes('togglePrintTest(t.testId)') &&
      previewModalSource.includes('toggleTestComment(t.testId)'),
    'ReportPreviewModal left sidebar must preserve added test checkboxes and comment checkboxes'
  );

  // 8. Report Settings coding defaults, table header font family, semi-bold patient name & two letterhead print buttons
  const {
    DEFAULT_DETAILED_PAGE_SETUP,
    DEFAULT_DETAILED_REPORT_SETTINGS,
  } = await import('./src/data/defaultErpSettings');
  const { DEFAULT_PAGE_SETUP } = await import('./src/data/seedData');
  const { applyPrintLetterheadMode } = await import('./src/utils/reportPrintHelper');
  const tableSpacingSource = fs.readFileSync(path.resolve('src/components/settings/report/TableSpacingSection.tsx'), 'utf8');

  // 8a. Patient Box Height = 25mm
  assert.equal(DEFAULT_DETAILED_PAGE_SETUP.patientBox?.heightMm, 25, 'Default patientBox.heightMm must be 25');
  assert.equal(DEFAULT_PAGE_SETUP.patientBoxHeight, 25, 'DEFAULT_PAGE_SETUP.patientBoxHeight must be 25');

  // 8b. Patient Box to Table Divider unticked by default
  assert.equal(DEFAULT_DETAILED_PAGE_SETUP.tableBorder.patientDivider?.enabled, false, 'patientDivider.enabled must be false by default');
  assert.equal(DEFAULT_DETAILED_PAGE_SETUP.tableBorder.patientDivider?.style, 'none', 'patientDivider.style must be none by default');

  // 8c. Investigation Table Header Settings: 4 labels + fontFamily selector
  assert.equal(DEFAULT_DETAILED_PAGE_SETUP.tableBorder.tableHeaderConfig?.labels?.parameter, 'Investigation');
  assert.equal(DEFAULT_DETAILED_PAGE_SETUP.tableBorder.tableHeaderConfig?.labels?.result, 'Observed Result');
  assert.equal(DEFAULT_DETAILED_PAGE_SETUP.tableBorder.tableHeaderConfig?.labels?.unit, 'Unit');
  assert.equal(DEFAULT_DETAILED_PAGE_SETUP.tableBorder.tableHeaderConfig?.labels?.referenceRange, 'Biological Ref. Range');
  assert.equal(DEFAULT_DETAILED_PAGE_SETUP.tableBorder.tableHeaderConfig?.fontFamily, 'Arial');
  assert.ok(
    tableSpacingSource.includes('Header Font Family') && tableSpacingSource.includes('tableHeaderConfig?.fontFamily'),
    'TableSpacingSection must include Header Font Family selector inside Investigation Table Header Settings'
  );
  assert.ok(
    singleStreams.includes('INVESTIGATION') &&
      singleStreams.includes('OBSERVED RESULT') &&
      singleStreams.includes('UNIT') &&
      singleStreams.includes('BIOLOGICAL REF. RANGE'),
    'Generated PDF table header must render updated default column labels'
  );

  // 8d. Report Typography Configurator: all Arial #000000 + Patient Name semi-bold
  assert.equal(DEFAULT_DETAILED_REPORT_SETTINGS.reportTitle.fontFamily, 'Arial');
  assert.equal(DEFAULT_DETAILED_REPORT_SETTINGS.reportTitle.textColor, '#000000');
  for (const [key, cfg] of Object.entries(DEFAULT_DETAILED_PAGE_SETUP.fonts)) {
    if (!cfg) continue;
    assert.equal(cfg.fontFamily, 'Arial', `Font ${key} must default to Arial`);
    assert.equal(cfg.color, '#000000', `Font ${key} color must default to #000000`);
  }
  assert.equal(DEFAULT_DETAILED_PAGE_SETUP.fonts.patientInfo.fontWeight, 'semibold', 'patientInfo fontWeight must default to semibold');
  assert.ok(
    reportSheetSource.includes('className="font-semibold uppercase tracking-wide"') &&
      reportSheetSource.includes('fontWeight: 600'),
    'ReportA4Sheet must render Patient Name in semi-bold (fontWeight: 600)'
  );

  // 8e. PrintDialog 2 workable print buttons: Print (no letterhead) & Print (With letterhead)
  assert.ok(
    printDialogSource.includes('Print (no letterhead)') &&
      printDialogSource.includes('Print (With letterhead)'),
    'PrintDialog must expose both "Print (no letterhead)" and "Print (With letterhead)" buttons'
  );
  const sampleWithLh = makeSampleSettings({
    useLetterhead: true,
    letterheadUrl: 'data:image/png;base64,iVBORw0KGgo=',
    detailedReportSettings: {
      ...JSON.parse(JSON.stringify(DEFAULT_DETAILED_REPORT_SETTINGS)),
      header: {
        ...JSON.parse(JSON.stringify(DEFAULT_DETAILED_REPORT_SETTINGS.header)),
        printLabHeader: true,
        useLetterhead: true,
        letterheadMode: 'digital',
        letterheadUrl: 'data:image/png;base64,iVBORw0KGgo=',
        useFooterLetterhead: true,
        letterheadFooterUrl: 'data:image/png;base64,iVBORw0KGgo=',
      },
    },
  });
  const noLh = applyPrintLetterheadMode(sampleWithLh, false, 'non-colour');
  assert.equal(noLh.detailedReportSettings?.header?.printLabHeader, false, 'Print (no letterhead) must disable printLabHeader');
  assert.equal(noLh.pageSetup?.showHeader, false, 'Print (no letterhead) must disable showHeader');
  assert.equal(noLh.detailedReportSettings?.header?.useLetterhead, false, 'Print (no letterhead) must disable digital letterhead');
  assert.equal(noLh.detailedReportSettings?.header?.letterheadMode, 'none', 'Print (no letterhead) must set letterheadMode to none');
  assert.equal(noLh.detailedReportSettings?.header?.letterheadUrl, '', 'Print (no letterhead) must clear letterheadUrl');
  assert.equal(noLh.detailedReportSettings?.header?.useFooterLetterhead, false, 'Print (no letterhead) must disable footer letterhead');

  const withLhDigital = applyPrintLetterheadMode(sampleWithLh, true, 'colour');
  assert.equal(withLhDigital.detailedReportSettings?.header?.useLetterhead, true, 'Print (With letterhead) must enable digital letterhead when uploaded');
  assert.equal(withLhDigital.detailedReportSettings?.header?.letterheadMode, 'digital');
  assert.equal(withLhDigital.detailedReportSettings?.header?.letterheadUrl, 'data:image/png;base64,iVBORw0KGgo=');

  const sampleNoDigitalLh = makeSampleSettings({
    useLetterhead: false,
    letterheadUrl: '',
  });
  const withLhText = applyPrintLetterheadMode(sampleNoDigitalLh, true, 'non-colour');
  assert.equal(withLhText.detailedReportSettings?.header?.printLabHeader, true, 'Print (With letterhead) must enable lab text header when no digital letterhead image exists');
  assert.equal(withLhText.pageSetup?.showHeader, true);

  // 8f. Existing saved settings auto-upgrade in Report Settings (v1 -> v2) while preserving lab profile & future user edits
  const {
    hydrateAndUpgradeLabSettings,
    CURRENT_REPORT_DEFAULTS_VERSION,
  } = await import('./src/data/defaultErpSettings');

  const legacySavedSettings: LabSettings = makeSampleSettings({
    labName: 'SHILU DIAGNOSTICS LAB',
    letterheadUrl: 'data:image/png;base64,LEGACY_LH_DATA_1234567890',
    pageSetup: {
      ...JSON.parse(JSON.stringify(DEFAULT_SETTINGS.pageSetup)),
      patientBoxHeight: 30,
      fontFamily: 'sans',
    },
    detailedPageSetup: {
      ...JSON.parse(JSON.stringify(DEFAULT_DETAILED_PAGE_SETUP)),
      patientBox: { heightMm: 30, widthPercent: 100, showQrCode: true, qrCodeSizeMm: 20 },
      tableBorder: {
        ...JSON.parse(JSON.stringify(DEFAULT_DETAILED_PAGE_SETUP.tableBorder)),
        patientDivider: { style: 'solid', thickness: '1px', color: '#CBD5E1', enabled: true, gapAbove: 4, gapBelow: 8 },
        tableHeaderConfig: {
          ...JSON.parse(JSON.stringify(DEFAULT_DETAILED_PAGE_SETUP.tableBorder.tableHeaderConfig)),
          fontFamily: undefined,
          labels: {
            parameter: 'Investigation / Parameter',
            result: 'Observed Result',
            unit: 'Unit',
            referenceRange: 'Biological Ref. Interval',
          },
        },
      },
      fonts: {
        ...JSON.parse(JSON.stringify(DEFAULT_DETAILED_PAGE_SETUP.fonts)),
        labName: { fontFamily: 'Segoe UI', fontSize: 18, bold: true, italic: false, underline: false, color: '#004D40' },
        patientInfo: { fontFamily: 'Roboto', fontSize: 11, bold: true, italic: false, underline: false, color: '#0F172A' },
        footer: { fontFamily: 'Inter', fontSize: 9, bold: false, italic: false, underline: false, color: '#64748B' },
      },
    },
  });
  delete legacySavedSettings.reportDefaultsVersion;

  const upgraded = hydrateAndUpgradeLabSettings(legacySavedSettings);
  assert.equal(upgraded.reportDefaultsVersion, CURRENT_REPORT_DEFAULTS_VERSION, 'Upgraded settings must be stamped with CURRENT_REPORT_DEFAULTS_VERSION');
  assert.equal(upgraded.labName, 'SHILU DIAGNOSTICS LAB', 'Migration must preserve user lab name');
  assert.equal(upgraded.letterheadUrl, 'data:image/png;base64,LEGACY_LH_DATA_1234567890', 'Migration must preserve uploaded letterhead');
  assert.equal(upgraded.pageSetup.patientBoxHeight, 25, 'Legacy 30mm patientBoxHeight must upgrade to 25mm');
  assert.equal(upgraded.detailedPageSetup?.patientBox?.heightMm, 25, 'Legacy detailedPageSetup.patientBox.heightMm must upgrade to 25mm');
  assert.equal(upgraded.detailedPageSetup?.tableBorder?.patientDivider?.enabled, false, 'Legacy ticked patientDivider must be unticked');
  assert.equal(upgraded.detailedPageSetup?.tableBorder?.patientDivider?.style, 'none', 'Legacy patientDivider style must be none');
  assert.equal(upgraded.detailedPageSetup?.tableBorder?.tableHeaderConfig?.labels?.parameter, 'Investigation');
  assert.equal(upgraded.detailedPageSetup?.tableBorder?.tableHeaderConfig?.labels?.result, 'Observed Result');
  assert.equal(upgraded.detailedPageSetup?.tableBorder?.tableHeaderConfig?.labels?.unit, 'Unit');
  assert.equal(upgraded.detailedPageSetup?.tableBorder?.tableHeaderConfig?.labels?.referenceRange, 'Biological Ref. Range');
  assert.equal(upgraded.detailedPageSetup?.tableBorder?.tableHeaderConfig?.fontFamily, 'Arial');
  for (const [key, cfg] of Object.entries(upgraded.detailedPageSetup!.fonts)) {
    if (!cfg) continue;
    assert.equal(cfg.fontFamily, 'Arial', `Upgraded font ${key} must be Arial`);
    assert.equal(cfg.color, '#000000', `Upgraded font ${key} color must be #000000`);
  }
  assert.equal(upgraded.detailedPageSetup?.fonts?.patientInfo?.fontWeight, 'semibold', 'Upgraded patientInfo must be semibold');
  assert.equal(upgraded.detailedPageSetup?.fonts?.patientInfo?.bold, false, 'Upgraded patientInfo bold flag must be false');

  // Verify future manual edits after v2 migration are NEVER overwritten
  const userCustomizedV2: LabSettings = JSON.parse(JSON.stringify(upgraded));
  userCustomizedV2.pageSetup.patientBoxHeight = 32;
  userCustomizedV2.detailedPageSetup!.patientBox!.heightMm = 32;
  userCustomizedV2.detailedPageSetup!.tableBorder.patientDivider = { style: 'solid', thickness: '1px', color: '#000000', enabled: true };
  userCustomizedV2.detailedPageSetup!.tableBorder.tableHeaderConfig!.fontFamily = 'Calibri';
  userCustomizedV2.detailedPageSetup!.fonts.labName.color = '#1E3A8A';

  const rehydratedV2 = hydrateAndUpgradeLabSettings(userCustomizedV2);
  assert.equal(rehydratedV2.pageSetup.patientBoxHeight, 32, 'Future manual patientBoxHeight edit must be preserved');
  assert.equal(rehydratedV2.detailedPageSetup?.tableBorder?.patientDivider?.enabled, true, 'Future manual patientDivider enable must be preserved');
  assert.equal(rehydratedV2.detailedPageSetup?.tableBorder?.tableHeaderConfig?.fontFamily, 'Calibri', 'Future manual header fontFamily edit must be preserved');
  assert.equal(rehydratedV2.detailedPageSetup?.fonts?.labName?.color, '#1E3A8A', 'Future manual font color edit must be preserved');

  // 8g. Regression test for Firestore cloud-restore spread bug (prev already stamped v3 + incoming cloud settings missing version OR falsely stamped v2)
  assert.ok(CURRENT_REPORT_DEFAULTS_VERSION >= 3, 'CURRENT_REPORT_DEFAULTS_VERSION must be >= 3 to heal any v2-stamped legacy accounts');
  const prevStateAlreadyUpgraded = hydrateAndUpgradeLabSettings(makeSampleSettings());
  const falselyStampedV2Legacy: LabSettings = {
    ...JSON.parse(JSON.stringify(legacySavedSettings)),
    reportDefaultsVersion: 2,
  };
  const mergedFromFirestoreNoVersion = hydrateAndUpgradeLabSettings({
    ...prevStateAlreadyUpgraded,
    ...legacySavedSettings,
    reportDefaultsVersion: legacySavedSettings.reportDefaultsVersion,
  });
  assert.equal(mergedFromFirestoreNoVersion.reportDefaultsVersion, CURRENT_REPORT_DEFAULTS_VERSION);
  assert.equal(mergedFromFirestoreNoVersion.pageSetup.patientBoxHeight, 25, 'Firestore v1 settings restored over v3 prev state must still upgrade to 25mm');
  assert.equal(mergedFromFirestoreNoVersion.detailedPageSetup?.tableBorder?.patientDivider?.enabled, false, 'Firestore v1 patientDivider must still be unticked');
  assert.equal(mergedFromFirestoreNoVersion.detailedPageSetup?.fonts?.patientInfo?.fontWeight, 'semibold', 'Firestore v1 patientInfo must still become semibold');

  const healedFromV2 = hydrateAndUpgradeLabSettings(falselyStampedV2Legacy);
  assert.equal(healedFromV2.reportDefaultsVersion, CURRENT_REPORT_DEFAULTS_VERSION);
  assert.equal(healedFromV2.pageSetup.patientBoxHeight, 25, 'Account falsely stamped v2 with 30mm height must heal to 25mm on v3');
  assert.equal(healedFromV2.detailedPageSetup?.tableBorder?.patientDivider?.enabled, false, 'Account falsely stamped v2 must untick patientDivider on v3');
  assert.equal(healedFromV2.detailedPageSetup?.tableBorder?.tableHeaderConfig?.labels?.parameter, 'Investigation');
  assert.equal(healedFromV2.detailedPageSetup?.tableBorder?.tableHeaderConfig?.labels?.referenceRange, 'Biological Ref. Range');
  assert.equal(healedFromV2.detailedPageSetup?.fonts?.labName?.color, '#000000');

  const labContextSource = fs.readFileSync(path.resolve('src/context/LabContext.tsx'), 'utf8');
  assert.ok(
    labContextSource.includes('reportDefaultsVersion: (payload.settings as Partial<LabSettings>).reportDefaultsVersion'),
    'LabContext applyCloudRestorePayload must explicitly pass incoming reportDefaultsVersion rather than inheriting prev'
  );

  console.log('ALL REPORT SETTINGS, MIGRATION, CLOUD RESTORE, TYPOGRAPHY, HEADER FONT, PRINT BUTTONS & TEXT-PDF REGRESSION CHECKS PASSED!');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
