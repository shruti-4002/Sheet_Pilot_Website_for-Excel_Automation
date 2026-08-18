import React, { useEffect, useState } from "react";
import {
  CheckCircle2,
  Download,
  Loader2,
  Play,
  Sparkles,
} from "lucide-react";
import {
  cleanWorkbook,
  downloadCleanedWorkbook,
  getTaskStatus,
} from "../api/client";

export default function DataCleanerPage({ workbook, onWorkbookUpdated }) {
  const [rules, setRules] = useState({
    trim_whitespace: true,
    drop_duplicates: true,
    standardize_dates: true,
    fill_missing_numeric: true,
    normalize_email_casing: true,
  });

  const [taskId, setTaskId] = useState(null);
  const [taskState, setTaskState] = useState(null);
  const [running, setRunning] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState("");

  // Restore latest cleaning task summary if workbook already has one
  useEffect(() => {
    setError("");
    const latestTask = workbook?.cleaning_tasks?.[0];
    if (latestTask && latestTask.celery_task_id && !taskId) {
      getTaskStatus(latestTask.celery_task_id)
        .then((res) => setTaskState(res))
        .catch(() => {});
    } else if (!latestTask) {
      setTaskState(null);
    }
  }, [workbook?.id]);

  // Poll Celery task status until SUCCESS or FAILURE
  useEffect(() => {
    if (!taskId) return;
    let active = true;
    const interval = setInterval(async () => {
      try {
        const res = await getTaskStatus(taskId);
        if (!active) return;
        setTaskState(res);

        if (res.status === "SUCCESS") {
          setRunning(false);
          clearInterval(interval);
          onWorkbookUpdated?.();
        } else if (res.status === "FAILURE") {
          setRunning(false);
          setError(res.error || "Cleaning task failed.");
          clearInterval(interval);
        }
      } catch (err) {
        if (!active) return;
        setRunning(false);
        setError(err.message || "Failed to poll cleaning task status.");
        clearInterval(interval);
      }
    }, 1000);

    return () => {
      active = false;
      clearInterval(interval);
    };
  }, [taskId]);

  const handleToggleRule = (key) => {
    setRules((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleRunCleaning = async () => {
    if (!workbook?.id) return;
    setRunning(true);
    setError("");
    try {
      const payloadRules = {
        trim_whitespace: rules.trim_whitespace,
        drop_duplicates: rules.drop_duplicates,
        standardize_dates: rules.standardize_dates,
        fill_missing_strategy: rules.fill_missing_numeric
          ? "numeric_median"
          : "none",
        normalize_email_casing: rules.normalize_email_casing,
        drop_empty_rows: true,
        sheet_name: workbook.active_sheet,
      };
      const queued = await cleanWorkbook(workbook.id, payloadRules);
      setTaskId(queued.task_id);
      setTaskState({
        task_id: queued.task_id,
        status: queued.status,
        change_report: [],
        summary: {},
      });
    } catch (err) {
      setRunning(false);
      setError(err.message || "Unable to start cleaning job.");
    }
  };

  const handleDownload = async () => {
    if (!workbook?.id) return;
    setDownloading(true);
    setError("");
    try {
      await downloadCleanedWorkbook(
        workbook.id,
        workbook.cleaned_filename || `cleaned_${workbook.original_filename}`
      );
    } catch (err) {
      setError(err.message || "Download failed.");
    } finally {
      setDownloading(false);
    }
  };

  const summary = taskState?.summary || {};
  const changeReport = taskState?.change_report || [];
  const canDownload =
    Boolean(workbook?.cleaned_filename) || taskState?.status === "SUCCESS";

  return (
    <div className="flex h-full flex-col gap-3 p-3">
      {/* Top Hygiene Rules + Action Bar */}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
        <div className="rounded border border-[#D1D5DB] bg-[#F9FAFB] p-3 lg:col-span-8">
          <div className="mb-2.5 flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <Sparkles className="h-4 w-4 text-[#107C41]" />
              <h2 className="text-xs font-bold uppercase tracking-wide text-[#111827]">
                Spreadsheet Hygiene Rules
              </h2>
            </div>
            <span className="text-[11px] text-[#6B7280]">
              Executed asynchronously via Celery + pandas
            </span>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {[
              {
                key: "trim_whitespace",
                label: "1. Trim Spaces",
                desc: "Strip leading/trailing whitespace in text cells",
              },
              {
                key: "normalize_email_casing",
                label: "2. Normalize Email Casing",
                desc: "Lowercase all addresses in email columns",
              },
              {
                key: "standardize_dates",
                label: "3. Standardize Dates",
                desc: "Normalize mixed date strings to YYYY-MM-DD",
              },
              {
                key: "drop_duplicates",
                label: "4. Remove Duplicates",
                desc: "Deduplicate after normalizing case, spaces & dates",
              },
              {
                key: "fill_missing_numeric",
                label: "5. Fill Missing Numeric Values",
                desc: "Impute blank numeric cells with column median",
              },
            ].map((item) => (
              <label
                key={item.key}
                className={`flex cursor-pointer items-start gap-2 rounded border p-2.5 transition ${
                  rules[item.key]
                    ? "border-[#107C41] bg-[#E6F4EC]/40"
                    : "border-[#D1D5DB] bg-white"
                }`}
              >
                <input
                  type="checkbox"
                  checked={rules[item.key]}
                  onChange={() => handleToggleRule(item.key)}
                  className="mt-0.5 h-4 w-4 accent-[#107C41]"
                />
                <div>
                  <div className="text-xs font-semibold text-[#111827]">
                    {item.label}
                  </div>
                  <div className="text-[11px] text-[#6B7280]">{item.desc}</div>
                </div>
              </label>
            ))}
          </div>
        </div>

        {/* Actions & Export Card */}
        <div className="flex flex-col justify-between gap-3 rounded border border-[#D1D5DB] bg-white p-3 lg:col-span-4">
          <div>
            <div className="text-xs font-bold uppercase tracking-wide text-[#111827]">
              Run & Export Styled Workbook
            </div>
            <p className="mt-1 text-[11px] text-[#6B7280]">
              Exports a formatted <span className="font-mono">.xlsx</span> with{" "}
              <span className="font-mono">#107C41</span> green headers and auto-fitted column widths.
            </p>
          </div>

          <div className="flex flex-col gap-2">
            <button
              type="button"
              onClick={handleRunCleaning}
              disabled={running || !workbook?.id}
              className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded border border-[#185ABD] bg-[#185ABD] px-4 text-xs font-semibold text-white transition hover:bg-[#134896] disabled:opacity-60"
            >
              {running ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Cleaning in Progress ({taskState?.status || "PENDING"})...
                </>
              ) : (
                <>
                  <Play className="h-3.5 w-3.5" />
                  Run Cleaning Pipeline
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handleDownload}
              disabled={!canDownload || downloading}
              className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded bg-[#107C41] px-4 text-xs font-semibold text-white transition hover:bg-[#0C5E31] disabled:cursor-not-allowed disabled:bg-[#9CA3AF]"
            >
              <Download className="h-4 w-4" />
              {downloading ? "Downloading..." : "Download Cleaned .xlsx"}
            </button>
          </div>
        </div>
      </div>

      {error ? (
        <div className="rounded border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-800">
          {error}
        </div>
      ) : null}

      {/* Summary Strip */}
      {taskState ? (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
          {[
            { label: "Status", value: taskState.status },
            { label: "Rows Before", value: summary.rows_before ?? "—" },
            { label: "Rows After", value: summary.rows_after ?? "—" },
            { label: "Cells Modified", value: summary.cells_modified ?? 0 },
            {
              label: "Duplicates Removed",
              value: summary.duplicates_removed ?? 0,
            },
          ].map((kpi) => (
            <div
              key={kpi.label}
              className="rounded border border-[#D1D5DB] bg-[#F9FAFB] px-3 py-2"
            >
              <div className="text-[11px] text-[#6B7280]">{kpi.label}</div>
              <div className="mt-0.5 flex items-center gap-1.5 font-mono text-sm font-bold text-[#111827] tabular-nums">
                {kpi.label === "Status" && kpi.value === "SUCCESS" ? (
                  <CheckCircle2 className="h-3.5 w-3.5 text-[#107C41]" />
                ) : null}
                <span>{kpi.value}</span>
              </div>
            </div>
          ))}
        </div>
      ) : null}

      {/* Change Report Diff Table */}
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="mb-1.5 flex items-center justify-between text-xs">
          <span className="font-semibold text-[#111827]">
            Cell-Level Change Report Diff Table
          </span>
          <span className="font-mono text-[11px] text-[#6B7280] tabular-nums">
            {changeReport.length} logged cell change(s)
            {summary.removed_rows_detail?.length
              ? ` · ${summary.removed_rows_detail.length} duplicate/empty row(s) removed`
              : ""}
          </span>
        </div>

        <div className="flex-1 overflow-auto border border-[#D1D5DB] bg-white">
          <table className="w-full border-collapse text-left text-xs">
            <thead className="sticky top-0 z-10 bg-[#F3F4F6] text-[11px] font-semibold text-[#374151]">
              <tr>
                <th className="w-20 border-b border-r border-[#D1D5DB] px-3 py-2 font-mono">
                  Row
                </th>
                <th className="border-b border-r border-[#D1D5DB] px-3 py-2">
                  Column
                </th>
                <th className="border-b border-r border-[#D1D5DB] px-3 py-2">
                  Old Value
                </th>
                <th className="border-b border-r border-[#D1D5DB] px-3 py-2">
                  New Value
                </th>
                <th className="border-b border-[#D1D5DB] px-3 py-2">Rule</th>
              </tr>
            </thead>
            <tbody>
              {changeReport.length === 0 ? (
                <tr>
                  <td
                    colSpan={5}
                    className="px-4 py-10 text-center text-xs text-[#6B7280]"
                  >
                    {running
                      ? "Processing cleaning pipeline..."
                      : "Select hygiene rules above and click Run Cleaning Pipeline to inspect cell-by-cell diffs."}
                  </td>
                </tr>
              ) : (
                changeReport.map((item, idx) => (
                  <tr
                    key={`${item.row}-${item.column}-${idx}`}
                    className={idx % 2 === 1 ? "bg-[#F9FAFB]" : "bg-white"}
                  >
                    <td className="border-b border-r border-[#D1D5DB] px-3 py-1.5 font-mono text-[#4B5563] tabular-nums">
                      {item.row}
                    </td>
                    <td className="border-b border-r border-[#D1D5DB] px-3 py-1.5 font-medium text-[#111827]">
                      {item.column}
                    </td>
                    <td className="border-b border-r border-[#D1D5DB] bg-red-50/60 px-3 py-1.5 font-mono text-red-800">
                      {item.old_value === null || item.old_value === undefined
                        ? "NULL"
                        : JSON.stringify(item.old_value)}
                    </td>
                    <td className="border-b border-r border-[#D1D5DB] bg-[#E6F4EC]/50 px-3 py-1.5 font-mono text-[#0C5E31]">
                      {item.new_value === null || item.new_value === undefined
                        ? "REMOVED / NULL"
                        : JSON.stringify(item.new_value)}
                    </td>
                    <td className="border-b border-[#D1D5DB] px-3 py-1.5">
                      <span className="rounded border border-[#D1D5DB] bg-[#F3F4F6] px-1.5 py-0.5 font-mono text-[11px] text-[#374151]">
                        {item.reason}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
