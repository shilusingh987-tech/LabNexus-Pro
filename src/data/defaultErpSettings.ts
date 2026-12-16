/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { 
  DetailedReportSettings, 
  DetailedPageSetupSettings,
  LabSettings
} from '../types';

export const DEFAULT_DETAILED_REPORT_SETTINGS: DetailedReportSettings = {
  header: {
    printLabHeader: false, // Default unchecked as requested: user can enable header or upload letterhead
    showLabName: true,
    showTagline: true,
    showAddress: true,
    showPhone: true,
    showEmail: true,
    showWebsite: true,
    showRegNumber: true,
    showAccreditation: true,
    showHeaderLine: true,
    headerLineStyle: 'Solid',
    headerLineThickness: 2,
    headerLineColor: '#000000',
    logoUrl: '',
    logoPosition: 'Left',
    logoWidth: 120,
    logoHeight: 60,
    useLetterhead: false,
    letterheadUrl: '',
    letterheadFileName: '',
    letterheadFileType: 'image',
    letterheadHeight: 35,
  },
  patientFields: [
    { id: 'patientName', label: 'Patient Name', show: true, order: 1 },
    { id: 'patientId', label: 'Patient ID / UHID', show: true, order: 2 },
    { id: 'age', label: 'Age', show: true, order: 3 },
    { id: 'gender', label: 'Gender', show: true, order: 4 },
    { id: 'mobile', label: 'Mobile', show: true, order: 5 },
    { id: 'address', label: 'Address', show: false, order: 6 },
    { id: 'regDate', label: 'Registration Date', show: true, order: 7 },
    { id: 'sampleDate', label: 'Sample Collection Date', show: true, order: 8 },
    { id: 'sampleTime', label: 'Sample Collection Time', show: true, order: 9 },
    { id: 'reportDate', label: 'Report Date', show: true, order: 10 },
    { id: 'reportTime', label: 'Report Time', show: true, order: 11 },
    { id: 'refDoctor', label: 'Ref. Doctor', show: true, order: 12 },
    { id: 'centre', label: 'Centre / Branch', show: true, order: 13 },
    { id: 'patientType', label: 'Patient Type', show: false, order: 14 },
  ],
  testColumns: [
    { id: 'parameter', label: 'Investigation', show: true, width: 38, align: 'left', order: 1 },
    { id: 'result', label: 'Observed Result', show: true, width: 22, align: 'center', order: 2 },
    { id: 'unit', label: 'Unit', show: true, width: 14, align: 'left', order: 3 },
    { id: 'referenceRange', label: 'Biological Ref. Range', show: true, width: 26, align: 'center', order: 4 },
    { id: 'method', label: 'Method / Technique', show: false, width: 18, align: 'left', order: 5 },
    { id: 'sampleType', label: 'Sample Type', show: false, width: 15, align: 'left', order: 6 },
    { id: 'specimen', label: 'Specimen', show: false, width: 15, align: 'left', order: 7 },
  ],
  referenceRange: {
    showReferenceRange: true,
    useGenderSpecificRange: true,
    useAgeSpecificRange: true,
    showUnit: true,
    showMethod: false,
    rangeDisplayType: 'Age-wise Range',
    rangeFontSize: 10,
    rangeAlignment: 'center',
  },
  abnormalCritical: {
    highResultFlag: 'Arrow',
    lowResultFlag: 'Arrow',
    enableCriticalDetection: true,
    criticalDisplay: 'CRITICAL',
    highTextColor: '#B91C1C',
    highTextStyle: 'Normal',
    highFontWeight: 'Bold',
    highBgColor: '#FEF2F2',
    lowTextColor: '#C2410C',
    lowTextStyle: 'Normal',
    lowFontWeight: 'Bold',
    lowBgColor: '#FFF7ED',
    criticalTextColor: '#DC2626',
    criticalTextStyle: 'Normal',
    criticalFontWeight: 'Bold',
    criticalBgColor: '#FEE2E2',
  },
  signatures: [],
  footer: {
    showFooter: true,
    showPageNumber: true,
    showPrintDateTime: true,
    showComputerGeneratedText: true,
    showContactDetails: true,
    showDisclaimer: true,
    disclaimerText: 'This is a computer-generated laboratory report. Results relate strictly to the sample submitted. For clinical correlation only.',
    pageNumberFormat: 'Page 1 of 3',
    pageNumberPosition: 'Right',
  },
  watermark: {
    enabled: false,
    type: 'Text',
    text: 'CONFIDENTIAL',
    opacity: 6,
    fontSize: 54,
    rotation: -30,
    position: 'Center',
    color: '#004D40',
  },
  reportTitle: {
    reportTitle: 'PATHOLOGY REPORT',
    subtitle: 'Laboratory Investigation Report',
    fontFamily: 'Arial',
    fontSize: 16,
    bold: true,
    italic: false,
    alignment: 'Center',
    textColor: '#000000',
  },
};

export const DEFAULT_DETAILED_PAGE_SETUP: DetailedPageSetupSettings = {
  paper: {
    paperSize: 'A4',
    orientation: 'Portrait',
    customWidth: 210,
    customHeight: 297,
    unit: 'mm',
  },
  margins: {
    top: 30,
    bottom: 30,
    left: 10,
    right: 10,
    unit: 'mm',
  },
  headerFooter: {
    headerHeight: 35,
    footerHeight: 20,
    headerSpacing: 10,
    footerSpacing: 8,
    repeatHeader: true,
    repeatFooter: true,
    useLetterhead: false,
    letterheadUrl: '',
    letterheadFileName: '',
    letterheadFileType: 'image',
  },
  patientBox: {
    heightMm: 25,
    widthPercent: 100,
    showQrCode: true,
    qrCodeSizeMm: 20,
  },
  pageBreak: {
    autoPageBreak: true,
    repeatPatientHeader: true,
    repeatTableHeader: true,
    keepTestTogether: true,
    keepProfileTogether: true,
    preventParameterRowSplitting: true,
    pageBreakRule: 'New Test',
  },
  tableBorder: {
    borderStyle: 'No Border',
    borderThickness: '0.5px',
    showHeaderBorder: true,
    showRowBorder: false,
    showCategorySeparator: true,
    borderColor: '#000000',
    tableHeaderConfig: {
      bgColor: '#FFFFFF',
      textColor: '#000000',
      fontFamily: 'Arial',
      fontSize: 11,
      fontWeight: 'bold',
      textTransform: 'uppercase',
      showTopBorder: true,
      topBorderStyle: 'solid',
      topBorderThickness: '1px',
      topBorderColor: '#000000',
      showBottomBorder: true,
      bottomBorderStyle: 'solid',
      bottomBorderThickness: '1.5px',
      bottomBorderColor: '#000000',
      paddingY: 3,
      showColumnLines: false,
      columnLineStyle: 'none',
      columnLineColor: '#E2E8F0',
      labels: {
        parameter: 'Investigation',
        result: 'Observed Result',
        unit: 'Unit',
        referenceRange: 'Biological Ref. Range',
      },
    },
    fullPage: { style: 'none', thickness: '1px', color: '#004D40' },
    patientBox: { style: 'solid', thickness: '2px', color: '#000000' },
    testCategory: { style: 'none', thickness: '0.5px', color: '#000000', enabled: false, gapAbove: 4, gapBelow: 4 },
    parameterWise: { style: 'none', thickness: '0.5px', color: '#CBD5E1', enabled: false, gapAbove: 2, gapBelow: 2 },
    tableHeader: { style: 'solid', thickness: '1.5px', color: '#000000', enabled: true, gapAbove: 2, gapBelow: 4 },
    headerDivider: { style: 'solid', thickness: '1.5px', color: '#000000', enabled: true, gapAbove: 2, gapBelow: 8 },
    patientDivider: { style: 'none', thickness: '1px', color: '#CBD5E1', enabled: false, gapAbove: 4, gapBelow: 8 },
    sectionDivider: { style: 'solid', thickness: '1px', color: '#000000', enabled: true, gapAbove: 6, gapBelow: 6 },
    footerDivider: { style: 'solid', thickness: '1.5px', color: '#000000', enabled: true, gapAbove: 8, gapBelow: 4 },
    endOfReportLine: { style: 'solid', thickness: '1px', color: '#94A3B8', enabled: true, gapAbove: 6, gapBelow: 6 },
  },
  fonts: {
    labName: { fontFamily: 'Arial', fontSize: 18, bold: true, italic: false, underline: false, color: '#000000' },
    reportTitle: { fontFamily: 'Arial', fontSize: 14, bold: true, italic: false, underline: false, color: '#000000' },
    patientInfo: { fontFamily: 'Arial', fontSize: 11, bold: false, fontWeight: 'semibold', italic: false, underline: false, color: '#000000' },
    testCategory: { fontFamily: 'Arial', fontSize: 11, bold: true, italic: false, underline: true, color: '#000000' },
    testHeading: { fontFamily: 'Arial', fontSize: 12, bold: true, italic: false, underline: true, color: '#000000' },
    testName: { fontFamily: 'Arial', fontSize: 12, bold: true, italic: false, underline: true, color: '#000000' },
    parameter: { fontFamily: 'Arial', fontSize: 11, bold: false, italic: false, underline: false, color: '#000000' },
    result: { fontFamily: 'Arial', fontSize: 11, bold: true, italic: false, underline: false, color: '#000000' },
    unit: { fontFamily: 'Arial', fontSize: 11, bold: false, italic: false, underline: false, color: '#000000' },
    referenceRange: { fontFamily: 'Arial', fontSize: 11, bold: false, italic: false, underline: false, color: '#000000' },
    comments: { fontFamily: 'Arial', fontSize: 10, bold: false, italic: true, underline: false, color: '#000000' },
    footer: { fontFamily: 'Arial', fontSize: 9, bold: false, italic: false, underline: false, color: '#000000' },
  },
  colors: {
    primary: '#00695C',
    headerText: '#004D40',
    normalResult: '#0F172A',
    highResult: '#B91C1C',
    lowResult: '#C2410C',
    criticalResult: '#DC2626',
    border: '#E2E8F0',
    background: '#FFFFFF',
  },
  pageNumber: {
    enabled: true,
    format: 'Page 1 of 3',
    position: 'Right',
    fontSize: 9,
  },
  print: {
    defaultPrinter: 'System Default Printer',
    copies: 1,
    collate: true,
    printRange: 'All Pages',
    pageRange: '',
  },
  pdf: {
    enablePdfExport: true,
    defaultFolder: 'C:\\LabNexusPro\\Reports',
    filenamePattern: '{PatientID}_{PatientName}_{ReportDate}_{TestName}',
    includePatientId: true,
    includePatientName: true,
    includeReportDate: true,
    includeTestName: true,
  },
};

export const CURRENT_REPORT_DEFAULTS_VERSION = 3;

const LEGACY_TEST_COLUMN_LABELS: Record<string, string> = {
  parameter: 'Investigation',
  result: 'Observed Result',
  unit: 'Unit',
  referenceRange: 'Biological Ref. Range',
};

/**
 * Initializes detailed ERP settings from existing LabSettings if not present.
 * When loading settings saved prior to CURRENT_REPORT_DEFAULTS_VERSION (2),
 * applies the updated report typography & column label defaults once while preserving
 * all lab profile, letterhead, signature, footer, and watermark data.
 */
export function getHydratedReportSettings(settings: LabSettings): DetailedReportSettings {
  const existingLetterheadUrl = settings.detailedReportSettings?.header?.letterheadUrl || settings.detailedPageSetup?.headerFooter?.letterheadUrl || '';
  const existingUseLetterhead = settings.detailedReportSettings?.header?.useLetterhead ?? settings.detailedPageSetup?.headerFooter?.useLetterhead ?? false;
  const existingLetterheadHeight = settings.detailedReportSettings?.header?.letterheadHeight ?? settings.detailedPageSetup?.headerFooter?.headerHeight ?? 35;
  const needsV2PresetUpgrade = Number(settings?.reportDefaultsVersion || 0) < CURRENT_REPORT_DEFAULTS_VERSION;

  const upgradeTestColumns = (cols: DetailedReportSettings['testColumns']) => {
    const baseCols = Array.isArray(cols) && cols.length > 0 ? cols : DEFAULT_DETAILED_REPORT_SETTINGS.testColumns;
    if (!needsV2PresetUpgrade) return baseCols;
    return baseCols.map((col) =>
      LEGACY_TEST_COLUMN_LABELS[col.id]
        ? { ...col, label: LEGACY_TEST_COLUMN_LABELS[col.id] }
        : col
    );
  };

  if (settings.detailedReportSettings) {
    return {
      ...DEFAULT_DETAILED_REPORT_SETTINGS,
      ...settings.detailedReportSettings,
      testColumns: upgradeTestColumns(settings.detailedReportSettings.testColumns),
      reportTitle: needsV2PresetUpgrade
        ? {
            ...DEFAULT_DETAILED_REPORT_SETTINGS.reportTitle,
            ...(settings.detailedReportSettings.reportTitle || {}),
            fontFamily: 'Arial',
            textColor: '#000000',
          }
        : {
            ...DEFAULT_DETAILED_REPORT_SETTINGS.reportTitle,
            ...(settings.detailedReportSettings.reportTitle || {}),
          },
      header: {
        ...DEFAULT_DETAILED_REPORT_SETTINGS.header,
        ...settings.detailedReportSettings.header,
        printLabHeader: settings.detailedReportSettings.header?.printLabHeader !== undefined 
          ? settings.detailedReportSettings.header.printLabHeader 
          : false,
        useLetterhead: Boolean(existingUseLetterhead),
        letterheadUrl: existingLetterheadUrl,
        letterheadHeight: existingLetterheadHeight,
        logoPosition: (settings.logoPosition as any) || settings.detailedReportSettings.header?.logoPosition || 'Left',
      },
    };
  }

  // Create from legacy fields
  return {
    ...DEFAULT_DETAILED_REPORT_SETTINGS,
    header: {
      ...DEFAULT_DETAILED_REPORT_SETTINGS.header,
      printLabHeader: settings.pageSetup?.showHeader ?? false,
      showLabName: true,
      showTagline: true,
      showAddress: true,
      showPhone: true,
      showEmail: true,
      showWebsite: !!settings.website,
      showRegNumber: true,
      showAccreditation: true,
      showHeaderLine: true,
      useLetterhead: Boolean(existingUseLetterhead),
      letterheadUrl: existingLetterheadUrl,
      letterheadHeight: existingLetterheadHeight,
      logoPosition: (settings.logoPosition as any) || 'Left',
      logoWidth: settings.logoWidth || 120,
      logoHeight: settings.logoHeight || 60,
    },
    signatures: (settings.signatures && settings.signatures.length > 0)
      ? settings.signatures.map((s) => ({
          id: s.id,
          doctorName: s.name,
          qualification: s.qualification,
          designation: s.designation,
          regNumber: 'REG-PATH',
          signatureImage: '',
          position: s.position,
          showDoctorName: s.show,
          showQualification: s.show,
          showRegNumber: s.show,
          showSignatureImage: s.show,
        }))
      : DEFAULT_DETAILED_REPORT_SETTINGS.signatures,
  };
}

export function getHydratedPageSetup(settings: LabSettings): DetailedPageSetupSettings {
  const needsV2PresetUpgrade = Number(settings?.reportDefaultsVersion || 0) < CURRENT_REPORT_DEFAULTS_VERSION;

  const upgradeFonts = (
    fonts: DetailedPageSetupSettings['fonts']
  ): DetailedPageSetupSettings['fonts'] => {
    const mergedFonts: DetailedPageSetupSettings['fonts'] = {
      ...DEFAULT_DETAILED_PAGE_SETUP.fonts,
      ...fonts,
      testCategory: fonts?.testCategory || DEFAULT_DETAILED_PAGE_SETUP.fonts.testCategory,
      testHeading: fonts?.testHeading || DEFAULT_DETAILED_PAGE_SETUP.fonts.testHeading,
      comments: fonts?.comments || DEFAULT_DETAILED_PAGE_SETUP.fonts.comments,
    };
    if (!needsV2PresetUpgrade) return mergedFonts;

    const upgraded: any = {};
    for (const [key, item] of Object.entries(mergedFonts)) {
      if (!item) continue;
      upgraded[key] = {
        ...item,
        fontFamily: 'Arial',
        color: '#000000',
      };
    }
    upgraded.patientInfo = {
      ...upgraded.patientInfo,
      fontFamily: 'Arial',
      color: '#000000',
      bold: false,
      fontWeight: 'semibold',
    };
    return upgraded as DetailedPageSetupSettings['fonts'];
  };

  if (settings.detailedPageSetup) {
    const existing = settings.detailedPageSetup;
    const baseHeaderConfig = {
      ...DEFAULT_DETAILED_PAGE_SETUP.tableBorder.tableHeaderConfig!,
      ...(existing.tableBorder?.tableHeaderConfig || existing.tableHeaderConfig || {}),
      labels: {
        ...DEFAULT_DETAILED_PAGE_SETUP.tableBorder.tableHeaderConfig!.labels,
        ...(existing.tableBorder?.tableHeaderConfig?.labels || existing.tableHeaderConfig?.labels || {}),
      },
    };
    const finalHeaderConfig = needsV2PresetUpgrade
      ? {
          ...baseHeaderConfig,
          fontFamily: 'Arial',
          textColor: '#000000',
          labels: {
            parameter: 'Investigation',
            result: 'Observed Result',
            unit: 'Unit',
            referenceRange: 'Biological Ref. Range',
          },
        }
      : baseHeaderConfig;

    const basePatientDivider =
      existing.tableBorder?.patientDivider || DEFAULT_DETAILED_PAGE_SETUP.tableBorder.patientDivider;
    const finalPatientDivider = needsV2PresetUpgrade
      ? {
          ...basePatientDivider,
          enabled: false,
          style: 'none' as const,
        }
      : basePatientDivider;

    return {
      ...DEFAULT_DETAILED_PAGE_SETUP,
      ...existing,
      paper: {
        ...DEFAULT_DETAILED_PAGE_SETUP.paper,
        ...existing.paper,
        paperSize: (settings.pageSetup?.paperSize as any) || existing.paper?.paperSize || 'A4',
        orientation: (settings.pageSetup?.orientation as any) || existing.paper?.orientation || 'Portrait',
      },
      margins: {
        ...DEFAULT_DETAILED_PAGE_SETUP.margins,
        ...existing.margins,
        top: settings.pageSetup?.marginTop ?? existing.margins?.top ?? 30,
        bottom: settings.pageSetup?.marginBottom ?? existing.margins?.bottom ?? 30,
        left: settings.pageSetup?.marginLeft ?? existing.margins?.left ?? 10,
        right: settings.pageSetup?.marginRight ?? existing.margins?.right ?? 10,
      },
      headerFooter: {
        ...DEFAULT_DETAILED_PAGE_SETUP.headerFooter,
        ...existing.headerFooter,
      },
      patientBox: {
        ...DEFAULT_DETAILED_PAGE_SETUP.patientBox!,
        ...existing.patientBox,
        heightMm: needsV2PresetUpgrade
          ? 25
          : (existing.patientBox?.heightMm ?? settings.pageSetup?.patientBoxHeight ?? 25),
        showQrCode: existing.patientBox?.showQrCode ?? settings.pageSetup?.showQrCode ?? true,
        qrCodeSizeMm: existing.patientBox?.qrCodeSizeMm ?? settings.pageSetup?.qrCodeSizeMm ?? 20,
      },
      pageBreak: {
        ...DEFAULT_DETAILED_PAGE_SETUP.pageBreak,
        ...existing.pageBreak,
      },
      tableBorder: {
        ...DEFAULT_DETAILED_PAGE_SETUP.tableBorder,
        ...existing.tableBorder,
        tableHeaderConfig: finalHeaderConfig,
        patientDivider: finalPatientDivider,
        fullPage: existing.tableBorder?.fullPage || DEFAULT_DETAILED_PAGE_SETUP.tableBorder.fullPage,
        patientBox: existing.tableBorder?.patientBox || DEFAULT_DETAILED_PAGE_SETUP.tableBorder.patientBox,
        testCategory: existing.tableBorder?.testCategory || DEFAULT_DETAILED_PAGE_SETUP.tableBorder.testCategory,
        parameterWise: existing.tableBorder?.parameterWise || DEFAULT_DETAILED_PAGE_SETUP.tableBorder.parameterWise,
      },
      tableHeaderConfig: finalHeaderConfig,
      fonts: upgradeFonts(existing.fonts),
      colors: {
        ...DEFAULT_DETAILED_PAGE_SETUP.colors,
        ...existing.colors,
      },
      pageNumber: {
        ...DEFAULT_DETAILED_PAGE_SETUP.pageNumber,
        ...existing.pageNumber,
      },
      print: {
        ...DEFAULT_DETAILED_PAGE_SETUP.print,
        ...existing.print,
      },
      pdf: {
        ...DEFAULT_DETAILED_PAGE_SETUP.pdf,
        ...existing.pdf,
      },
    };
  }

  return {
    ...DEFAULT_DETAILED_PAGE_SETUP,
    paper: {
      ...DEFAULT_DETAILED_PAGE_SETUP.paper,
      paperSize: (settings.pageSetup?.paperSize as any) || 'A4',
      orientation: (settings.pageSetup?.orientation as any) || 'Portrait',
    },
    margins: {
      top: settings.pageSetup?.marginTop ?? 30,
      bottom: settings.pageSetup?.marginBottom ?? 30,
      left: settings.pageSetup?.marginLeft ?? 10,
      right: settings.pageSetup?.marginRight ?? 10,
      unit: 'mm',
    },
    headerFooter: {
      ...DEFAULT_DETAILED_PAGE_SETUP.headerFooter,
      headerHeight: settings.pageSetup?.headerHeight || 35,
      footerHeight: settings.pageSetup?.footerHeight || 20,
      headerSpacing: settings.pageSetup?.headerToInfoGap || 10,
      footerSpacing: 8,
      repeatHeader: true,
      repeatFooter: true,
    },
    patientBox: {
      heightMm: needsV2PresetUpgrade ? 25 : (settings.pageSetup?.patientBoxHeight || 25),
      widthPercent: settings.pageSetup?.patientBoxWidth || 100,
      showQrCode: settings.pageSetup?.showQrCode ?? true,
      qrCodeSizeMm: settings.pageSetup?.qrCodeSizeMm ?? 20,
    },
  };
}

/**
 * Full hydration + one-time v2 report settings preset migration.
 * Ensures existing accounts automatically receive the updated report settings
 * (25mm patient box height, unticked patientDivider, updated 4 table header labels + Arial fontFamily,
 * all typography Arial #000000 with semi-bold patient name) while stamping
 * `reportDefaultsVersion: 2` so all future manual user edits in Report Settings are preserved.
 */
export function hydrateAndUpgradeLabSettings(settings: LabSettings): LabSettings {
  const needsV2PresetUpgrade = Number(settings?.reportDefaultsVersion || 0) < CURRENT_REPORT_DEFAULTS_VERSION;
  const detailedPageSetup = getHydratedPageSetup(settings);
  const detailedReportSettings = getHydratedReportSettings(settings);

  const nextPageSetup = {
    ...(settings.pageSetup || ({} as LabSettings['pageSetup'])),
    patientBoxHeight: needsV2PresetUpgrade
      ? 25
      : (settings.pageSetup?.patientBoxHeight ?? detailedPageSetup.patientBox?.heightMm ?? 25),
    fontFamily: needsV2PresetUpgrade
      ? ('arial' as const)
      : (settings.pageSetup?.fontFamily || 'arial'),
  };

  return {
    ...settings,
    pageSetup: nextPageSetup,
    detailedPageSetup,
    detailedReportSettings,
    reportDefaultsVersion: CURRENT_REPORT_DEFAULTS_VERSION,
  };
}
