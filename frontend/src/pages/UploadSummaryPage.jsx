import React, { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  FileSpreadsheet,
  Loader2,
  Sparkles,
  TableProperties,
  Upload,
} from "lucide-react";
import { getDashboard } from "../api/client";
import DataGrid from "../components/DataGrid";

export default function UploadSummaryPage({
  workbook,
  onUploadFile,
  uploading,
  onLoadSample,
  loadingSample,
  uploadError,
  activeCell,
  onCellSelect,
  useCleaned,
  onToggleUseCleaned,
  pageOffset = 0,
  pageSize = 200,
  onPageChange,
}) {
  const [isDragging, setIsDragging] = useState(false);
  const [dashboard, setDashboard] = useState(null);
  const [dashLoading, setDashLoading] = useState(false);

  useEffect(() => {
    if (!workbook?.id) {
      setDashboard(null);
      return;
    }
    let cancelled = false;
    setDashLoading(true);
    getDashboard(workbook.id, { useCleaned })
      .then((data) => {
        if (!cancelled) setDashboard(data);
      })
      .catch(() => {
        if (!cancelled) setDashboard(null);
      })
      .finally(() => {
        if (!cancelled) setDashLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [workbook?.id, workbook?.status, useCleaned]);

  const handleDrop = (e) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer?.files?.[0];
    if (file) {
      onUploadFile(file);
    }
  };

  const handleBrowse = (e) => {
    const file = e.target.files?.[0];
    if (file) {
      onUploadFile(file);
    }
    e.target.value = "";
  };

  const missingAudit = useMemo(() => {
    if (!dashboard?.missing_by_column) return [];
    return Object.entries(dashboard.missing_by_column).map(([col, count]) => ({
      col,
      count,
    }));
  }, [dashboard]);

  const aiBriefBullets = useMemo(() => {
    if (!workbook) return [];
    const bullets = [];
    const totalRows = dashboard?.kpis?.total_rows ?? workbook.row_count;
    const totalCols = dashboard?.kpis?.total_columns ?? workbook.column_count;
    const missingCells = dashboard?.kpis?.missing_cells ?? 0;
    const dupRows = dashboard?.kpis?.duplicate_rows ?? 0;
    const completeness = dashboard?.kpis?.completeness_pct ?? 100;

    bullets.push(
      `Worksheet "${workbook.active_sheet}" contains ${totalRows} rows across ${totalCols} columns (${completeness}% cell completeness).`
    );

    if (dashboard?.numeric_summary) {
      const idCols = new Set(dashboard.id_columns || []);
      const scoreCols = new Set(dashboard.score_columns || []);
      const numericEntries = Object.entries(dashboard.numeric_summary).filter(
        ([col]) => !idCols.has(col)
      );
      if (numericEntries.length > 0) {
        const [colName, stats] = numericEntries[0];
        if (stats?.sum !== null && stats?.mean !== null) {
          if (scoreCols.has(colName)) {
            bullets.push(
              `Primary metric "${colName}" averages ${Number(stats.mean).toLocaleString()} (median ${Number(stats.median ?? stats.mean).toLocaleString()}, range ${stats.min}–${stats.max}).`
            );
          } else {
            bullets.push(
              `Primary numeric field "${colName}" totals ${Number(stats.sum).toLocaleString()} (average ${Number(stats.mean).toLocaleString()}, range ${stats.min}–${stats.max}).`
            );
          }
        }
      }
    }

    if (dashboard?.categorical_summary) {
      const idCols = new Set(dashboard.id_columns || []);
      const dateCols = new Set(dashboard.date_columns || []);
      const catEntries = Object.entries(dashboard.categorical_summary);
      const highlight = catEntries.find(
        ([col, items]) =>
          items.length > 0 &&
          !idCols.has(col) &&
          !dateCols.has(col) &&
          !/(^id$|_id$|id$|name|email|e-mail|date|time|phone|mobile)/i.test(col)
      );
      if (highlight) {
        const [colName, items] = highlight;
        const top = items[0];
        bullets.push(
          `Top segment in "${colName}" is "${top.value}" (${top.count} records).`
        );
      }
    }

    if (missingCells > 0 || dupRows > 0) {
      bullets.push(
        `Hygiene alert: detected ${missingCells} missing cell(s) and ${dupRows} duplicate row(s). Run Clean & Export to standardize.`
      );
    } else {
      bullets.push("Data hygiene check passed: zero missing cells and zero duplicate rows.");
    }

    return bullets;
  }, [workbook, dashboard]);

  if (!workbook) {
    return (
      <div className="flex h-full items-center justify-center bg-[#F9FAFB] p-6">
        <div className="w-full max-w-2xl rounded border border-[#D1D5DB] bg-white shadow-sm">
          {/* Card Header */}
          <div className="flex items-center justify-between border-b border-[#D1D5DB] bg-[#F3F4F6] px-5 py-3">
            <div className="flex items-center gap-2">
              <TableProperties className="h-4 w-4 text-[#107C41]" />
              <h1 className="text-sm font-bold text-[#111827]">
                Start Workspace
              </h1>
            </div>
            <span className="font-mono text-[11px] text-[#6B7280]">
              0 workbooks loaded
            </span>
          </div>

          <div className="space-y-5 p-6">
            {/* Primary Option: Drag & Drop / Upload */}
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={handleDrop}
              className={`flex flex-col items-center justify-center rounded border-2 border-dashed px-6 py-8 text-center transition ${
                isDragging
                  ? "border-[#107C41] bg-[#E6F4EC]/60"
                  : "border-[#D1D5DB] bg-[#F9FAFB]"
              }`}
            >
              <div className="mb-3 flex h-11 w-11 items-center justify-center rounded border border-[#D1D5DB] bg-white text-[#107C41]">
                <Upload className="h-5 w-5" />
              </div>
              <p className="text-sm font-semibold text-[#111827]">
                Upload your Excel or CSV spreadsheet
              </p>
              <p className="mt-1 text-xs text-[#6B7280]">
                Drag and drop an <span className="font-mono">.xlsx</span>,{" "}
                <span className="font-mono">.xlsm</span>, or{" "}
                <span className="font-mono">.csv</span> file here, or browse from your computer.
              </p>

              <label className="mt-4 inline-flex cursor-pointer items-center gap-2 rounded bg-[#107C41] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#0C5E31]">
                <FileSpreadsheet className="h-4 w-4" />
                {uploading ? "Uploading Workbook..." : "Choose .xlsx or .csv File"}
                <input
                  type="file"
                  accept=".xlsx,.xlsm,.csv"
                  onChange={handleBrowse}
                  disabled={uploading || loadingSample}
                  className="hidden"
                />
              </label>
            </div>

            {uploadError ? (
              <div className="rounded border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-800">
                {uploadError}
              </div>
            ) : null}

            {/* Secondary Option: Load Sample Sheet */}
            <div className="flex flex-col items-start justify-between gap-3 rounded border border-[#D1D5DB] bg-[#F9FAFB] px-4 py-3.5 sm:flex-row sm:items-center">
              <div>
                <p className="text-xs font-semibold text-[#111827]">
                  Don&apos;t have an Excel sheet? Wanna try?
                </p>
                <p className="mt-0.5 text-[11px] text-[#6B7280]">
                  Load a realistic 25-row sales leads sheet with messy spaces, duplicates, mixed dates, and missing cells.
                </p>
              </div>
              <button
                type="button"
                disabled={loadingSample || uploading}
                onClick={() => onLoadSample?.()}
                className="inline-flex shrink-0 items-center gap-1.5 rounded border border-[#107C41] bg-white px-3.5 py-2 text-xs font-semibold text-[#107C41] transition hover:bg-[#E6F4EC] disabled:opacity-60"
              >
                {loadingSample ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Loading Sample...
                  </>
                ) : (
                  <>
                    <Sparkles className="h-3.5 w-3.5" />
                    Load Sample Sheet (Q4_Customer_Leads.xlsx)
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col gap-3 p-3">
      {/* Drag-and-drop Upload Bar */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={handleDrop}
        className={`flex flex-wrap items-center justify-between gap-3 rounded border px-4 py-2.5 transition ${
          isDragging
            ? "border-[#107C41] bg-[#E6F4EC]"
            : "border-dashed border-[#D1D5DB] bg-[#F9FAFB]"
        }`}
      >
        <div className="flex items-center gap-3">
          <div className="flex h-8 w-8 items-center justify-center rounded border border-[#D1D5DB] bg-white text-[#107C41]">
            <Upload className="h-4 w-4" />
          </div>
          <div>
            <p className="text-xs font-semibold text-[#111827]">
              Drag and drop an <span className="font-mono">.xlsx</span>,{" "}
              <span className="font-mono">.xlsm</span>, or{" "}
              <span className="font-mono">.csv</span> file here
            </p>
            <p className="text-[11px] text-[#6B7280]">
              Files are parsed with openpyxl and stored for AI formulas, cleaning, and analytics.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {workbook?.cleaned_filename ? (
            <div className="flex items-center rounded border border-[#D1D5DB] bg-white p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => onToggleUseCleaned(false)}
                className={`rounded-sm px-2 py-1 font-medium ${
                  !useCleaned
                    ? "bg-[#111827] text-white"
                    : "text-[#4B5563] hover:text-[#111827]"
                }`}
              >
                Original
              </button>
              <button
                type="button"
                onClick={() => onToggleUseCleaned(true)}
                className={`rounded-sm px-2 py-1 font-medium ${
                  useCleaned
                    ? "bg-[#107C41] text-white"
                    : "text-[#4B5563] hover:text-[#111827]"
                }`}
              >
                Cleaned
              </button>
            </div>
          ) : null}

          <button
            type="button"
            disabled={loadingSample || uploading}
            onClick={() => onLoadSample?.()}
            className="inline-flex h-7 items-center gap-1 rounded border border-[#D1D5DB] bg-white px-2.5 text-xs font-medium text-[#374151] transition hover:border-[#107C41] hover:text-[#107C41] disabled:opacity-60"
          >
            {loadingSample ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Loading...
              </>
            ) : (
              <>
                <Sparkles className="h-3.5 w-3.5 text-[#107C41]" />
                Try Sample Sheet
              </>
            )}
          </button>

          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded bg-[#107C41] px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-[#0C5E31]">
            <FileSpreadsheet className="h-3.5 w-3.5" />
            {uploading ? "Uploading..." : "Choose File"}
            <input
              type="file"
              accept=".xlsx,.xlsm,.csv"
              onChange={handleBrowse}
              disabled={uploading}
              className="hidden"
            />
          </label>
        </div>
      </div>

      {uploadError ? (
        <div className="rounded border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-800">
          {uploadError}
        </div>
      ) : null}

      {/* Main Grid + Right-Hand Sheet Intelligence Brief */}
      <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 lg:grid-cols-12">
        <div className="flex min-h-0 flex-col lg:col-span-8">
          <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-[#111827]">
              Worksheet Preview{" "}
              <span className="font-normal text-[#6B7280]">
                ({workbook?.original_filename || "No workbook selected"})
              </span>
            </span>

            <div className="flex items-center gap-2 font-mono text-[11px] text-[#6B7280] tabular-nums">
              <span>
                Showing{" "}
                {(workbook?.preview_rows?.length ?? 0) > 0
                  ? `${pageOffset + 1}–${pageOffset + workbook.preview_rows.length}`
                  : 0}{" "}
                of {workbook?.row_count ?? 0} rows
              </span>

              {(workbook?.row_count ?? 0) > pageSize && onPageChange ? (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={pageOffset <= 0}
                    onClick={() => onPageChange(Math.max(0, pageOffset - pageSize))}
                    className="rounded border border-[#D1D5DB] bg-white px-2 py-0.5 font-sans text-[11px] font-medium text-[#374151] hover:bg-[#F3F4F6] disabled:opacity-40"
                  >
                    Prev
                  </button>
                  <button
                    type="button"
                    disabled={pageOffset + pageSize >= (workbook?.row_count ?? 0)}
                    onClick={() => onPageChange(pageOffset + pageSize)}
                    className="rounded border border-[#D1D5DB] bg-white px-2 py-0.5 font-sans text-[11px] font-medium text-[#374151] hover:bg-[#F3F4F6] disabled:opacity-40"
                  >
                    Next
                  </button>
                </div>
              ) : null}
            </div>
          </div>

          <DataGrid
            columns={workbook?.columns || []}
            rows={workbook?.preview_rows || []}
            rowOffset={pageOffset}
            activeCell={activeCell}
            onCellSelect={onCellSelect}
            maxHeightClass="flex-1 min-h-[380px] max-h-[calc(100vh-270px)]"
            emptyMessage="Upload an Excel or CSV workbook to preview its cells."
          />
        </div>

        {/* Right-Hand Sheet Intelligence Brief */}
        <aside className="flex flex-col gap-3 rounded border border-[#D1D5DB] bg-[#F9FAFB] p-3 lg:col-span-4">
          <div className="flex items-center justify-between border-b border-[#D1D5DB] pb-2">
            <div className="flex items-center gap-1.5">
              <Sparkles className="h-4 w-4 text-[#107C41]" />
              <h2 className="text-xs font-bold uppercase tracking-wide text-[#111827]">
                Sheet Intelligence Brief
              </h2>
            </div>
            {dashLoading ? (
              <span className="text-[11px] text-[#6B7280]">Analyzing...</span>
            ) : null}
          </div>

          {/* Row / Col Stats */}
          <div className="grid grid-cols-2 gap-2">
            <div className="rounded border border-[#D1D5DB] bg-white p-2.5">
              <div className="text-[11px] font-medium text-[#6B7280]">Total Rows</div>
              <div className="mt-0.5 font-mono text-lg font-bold text-[#111827] tabular-nums">
                {dashboard?.kpis?.total_rows ?? workbook?.row_count ?? 0}
              </div>
            </div>
            <div className="rounded border border-[#D1D5DB] bg-white p-2.5">
              <div className="text-[11px] font-medium text-[#6B7280]">Columns</div>
              <div className="mt-0.5 font-mono text-lg font-bold text-[#111827] tabular-nums">
                {dashboard?.kpis?.total_columns ?? workbook?.column_count ?? 0}
              </div>
            </div>
            <div className="rounded border border-[#D1D5DB] bg-white p-2.5">
              <div className="text-[11px] font-medium text-[#6B7280]">Completeness</div>
              <div className="mt-0.5 font-mono text-lg font-bold text-[#107C41] tabular-nums">
                {dashboard?.kpis?.completeness_pct ?? 100}%
              </div>
            </div>
            <div className="rounded border border-[#D1D5DB] bg-white p-2.5">
              <div className="text-[11px] font-medium text-[#6B7280]">Duplicates</div>
              <div className="mt-0.5 font-mono text-lg font-bold text-[#185ABD] tabular-nums">
                {dashboard?.kpis?.duplicate_rows ?? 0}
              </div>
            </div>
          </div>

          {/* AI Summary Bullets */}
          <div className="rounded border border-[#D1D5DB] bg-white p-3">
            <h3 className="mb-2 text-[11px] font-bold uppercase tracking-wide text-[#374151]">
              Key Observations
            </h3>
            <ul className="space-y-2 text-xs leading-relaxed text-[#374151]">
              {aiBriefBullets.map((bullet, idx) => (
                <li key={idx} className="flex items-start gap-2">
                  <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#107C41]" />
                  <span>{bullet}</span>
                </li>
              ))}
            </ul>
          </div>

          {/* Missing Value Audit */}
          <div className="flex-1 overflow-auto rounded border border-[#D1D5DB] bg-white p-3">
            <h3 className="mb-2 text-[11px] font-bold uppercase tracking-wide text-[#374151]">
              Missing Value Audit
            </h3>
            {missingAudit.length === 0 ? (
              <p className="text-xs text-[#6B7280]">No column audit data yet.</p>
            ) : (
              <div className="space-y-2">
                {missingAudit.map(({ col, count }) => (
                  <div
                    key={col}
                    className="flex items-center justify-between border-b border-[#F3F4F6] pb-1.5 text-xs last:border-b-0"
                  >
                    <span className="truncate font-medium text-[#111827]">{col}</span>
                    {count > 0 ? (
                      <span className="inline-flex items-center gap-1 rounded bg-amber-50 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-amber-800 tabular-nums">
                        <AlertTriangle className="h-3 w-3" />
                        {count} missing
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#107C41]">
                        <CheckCircle2 className="h-3 w-3" />
                        Complete
                      </span>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
