import React, { useEffect, useMemo, useState } from "react";
import { TrendingUp } from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { getDashboard } from "../api/client";

const EXCEL_CHART_COLORS = [
  "#107C41",
  "#185ABD",
  "#D97706",
  "#0D9488",
  "#4B5563",
  "#B91C1C",
];

function isScoreLikeColumn(colName, scoreColumns = []) {
  if (scoreColumns.includes(colName)) return true;
  return /(score|pct|percent|percentage|rate|ratio|avg|average|gpa|cgpa|marks|attendance|grade|rating)/i.test(
    colName
  );
}

function formatCompactNumber(value) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) {
    return "";
  }
  const num = Number(value);
  const abs = Math.abs(num);
  if (abs >= 1e9) return `${(num / 1e9).toFixed(1).replace(/\.0$/, "")}B`;
  if (abs >= 1e6) return `${(num / 1e6).toFixed(1).replace(/\.0$/, "")}M`;
  if (abs >= 1e3) return `${(num / 1e3).toFixed(1).replace(/\.0$/, "")}K`;
  return Number.isInteger(num) ? String(num) : num.toFixed(1);
}

export default function AutoDashboardPage({
  workbook,
  useCleaned,
  onToggleUseCleaned,
}) {
  const [dashboard, setDashboard] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const [barCategoryCol, setBarCategoryCol] = useState("");
  const [barMetricCol, setBarMetricCol] = useState("");
  const [barAggregation, setBarAggregation] = useState("");
  const [lineMetricCol, setLineMetricCol] = useState("");
  const [pieCategoryCol, setPieCategoryCol] = useState("");

  // Reset chart selections when workbook or source changes
  useEffect(() => {
    setBarCategoryCol("");
    setBarMetricCol("");
    setBarAggregation("");
    setLineMetricCol("");
    setPieCategoryCol("");
  }, [workbook?.id, useCleaned]);

  useEffect(() => {
    if (!workbook?.id) return;
    let cancelled = false;
    setLoading(true);
    setError("");

    getDashboard(workbook.id, {
      useCleaned,
      barCategory: barCategoryCol || null,
      barMetric: barMetricCol || null,
      barAgg: barAggregation || null,
      lineMetric: lineMetricCol || null,
      pieCategory: pieCategoryCol || null,
    })
      .then((dashData) => {
        if (cancelled) return;
        setDashboard(dashData);

        const charts = dashData.charts || {};
        if (!barCategoryCol && charts.bar?.category_col) {
          setBarCategoryCol(charts.bar.category_col);
        }
        if (!barMetricCol && charts.bar?.metric_col) {
          setBarMetricCol(charts.bar.metric_col);
        }
        if (!barAggregation && charts.bar?.aggregation) {
          setBarAggregation(charts.bar.aggregation);
        }
        if (!lineMetricCol && charts.line?.metric_col) {
          setLineMetricCol(charts.line.metric_col);
        }
        if (!pieCategoryCol && charts.pie?.category_col) {
          setPieCategoryCol(charts.pie.category_col);
        }
      })
      .catch((err) => {
        if (!cancelled) setError(err.message || "Failed to load dashboard.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [
    workbook?.id,
    workbook?.status,
    useCleaned,
    barCategoryCol,
    barMetricCol,
    barAggregation,
    lineMetricCol,
    pieCategoryCol,
  ]);

  const handleBarMetricChange = (newCol) => {
    setBarMetricCol(newCol);
    const scoreCols = dashboard?.score_columns || [];
    setBarAggregation(isScoreLikeColumn(newCol, scoreCols) ? "mean" : "sum");
  };

  const numericColumns = useMemo(() => {
    const idCols = new Set(dashboard?.id_columns || []);
    return Object.keys(dashboard?.numeric_summary || {}).filter(
      (c) => !idCols.has(c)
    );
  }, [dashboard]);

  const categoricalColumns = useMemo(() => {
    const idCols = new Set(dashboard?.id_columns || []);
    const dateCols = new Set(dashboard?.date_columns || []);
    return Object.keys(dashboard?.categorical_summary || {}).filter(
      (c) => !idCols.has(c) && !dateCols.has(c)
    );
  }, [dashboard]);

  const barChartData = dashboard?.charts?.bar?.data || [];
  const lineChartState = dashboard?.charts?.line || {
    valid: false,
    reason: "",
    data: [],
  };
  const pieChartData = dashboard?.charts?.pie?.data || [];
  const effectiveAgg =
    barAggregation || dashboard?.charts?.bar?.aggregation || "sum";

  const kpis = dashboard?.kpis || {};

  return (
    <div className="flex flex-col gap-3 p-3">
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-bold text-[#111827]">
            Workbook Analytics Dashboard
          </h2>
          <p className="text-[11px] text-[#6B7280]">
            Source:{" "}
            <span className="font-medium text-[#111827]">
              {dashboard?.filename || workbook?.original_filename}
            </span>{" "}
            ({dashboard?.source === "cleaned" ? "Cleaned Dataset" : "Original Raw Dataset"} · 100% of rows aggregated)
          </p>
        </div>

        {workbook?.cleaned_filename ? (
          <div className="flex items-center rounded border border-[#D1D5DB] bg-[#F3F4F6] p-0.5 text-xs">
            <button
              type="button"
              onClick={() => onToggleUseCleaned(false)}
              className={`rounded-sm px-2.5 py-1 font-medium ${
                !useCleaned ? "bg-white text-[#111827] shadow-sm" : "text-[#4B5563]"
              }`}
            >
              Original
            </button>
            <button
              type="button"
              onClick={() => onToggleUseCleaned(true)}
              className={`rounded-sm px-2.5 py-1 font-medium ${
                useCleaned ? "bg-[#107C41] text-white" : "text-[#4B5563]"
              }`}
            >
              Cleaned
            </button>
          </div>
        ) : null}
      </div>

      {error ? (
        <div className="rounded border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-800">
          {error}
        </div>
      ) : null}

      {/* Clean White KPI Summary Strip */}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5">
        {[
          { label: "Total Rows", value: kpis.total_rows ?? "—", accent: "text-[#111827]" },
          { label: "Total Columns", value: kpis.total_columns ?? "—", accent: "text-[#111827]" },
          {
            label: "Completeness",
            value: kpis.completeness_pct !== undefined ? `${kpis.completeness_pct}%` : "—",
            accent: "text-[#107C41]",
          },
          { label: "Missing Cells", value: kpis.missing_cells ?? "—", accent: "text-amber-700" },
          { label: "Duplicate Rows", value: kpis.duplicate_rows ?? "—", accent: "text-[#185ABD]" },
        ].map((item) => (
          <div
            key={item.label}
            className="rounded border border-[#D1D5DB] bg-white px-3.5 py-2.5"
          >
            <div className="text-[11px] font-medium text-[#6B7280]">{item.label}</div>
            <div className={`mt-0.5 font-mono text-xl font-bold tabular-nums ${item.accent}`}>
              {loading && !dashboard ? "..." : item.value}
            </div>
          </div>
        ))}
      </div>

      {/* 3 Flat-Styled Recharts Visualizations (Aggregated across all rows on backend) */}
      <div className="grid grid-cols-1 gap-3 xl:grid-cols-3">
        {/* 1. Bar Chart */}
        <div className="flex flex-col rounded border border-[#D1D5DB] bg-white p-3">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-[#F3F4F6] pb-2">
            <h3 className="text-xs font-bold text-[#111827]">
              Bar Chart — {effectiveAgg === "mean" ? "Mean" : "Sum"} by Category
            </h3>
            <div className="flex flex-wrap items-center gap-1.5">
              <select
                value={effectiveAgg}
                onChange={(e) => setBarAggregation(e.target.value)}
                className="h-7 rounded border border-[#D1D5DB] bg-[#F9FAFB] px-1.5 text-[11px] outline-none"
              >
                <option value="mean">Mean</option>
                <option value="sum">Sum</option>
              </select>
              <select
                value={barMetricCol}
                onChange={(e) => handleBarMetricChange(e.target.value)}
                className="h-7 rounded border border-[#D1D5DB] bg-[#F9FAFB] px-2 text-[11px] outline-none"
              >
                {numericColumns.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <select
                value={barCategoryCol}
                onChange={(e) => setBarCategoryCol(e.target.value)}
                className="h-7 rounded border border-[#D1D5DB] bg-[#F9FAFB] px-2 text-[11px] outline-none"
              >
                {categoricalColumns.length === 0 ? (
                  <option value="">No categories</option>
                ) : (
                  categoricalColumns.map((c) => (
                    <option key={c} value={c}>
                      by {c}
                    </option>
                  ))
                )}
              </select>
            </div>
          </div>

          <div className="h-64 w-full">
            {barChartData.length === 0 ? (
              <div className="flex h-full items-center justify-center text-center text-xs text-[#6B7280]">
                No categorical grouping available for this sheet.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={barChartData} margin={{ top: 8, right: 8, left: 4, bottom: 8 }}>
                  <CartesianGrid stroke="#E5E7EB" vertical={false} />
                  <XAxis dataKey="name" tick={{ fontSize: 11, fill: "#4B5563" }} />
                  <YAxis
                    width={58}
                    tickFormatter={formatCompactNumber}
                    tick={{ fontSize: 11, fill: "#4B5563" }}
                  />
                  <Tooltip
                    formatter={(val) => [Number(val).toLocaleString(), barMetricCol || "Value"]}
                    contentStyle={{
                      borderRadius: 4,
                      borderColor: "#D1D5DB",
                      fontSize: 12,
                    }}
                  />
                  <Bar dataKey="value" fill="#107C41" radius={[2, 2, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>

        {/* 2. Line Chart (True Time-Series Guard) */}
        <div className="flex flex-col rounded border border-[#D1D5DB] bg-white p-3">
          <div className="mb-3 flex items-center justify-between gap-2 border-b border-[#F3F4F6] pb-2">
            <h3 className="text-xs font-bold text-[#111827]">
              Line Chart — Time-Series Trend
            </h3>
            <select
              value={lineMetricCol}
              onChange={(e) => setLineMetricCol(e.target.value)}
              className="h-7 rounded border border-[#D1D5DB] bg-[#F9FAFB] px-2 text-[11px] outline-none"
            >
              {numericColumns.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>

          <div className="h-64 w-full">
            {lineChartState.valid ? (
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={lineChartState.data} margin={{ top: 8, right: 8, left: 4, bottom: 8 }}>
                  <CartesianGrid stroke="#E5E7EB" vertical={false} />
                  <XAxis dataKey="label" tick={{ fontSize: 10, fill: "#4B5563" }} />
                  <YAxis
                    width={58}
                    tickFormatter={formatCompactNumber}
                    tick={{ fontSize: 11, fill: "#4B5563" }}
                  />
                  <Tooltip
                    formatter={(val) => [Number(val).toLocaleString(), lineMetricCol || "Value"]}
                    contentStyle={{
                      borderRadius: 4,
                      borderColor: "#D1D5DB",
                      fontSize: 12,
                    }}
                  />
                  <Line
                    type="monotone"
                    dataKey="value"
                    stroke="#185ABD"
                    strokeWidth={2}
                    dot={{ r: 2.5, fill: "#185ABD" }}
                  />
                </LineChart>
              </ResponsiveContainer>
            ) : (
              <div className="flex h-full flex-col items-center justify-center rounded border border-[#D1D5DB] bg-[#F9FAFB] p-4 text-center">
                <div className="mb-2 flex h-8 w-8 items-center justify-center rounded border border-[#D1D5DB] bg-white text-[#185ABD]">
                  <TrendingUp className="h-4 w-4" />
                </div>
                <p className="text-xs font-semibold text-[#111827]">
                  Single-Point Dates in Current View
                </p>
                <p className="mt-1 text-[11px] leading-relaxed text-[#6B7280]">
                  Each row in this dataset has a unique date. Switch to the Original dataset (or upload multi-day records) to view the time-series trend.
                </p>
                {workbook?.cleaned_filename && useCleaned ? (
                  <button
                    type="button"
                    onClick={() => onToggleUseCleaned(false)}
                    className="mt-3 inline-flex h-7 items-center gap-1.5 rounded border border-[#185ABD] bg-white px-3 text-[11px] font-semibold text-[#185ABD] transition hover:bg-[#EFF6FF]"
                  >
                    Switch to Original to View Trend
                  </button>
                ) : null}
              </div>
            )}
          </div>
        </div>

        {/* 3. Donut / Pie Chart */}
        <div className="flex flex-col rounded border border-[#D1D5DB] bg-white p-3">
          <div className="mb-3 flex items-center justify-between gap-2 border-b border-[#F3F4F6] pb-2">
            <h3 className="text-xs font-bold text-[#111827]">
              Donut Chart — Segment Share
            </h3>
            <select
              value={pieCategoryCol}
              onChange={(e) => setPieCategoryCol(e.target.value)}
              className="h-7 rounded border border-[#D1D5DB] bg-[#F9FAFB] px-2 text-[11px] outline-none"
            >
              {categoricalColumns.length === 0 ? (
                <option value="">No categories</option>
              ) : (
                categoricalColumns.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))
              )}
            </select>
          </div>

          <div className="h-64 w-full">
            {pieChartData.length === 0 ? (
              <div className="flex h-full items-center justify-center text-center text-xs text-[#6B7280]">
                No categorical breakdown available.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={pieChartData}
                    dataKey="value"
                    nameKey="name"
                    cx="50%"
                    cy="50%"
                    innerRadius={48}
                    outerRadius={82}
                    paddingAngle={2}
                    label={({ name, value }) => `${name} (${value})`}
                  >
                    {pieChartData.map((entry, idx) => (
                      <Cell
                        key={entry.name}
                        fill={EXCEL_CHART_COLORS[idx % EXCEL_CHART_COLORS.length]}
                      />
                    ))}
                  </Pie>
                  <Tooltip
                    contentStyle={{
                      borderRadius: 4,
                      borderColor: "#D1D5DB",
                      fontSize: 12,
                    }}
                  />
                </PieChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>
      </div>

      {/* Numeric Column Statistics Table */}
      {numericColumns.length > 0 ? (
        <div className="overflow-auto rounded border border-[#D1D5DB] bg-white">
          <div className="border-b border-[#D1D5DB] bg-[#F3F4F6] px-3 py-1.5 text-xs font-bold text-[#111827]">
            Numeric Field Summary (All {kpis.total_rows?.toLocaleString() ?? 0} Rows)
          </div>
          <table className="w-full border-collapse text-left text-xs">
            <thead className="bg-[#F9FAFB] text-[11px] font-semibold text-[#4B5563]">
              <tr>
                <th className="border-b border-r border-[#D1D5DB] px-3 py-1.5">Column</th>
                <th className="border-b border-r border-[#D1D5DB] px-3 py-1.5 text-right">Count</th>
                <th className="border-b border-r border-[#D1D5DB] px-3 py-1.5 text-right">Sum</th>
                <th className="border-b border-r border-[#D1D5DB] px-3 py-1.5 text-right">Mean</th>
                <th className="border-b border-r border-[#D1D5DB] px-3 py-1.5 text-right">Median</th>
                <th className="border-b border-r border-[#D1D5DB] px-3 py-1.5 text-right">Min</th>
                <th className="border-b border-[#D1D5DB] px-3 py-1.5 text-right">Max</th>
              </tr>
            </thead>
            <tbody>
              {numericColumns.map((col) => {
                const s = dashboard.numeric_summary[col];
                return (
                  <tr key={col} className="hover:bg-[#F9FAFB]">
                    <td className="border-b border-r border-[#D1D5DB] px-3 py-1.5 font-semibold text-[#111827]">
                      {col}
                    </td>
                    <td className="border-b border-r border-[#D1D5DB] px-3 py-1.5 text-right font-mono tabular-nums">
                      {s.count}
                    </td>
                    <td className="border-b border-r border-[#D1D5DB] px-3 py-1.5 text-right font-mono tabular-nums">
                      {s.sum ?? "—"}
                    </td>
                    <td className="border-b border-r border-[#D1D5DB] px-3 py-1.5 text-right font-mono tabular-nums">
                      {s.mean ?? "—"}
                    </td>
                    <td className="border-b border-r border-[#D1D5DB] px-3 py-1.5 text-right font-mono tabular-nums">
                      {s.median ?? "—"}
                    </td>
                    <td className="border-b border-r border-[#D1D5DB] px-3 py-1.5 text-right font-mono tabular-nums">
                      {s.min ?? "—"}
                    </td>
                    <td className="border-b border-[#D1D5DB] px-3 py-1.5 text-right font-mono tabular-nums">
                      {s.max ?? "—"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}
