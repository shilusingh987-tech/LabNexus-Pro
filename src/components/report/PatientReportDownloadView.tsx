/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useRef, useState, useEffect } from 'react';
import { 
  FileDown, 
  CheckCircle2, 
  Activity, 
  Loader2, 
  ShieldCheck, 
  ArrowLeft,
  Printer,
  Share2,
  ZoomIn,
  ZoomOut,
  Maximize2,
  Eye,
  EyeOff,
  AlertCircle
} from 'lucide-react';
import { PathologyReport, LabSettings } from '../../types';
import { paginateReportTests } from '../../utils/reportPaginator';
import { downloadReportAsPdf, shareReportOnWhatsApp } from '../../utils/pdfGenerator';
import { applyPrintLetterheadMode, printReportPreviewSheets } from '../../utils/reportPrintHelper';
import { ReportA4Sheet } from './ReportA4Sheet';
import { PrintDialog, PrintExecuteOptions } from '../common/PrintDialog';

interface PatientReportDownloadViewProps {
  report: PathologyReport;
  settings: LabSettings;
  autoDownload?: boolean;
  onBackToApp?: () => void;
}

export const PatientReportDownloadView: React.FC<PatientReportDownloadViewProps> = ({
  report,
  settings,
  autoDownload = true,
  onBackToApp
}) => {
  const printAreaRef = useRef<HTMLDivElement>(null);
  const [downloadStatus, setDownloadStatus] = useState<'idle' | 'downloading' | 'completed' | 'error'>('idle');
  const [statusMessage, setStatusMessage] = useState<string>('');
  const [hasTriggered, setHasTriggered] = useState(false);
  const [zoomLevel, setZoomLevel] = useState<number>(100);
  const [autoFitWidth, setAutoFitWidth] = useState<boolean>(true);
  const [showOnScreenPreview, setShowOnScreenPreview] = useState<boolean>(!autoDownload);
  const [isPrintDialogOpen, setIsPrintDialogOpen] = useState<boolean>(false);
  const [printOverrideSettings, setPrintOverrideSettings] = useState<any>(null);
  const [printPageSelection, setPrintPageSelection] = useState<'all' | 'first'>('all');

  const activeSettings = printOverrideSettings || settings;
  const pageSetup = activeSettings.pageSetup || ({} as any);
  const pages = paginateReportTests(report, pageSetup);
  const printablePages = printPageSelection === 'first' ? pages.slice(0, 1) : pages;
  const isA5Paper = (activeSettings?.detailedPageSetup?.paper?.paperSize || pageSetup.paperSize) === 'A5';

  // Compute responsive auto-fit scale for mobile screens
  useEffect(() => {
    const handleResize = () => {
      if (typeof window !== 'undefined' && window.innerWidth < 820) {
        setAutoFitWidth(true);
      }
    };
    handleResize();
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  const handleDownload = async () => {
    setDownloadStatus('downloading');
    setStatusMessage('Generating authentic 100% text-form PDF report...');

    try {
      const cleanName = (report.patientName || 'Patient').replace(/[^a-zA-Z0-9]/g, '_');
      const filename = `${cleanName}_Report_${report.reportNo || report.id}.pdf`;

      await downloadReportAsPdf(report, settings, filename, report);

      setDownloadStatus('completed');
      setStatusMessage('Official text-form PDF report downloaded successfully to your device.');
      setTimeout(() => setStatusMessage(''), 8000);
    } catch (err: any) {
      console.error('Download error:', err);
      setDownloadStatus('error');
      setStatusMessage('Browser blocked automatic download. Please tap the "Download PDF Now" button below.');
    }
  };

  const handlePrint = () => {
    setIsPrintDialogOpen(true);
  };

  const handleExecutePrint = (options: PrintExecuteOptions) => {
    setIsPrintDialogOpen(false);
    setPrintPageSelection(options.pageSelection);

    const includeLetterhead = options.includeLetterhead ?? !options.usePreprintedStationery;
    const cloned = applyPrintLetterheadMode(settings, includeLetterhead, options.colorMode);
    setPrintOverrideSettings(cloned);

    let cleanedUp = false;
    const cleanupAfterPrint = () => {
      if (cleanedUp) return;
      cleanedUp = true;
      window.removeEventListener('afterprint', cleanupAfterPrint);
      setPrintOverrideSettings(null);
      setPrintPageSelection('all');
    };
    window.addEventListener('afterprint', cleanupAfterPrint, { once: true });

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

  const handleShare = async () => {
    try {
      await shareReportOnWhatsApp(report, settings);
    } catch (err) {
      console.error('Share error:', err);
      const cleanPhone = (report.patientMobile || '').replace(/\D/g, '');
      const phoneParam = cleanPhone.length === 10 ? `91${cleanPhone}` : cleanPhone;
      const reportUrl = window.location.href;
      const msg = `*${settings.labName.toUpperCase()}*\n*DIAGNOSTIC REPORT*\n\nPatient: ${report.patientTitle} ${report.patientName}\nReg No: ${report.patientRegNo}\nDate: ${report.reportDate}\n\n📄 View & Download Report: ${reportUrl}\n\nHelpline: ${settings.phone}`;
      window.open(`https://api.whatsapp.com/send?phone=${phoneParam}&text=${encodeURIComponent(msg)}`, '_blank');
    }
  };

  // Immediate Auto Download on Link Click
  useEffect(() => {
    if (autoDownload && !hasTriggered) {
      setHasTriggered(true);
      // Brief delay to allow React DOM staging container and images/fonts to hydrate
      const timer = setTimeout(() => {
        handleDownload();
      }, 350);
      return () => clearTimeout(timer);
    }
  }, [autoDownload, hasTriggered]);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col font-sans antialiased selection:bg-teal-500 selection:text-white print:bg-white print:p-0 print:min-h-0 print:block">
      <style media="print">{`@page { size: ${isA5Paper ? '148mm 210mm' : '210mm 297mm'}; margin: 0; }`}</style>
      {/* Top Floating Control Bar (Hidden on print) */}
      <header className="sticky top-0 z-50 bg-white/95 backdrop-blur-md border-b border-slate-200 px-4 py-3 shadow-xs print:hidden">
        <div className="max-w-6xl mx-auto flex flex-wrap items-center justify-between gap-3">
          {/* Left: Branding & Patient Info */}
          <div className="flex items-center gap-3">
            {onBackToApp && (
              <button
                type="button"
                onClick={onBackToApp}
                className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 hover:text-slate-900 transition-colors cursor-pointer"
                title="Back to Laboratory Portal"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
            )}

            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-lg bg-teal-600 flex items-center justify-center text-white font-bold shadow-xs">
                <Activity className="w-4 h-4" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h1 className="text-sm font-bold uppercase tracking-wide text-slate-900 leading-tight">
                    {report.patientTitle ? `${report.patientTitle.toUpperCase()} ` : ''}{(report.patientName || '').toUpperCase()}
                  </h1>
                  <span className="hidden sm:inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                    <ShieldCheck className="w-3 h-3" />
                    Verified Report
                  </span>
                </div>
                <p className="text-[11px] text-slate-500 font-mono">
                  Report #{report.reportNo} · UHID: {report.patientRegNo}
                </p>
              </div>
            </div>
          </div>

          {/* Right: Quick Actions */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleShare}
              className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-semibold transition-all flex items-center gap-1.5 shadow-xs cursor-pointer"
              title="Share Report on WhatsApp"
            >
              <Share2 className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">WhatsApp</span>
            </button>

            <button
              type="button"
              onClick={handlePrint}
              className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg text-xs font-semibold transition-all flex items-center gap-1.5 border border-slate-300 shadow-xs cursor-pointer"
              title="Print Pathology Report"
            >
              <Printer className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Print</span>
            </button>

            <button
              type="button"
              onClick={handleDownload}
              disabled={downloadStatus === 'downloading'}
              className="px-4 py-1.5 bg-teal-600 hover:bg-teal-700 disabled:bg-teal-400 text-white rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 shadow-sm active:scale-98 cursor-pointer"
            >
              {downloadStatus === 'downloading' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <FileDown className="w-3.5 h-3.5" />
              )}
              <span>Download PDF</span>
            </button>
          </div>
        </div>
      </header>

      {/* Hero Direct Download Card */}
      <section className="print:hidden bg-gradient-to-b from-teal-50/70 via-slate-50 to-slate-100/70 border-b border-slate-200 px-4 py-8 sm:py-10">
        <div className="max-w-xl mx-auto bg-white rounded-2xl border border-slate-200 p-6 sm:p-8 shadow-md text-center space-y-5">
          {/* Status Icon */}
          <div className="mx-auto w-16 h-16 rounded-2xl flex items-center justify-center transition-all duration-300">
            {downloadStatus === 'downloading' ? (
              <div className="w-full h-full rounded-2xl bg-teal-50 border border-teal-200 flex items-center justify-center">
                <Loader2 className="w-8 h-8 text-teal-600 animate-spin" />
              </div>
            ) : downloadStatus === 'completed' ? (
              <div className="w-full h-full rounded-2xl bg-emerald-50 border border-emerald-200 flex items-center justify-center">
                <CheckCircle2 className="w-8 h-8 text-emerald-600" />
              </div>
            ) : downloadStatus === 'error' ? (
              <div className="w-full h-full rounded-2xl bg-amber-50 border border-amber-200 flex items-center justify-center">
                <AlertCircle className="w-8 h-8 text-amber-600" />
              </div>
            ) : (
              <div className="w-full h-full rounded-2xl bg-teal-50 border border-teal-200 flex items-center justify-center">
                <FileDown className="w-8 h-8 text-teal-600" />
              </div>
            )}
          </div>

          {/* Laboratory & Report Heading */}
          <div>
            <div className="inline-flex items-center gap-1.5 px-3 py-0.5 rounded-full text-[11px] font-bold bg-teal-50 text-teal-800 border border-teal-200 mb-2">
              <ShieldCheck className="w-3.5 h-3.5 text-teal-600" />
              <span>Official Authenticated Diagnostic Report</span>
            </div>
            <h2 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
              {settings.labName}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">{settings.tagline || 'Clinical Pathology & Diagnostic Centre'}</p>
          </div>

          {/* Patient Details Summary */}
          <div className="bg-slate-50 rounded-xl p-3.5 border border-slate-200 text-left grid grid-cols-2 gap-2.5 text-xs font-mono">
            <div>
              <span className="text-[10px] uppercase font-bold text-slate-500 block">Patient Name</span>
              <span className="font-bold text-slate-900 text-sm">
                {report.patientTitle ? `${report.patientTitle} ` : ''}{report.patientName}
              </span>
            </div>
            <div>
              <span className="text-[10px] uppercase font-bold text-slate-500 block">Report Number</span>
              <span className="font-bold text-teal-700 text-sm">{report.reportNo}</span>
            </div>
            <div>
              <span className="text-[10px] uppercase font-bold text-slate-500 block">UHID / Reg No</span>
              <span className="text-slate-700">{report.patientRegNo}</span>
            </div>
            <div>
              <span className="text-[10px] uppercase font-bold text-slate-500 block">Report Date</span>
              <span className="text-slate-700">{report.reportDate}</span>
            </div>
          </div>

          {/* Live Download Status & Notifications */}
          <div className="min-h-[28px] flex items-center justify-center">
            {downloadStatus === 'downloading' && (
              <p className="text-xs font-semibold text-teal-700 flex items-center gap-2 animate-pulse">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Downloading official PDF report with authentic letterhead...</span>
              </p>
            )}
            {downloadStatus === 'completed' && (
              <p className="text-xs font-bold text-emerald-700 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                <span>Official PDF downloaded successfully! Check your downloads.</span>
              </p>
            )}
            {downloadStatus === 'error' && (
              <p className="text-xs font-semibold text-amber-700">
                {statusMessage}
              </p>
            )}
            {downloadStatus === 'idle' && (
              <p className="text-xs text-slate-500">
                Your PDF contains official laboratory letterhead, barcodes, and medical signatures.
              </p>
            )}
          </div>

          {/* Action Buttons */}
          <div className="space-y-2.5 pt-1">
            <button
              type="button"
              onClick={handleDownload}
              disabled={downloadStatus === 'downloading'}
              className="w-full py-3.5 px-4 bg-teal-600 hover:bg-teal-700 disabled:bg-teal-400 text-white rounded-xl text-sm font-black shadow-md transition-all flex items-center justify-center gap-2 active:scale-98 cursor-pointer"
            >
              {downloadStatus === 'downloading' ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Preparing Report...</span>
                </>
              ) : (
                <>
                  <FileDown className="w-4 h-4" />
                  <span>Download Report PDF Now</span>
                </>
              )}
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handlePrint}
                className="flex-1 py-2 px-3 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg text-xs font-bold transition-all flex items-center justify-center gap-1.5 border border-slate-300 cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5 text-slate-600" />
                <span>Print Report</span>
              </button>

              <button
                type="button"
                onClick={handleShare}
                className="flex-1 py-2 px-3 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 rounded-lg text-xs font-bold transition-all flex items-center justify-center gap-1.5 border border-emerald-200 cursor-pointer"
              >
                <Share2 className="w-3.5 h-3.5 text-emerald-700" />
                <span>WhatsApp</span>
              </button>
            </div>
          </div>

          {/* On-Screen Preview Toggle */}
          <div className="pt-2 border-t border-slate-200">
            <button
              type="button"
              onClick={() => setShowOnScreenPreview(!showOnScreenPreview)}
              className="text-xs font-semibold text-teal-700 hover:text-teal-900 inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              {showOnScreenPreview ? (
                <>
                  <EyeOff className="w-3.5 h-3.5" />
                  <span>Hide On-Screen Report Preview</span>
                </>
              ) : (
                <>
                  <Eye className="w-3.5 h-3.5" />
                  <span>View Full Report Sheets on Screen</span>
                </>
              )}
            </button>
          </div>
        </div>
      </section>

      {/* Main Report Canvas Area: Renders the Exact Authentic PDF Design */}
      <main className={`report-print-area flex-1 overflow-auto p-4 sm:p-6 md:p-8 flex flex-col items-center justify-start bg-slate-100 print:bg-white print:p-0 print:m-0 print:overflow-visible ${showOnScreenPreview ? 'block' : 'hidden print:block'}`}>
        {/* On-screen zoom controls when preview is expanded */}
        <div className="no-print mb-4 hidden md:flex items-center gap-2 bg-white px-3 py-1.5 rounded-xl border border-slate-200 shadow-xs text-xs text-slate-700">
          <span>Zoom:</span>
          <button 
            onClick={() => { setZoomLevel((z) => Math.max(60, z - 10)); setAutoFitWidth(false); }}
            className="p-1 hover:text-slate-900 cursor-pointer"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <span className="font-mono min-w-[36px] text-center">{autoFitWidth ? 'Fit' : `${zoomLevel}%`}</span>
          <button 
            onClick={() => { setZoomLevel((z) => Math.min(150, z + 10)); setAutoFitWidth(false); }}
            className="p-1 hover:text-slate-900 cursor-pointer"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <button 
            onClick={() => { setAutoFitWidth(!autoFitWidth); if (autoFitWidth) setZoomLevel(100); }}
            className={`ml-2 p-1 cursor-pointer ${autoFitWidth ? 'text-teal-700 font-bold' : 'text-slate-500'}`}
          >
            Auto Fit Width
          </button>
        </div>

        <div 
          ref={printAreaRef}
          className="report-zoom-wrapper flex flex-col items-center gap-8 w-full max-w-full print:gap-0 print:p-0 print:m-0 print:w-full print:block"
          style={{
            transform: autoFitWidth 
              ? 'scale(calc(min(1, (100vw - 32px) / 794)))' 
              : `scale(${zoomLevel / 100})`,
            transformOrigin: 'top center',
            transition: 'transform 0.15s ease-out',
          }}
        >
          {printablePages.map((p, idx) => {
            const isLastPrintPage = idx === printablePages.length - 1;
            return (
              <div 
                key={`view-page-${p.pageNumber}`}
                className={`report-print-page-slot shadow-xl rounded-xs overflow-hidden border border-slate-200 print:border-none print:shadow-none print:m-0 print:p-0 ${
                  isLastPrintPage ? 'report-print-last-page' : 'report-print-break-after'
                }`}
              >
                <ReportA4Sheet
                  page={p}
                  report={report}
                  settings={printOverrideSettings || settings}
                  isPrintOrCapture={false}
                />
              </div>
            );
          })}
        </div>
      </main>

      {/* Bottom Legal / Verification Strip (Hidden on print) */}
      <footer className="bg-white border-t border-slate-200 px-4 py-3 text-center text-xs text-slate-500 print:hidden mt-auto">
        <p className="max-w-2xl mx-auto text-[11px] leading-relaxed">
          This digital diagnostic report was authenticated by <strong className="text-slate-700">{settings.labName}</strong>. 
          Scan verification barcode or direct download available at anytime. Helpline: <span className="text-slate-700 font-medium">{settings.phone}</span>
        </p>
      </footer>

      {/* Dedicated Print Options Dialog */}
      <PrintDialog
        isOpen={isPrintDialogOpen}
        onClose={() => setIsPrintDialogOpen(false)}
        report={report}
        settings={settings}
        onExecutePrint={handleExecutePrint}
      />
    </div>
  );
};
