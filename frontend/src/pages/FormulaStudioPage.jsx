import React, { useEffect, useMemo, useState } from "react";
import {
  Check,
  Columns3,
  Copy,
  FunctionSquare,
  Loader2,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import {
  applyFormulaAsColumn,
  generateFormula,
  getDashboard,
} from "../api/client";
import DataGrid from "../components/DataGrid";
import {
  evaluateFormulaPreview,
  indexToColumnLetter,
  isRowWiseFormula,
} from "../utils/formulaEvaluator";

export default function FormulaStudioPage({
  workbook,
  activeCell,
  onCellSelect,
  onFormulaGenerated,
  onWorkbookUpdated,
  useCleaned = true,
}) {
  const columns = workbook?.columns || [];
  const dtypes = workbook?.dtypes || {};
  const rows = workbook?.preview_rows || [];

  const [numericStats, setNumericStats] = useState({});

  useEffect(() => {
    if (!workbook?.id) {
      setNumericStats({});
      return;
    }
    let cancelled = false;
    getDashboard(workbook.id, { useCleaned })
      .then((d) => {
        if (!cancelled) setNumericStats(d.numeric_summary || {});
      })
      .catch(() => {
        if (!cancelled) setNumericStats({});
      });
    return () => {
      cancelled = true;
    };
  }, [workbook?.id, workbook?.status, useCleaned]);

  // Build dynamic example prompts from the active sheet's real columns & median threshold
  const examplePrompts = useMemo(() => {
    if (!columns.length) return [];
    const numericCol =
      columns.find((c) => {
        const dt = String(dtypes[c] || "").toLowerCase();
        return (dt.includes("int") || dt.includes("float")) && !/id$/i.test(c);
      }) || columns[0];
    const catCol =
      columns.find((c) => {
        const dt = String(dtypes[c] || "").toLowerCase();
        return !dt.includes("int") && !dt.includes("float") && !/email|name|date|id$/i.test(c);
      }) || columns[0];
    const firstCatVal = rows.find((r) => r?.[catCol])?.[catCol] || "Active";

    const stats = numericStats[numericCol];
    const rawThreshold = stats?.median ?? stats?.mean ?? 75;
    const threshold =
      typeof rawThreshold === "number"
        ? Number.isInteger(rawThreshold)
          ? rawThreshold
          : Number(rawThreshold.toFixed(1))
        : 75;

    return [
      `Average ${numericCol} where ${catCol} is ${firstCatVal}`,
      `Flag rows as "Attention" if ${numericCol} < ${threshold} else "OK"`,
      `Count rows where ${catCol} is ${firstCatVal}`,
      `Sum ${numericCol} across all rows`,
    ];
  }, [columns, dtypes, rows, numericStats]);

  const [prompt, setPrompt] = useState("");
  const [targetColumn, setTargetColumn] = useState("");
  const [applyColumnName, setApplyColumnName] = useState("");
  const [loading, setLoading] = useState(false);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState("");
  const [applyMessage, setApplyMessage] = useState("");
  const [result, setResult] = useState(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setResult(null);
    setError("");
    setApplyMessage("");
    setApplyColumnName("");
    setPrompt(examplePrompts[0] || "");
  }, [workbook?.id]);

  const handleGenerate = async (e) => {
    e?.preventDefault();
    if (!workbook?.id || !prompt.trim()) return;
    setLoading(true);
    setError("");
    setApplyMessage("");
    try {
      const data = await generateFormula(workbook.id, {
        prompt: prompt.trim(),
        sheet_name: workbook.active_sheet,
        target_column: targetColumn.trim() || null,
      });
      setResult(data);
      setApplyColumnName(
        data.target_column || targetColumn.trim() || "CalculatedColumn"
      );
      onFormulaGenerated?.(data.formula);
    } catch (err) {
      setError(err.message || "Failed to generate Excel formula.");
    } finally {
      setLoading(false);
    }
  };

  const handleApplyAsColumn = async () => {
    if (!workbook?.id || !result?.formula) return;
    const colName = applyColumnName.trim() || "CalculatedColumn";
    setApplying(true);
    setError("");
    setApplyMessage("");
    try {
      await applyFormulaAsColumn(workbook.id, {
        formula: result.formula,
        column_name: colName,
        sheet_name: workbook.active_sheet,
        use_cleaned: useCleaned,
      });
      setApplyMessage(
        `Materialized column "${colName}" into the worksheet and styled export.`
      );
      await onWorkbookUpdated?.();
    } catch (err) {
      setError(err.message || "Could not apply formula as a column.");
    } finally {
      setApplying(false);
    }
  };

  const handleCopy = async () => {
    if (!result?.formula) return;
    try {
      await navigator.clipboard.writeText(result.formula);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const evaluatedPreview = useMemo(() => {
    if (!result?.formula) return null;
    if (result.preview_result?.supported) {
      return result.preview_result;
    }
    return evaluateFormulaPreview(result.formula, columns, rows);
  }, [result, columns, rows]);

  const canApplyRowWise = useMemo(
    () => Boolean(result?.formula && isRowWiseFormula(result.formula)),
    [result?.formula]
  );

  const breakdownSteps = useMemo(() => {
    if (!result?.explanation) return [];
    return result.explanation
      .split(/(?<=[.!?])\s+/)
      .map((s) => s.trim())
      .filter(Boolean);
  }, [result?.explanation]);

  return (
    <div className="flex h-full flex-col gap-3 p-3">
      {/* Top Studio Controls */}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
        {/* Prompt Input Panel */}
        <form
          onSubmit={handleGenerate}
          className="flex flex-col gap-2.5 rounded border border-[#D1D5DB] bg-[#F9FAFB] p-3 lg:col-span-7"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <FunctionSquare className="h-4 w-4 text-[#107C41]" />
              <h2 className="text-xs font-bold uppercase tracking-wide text-[#111827]">
                Plain-English Formula Generator
              </h2>
            </div>
            <div className="flex items-center gap-2 text-[11px] text-[#6B7280]">
              <span className="inline-flex items-center gap-1 rounded border border-[#107C41]/30 bg-[#E6F4EC] px-1.5 py-0.5 text-[#0C5E31]">
                <ShieldCheck className="h-3 w-3" />
                PII Shield: schema + masked top 5 rows
              </span>
              <span>
                Model:{" "}
                <span className="font-mono">
                  {result?.model_used || "gemini-2.5-flash"}
                </span>
              </span>
            </div>
          </div>

          <textarea
            rows={2}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder={
              examplePrompts[0]
                ? `e.g., ${examplePrompts[0]}`
                : "Describe what you want to calculate..."
            }
            className="w-full rounded border border-[#D1D5DB] bg-white px-3 py-2 text-xs text-[#111827] outline-none focus:border-[#107C41]"
          />

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {examplePrompts.map((sample) => (
                <button
                  key={sample}
                  type="button"
                  onClick={() => setPrompt(sample)}
                  className="rounded border border-[#D1D5DB] bg-white px-2 py-1 text-[11px] text-[#374151] hover:border-[#107C41] hover:text-[#107C41]"
                >
                  {sample}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              <input
                type="text"
                value={targetColumn}
                onChange={(e) => setTargetColumn(e.target.value)}
                placeholder="Optional target column"
                className="h-8 w-40 rounded border border-[#D1D5DB] bg-white px-2.5 text-xs outline-none focus:border-[#107C41]"
              />
              <button
                type="submit"
                disabled={loading || !workbook?.id || !prompt.trim()}
                className="inline-flex h-8 items-center gap-1.5 rounded bg-[#107C41] px-3.5 text-xs font-semibold text-white transition hover:bg-[#0C5E31] disabled:opacity-60"
              >
                {loading ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Generating...
                  </>
                ) : (
                  <>
                    <Sparkles className="h-3.5 w-3.5" />
                    Generate Formula
                  </>
                )}
              </button>
            </div>
          </div>

          {error ? (
            <div className="rounded border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-800">
              {error}
            </div>
          ) : null}

          {applyMessage ? (
            <div className="rounded border border-[#107C41]/40 bg-[#E6F4EC] px-3 py-2 text-xs font-medium text-[#0C5E31]">
              {applyMessage}
            </div>
          ) : null}
        </form>

        {/* Generated Formula & Breakdown Panel */}
        <div className="flex flex-col justify-between gap-2.5 rounded border border-[#D1D5DB] bg-white p-3 lg:col-span-5">
          {result ? (
            <>
              <div>
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold uppercase tracking-wide text-[#374151]">
                    Generated Excel Formula
                  </span>
                  <button
                    type="button"
                    onClick={handleCopy}
                    className="inline-flex items-center gap-1 rounded border border-[#D1D5DB] bg-[#F3F4F6] px-2 py-1 text-[11px] font-medium text-[#111827] hover:bg-[#E5E7EB]"
                  >
                    {copied ? (
                      <>
                        <Check className="h-3 w-3 text-[#107C41]" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" />
                        Copy Formula
                      </>
                    )}
                  </button>
                </div>

                <div className="rounded border border-[#107C41]/40 bg-[#E6F4EC]/40 px-3 py-2 font-mono text-xs font-semibold text-[#0C5E31]">
                  {result.formula}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div className="rounded border border-[#D1D5DB] bg-[#F9FAFB] px-2.5 py-2">
                  <div className="text-[11px] text-[#6B7280]">
                    Live Evaluated Preview
                  </div>
                  <div className="mt-0.5 font-mono text-sm font-bold text-[#185ABD] tabular-nums">
                    {evaluatedPreview?.formatted ?? "—"}
                  </div>
                  {evaluatedPreview?.rows_evaluated ? (
                    <div className="mt-0.5 text-[10px] text-[#6B7280]">
                      Evaluated across {evaluatedPreview.rows_evaluated.toLocaleString()} rows
                    </div>
                  ) : null}
                </div>
                <div className="rounded border border-[#D1D5DB] bg-[#F9FAFB] px-2.5 py-2">
                  <div className="text-[11px] text-[#6B7280]">Target Placement</div>
                  <div className="mt-0.5 truncate text-xs font-medium text-[#111827]">
                    {(() => {
                      const rawTarget = result.target_column?.trim();
                      if (rawTarget && !rawTarget.startsWith("=")) return rawTarget;
                      const rawUsage = result.example_usage?.trim();
                      if (rawUsage && !rawUsage.startsWith("=")) return rawUsage;
                      return canApplyRowWise ? "New Column" : "Aggregate Output";
                    })()}
                  </div>
                </div>
              </div>

              {/* Apply as New Column for row-wise formulas or helper note for aggregates */}
              {canApplyRowWise ? (
                <div className="flex flex-wrap items-center gap-2 rounded border border-[#185ABD]/30 bg-[#EFF6FF]/60 p-2">
                  <input
                    type="text"
                    value={applyColumnName}
                    onChange={(e) => setApplyColumnName(e.target.value)}
                    placeholder="New column header"
                    className="h-7 min-w-[140px] flex-1 rounded border border-[#D1D5DB] bg-white px-2 text-xs outline-none focus:border-[#185ABD]"
                  />
                  <button
                    type="button"
                    disabled={applying || !applyColumnName.trim()}
                    onClick={handleApplyAsColumn}
                    className="inline-flex h-7 items-center gap-1 rounded bg-[#185ABD] px-3 text-xs font-semibold text-white transition hover:bg-[#134896] disabled:opacity-60"
                  >
                    {applying ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        Applying...
                      </>
                    ) : (
                      <>
                        <Columns3 className="h-3.5 w-3.5" />
                        Apply as New Column
                      </>
                    )}
                  </button>
                </div>
              ) : (
                <div className="rounded border border-[#D1D5DB] bg-[#F9FAFB] px-2.5 py-2 text-[11px] text-[#4B5563]">
                  Aggregate result across matching rows — use a row-wise formula like{" "}
                  <span className="font-mono font-semibold text-[#111827]">IF()</span>{" "}
                  to add a new column.
                </div>
              )}

              <div className="rounded border border-[#D1D5DB] bg-[#F9FAFB] p-2.5">
                <div className="mb-1 text-[11px] font-bold uppercase tracking-wide text-[#374151]">
                  Step-by-Step Breakdown
                </div>
                <ol className="list-inside list-decimal space-y-1 text-xs text-[#374151]">
                  {breakdownSteps.map((step, i) => (
                    <li key={i}>{step}</li>
                  ))}
                </ol>
              </div>
            </>
          ) : (
            <div className="flex h-full min-h-[140px] flex-col items-center justify-center text-center text-xs text-[#6B7280]">
              <FunctionSquare className="mb-1.5 h-6 w-6 text-[#9CA3AF]" />
              <p className="font-medium text-[#374151]">
                Enter a calculation request to populate the{" "}
                <span className="font-mono">fx</span> bar
              </p>
              <p className="mt-1 text-[11px]">
                Column map:{" "}
                {columns
                  .map((c, idx) => `${indexToColumnLetter(idx)}=${c}`)
                  .join(", ") || "None"}
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Matching Rows (for Ranked / Extrema Queries such as 2nd highest salary) */}
      {result?.matched_rows?.length > 0 ? (
        <div className="rounded border border-[#107C41]/40 bg-white">
          <div className="flex items-center justify-between border-b border-[#D1D5DB] bg-[#E6F4EC]/60 px-3 py-1.5 text-xs">
            <span className="font-bold text-[#0C5E31]">
              Matching Rows ({result.matched_count} found — includes ties)
            </span>
            <span className="text-[11px] text-[#374151]">
              Click a row to highlight in the reference grid
            </span>
          </div>
          <div className="max-h-44 overflow-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead className="sticky top-0 bg-[#F3F4F6] text-[11px] font-semibold text-[#374151]">
                <tr>
                  <th className="w-20 border-b border-r border-[#D1D5DB] px-2.5 py-1 font-mono">
                    Row #
                  </th>
                  {columns.map((col) => (
                    <th
                      key={`match-h-${col}`}
                      className="whitespace-nowrap border-b border-r border-[#D1D5DB] px-2.5 py-1"
                    >
                      {col}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {result.matched_rows.map((mRow, idx) => (
                  <tr
                    key={`match-r-${mRow.row_number}-${idx}`}
                    onClick={() => {
                      const localIdx = mRow.row_number - 2;
                      if (localIdx >= 0 && localIdx < rows.length && columns.length > 0) {
                        onCellSelect?.({
                          ref: `A${mRow.row_number}`,
                          column: columns[0],
                          rowNumber: mRow.row_number,
                          value: mRow.values?.[columns[0]],
                          coords: { rowIdx: localIdx, colIdx: 0 },
                        });
                      }
                    }}
                    className="cursor-pointer hover:bg-[#EFF6FF]"
                  >
                    <td className="border-b border-r border-[#D1D5DB] bg-[#F9FAFB] px-2.5 py-1 font-mono font-semibold text-[#107C41] tabular-nums">
                      {mRow.row_number}
                    </td>
                    {columns.map((col) => (
                      <td
                        key={`match-c-${mRow.row_number}-${col}`}
                        className="max-w-[200px] truncate border-b border-r border-[#D1D5DB] px-2.5 py-1 font-mono tabular-nums"
                      >
                        {mRow.values?.[col] ?? "—"}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      {/* Reference Worksheet Grid */}
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="mb-1 flex items-center justify-between text-xs">
          <span className="font-semibold text-[#111827]">
            Worksheet Reference Grid
          </span>
          <span className="text-[11px] text-[#6B7280]">
            Headers occupy Row 1; data rows start at Row 2.
          </span>
        </div>
        <DataGrid
          columns={columns}
          rows={rows}
          activeCell={activeCell}
          onCellSelect={onCellSelect}
          maxHeightClass="flex-1 min-h-[260px] max-h-[calc(100vh-430px)]"
        />
      </div>
    </div>
  );
}
