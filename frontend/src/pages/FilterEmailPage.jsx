import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Filter,
  FlaskConical,
  Loader2,
  Mail,
  RotateCcw,
  Send,
  ShieldCheck,
  X,
} from "lucide-react";
import { filterWorkbook, getTaskStatus, sendEmails } from "../api/client";
import DataGrid from "../components/DataGrid";

const PLACEHOLDER_REGEX = /\{\{\s*([^{}]+?)\s*\}\}/g;

function extractPlaceholders(text) {
  const found = [];
  const seen = new Set();
  if (!text) return found;
  let match;
  const regex = new RegExp(PLACEHOLDER_REGEX.source, "g");
  while ((match = regex.exec(text)) !== null) {
    const token = match[1].trim();
    const key = token.toLowerCase();
    if (token && !seen.has(key)) {
      seen.add(key);
      found.push(token);
    }
  }
  return found;
}

function renderPreviewText(template, row) {
  if (!row) return template;
  const lowerLookup = Object.fromEntries(
    Object.entries(row).map(([k, v]) => [k.trim().toLowerCase(), v])
  );
  return template.replace(PLACEHOLDER_REGEX, (_, key) => {
    const cleanKey = key.trim();
    if (cleanKey in row) {
      return row[cleanKey] ?? "";
    }
    const lowerVal = lowerLookup[cleanKey.toLowerCase()];
    return lowerVal ?? "";
  });
}

function buildDynamicDefaults(columns = [], dtypes = {}, rows = []) {
  if (!columns.length) {
    return {
      subject: "Notification",
      body: "Hello,\n\nPlease review the latest update.\n\nBest regards,\nSheetPilot",
      placeholder: "Enter a natural-language filter query...",
      suggestions: [],
    };
  }

  const isNumericCol = (col) => {
    const dt = String(dtypes[col] || "").toLowerCase();
    return dt.includes("int") || dt.includes("float");
  };

  const isIdCol = (col) =>
    /(^id$|_id$|id$|studentid|customerid|userid|orderid|empid|roll|reg_?no|code$)/i.test(
      col
    );

  const nameCol =
    columns.find(
      (c) =>
        !isIdCol(c) &&
        /name|student_?name|customer_?name|client|member|employee/i.test(c)
    ) ||
    columns.find(
      (c) =>
        !isIdCol(c) &&
        !isNumericCol(c) &&
        !/email|e-mail|date|time|phone|mobile/i.test(c)
    ) ||
    columns.find((c) => !isIdCol(c)) ||
    columns[0];

  const catCol =
    columns.find(
      (c) =>
        c !== nameCol &&
        !isIdCol(c) &&
        !isNumericCol(c) &&
        !/email|e-mail|date|time|phone|mobile/i.test(c)
    ) || null;

  const numCol =
    columns.find((c) => c !== nameCol && isNumericCol(c) && !isIdCol(c)) || null;

  // Prefer status/category + metric, or up to 2 meaningful non-ID columns
  const meaningfulCols = [catCol, numCol].filter(Boolean);
  if (meaningfulCols.length < 2) {
    const extraCol = columns.find(
      (c) =>
        c !== nameCol &&
        !meaningfulCols.includes(c) &&
        !isIdCol(c) &&
        !/email|e-mail|date|time|phone|mobile/i.test(c)
    );
    if (extraCol) meaningfulCols.push(extraCol);
  }

  const subject = meaningfulCols[0]
    ? `Update for {{${nameCol}}} — {{${meaningfulCols[0]}}}`
    : `Update for {{${nameCol}}}`;

  const detailLine =
    meaningfulCols.length >= 2
      ? `Here is your current summary (${meaningfulCols[0]}: {{${meaningfulCols[0]}}}, ${meaningfulCols[1]}: {{${meaningfulCols[1]}}}).`
      : meaningfulCols.length === 1
      ? `Your current ${meaningfulCols[0]} status is {{${meaningfulCols[0]}}}.`
      : `We are reaching out regarding your record in the active sheet.`;

  const body = `Hi {{${nameCol}}},\n\n${detailLine}\n\nPlease reply if you have any questions.\n\nBest regards,\nSheetPilot`;

  // Dynamic filter placeholder & quick chips
  const sampleCatVal = catCol
    ? rows.find((r) => r?.[catCol] !== null && r?.[catCol] !== undefined)?.[catCol]
    : null;
  const sampleNumVal = numCol
    ? rows.find((r) => typeof r?.[numCol] === "number")?.[numCol]
    : null;

  const suggestions = [];
  if (catCol && sampleCatVal !== null && numCol && sampleNumVal !== null) {
    suggestions.push(
      `${numCol} < ${sampleNumVal} or ${catCol} is ${sampleCatVal}`,
      `${catCol} is ${sampleCatVal} and ${numCol} >= ${sampleNumVal}`
    );
  } else if (catCol && sampleCatVal !== null) {
    suggestions.push(`${catCol} is ${sampleCatVal}`);
  } else if (numCol && sampleNumVal !== null) {
    suggestions.push(`${numCol} > ${sampleNumVal}`);
  }

  const placeholder =
    suggestions[0]
      ? `e.g., ${suggestions[0]}`
      : `Filter using columns: ${columns.slice(0, 4).join(", ")}`;

  return { subject, body, placeholder, suggestions };
}

export default function FilterEmailPage({
  workbook,
  activeCell,
  onCellSelect,
  useCleaned,
  onToggleUseCleaned,
}) {
  const baseColumns = workbook?.columns || [];
  const baseRows = workbook?.preview_rows || [];
  const dtypes = workbook?.dtypes || {};

  const dynamicDefaults = useMemo(
    () => buildDynamicDefaults(baseColumns, dtypes, baseRows),
    [workbook?.id, baseColumns.join("|")]
  );

  const [query, setQuery] = useState("");
  const [filtering, setFiltering] = useState(false);
  const [filterError, setFilterError] = useState("");
  const [filterResult, setFilterResult] = useState(null);

  const [selectedIndices, setSelectedIndices] = useState(new Set());

  const [subjectTemplate, setSubjectTemplate] = useState(dynamicDefaults.subject);
  const [bodyTemplate, setBodyTemplate] = useState(dynamicDefaults.body);
  const [focusedField, setFocusedField] = useState("body");
  const subjectInputRef = useRef(null);
  const bodyInputRef = useRef(null);

  const [showConfirmModal, setShowConfirmModal] = useState(false);
  const [confirmText, setConfirmText] = useState("");
  const [testEmail, setTestEmail] = useState("");
  const [testingEmail, setTestingEmail] = useState(false);
  const [testResultMsg, setTestResultMsg] = useState("");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState("");
  const [dispatchReceipt, setDispatchReceipt] = useState(null);
  const [dispatchLogs, setDispatchLogs] = useState(null);

  const displayedRows = filterResult?.rows ?? baseRows;
  const displayedColumns = filterResult?.columns ?? baseColumns;
  const imputedColumns =
    filterResult?.imputed_columns ?? workbook?.imputed_columns ?? {};
  const imputedRowIndices =
    filterResult?.imputed_row_indices ?? workbook?.imputed_row_indices ?? {};
  const [includeImputedRows, setIncludeImputedRows] = useState(false);

  const GRID_PAGE_SIZE = 100;
  const [gridPageOffset, setGridPageOffset] = useState(0);

  // Reset templates & filter state cleanly whenever workbook or dataset source changes
  useEffect(() => {
    setQuery("");
    setFilterResult(null);
    setFilterError("");
    setGridPageOffset(0);
    setIncludeImputedRows(false);
    setDispatchReceipt(null);
    setDispatchLogs(null);
    setSubjectTemplate(dynamicDefaults.subject);
    setBodyTemplate(dynamicDefaults.body);
    setSelectedIndices(new Set(baseRows.map((_, idx) => idx)));
  }, [workbook?.id, useCleaned, dynamicDefaults.subject, dynamicDefaults.body]);

  // Poll email task logs after dispatch
  useEffect(() => {
    if (!dispatchReceipt?.task_id) return;
    let active = true;
    const timer = setInterval(async () => {
      try {
        const res = await getTaskStatus(dispatchReceipt.task_id);
        if (!active) return;
        setDispatchLogs(res);
        if (res.status === "SUCCESS" || res.status === "FAILURE") {
          clearInterval(timer);
        }
      } catch {
        clearInterval(timer);
      }
    }, 1000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [dispatchReceipt?.task_id]);

  // Strict Placeholder Validation against active sheet columns
  const invalidPlaceholders = useMemo(() => {
    const validLower = new Set(
      displayedColumns.map((c) => String(c).trim().toLowerCase())
    );
    const referenced = [
      ...extractPlaceholders(subjectTemplate),
      ...extractPlaceholders(bodyTemplate),
    ];
    const invalid = [];
    const seen = new Set();
    for (const token of referenced) {
      const key = token.toLowerCase();
      if (!validLower.has(key) && !seen.has(key)) {
        seen.add(key);
        invalid.push(token);
      }
    }
    return invalid;
  }, [subjectTemplate, bodyTemplate, displayedColumns]);

  // Warn if any template placeholder references a column that had median-imputed values
  const imputedPlaceholdersUsed = useMemo(() => {
    const referenced = [
      ...extractPlaceholders(subjectTemplate),
      ...extractPlaceholders(bodyTemplate),
    ];
    const imputedLower = Object.fromEntries(
      Object.entries(imputedColumns).map(([k, v]) => [k.trim().toLowerCase(), { col: k, count: v }])
    );
    const warnings = [];
    const seen = new Set();
    for (const token of referenced) {
      const info = imputedLower[token.toLowerCase()];
      if (info && info.count > 0 && !seen.has(info.col)) {
        seen.add(info.col);
        warnings.push(info);
      }
    }
    return warnings;
  }, [subjectTemplate, bodyTemplate, imputedColumns]);

  const autoSkippedRowSet = useMemo(() => {
    const skipped = new Set();
    for (const info of imputedPlaceholdersUsed) {
      const indices = imputedRowIndices[info.col] || [];
      for (const idx of indices) {
        skipped.add(idx);
      }
    }
    return skipped;
  }, [imputedPlaceholdersUsed, imputedRowIndices]);

  const effectiveSelectedIndices = useMemo(() => {
    if (includeImputedRows || autoSkippedRowSet.size === 0) {
      return selectedIndices;
    }
    const filtered = new Set();
    for (const idx of selectedIndices) {
      if (!autoSkippedRowSet.has(idx)) {
        filtered.add(idx);
      }
    }
    return filtered;
  }, [selectedIndices, autoSkippedRowSet, includeImputedRows]);

  const autoSkippedCount = useMemo(() => {
    if (includeImputedRows || autoSkippedRowSet.size === 0) return 0;
    let count = 0;
    for (const idx of selectedIndices) {
      if (autoSkippedRowSet.has(idx)) count += 1;
    }
    return count;
  }, [selectedIndices, autoSkippedRowSet, includeImputedRows]);

  const handleApplyFilter = async (e) => {
    e?.preventDefault();
    if (!workbook?.id || !query.trim()) return;
    setFiltering(true);
    setFilterError("");
    try {
      const res = await filterWorkbook(workbook.id, {
        query: query.trim(),
        sheet_name: workbook.active_sheet,
        use_cleaned: useCleaned,
        limit: null,
      });
      setFilterResult(res);
      setGridPageOffset(0);
      setSelectedIndices(new Set(res.rows.map((_, idx) => idx)));
    } catch (err) {
      setFilterError(err.message || "Failed to filter workbook.");
    } finally {
      setFiltering(false);
    }
  };

  const handleResetFilter = () => {
    setQuery("");
    setFilterResult(null);
    setFilterError("");
    setGridPageOffset(0);
    setSelectedIndices(new Set(baseRows.map((_, idx) => idx)));
  };

  const handleToggleRow = (rowIdx) => {
    setSelectedIndices((prev) => {
      const next = new Set(prev);
      if (next.has(rowIdx)) {
        next.delete(rowIdx);
      } else {
        next.add(rowIdx);
      }
      return next;
    });
  };

  const handleToggleAll = (checked) => {
    if (checked) {
      setSelectedIndices(new Set(displayedRows.map((_, idx) => idx)));
    } else {
      setSelectedIndices(new Set());
    }
  };

  const pagedRows = useMemo(
    () => displayedRows.slice(gridPageOffset, gridPageOffset + GRID_PAGE_SIZE),
    [displayedRows, gridPageOffset]
  );

  const pagedSelectedIndices = useMemo(() => {
    const next = new Set();
    for (const idx of effectiveSelectedIndices) {
      if (idx >= gridPageOffset && idx < gridPageOffset + GRID_PAGE_SIZE) {
        next.add(idx - gridPageOffset);
      }
    }
    return next;
  }, [effectiveSelectedIndices, gridPageOffset]);

  const selectedRecipients = useMemo(() => {
    const seenEmails = new Set();
    const result = [];
    for (let idx = 0; idx < displayedRows.length; idx += 1) {
      if (!effectiveSelectedIndices.has(idx)) continue;
      const row = displayedRows[idx];
      const rawEmail = row?.Email || row?.email || row?.EMAIL || "";
      const normEmail = typeof rawEmail === "string" ? rawEmail.trim().toLowerCase() : "";
      if (normEmail) {
        if (seenEmails.has(normEmail)) continue;
        seenEmails.add(normEmail);
      }
      result.push(row);
    }
    return result;
  }, [displayedRows, effectiveSelectedIndices]);

  const insertVariableChip = (colName) => {
    const token = `{{${colName}}}`;
    if (focusedField === "subject") {
      setSubjectTemplate(
        (prev) => `${prev}${prev.endsWith(" ") || prev === "" ? "" : " "}${token}`
      );
      subjectInputRef.current?.focus();
    } else {
      setBodyTemplate(
        (prev) => `${prev}${prev.endsWith(" ") || prev === "" ? "" : " "}${token}`
      );
      bodyInputRef.current?.focus();
    }
  };

  const sampleRecipient = selectedRecipients[0] || displayedRows[0] || null;

  const handleSendTestEmail = async () => {
    if (!workbook?.id || !testEmail.trim() || !sampleRecipient) return;
    setTestingEmail(true);
    setTestResultMsg("");
    setSendError("");
    try {
      const testRecipient = {
        ...sampleRecipient,
        email: testEmail.trim(),
      };
      const res = await sendEmails(workbook.id, {
        confirmed: true,
        dry_run_only: true,
        subject_template: subjectTemplate,
        body_template: bodyTemplate,
        recipients: [testRecipient],
        use_cleaned: useCleaned,
      });
      setTestResultMsg(
        `Dry-run test logged for ${testEmail.trim()} (Task ${res.task_id}).`
      );
    } catch (err) {
      setSendError(err.message || "Dry-run test email failed.");
    } finally {
      setTestingEmail(false);
    }
  };

  const handleConfirmSend = async () => {
    if (confirmText.trim() !== "CONFIRM" || !workbook?.id) return;
    if (invalidPlaceholders.length > 0) return;
    setSending(true);
    setSendError("");
    try {
      const res = await sendEmails(workbook.id, {
        confirmed: true,
        dry_run_only: false,
        subject_template: subjectTemplate,
        body_template: bodyTemplate,
        recipients: selectedRecipients,
        use_cleaned: useCleaned,
      });
      setDispatchReceipt(res);
      setShowConfirmModal(false);
      setConfirmText("");
      setTestResultMsg("");
    } catch (err) {
      setSendError(err.message || "Failed to dispatch emails.");
    } finally {
      setSending(false);
    }
  };

  const canOpenConfirmModal =
    selectedRecipients.length > 0 &&
    subjectTemplate.trim().length > 0 &&
    bodyTemplate.trim().length > 0 &&
    invalidPlaceholders.length === 0;

  return (
    <div className="flex h-full flex-col gap-3 p-3">
      {/* Step A: Natural-Language Filter Bar */}
      <form
        onSubmit={handleApplyFilter}
        className="flex flex-col gap-2 rounded border border-[#D1D5DB] bg-[#F9FAFB] p-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1.5">
              <Filter className="h-4 w-4 text-[#107C41]" />
              <h2 className="text-xs font-bold uppercase tracking-wide text-[#111827]">
                Step A — Safe Natural-Language Filter (AND / OR)
              </h2>
            </div>

            <span
              className={`rounded border px-2 py-0.5 font-mono text-[10px] font-semibold ${
                workbook?.cleaned_filename && useCleaned
                  ? "border-[#107C41]/40 bg-[#E6F4EC] text-[#0C5E31]"
                  : "border-[#D1D5DB] bg-white text-[#374151]"
              }`}
            >
              Active Source:{" "}
              {workbook?.cleaned_filename && useCleaned ? "Cleaned" : "Original"} (
              {(workbook?.row_count ?? 0).toLocaleString()} rows)
            </span>

            {workbook?.cleaned_filename && onToggleUseCleaned ? (
              <div className="flex items-center rounded border border-[#D1D5DB] bg-white p-0.5 text-[10px]">
                <button
                  type="button"
                  onClick={() => onToggleUseCleaned(false)}
                  className={`rounded-sm px-2 py-0.5 font-medium ${
                    !useCleaned ? "bg-[#111827] text-white" : "text-[#4B5563]"
                  }`}
                >
                  Original
                </button>
                <button
                  type="button"
                  onClick={() => onToggleUseCleaned(true)}
                  className={`rounded-sm px-2 py-0.5 font-medium ${
                    useCleaned ? "bg-[#107C41] text-white" : "text-[#4B5563]"
                  }`}
                >
                  Cleaned
                </button>
              </div>
            ) : null}
          </div>

          {filterResult ? (
            <span className="font-mono text-[11px] font-semibold text-[#107C41] tabular-nums">
              Matched {filterResult.matched_rows.toLocaleString()} of{" "}
              {filterResult.total_rows.toLocaleString()} rows
            </span>
          ) : (
            <span className="text-[11px] text-[#6B7280]">
              Validated pandas boolean masking (zero eval)
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={dynamicDefaults.placeholder}
            className="h-8 min-w-[260px] flex-1 rounded border border-[#D1D5DB] bg-white px-3 text-xs text-[#111827] outline-none focus:border-[#107C41]"
          />
          <button
            type="submit"
            disabled={filtering || !workbook?.id || !query.trim()}
            className="inline-flex h-8 items-center gap-1.5 rounded bg-[#185ABD] px-3.5 text-xs font-semibold text-white transition hover:bg-[#134896] disabled:opacity-60"
          >
            {filtering ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Filtering...
              </>
            ) : (
              <>
                <Filter className="h-3.5 w-3.5" />
                Apply AI Filter
              </>
            )}
          </button>

          {filterResult ? (
            <button
              type="button"
              onClick={handleResetFilter}
              className="inline-flex h-8 items-center gap-1 rounded border border-[#D1D5DB] bg-white px-2.5 text-xs font-medium text-[#374151] hover:bg-[#F3F4F6]"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset
            </button>
          ) : null}
        </div>

        {dynamicDefaults.suggestions.length > 0 && !filterResult ? (
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className="text-[#6B7280]">Examples:</span>
            {dynamicDefaults.suggestions.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setQuery(s)}
                className="rounded border border-[#D1D5DB] bg-white px-2 py-0.5 text-[#374151] hover:border-[#185ABD] hover:text-[#185ABD]"
              >
                {s}
              </button>
            ))}
          </div>
        ) : null}

        {filterResult?.conditions?.length ? (
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className="font-semibold text-[#4B5563]">Applied rules:</span>
            <span className="rounded bg-[#111827] px-1.5 py-0.5 font-mono text-[10px] font-bold text-white">
              {filterResult.logic || "AND"}
            </span>
            {filterResult.conditions.map((c, idx) => (
              <span
                key={idx}
                className="rounded border border-[#185ABD]/30 bg-[#EFF6FF] px-2 py-0.5 font-mono text-[#185ABD]"
              >
                {c.column} {c.operator} {JSON.stringify(c.value)}
              </span>
            ))}
            {filterResult.model_used ? (
              <span className="ml-auto font-mono text-[10px] text-[#6B7280]">
                Model: {filterResult.model_used}
              </span>
            ) : null}
          </div>
        ) : null}

        {filterError ? (
          <div className="rounded border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-800">
            {filterError}
          </div>
        ) : null}
      </form>

      {/* Main Split: Filtered DataGrid + Step B/C Email Composer */}
      <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 lg:grid-cols-12">
        <div className="flex min-h-0 flex-col lg:col-span-7">
          <div className="mb-1 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-[#111827]">
              Target Recipients Grid
            </span>
            <div className="flex items-center gap-2 font-mono text-[11px] tabular-nums">
              <span className="font-semibold text-[#107C41]">
                {selectedRecipients.length.toLocaleString()} of{" "}
                {displayedRows.length.toLocaleString()} selected
              </span>
              {displayedRows.length > GRID_PAGE_SIZE ? (
                <div className="flex items-center gap-1 text-[#6B7280]">
                  <span>
                    ({gridPageOffset + 1}–
                    {Math.min(gridPageOffset + GRID_PAGE_SIZE, displayedRows.length)})
                  </span>
                  <button
                    type="button"
                    disabled={gridPageOffset <= 0}
                    onClick={() =>
                      setGridPageOffset((prev) => Math.max(0, prev - GRID_PAGE_SIZE))
                    }
                    className="rounded border border-[#D1D5DB] bg-white px-1.5 py-0.5 font-sans text-[10px] font-medium text-[#374151] hover:bg-[#F3F4F6] disabled:opacity-40"
                  >
                    Prev
                  </button>
                  <button
                    type="button"
                    disabled={gridPageOffset + GRID_PAGE_SIZE >= displayedRows.length}
                    onClick={() =>
                      setGridPageOffset((prev) => prev + GRID_PAGE_SIZE)
                    }
                    className="rounded border border-[#D1D5DB] bg-white px-1.5 py-0.5 font-sans text-[10px] font-medium text-[#374151] hover:bg-[#F3F4F6] disabled:opacity-40"
                  >
                    Next
                  </button>
                </div>
              ) : null}
            </div>
          </div>

          <DataGrid
            columns={displayedColumns}
            rows={pagedRows}
            rowOffset={gridPageOffset}
            activeCell={activeCell}
            onCellSelect={onCellSelect}
            selectable
            selectedIndices={pagedSelectedIndices}
            onToggleRow={(localIdx) => handleToggleRow(localIdx + gridPageOffset)}
            onToggleAll={handleToggleAll}
            maxHeightClass="flex-1 min-h-[280px] max-h-[calc(100vh-370px)]"
            emptyMessage="No matching rows found."
          />
        </div>

        {/* Step B & C: Template Editor + Confirmation Trigger */}
        <div className="flex flex-col justify-between gap-3 rounded border border-[#D1D5DB] bg-white p-3 lg:col-span-5">
          <div className="flex flex-col gap-2.5">
            <div className="flex items-center justify-between border-b border-[#D1D5DB] pb-2">
              <div className="flex items-center gap-1.5">
                <Mail className="h-4 w-4 text-[#107C41]" />
                <h3 className="text-xs font-bold uppercase tracking-wide text-[#111827]">
                  Step B — Email Template Composer
                </h3>
              </div>
              <span className="text-[11px] text-[#6B7280]">
                Click chip to insert
              </span>
            </div>

            {/* Dynamic Variable Chips */}
            <div className="flex flex-wrap gap-1.5">
              {displayedColumns.map((col) => (
                <button
                  key={col}
                  type="button"
                  onClick={() => insertVariableChip(col)}
                  className="rounded border border-[#D1D5DB] bg-[#F3F4F6] px-2 py-0.5 font-mono text-[11px] font-medium text-[#111827] hover:border-[#107C41] hover:bg-[#E6F4EC] hover:text-[#0C5E31]"
                >
                  {`{{${col}}}`}
                </button>
              ))}
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-semibold text-[#374151]">
                Subject Template
              </label>
              <input
                ref={subjectInputRef}
                type="text"
                value={subjectTemplate}
                onFocus={() => setFocusedField("subject")}
                onChange={(e) => setSubjectTemplate(e.target.value)}
                className="h-8 w-full rounded border border-[#D1D5DB] px-2.5 text-xs outline-none focus:border-[#107C41]"
              />
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-semibold text-[#374151]">
                Body Template
              </label>
              <textarea
                ref={bodyInputRef}
                rows={5}
                value={bodyTemplate}
                onFocus={() => setFocusedField("body")}
                onChange={(e) => setBodyTemplate(e.target.value)}
                className="w-full rounded border border-[#D1D5DB] p-2.5 text-xs leading-relaxed outline-none focus:border-[#107C41]"
              />
            </div>

            {invalidPlaceholders.length > 0 ? (
              <div className="rounded border border-red-300 bg-red-50 p-2.5 text-xs text-red-800">
                <div className="font-semibold">
                  Invalid placeholder(s):{" "}
                  {invalidPlaceholders.map((p) => `{{${p}}}`).join(", ")}
                </div>
                <div className="mt-1 text-[11px]">
                  Valid columns for this sheet:{" "}
                  <span className="font-mono">
                    {displayedColumns.join(", ")}
                  </span>
                </div>
              </div>
            ) : null}

            {imputedPlaceholdersUsed.length > 0 ? (
              <div className="rounded border border-amber-300 bg-amber-50 p-2.5 text-xs text-amber-900">
                <div className="font-semibold">
                  {autoSkippedCount > 0
                    ? `${autoSkippedCount.toLocaleString()} row(s) with imputed ${imputedPlaceholdersUsed
                        .map((w) => w.col)
                        .join(", ")} auto-skipped`
                    : `Imputed Value Guardrail: ${imputedPlaceholdersUsed
                        .map((w) => `{{${w.col}}} (${w.count} median-imputed)`)
                        .join(", ")}`}
                </div>
                <label className="mt-1.5 inline-flex cursor-pointer items-center gap-1.5 text-[11px] font-medium text-amber-950">
                  <input
                    type="checkbox"
                    checked={includeImputedRows}
                    onChange={(e) => setIncludeImputedRows(e.target.checked)}
                    className="h-3.5 w-3.5 accent-amber-700"
                  />
                  Include rows with median-imputed values anyway
                </label>
              </div>
            ) : null}

            {dispatchReceipt ? (
              <div className="rounded border border-[#107C41]/40 bg-[#E6F4EC]/50 p-2.5 text-xs">
                <div className="flex items-center gap-1.5 font-semibold text-[#0C5E31]">
                  <CheckCircle2 className="h-4 w-4" />
                  <span>{dispatchReceipt.message}</span>
                </div>
                <div className="mt-1 font-mono text-[11px] text-[#374151]">
                  Task: {dispatchReceipt.task_id} · Mode: {dispatchReceipt.mode} · Status:{" "}
                  {dispatchLogs?.status || dispatchReceipt.status}
                </div>
              </div>
            ) : null}
          </div>

          {/* Step C: Review & Send Button */}
          <div className="border-t border-[#D1D5DB] pt-2.5">
            <button
              type="button"
              disabled={!canOpenConfirmModal}
              onClick={() => {
                setSendError("");
                setConfirmText("");
                setTestResultMsg("");
                setShowConfirmModal(true);
              }}
              className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded bg-[#107C41] px-4 text-xs font-semibold text-white transition hover:bg-[#0C5E31] disabled:cursor-not-allowed disabled:bg-[#9CA3AF]"
            >
              <Send className="h-3.5 w-3.5" />
              Review &amp; Send Emails ({selectedRecipients.length})
            </button>
          </div>
        </div>
      </div>

      {/* Step C: Strict Human-in-the-Loop Confirmation Modal */}
      {showConfirmModal ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-lg rounded border border-[#D1D5DB] bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-[#D1D5DB] bg-[#F3F4F6] px-4 py-3">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-[#107C41]" />
                <h3 className="text-sm font-bold text-[#111827]">
                  Human Confirmation Required
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowConfirmModal(false)}
                className="rounded p-1 text-[#6B7280] hover:bg-[#E5E7EB]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3 p-4 text-xs">
              <div className="flex items-start gap-2 rounded border border-amber-300 bg-amber-50 p-2.5 text-amber-900">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <div>
                  Exact recipient count:{" "}
                  <strong className="font-mono tabular-nums">
                    {selectedRecipients.length}
                  </strong>{" "}
                  personalized email(s). If SMTP credentials are empty, SheetPilot
                  logs safely in dry-run mode.
                </div>
              </div>

              {sampleRecipient ? (
                <div className="rounded border border-[#D1D5DB] bg-[#F9FAFB] p-3">
                  <div className="mb-1.5 text-[11px] font-bold uppercase tracking-wide text-[#4B5563]">
                    Live Rendered Preview (Recipient #1)
                  </div>
                  <div className="mb-1 text-[11px] text-[#6B7280]">
                    To:{" "}
                    <span className="font-mono text-[#111827]">
                      {sampleRecipient.Email ||
                        sampleRecipient.email ||
                        "(No Email column value)"}
                    </span>
                  </div>
                  <div className="mb-2 text-xs font-semibold text-[#111827]">
                    Subject: {renderPreviewText(subjectTemplate, sampleRecipient)}
                  </div>
                  <pre className="whitespace-pre-wrap rounded border border-[#D1D5DB] bg-white p-2 font-sans text-xs text-[#374151]">
                    {renderPreviewText(bodyTemplate, sampleRecipient)}
                  </pre>
                </div>
              ) : null}

              {/* Optional Send Test Email to Me (Dry-Run Check) */}
              <div className="rounded border border-[#D1D5DB] bg-[#F9FAFB] p-2.5">
                <label className="mb-1 block text-[11px] font-semibold text-[#374151]">
                  Optional: Send Test Email to Me (Safe Dry-Run Check)
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="email"
                    value={testEmail}
                    onChange={(e) => setTestEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="h-8 flex-1 rounded border border-[#D1D5DB] bg-white px-2.5 text-xs outline-none focus:border-[#185ABD]"
                  />
                  <button
                    type="button"
                    disabled={testingEmail || !testEmail.trim() || !sampleRecipient}
                    onClick={handleSendTestEmail}
                    className="inline-flex h-8 items-center gap-1 rounded border border-[#185ABD] bg-white px-3 text-xs font-semibold text-[#185ABD] hover:bg-[#EFF6FF] disabled:opacity-50"
                  >
                    {testingEmail ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <FlaskConical className="h-3.5 w-3.5" />
                    )}
                    Send Test Email to Me
                  </button>
                </div>
                {testResultMsg ? (
                  <p className="mt-1.5 text-[11px] font-medium text-[#107C41]">
                    {testResultMsg}
                  </p>
                ) : null}
              </div>

              <div>
                <label className="mb-1 block font-semibold text-[#111827]">
                  Type <span className="font-mono text-[#107C41]">CONFIRM</span> to authorize dispatch:
                </label>
                <input
                  type="text"
                  value={confirmText}
                  onChange={(e) => setConfirmText(e.target.value)}
                  placeholder="CONFIRM"
                  className="h-9 w-full rounded border border-[#D1D5DB] px-3 font-mono text-xs uppercase outline-none focus:border-[#107C41]"
                />
              </div>

              {sendError ? (
                <div className="rounded border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-800">
                  {sendError}
                </div>
              ) : null}
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-[#D1D5DB] bg-[#F9FAFB] px-4 py-2.5">
              <button
                type="button"
                onClick={() => setShowConfirmModal(false)}
                className="h-8 rounded border border-[#D1D5DB] bg-white px-3 text-xs font-medium text-[#374151] hover:bg-[#F3F4F6]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={confirmText.trim() !== "CONFIRM" || sending}
                onClick={handleConfirmSend}
                className="inline-flex h-8 items-center gap-1.5 rounded bg-[#107C41] px-4 text-xs font-semibold text-white transition hover:bg-[#0C5E31] disabled:cursor-not-allowed disabled:bg-[#9CA3AF]"
              >
                {sending ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Dispatching...
                  </>
                ) : (
                  <>
                    <Send className="h-3.5 w-3.5" />
                    Confirm &amp; Send
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
