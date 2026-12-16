import React, { useRef, useState, useEffect, useMemo } from 'react';
import { useLab } from '../../context/LabContext';
import { 
  X, 
  Printer, 
  Share2, 
  MessageSquare, 
  Edit3, 
  Download, 
  CheckCircle2, 
  ShieldCheck, 
  Activity,
  ArrowUp,
  ArrowDown,
  Layers,
  FileText,
  Loader2,
  FileDown,
  Plus
} from 'lucide-react';
import { PathologyReport } from '../../types';
import { paginateReportTests, ReportPageData } from '../../utils/reportPaginator';
import { downloadReportAsPdf, shareReportOnWhatsApp, syncAllCanonicalPdfs } from '../../utils/pdfGenerator';
import { applyPrintLetterheadMode, printReportPreviewSheets } from '../../utils/reportPrintHelper';
import { ReportA4Sheet } from './ReportA4Sheet';
import { PrintDialog, PrintExecuteOptions } from '../common/PrintDialog';

export const ReportPreviewModal: React.FC = () => {
  const { 
    activeReportForPreview, 
    setActiveReportForPreview, 
    setActiveReportForEditing,
    setActiveTab, 
    settings,
    currentUser,
    saveReport,
    t 
  } = useLab();

  const printAreaRef = useRef<HTMLDivElement>(null);
  const [selectedPageView, setSelectedPageView] = useState<'all' | number>('all');
  const [isGeneratingPdf, setIsGeneratingPdf] = useState(false);
  const [pdfStatusNotice, setPdfStatusNotice] = useState<string | null>(null);
  const [zoomPercent, setZoomPercent] = useState<number>(100);
  const [selectedPrintTestIds, setSelectedPrintTestIds] = useState<string[]>([]);
  const [testCommentVisibility, setTestCommentVisibility] = useState<Record<string, boolean>>({});
  
  // Print options dialog state
  const [isPrintDialogOpen, setIsPrintDialogOpen] = useState<boolean>(false);
  const [printOverrideSettings, setPrintOverrideSettings] = useState<any>(null);

  // Automatically initialize all tests as selected for printing and comments visibility
  useEffect(() => {
    if (activeReportForPreview?.tests) {
      setSelectedPrintTestIds(activeReportForPreview.tests.map((t) => t.testId));
      const commentsMap: Record<string, boolean> = {};
      activeReportForPreview.tests.forEach((t) => {
        commentsMap[t.testId] = t.showComments !== false;
      });
      setTestCommentVisibility((prev) => ({
        ...prev,
        ...commentsMap,
      }));
    }
  }, [
    activeReportForPreview?.id, 
    activeReportForPreview?.reportNo,
    JSON.stringify(activeReportForPreview?.tests?.map(t => ({ id: t.testId, c: t.comments, sc: t.showComments })))
  ]);

  // Dynamic printable report containing ONLY the user-checked tests and comment preferences
  const report = useMemo(() => {
    if (!activeReportForPreview) return null;
    const filteredTests = (activeReportForPreview.tests || [])
      .filter((t) => selectedPrintTestIds.includes(t.testId))
      .map((t) => {
        const commentText = t.comments?.trim() || `Clinical correlation is recommended for ${t.testName}. Results to be evaluated in clinical context.`;
        const isVisible = testCommentVisibility[t.testId] !== undefined
          ? testCommentVisibility[t.testId]
          : (t.showComments !== false);
        return {
          ...t,
          comments: commentText,
          showComments: isVisible,
        };
      });
    return {
      ...activeReportForPreview,
      tests: filteredTests.length > 0 ? filteredTests : activeReportForPreview.tests,
    };
  }, [activeReportForPreview, selectedPrintTestIds, testCommentVisibility]);

  // When user previews the report, automatically generate & cache the 100% vector text PDF(s) on the server
  // so that direct report download links and QR scans serve the authentic text-form PDF.
  useEffect(() => {
    if (!report?.reportNo || !settings) return;

    const timer = setTimeout(async () => {
      try {
        await syncAllCanonicalPdfs(report, settings, undefined, currentUser?.id);
      } catch (err) {
        console.warn('Auto-caching preview PDF:', err);
      }
    }, 650);

    return () => clearTimeout(timer);
  }, [report, settings, currentUser?.id]);

  const togglePrintTest = (testId: string) => {
    setSelectedPrintTestIds((prev) => {
      if (prev.includes(testId)) {
        if (prev.length === 1) return prev; // Keep at least one test selected
        return prev.filter((id) => id !== testId);
      } else {
        return [...prev, testId];
      }
    });
  };

  const toggleTestComment = (testId: string) => {
    setTestCommentVisibility((prev) => ({
      ...prev,
      [testId]: !prev[testId],
    }));
  };

  const selectAllPrintTests = () => {
    if (activeReportForPreview?.tests) {
      setSelectedPrintTestIds(activeReportForPreview.tests.map((t) => t.testId));
    }
  };

  const toggleAllComments = () => {
    if (!activeReportForPreview?.tests) return;
    const allActive = activeReportForPreview.tests.every(
      (t) => testCommentVisibility[t.testId]
    );
    const updatedMap: Record<string, boolean> = {};
    activeReportForPreview.tests.forEach((t) => {
      updatedMap[t.testId] = !allActive;
    });
    setTestCommentVisibility(updatedMap);
  };

  const handlePrint = () => {
    if (!activeReportForPreview || !report) return;
    setIsPrintDialogOpen(true);
  };

  const handleExecutePrint = (options: PrintExecuteOptions) => {
    setIsPrintDialogOpen(false);
    if (!activeReportForPreview || !report) return;

    if (activeReportForPreview.status !== 'Printed' && activeReportForPreview.status !== 'Verified') {
      const updated: PathologyReport = { ...activeReportForPreview, status: 'Printed' };
      saveReport(updated);
      setActiveReportForPreview(updated);
    }

    const previousPageView = selectedPageView;
    if (options.pageSelection === 'first') {
      setSelectedPageView(1);
    } else if (selectedPageView !== 'all') {
      setSelectedPageView('all');
    }

    const includeLetterhead = options.includeLetterhead ?? !options.usePreprintedStationery;
    const cloned = applyPrintLetterheadMode(settings, includeLetterhead, options.colorMode);
    setPrintOverrideSettings(cloned);

    let cleanedUp = false;
    const cleanupAfterPrint = () => {
      if (cleanedUp) return;
      cleanedUp = true;
      window.removeEventListener('afterprint', cleanupAfterPrint);
      setPrintOverrideSettings(null);
      if (options.pageSelection === 'first' && previousPageView !== 1) {
        setSelectedPageView(previousPageView);
      }
    };

    window.addEventListener('afterprint', cleanupAfterPrint, { once: true });

    // Wait for PrintDialog unmount and updated preview sheets paint before invoking isolated print
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        setTimeout(async () => {
          const sheetElements = Array.from(
            printAreaRef.current?.querySelectorAll<HTMLElement>('.report-a4-page') || []
          );
          const isA5 =
            (cloned?.detailedPageSetup?.paper?.paperSize || cloned?.pageSetup?.paperSize) === 'A5';
          const printedViaIframe = await printReportPreviewSheets(sheetElements, {
            paperSize: isA5 ? 'A5' : 'A4',
            documentTitle: `${report.patientName || 'Patient'}_Report_${report.reportNo || report.id}`,
            onAfterPrint: cleanupAfterPrint,
          });
          if (!printedViaIframe) {
            window.print();
            setTimeout(cleanupAfterPrint, 1200);
          }
        }, 80);
      });
    });
  };

  useEffect(() => {
    if (activeReportForPreview) {
      document.body.classList.add('report-modal-open');
    } else {
      document.body.classList.remove('report-modal-open');
    }
    return () => {
      document.body.classList.remove('report-modal-open');
    };
  }, [activeReportForPreview]);

  // Desktop keyboard shortcuts: Escape to close, Ctrl+P to print
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!activeReportForPreview) return;
      if (e.key === 'Escape') {
        setActiveReportForPreview(null);
      } else if ((e.ctrlKey || e.metaKey) && e.key === 'p') {
        e.preventDefault();
        handlePrint();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [activeReportForPreview]);

  if (!activeReportForPreview || !report) return null;
  const activeSettings = printOverrideSettings || settings;
  const pageSetup = activeSettings?.pageSetup || {
    paperSize: 'A4',
    orientation: 'Portrait',
    marginTop: 30,
    marginBottom: 30,
    marginLeft: 10,
    marginRight: 10,
    borderType: 'None',
    borderThickness: 1,
    borderStyle: 'Solid',
    headerHeight: 35,
    footerHeight: 25,
    showHeader: false,
    showFooter: true,
    headerBottomLine: false,
    headerBottomThickness: 1,
    showPageNumber: true,
    pageNumberFormat: 'Page 1 of 2',
    pageNumberPosition: 'FooterRight',
    autoPageBreak: true,
    fontFamily: 'arial',
    fontSizeScale: 'standard',
    rowSpacing: 'comfortable',
    headerToInfoGap: 5,
    infoToTestGap: 5,
    testSectionGap: 5,
    testHeadingBg: false,
    testHeadingUppercase: true,
    testHeadingBold: true,
    previewColorMode: 'non-colour',
    patientBoxHeight: 25,
    patientBoxWidth: 100
  };
  const patientFields = settings?.patientFields || {
    patientName: true,
    ageGender: true,
    patientRegNo: true,
    refDoctor: true,
    sampleDate: true,
    reportDate: true,
    centre: true,
    billNo: true,
    mobile: false
  };
  const columns = settings?.columns || {
    parameter: { show: true, width: 35, align: 'left' },
    result: { show: true, width: 22, align: 'left' },
    unit: { show: true, width: 15, align: 'left' },
    referenceRange: { show: true, width: 28, align: 'left' },
    flag: { show: false, width: 0, align: 'center' },
  };
  const watermark = settings?.watermark || { enabled: false, type: 'None', text: '', opacity: 0.1, fontSize: 40 };
  const signatures = settings?.signatures || [];

  // Compute multi-page pagination breakdown
  const pages: ReportPageData[] = paginateReportTests(report, pageSetup);

  const handleShareWhatsApp = async () => {
    setIsGeneratingPdf(true);
    setPdfStatusNotice('Generating 100% text-form PDF & preparing WhatsApp share...');

    try {
      const res = await shareReportOnWhatsApp(report, settings);

      if (res.method === 'web-share-file') {
        setPdfStatusNotice('Authentic text-form A4 PDF report attached in WhatsApp!');
      } else {
        setPdfStatusNotice('Text-form PDF report downloaded! Opening WhatsApp to share with patient.');
      }
      setTimeout(() => setPdfStatusNotice(null), 6000);
    } catch (err) {
      console.error('WhatsApp PDF share error:', err);
      setPdfStatusNotice('Opening WhatsApp share with online report link...');
      setTimeout(() => setPdfStatusNotice(null), 4000);

      // Fallback to text link share
      const cleanPhone = (report.patientMobile || '').replace(/\D/g, '');
      const phoneParam = cleanPhone.length === 10 ? `91${cleanPhone}` : cleanPhone;
      const reportUrl = `${window.location.origin}/?viewReport=${encodeURIComponent(report.reportNo || report.id)}`;
      const fallbackMsg = `*${settings.labName.toUpperCase()}*\n*DIAGNOSTIC REPORT (PDF)*\n\nPatient: ${report.patientTitle} ${report.patientName}\nReg No: ${report.patientRegNo}\nDate: ${report.reportDate}\n\n📄 Download PDF Report: ${reportUrl}\n\nHelpline: ${settings.phone}`;
      window.open(`https://api.whatsapp.com/send?phone=${phoneParam}&text=${encodeURIComponent(fallbackMsg)}`, '_blank');
    } finally {
      setIsGeneratingPdf(false);
    }
  };

  const handleDownloadPdf = async () => {
    setIsGeneratingPdf(true);
    setPdfStatusNotice('Generating 100% text-form A4 PDF report...');

    try {
      const cleanName = (report.patientName || 'Patient').replace(/[^a-zA-Z0-9]/g, '_');
      const filename = `${cleanName}_Report_${report.reportNo || report.id.slice(-6)}.pdf`;

      await downloadReportAsPdf(report, settings, filename, report);

      setPdfStatusNotice('100% text-form PDF downloaded successfully!');
      setTimeout(() => setPdfStatusNotice(null), 4000);
    } catch (err) {
      console.error('Download PDF error:', err);
      setPdfStatusNotice('PDF generation error. Use Print -> Save as PDF as alternative.');
      setTimeout(() => setPdfStatusNotice(null), 4000);
    } finally {
      setIsGeneratingPdf(false);
    }
  };

  const handleEdit = () => {
    setActiveReportForPreview(null);
    setActiveReportForEditing(report);
    setActiveTab('result-entry');
  };

  // Determine sheet styles based on Page Setup
  const sheetWidthClass = pageSetup.paperSize === 'A5' ? 'max-w-[560px]' : 'max-w-[794px]';

  const isNonColour = (settings.previewColorMode || pageSetup.previewColorMode || 'non-colour') === 'non-colour';
  const hideFlagTitle = settings.hideFlagTitle !== false && pageSetup.hideFlagTitle !== false;
  const showResultArrow = settings.showResultArrow !== false && pageSetup.showResultArrow !== false;

  const getFontFamilyStyle = (_font: string) => {
    return 'Arial, Helvetica, sans-serif';
  };

  const renderHighLowFlag = (status: string) => {
    if (status === 'High') {
      if (isNonColour || settings.highLowStyle === 'ArrowOnly') {
        return <span className="font-bold text-black text-sm">↑</span>;
      }
      if (settings.highLowStyle === 'ArrowWithText') {
        return (
          <span className="text-rose-600 font-bold inline-flex items-center gap-0.5">
            <ArrowUp className="w-3 h-3 stroke-[3]" />
            <span>HIGH</span>
          </span>
        );
      }
      if (settings.highLowStyle === 'TextOnly') {
        return <span className="text-rose-600 font-bold">H</span>;
      }
      return <span className="text-rose-600 font-bold">* ABNORMAL</span>;
    }

    if (status === 'Low') {
      if (isNonColour || settings.highLowStyle === 'ArrowOnly') {
        return <span className="font-bold text-black text-sm">↓</span>;
      }
      if (settings.highLowStyle === 'ArrowWithText') {
        return (
          <span className="text-amber-700 font-bold inline-flex items-center gap-0.5">
            <ArrowDown className="w-3 h-3 stroke-[3]" />
            <span>LOW</span>
          </span>
        );
      }
      if (settings.highLowStyle === 'TextOnly') {
        return <span className="text-amber-700 font-bold">L</span>;
      }
      return <span className="text-amber-700 font-bold">* ABNORMAL</span>;
    }

    if (status === 'Abnormal') {
      return <span className={isNonColour ? 'font-bold text-black' : 'text-rose-600 font-bold'}>* ABNORMAL</span>;
    }

    return null;
  };

  const visiblePages = selectedPageView === 'all' 
    ? pages 
    : pages.filter(p => p.pageNumber === selectedPageView);
  const isA5Paper = (settings?.detailedPageSetup?.paper?.paperSize || pageSetup.paperSize) === 'A5';

  return (
    <div id="report-preview-modal" className="fixed inset-0 z-50 flex flex-col bg-slate-200 overflow-hidden">
      <style media="print">{`@page { size: ${isA5Paper ? '148mm 210mm' : '210mm 297mm'}; margin: 0; }`}</style>
      <div className="w-full h-full max-w-full max-h-full rounded-none border-none shadow-none flex flex-col overflow-hidden bg-slate-200 print:block print:bg-white print:h-auto print:overflow-visible">
        {/* Modal Toolbar (Hidden in Print) */}
        <div className="no-print bg-[#004D40] text-white px-3 sm:px-5 py-2.5 flex items-center justify-between gap-3 shrink-0 shadow-xs border-b border-teal-700/60">
          <div className="flex items-center gap-2.5 min-w-0">
            <Activity className="w-5 h-5 text-teal-300 shrink-0" />
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-sm font-bold truncate">{t('pathologyReport')} - {report.reportNo}</h3>
                {pages.length > 1 && (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-400 text-amber-950 shrink-0">
                    {pages.length} Pages
                  </span>
                )}
              </div>
              <p className="text-[11px] text-teal-200 truncate">
                {pageSetup.paperSize} ({pageSetup.orientation}) · Layout: {settings.templates.find(t => t.id === settings.activeTemplateId)?.name || 'Default'} · {isNonColour ? 'B&W' : 'Colour'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {/* Multi-Page Selector */}
            {pages.length > 1 && (
              <div className="hidden sm:flex items-center bg-teal-800/80 rounded-lg p-0.5 text-xs mr-1 border border-teal-600/40">
                <button
                  type="button"
                  onClick={() => setSelectedPageView('all')}
                  className={`px-2 py-1 rounded font-semibold transition-colors ${
                    selectedPageView === 'all' ? 'bg-white text-teal-900 shadow-2xs' : 'text-teal-200 hover:text-white'
                  }`}
                >
                  All ({pages.length})
                </button>
                {pages.map((p) => (
                  <button
                    key={p.pageNumber}
                    type="button"
                    onClick={() => setSelectedPageView(p.pageNumber)}
                    className={`px-2 py-1 rounded font-semibold transition-colors ${
                      selectedPageView === p.pageNumber ? 'bg-white text-teal-900 shadow-2xs' : 'text-teal-200 hover:text-white'
                    }`}
                  >
                    P{p.pageNumber}
                  </button>
                ))}
              </div>
            )}

            {/* Desktop Zoom Controller */}
            <div className="hidden lg:flex items-center bg-teal-900/80 rounded-lg p-0.5 text-xs mr-1 border border-teal-700/50">
              <span className="text-[10px] text-teal-300 font-semibold px-1.5 uppercase">Zoom</span>
              <button
                type="button"
                onClick={() => setZoomPercent(75)}
                className={`px-1.5 py-0.5 rounded text-[11px] font-semibold transition-colors ${
                  zoomPercent === 75 ? 'bg-white text-teal-900 shadow-2xs' : 'text-teal-200 hover:text-white'
                }`}
              >
                75%
              </button>
              <button
                type="button"
                onClick={() => setZoomPercent(100)}
                className={`px-1.5 py-0.5 rounded text-[11px] font-semibold transition-colors ${
                  zoomPercent === 100 ? 'bg-white text-teal-900 shadow-2xs' : 'text-teal-200 hover:text-white'
                }`}
              >
                100%
              </button>
              <button
                type="button"
                onClick={() => setZoomPercent(120)}
                className={`px-1.5 py-0.5 rounded text-[11px] font-semibold transition-colors ${
                  zoomPercent === 120 ? 'bg-white text-teal-900 shadow-2xs' : 'text-teal-200 hover:text-white'
                }`}
              >
                120%
              </button>
            </div>

            {/* 1. Edit: ICON ONLY */}
            <button
              onClick={handleEdit}
              disabled={isGeneratingPdf}
              className="p-2 rounded-lg bg-teal-800/80 hover:bg-teal-700 text-teal-100 border border-teal-600/40 transition-colors disabled:opacity-50"
              title="Edit Results"
            >
              <Edit3 className="w-4 h-4" />
            </button>

            {/* 2. WhatsApp Share: ICON ONLY (Share2 Icon) */}
            <button
              onClick={handleShareWhatsApp}
              disabled={isGeneratingPdf}
              className="p-2 rounded-lg bg-[#25D366] hover:bg-[#20ba5a] text-slate-950 shadow-xs transition-colors disabled:opacity-60"
              title="Share PDF on WhatsApp"
            >
              {isGeneratingPdf ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Share2 className="w-4 h-4 stroke-[2.2]" />
              )}
            </button>

            {/* 3. Download: ICON ONLY */}
            <button
              onClick={handleDownloadPdf}
              disabled={isGeneratingPdf}
              className="p-2 rounded-lg bg-teal-800/80 hover:bg-teal-700 text-white border border-teal-500/50 shadow-xs transition-colors disabled:opacity-60"
              title="Download PDF"
            >
              {isGeneratingPdf ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <FileDown className="w-4 h-4" />
              )}
            </button>

            {/* 4. Print: ICON + TEXT */}
            <button
              onClick={handlePrint}
              disabled={isGeneratingPdf}
              className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-white hover:bg-slate-100 text-teal-900 text-xs font-bold shadow-xs transition-colors active:scale-95 disabled:opacity-50"
              title="Print report (Ctrl+P)"
            >
              <Printer className="w-4 h-4 text-teal-700" />
              <span>Print</span>
            </button>

            {/* 5. Right Corner Close Icon (Cross Symbol) */}
            <button
              onClick={() => setActiveReportForPreview(null)}
              className="p-1.5 sm:p-2 rounded-lg bg-teal-800/80 hover:bg-rose-600 text-white transition-colors ml-1 shadow-2xs"
              title="Close Preview (Esc)"
            >
              <X className="w-4 h-4 sm:w-5 sm:h-5 stroke-[2.5]" />
            </button>
          </div>
        </div>

        {/* PDF Status Notice Bar */}
        {pdfStatusNotice && (
          <div className="no-print bg-emerald-900 border-b border-emerald-700/80 text-emerald-100 text-xs py-2 px-4 flex items-center justify-between shadow-inner shrink-0">
            <div className="flex items-center gap-2">
              {isGeneratingPdf ? (
                <Loader2 className="w-4 h-4 animate-spin text-emerald-300 shrink-0" />
              ) : (
                <CheckCircle2 className="w-4 h-4 text-emerald-300 shrink-0" />
              )}
              <span className="font-medium">{pdfStatusNotice}</span>
            </div>
            <button 
              onClick={() => setPdfStatusNotice(null)} 
              className="text-emerald-300 hover:text-white px-1.5 py-0.5 rounded text-sm font-bold"
            >
              ✕
            </button>
          </div>
        )}

        {/* Main Workstation Container: Left-side Test Selection List View + Right-side Full Desktop A4 Preview */}
        <div className="flex-1 flex overflow-hidden w-full print:block print:h-auto print:overflow-visible">
          {/* LEFT SIDE: Select Tests to Print - List View: checkbox | Test Name */}
          {activeReportForPreview.tests && activeReportForPreview.tests.length > 0 && (
            <div className="no-print w-64 min-w-64 max-w-64 bg-white border-r border-slate-300 flex flex-col h-full shrink-0 shadow-xs hidden md:flex">
              {/* Header */}
              <div className="p-2.5 bg-[#004D40] text-white flex flex-col gap-1.5 border-b border-teal-700">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <FileText className="w-4 h-4 text-teal-300 shrink-0" />
                    <span className="font-bold text-xs uppercase tracking-wide truncate">
                      Added Tests
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={selectAllPrintTests}
                    className="text-[10px] text-teal-200 hover:text-white underline font-semibold"
                    title="Select All Tests"
                  >
                    Tests ({selectedPrintTestIds.length}/{activeReportForPreview.tests.length})
                  </button>
                </div>
                <div className="flex items-center justify-between text-[10px] text-teal-200 pt-1 border-t border-teal-700/60">
                  <span>Show comments</span>
                  <button
                    type="button"
                    onClick={toggleAllComments}
                    className="hover:text-white underline font-medium"
                    title="Toggle comments for all tests"
                  >
                    Toggle Comments
                  </button>
                </div>
              </div>

              {/* List View: Added Tests with Checkbox & Comment with Checkbox ONLY (no editable comments) */}
              <div className="flex-1 overflow-y-auto divide-y divide-slate-100 p-1.5 space-y-1.5">
                {activeReportForPreview.tests.map((t) => {
                  const isChecked = selectedPrintTestIds.includes(t.testId);
                  const isCommentChecked = Boolean(testCommentVisibility[t.testId]);

                  return (
                    <div
                      key={t.testId}
                      className={`rounded-lg p-2 transition-all border ${
                        isChecked 
                          ? 'bg-teal-50/50 border-teal-200 text-slate-900 shadow-2xs' 
                          : 'bg-slate-50/70 border-slate-200/80 text-slate-400 opacity-60'
                      }`}
                    >
                      {/* 1. Added Test Checkbox */}
                      <label className="flex items-center gap-2 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => togglePrintTest(t.testId)}
                          className="w-4 h-4 rounded text-teal-700 focus:ring-0 cursor-pointer accent-teal-600 shrink-0"
                        />
                        <span className="text-xs font-semibold truncate leading-tight flex-1">
                          {t.testName}
                        </span>
                      </label>

                      {/* 2. Comment Checkbox Only (Non-Editable) */}
                      {isChecked && (
                        <div className="mt-1.5 pl-6 pt-1.5 border-t border-teal-100 flex items-center text-[11px]">
                          <label className="flex items-center gap-1.5 cursor-pointer select-none">
                            <input
                              type="checkbox"
                              checked={isCommentChecked}
                              onChange={() => toggleTestComment(t.testId)}
                              className="w-3.5 h-3.5 rounded text-teal-700 focus:ring-0 cursor-pointer accent-teal-600 shrink-0"
                            />
                            <span className={`flex items-center gap-1 ${isCommentChecked ? 'text-teal-950 font-bold' : 'text-slate-500'}`}>
                              <MessageSquare className="w-3 h-3 text-teal-700 shrink-0" />
                              <span>Comment</span>
                            </span>
                          </label>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Footer */}
              <div className="p-2.5 bg-slate-50 border-t border-slate-200 text-[11px] text-slate-600 flex items-center justify-between">
                <span>Selected: <strong>{selectedPrintTestIds.length}</strong></span>
                {pages.length > 1 && (
                  <span className="text-teal-800 font-semibold font-mono">{pages.length} Pages</span>
                )}
              </div>
            </div>
          )}

          {/* Right Side: Scrollable Container with Authentic A4 Sheets */}
          <div 
            ref={printAreaRef} 
            className="report-print-area flex-1 overflow-auto p-4 sm:p-8 flex flex-col items-center bg-white print:p-0 print:m-0 print:overflow-visible print:block"
          >
            <div
              className="report-zoom-wrapper w-full flex flex-col items-center gap-6 print:gap-0 print:p-0 print:m-0 print:block"
              style={zoomPercent !== 100 ? { zoom: zoomPercent / 100 } : undefined}
            >
              {visiblePages.map((page, idx) => {
                const isLastPrintPage = idx === visiblePages.length - 1;
                return (
                  <div
                    key={page.pageNumber}
                    className={`report-print-page-slot w-full flex flex-col items-center ${
                      isLastPrintPage ? 'report-print-last-page' : 'report-print-break-after'
                    }`}
                  >
                    {/* Screen-only page indicator badge between pages */}
                    {pages.length > 1 && (
                      <div className="no-print mb-2 text-xs font-semibold text-slate-500 flex items-center gap-2">
                        <FileText className="w-3.5 h-3.5" />
                        <span>
                          Sheet {page.pageNumber} of {page.totalPages}
                          {page.isFirstPage ? ' (Patient Details & Investigation)' : page.isLastPage ? ' (Continuation & Signatures)' : ' (Continuation)'}
                        </span>
                      </div>
                    )}

                    <ReportA4Sheet
                      page={page}
                      report={report}
                      settings={printOverrideSettings || settings}
                      isPrintOrCapture={false}
                    />
                  </div>
                );
              })}
            </div>
          </div>
      </div>

        {/* Dedicated Print Options Dialog */}
        <PrintDialog
          isOpen={isPrintDialogOpen}
          onClose={() => setIsPrintDialogOpen(false)}
          report={report}
          settings={settings}
          onExecutePrint={handleExecutePrint}
        />
      </div>
    </div>
  );
};
