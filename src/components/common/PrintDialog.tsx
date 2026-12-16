/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect } from 'react';
import { 
  Printer, 
  X, 
  FileDown, 
  Check,
  FileText
} from 'lucide-react';
import { PathologyReport, LabSettings } from '../../types';
import { downloadReportAsPdf } from '../../utils/pdfGenerator';
import { applyPrintLetterheadMode } from '../../utils/reportPrintHelper';

export interface PrintExecuteOptions {
  usePreprintedStationery: boolean;
  includeLetterhead: boolean;
  colorMode: 'colour' | 'non-colour';
  pageSelection: 'all' | 'first';
}

interface PrintDialogProps {
  isOpen: boolean;
  onClose: () => void;
  report: PathologyReport;
  settings: LabSettings;
  onExecutePrint: (options: PrintExecuteOptions) => void;
}

export const PrintDialog: React.FC<PrintDialogProps> = ({
  isOpen,
  onClose,
  report,
  settings,
  onExecutePrint,
}) => {
  const defaultColorMode: 'colour' | 'non-colour' =
    (settings.previewColorMode || settings.pageSetup?.previewColorMode || 'non-colour') === 'colour'
      ? 'colour'
      : 'non-colour';

  const [colorMode, setColorMode] = useState<'colour' | 'non-colour'>(defaultColorMode);
  const [pageSelection, setPageSelection] = useState<'all' | 'first'>('all');
  const [isDownloading, setIsDownloading] = useState<boolean>(false);

  useEffect(() => {
    if (isOpen) {
      setColorMode(
        (settings.previewColorMode || settings.pageSetup?.previewColorMode || 'non-colour') === 'colour'
          ? 'colour'
          : 'non-colour'
      );
      setPageSelection('all');
    }
  }, [isOpen, settings]);

  if (!isOpen) return null;

  const handlePrintWithoutLetterhead = () => {
    onExecutePrint({
      usePreprintedStationery: true,
      includeLetterhead: false,
      colorMode,
      pageSelection,
    });
  };

  const handlePrintWithLetterhead = () => {
    onExecutePrint({
      usePreprintedStationery: false,
      includeLetterhead: true,
      colorMode,
      pageSelection,
    });
  };

  const handleDownloadClick = async () => {
    setIsDownloading(true);
    try {
      const cleanName = (report.patientName || 'Patient').replace(/[^a-zA-Z0-9]/g, '_');
      const filename = `${cleanName}_Report_${report.reportNo || report.id.slice(-6)}.pdf`;
      const effectiveSettings = applyPrintLetterheadMode(settings, true, colorMode);

      await downloadReportAsPdf(report, effectiveSettings, filename, report, {
        pageSelection,
      });
    } catch (e) {
      console.error('Download error:', e);
    } finally {
      setIsDownloading(false);
    }
  };

  return (
    <div className="no-print print:hidden fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/70 backdrop-blur-xs animate-in fade-in duration-150">
      <div 
        className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-xl overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-6 py-4 bg-gradient-to-r from-teal-700 to-teal-800 text-white flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-white/10 rounded-xl backdrop-blur-md">
              <Printer className="w-5 h-5 text-teal-200" />
            </div>
            <div>
              <h3 className="font-bold text-base leading-tight">Print Diagnostic Report</h3>
              <p className="text-xs text-teal-100/90 mt-0.5">
                {report.patientName} · {report.reportNo || 'PX-REPORT'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-teal-100 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
            aria-label="Close Print Dialog"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content Body */}
        <div className="p-6 space-y-5 text-slate-800">
          {/* Option 1: Color Mode */}
          <div>
            <label className="text-xs font-bold text-slate-700 uppercase tracking-wider block mb-2">
              1. Print Color Mode
            </label>
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setColorMode('non-colour')}
                className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                  colorMode === 'non-colour' 
                    ? 'border-teal-600 bg-teal-50/60 ring-1 ring-teal-600' 
                    : 'border-slate-200 hover:border-slate-300 bg-slate-50/60'
                }`}
              >
                <div className="flex items-center justify-between mb-1">
                  <span className="text-xs font-bold text-slate-900">Black & White (Grayscale)</span>
                  {colorMode === 'non-colour' && <Check className="w-4 h-4 text-teal-600" />}
                </div>
                <p className="text-[11px] text-slate-500 leading-snug">
                  High-contrast crisp black text; ideal for laser printers.
                </p>
              </button>

              <button
                type="button"
                onClick={() => setColorMode('colour')}
                className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                  colorMode === 'colour' 
                    ? 'border-teal-600 bg-teal-50/60 ring-1 ring-teal-600' 
                    : 'border-slate-200 hover:border-slate-300 bg-slate-50/60'
                }`}
              >
                <div className="flex items-center justify-between mb-1">
                  <span className="text-xs font-bold text-slate-900">Full Color</span>
                  {colorMode === 'colour' && <Check className="w-4 h-4 text-teal-600" />}
                </div>
                <p className="text-[11px] text-slate-500 leading-snug">
                  Color banners, doctor signatures & highlighted abnormal flags.
                </p>
              </button>
            </div>
          </div>

          {/* Option 2: Page Selection */}
          <div>
            <label className="text-xs font-bold text-slate-700 uppercase tracking-wider block mb-2">
              2. Pages to Print
            </label>
            <div className="flex items-center gap-3">
              <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer bg-slate-50 p-2.5 rounded-xl border border-slate-200 flex-1">
                <input 
                  type="radio"
                  name="pageSelect"
                  checked={pageSelection === 'all'}
                  onChange={() => setPageSelection('all')}
                  className="text-teal-600 focus:ring-teal-500"
                />
                <span>Print All Pages (Recommended)</span>
              </label>

              <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer bg-slate-50 p-2.5 rounded-xl border border-slate-200 flex-1">
                <input 
                  type="radio"
                  name="pageSelect"
                  checked={pageSelection === 'first'}
                  onChange={() => setPageSelection('first')}
                  className="text-teal-600 focus:ring-teal-500"
                />
                <span>Page 1 Only</span>
              </label>
            </div>
          </div>

          {/* Direct Print Action Buttons */}
          <div>
            <label className="text-xs font-bold text-slate-700 uppercase tracking-wider block mb-2">
              3. Print Report
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                onClick={handlePrintWithoutLetterhead}
                className="p-3.5 rounded-xl border-2 border-slate-300 bg-white hover:border-teal-600 hover:bg-teal-50/40 active:bg-teal-50 text-left transition-all cursor-pointer shadow-xs group"
              >
                <div className="flex items-center gap-2 mb-1">
                  <div className="p-1.5 rounded-lg bg-slate-100 text-slate-700 group-hover:bg-teal-600 group-hover:text-white transition-colors">
                    <FileText className="w-4 h-4" />
                  </div>
                  <span className="text-xs font-bold text-slate-900">Print (no letterhead)</span>
                </div>
                <p className="text-[11px] text-slate-500 leading-snug">
                  Prints report body only with clean margins for pre-printed lab pad paper.
                </p>
              </button>

              <button
                type="button"
                onClick={handlePrintWithLetterhead}
                className="p-3.5 rounded-xl border-2 border-teal-600 bg-teal-600 hover:bg-teal-700 active:bg-teal-800 text-left text-white transition-all cursor-pointer shadow-md shadow-teal-700/20"
              >
                <div className="flex items-center gap-2 mb-1">
                  <div className="p-1.5 rounded-lg bg-white/15 text-white">
                    <Printer className="w-4 h-4" />
                  </div>
                  <span className="text-xs font-bold text-white">Print (With letterhead)</span>
                </div>
                <p className="text-[11px] text-teal-100 leading-snug">
                  Prints full report with digital letterhead artwork or laboratory header.
                </p>
              </button>
            </div>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="px-6 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={handleDownloadClick}
            disabled={isDownloading}
            className="px-3.5 py-2 rounded-xl text-xs font-bold text-slate-700 hover:text-slate-900 hover:bg-slate-200/70 border border-slate-300 flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <FileDown className="w-4 h-4 text-teal-600" />
            <span>{isDownloading ? 'Downloading...' : 'Download Text PDF'}</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 hover:text-slate-800 hover:bg-slate-200/50 transition-colors cursor-pointer"
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
};
