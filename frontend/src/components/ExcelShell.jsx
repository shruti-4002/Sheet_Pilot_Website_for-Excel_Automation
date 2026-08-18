import React, { useRef, useState } from "react";
import {
  BarChart3,
  Check,
  ClipboardList,
  Copy,
  FileSpreadsheet,
  Filter,
  FunctionSquare,
  Plus,
  Sparkles,
  TableProperties,
} from "lucide-react";

const TABS = [
  { id: "summary", label: "1. Sheet & AI Brief", icon: TableProperties },
  { id: "formula", label: "2. Formula Studio", icon: FunctionSquare },
  { id: "clean", label: "3. Clean & Export", icon: Sparkles },
  { id: "dashboard", label: "4. Auto Dashboard", icon: BarChart3 },
  { id: "filter-email", label: "5. Filter & Email", icon: Filter },
];

export default function ExcelShell({
  workbooks,
  activeWorkbook,
  onSelectWorkbook,
  onUploadFile,
  uploading,
  activeTab,
  onTabChange,
  activeCell,
  formulaBarValue,
  isFormulaMode,
  onLogoClick,
  onOpenAuditLog,
  children,
}) {
  const fileInputRef = useRef(null);
  const [copiedFormula, setCopiedFormula] = useState(false);

  const handleFileChange = (e) => {
    const file = e.target.files?.[0];
    if (file) {
      onUploadFile(file);
    }
    e.target.value = "";
  };

  const handleCopyFormulaBar = async () => {
    if (!formulaBarValue) return;
    try {
      await navigator.clipboard.writeText(String(formulaBarValue));
      setCopiedFormula(true);
      setTimeout(() => setCopiedFormula(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const displayBarText =
    formulaBarValue !== undefined && formulaBarValue !== null
      ? String(formulaBarValue)
      : activeCell?.value !== undefined && activeCell?.value !== null
      ? String(activeCell.value)
      : "";

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-white text-[#111827]">
      {/* 1. Slim Classic Excel Green Title Bar */}
      <header className="flex h-11 shrink-0 items-center justify-between bg-[#107C41] px-3 text-white">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => onLogoClick?.()}
            title="Return to Welcome screen"
            className="flex items-center gap-2 rounded px-1 py-0.5 transition hover:bg-white/10"
          >
            <div className="flex h-7 w-7 items-center justify-center rounded bg-white/15">
              <FileSpreadsheet className="h-4 w-4 text-white" />
            </div>
            <span className="text-sm font-semibold tracking-tight">
              SheetPilot
            </span>
          </button>

          <span className="hidden h-4 w-px bg-white/25 sm:inline-block" />

          {activeWorkbook ? (
            <div className="hidden items-center gap-2 text-xs text-white/90 sm:flex">
              <span className="font-medium">{activeWorkbook.original_filename}</span>
              <span
                className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${
                  activeWorkbook.status === "cleaned"
                    ? "bg-white text-[#107C41]"
                    : "bg-white/20 text-white"
                }`}
              >
                {activeWorkbook.status === "cleaned" ? "Cleaned" : "Raw Sheet"}
              </span>
            </div>
          ) : null}
        </div>

        <div className="flex items-center gap-2">
          <label className="sr-only" htmlFor="workbook-switcher">
            Select active workbook
          </label>
          <select
            id="workbook-switcher"
            value={activeWorkbook?.id || ""}
            onChange={(e) => onSelectWorkbook(Number(e.target.value))}
            className="h-7 max-w-[230px] rounded border border-white/30 bg-[#0C5E31] px-2 text-xs font-medium text-white outline-none focus:border-white"
          >
            {workbooks.length === 0 ? (
              <option value="">No workbooks loaded</option>
            ) : (
              <>
                <option value="">Select existing workbook...</option>
                {workbooks.map((wb) => (
                  <option key={wb.id} value={wb.id}>
                    {wb.original_filename} ({wb.row_count} rows)
                  </option>
                ))}
              </>
            )}
          </select>

          <input
            ref={fileInputRef}
            type="file"
            accept=".xlsx,.xlsm,.csv"
            onChange={handleFileChange}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => onOpenAuditLog?.()}
            className="inline-flex h-7 items-center gap-1 rounded border border-white/30 bg-[#0C5E31] px-2.5 text-xs font-medium text-white transition hover:bg-white/15"
          >
            <ClipboardList className="h-3.5 w-3.5" />
            <span>Audit Log</span>
          </button>

          <button
            type="button"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex h-7 items-center gap-1 rounded border border-white/35 bg-white px-2.5 text-xs font-semibold text-[#107C41] transition hover:bg-[#E6F4EC] disabled:opacity-60"
          >
            <Plus className="h-3.5 w-3.5" />
            {uploading ? "Uploading..." : "+ Upload .xlsx"}
          </button>
        </div>
      </header>

      {/* 2. Office Ribbon Navigation Tabs */}
      <nav
        aria-label="SheetPilot Ribbon"
        className="flex shrink-0 items-end gap-1 border-b border-[#D1D5DB] bg-[#F3F4F6] px-3 pt-1.5"
      >
        {TABS.map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onTabChange(tab.id)}
              className={`relative -mb-px flex items-center gap-1.5 rounded-t border px-3 py-1.5 text-xs font-medium transition ${
                isActive
                  ? "border-[#D1D5DB] border-b-white bg-white font-semibold text-[#107C41]"
                  : "border-transparent bg-transparent text-[#4B5563] hover:bg-white/60 hover:text-[#111827]"
              }`}
            >
              {isActive ? (
                <span className="absolute inset-x-0 top-0 h-[2px] rounded-t bg-[#107C41]" />
              ) : null}
              <Icon className="h-3.5 w-3.5" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </nav>

      {/* 3. Classic Excel Formula Bar (fx) */}
      <div className="flex h-9 shrink-0 items-center border-b border-[#D1D5DB] bg-white px-2 text-xs">
        <div
          title="Active cell reference"
          className="flex h-6 w-20 shrink-0 items-center justify-center rounded-sm border border-[#D1D5DB] bg-[#F9FAFB] font-mono text-[11px] font-medium text-[#374151] tabular-nums"
        >
          {isFormulaMode ? "fx" : activeCell?.ref || "A1"}
        </div>

        <div className="mx-2 flex h-6 items-center border-r border-[#D1D5DB] pr-2 font-serif text-sm font-semibold italic text-[#107C41]">
          fx
        </div>

        <div className="flex min-w-0 flex-1 items-center gap-2">
          <input
            type="text"
            readOnly
            value={displayBarText}
            placeholder="Select a cell in the grid or generate an Excel formula..."
            className="h-6 w-full truncate bg-transparent font-mono text-xs text-[#111827] outline-none placeholder:font-sans placeholder:text-[#9CA3AF]"
          />
          {displayBarText ? (
            <button
              type="button"
              onClick={handleCopyFormulaBar}
              className="inline-flex h-6 shrink-0 items-center gap-1 rounded border border-[#D1D5DB] bg-[#F3F4F6] px-2 text-[11px] font-medium text-[#374151] hover:bg-[#E5E7EB]"
            >
              {copiedFormula ? (
                <>
                  <Check className="h-3 w-3 text-[#107C41]" />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="h-3 w-3" />
                  Copy
                </>
              )}
            </button>
          ) : null}
        </div>
      </div>

      {/* 4. Main Worksheet / Studio Content */}
      <main className="min-h-0 flex-1 overflow-auto bg-white">{children}</main>

      {/* 5. Bottom Excel Status Bar */}
      <footer className="flex h-7 shrink-0 items-center justify-between border-t border-[#D1D5DB] bg-[#F3F4F6] px-3 text-[11px] text-[#4B5563]">
        <div className="flex items-center gap-3">
          <span className="inline-flex items-center gap-1.5 font-medium text-[#111827]">
            <span className="h-2 w-2 rounded-full bg-[#107C41]" />
            Ready
          </span>
          {activeWorkbook ? (
            <>
              <span className="h-3 w-px bg-[#D1D5DB]" />
              <span className="rounded-sm border border-[#D1D5DB] bg-white px-2 py-0.5 font-medium text-[#107C41]">
                {activeWorkbook.active_sheet}
              </span>
              {activeWorkbook.cleaned_filename ? (
                <span className="text-[#185ABD]">
                  Cleaned copy available ({activeWorkbook.cleaned_filename})
                </span>
              ) : null}
            </>
          ) : null}
        </div>

        <div className="flex items-center gap-4 font-mono tabular-nums">
          <span>
            Rows: <strong className="text-[#111827]">{activeWorkbook?.row_count ?? 0}</strong>
          </span>
          <span>
            Columns:{" "}
            <strong className="text-[#111827]">{activeWorkbook?.column_count ?? 0}</strong>
          </span>
        </div>
      </footer>
    </div>
  );
}
