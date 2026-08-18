import React, { useState } from "react";
import { indexToColumnLetter } from "../utils/formulaEvaluator";

export default function DataGrid({
  columns = [],
  rows = [],
  rowOffset = 0,
  activeCell = null,
  onCellSelect = null,
  selectable = false,
  selectedIndices = null,
  onToggleRow = null,
  onToggleAll = null,
  maxHeightClass = "max-h-[540px]",
  emptyMessage = "No rows to display.",
}) {
  const [internalCell, setInternalCell] = useState({ rowIdx: 0, colIdx: 0 });

  const currentCell = activeCell?.coords || internalCell;

  const handleSelectCell = (rowIdx, colIdx, colName, value) => {
    const colLetter = indexToColumnLetter(colIdx);
    const excelRow = rowIdx + 2 + rowOffset; // Row 1 is header row
    const payload = {
      ref: `${colLetter}${excelRow}`,
      column: colName,
      rowNumber: excelRow,
      value,
      coords: { rowIdx, colIdx },
    };
    setInternalCell({ rowIdx, colIdx });
    if (onCellSelect) {
      onCellSelect(payload);
    }
  };

  if (!columns.length) {
    return (
      <div className="flex h-48 items-center justify-center border border-[#D1D5DB] bg-[#F9FAFB] text-sm text-[#6B7280]">
        {emptyMessage}
      </div>
    );
  }

  const allSelected =
    selectable && rows.length > 0 && selectedIndices?.size === rows.length;

  return (
    <div
      className={`overflow-auto border border-[#D1D5DB] bg-white ${maxHeightClass}`}
    >
      <table className="w-full border-collapse text-left text-xs">
        <thead className="sticky top-0 z-20">
          {/* Excel Column Letters Row (A, B, C, D...) */}
          <tr className="bg-[#F3F4F6] text-[11px] font-semibold text-[#4B5563]">
            <th className="sticky left-0 z-30 w-12 min-w-[48px] border-b border-r border-[#D1D5DB] bg-[#E5E7EB] px-2 py-1 text-center font-mono">
              #
            </th>
            {selectable ? (
              <th className="w-9 min-w-[36px] border-b border-r border-[#D1D5DB] bg-[#E5E7EB] px-2 py-1 text-center">
                <input
                  type="checkbox"
                  aria-label="Select all rows"
                  checked={allSelected}
                  onChange={(e) => onToggleAll?.(e.target.checked)}
                  className="h-3.5 w-3.5 accent-[#107C41]"
                />
              </th>
            ) : null}
            {columns.map((col, colIdx) => (
              <th
                key={`letter-${col}-${colIdx}`}
                className="min-w-[120px] border-b border-r border-[#D1D5DB] bg-[#F3F4F6] px-2 py-1 text-center font-mono text-[11px] font-semibold text-[#4B5563]"
              >
                {indexToColumnLetter(colIdx)}
              </th>
            ))}
          </tr>

          {/* Worksheet Row 1: Field Header Names */}
          <tr className="bg-[#F9FAFB] text-xs font-semibold text-[#111827]">
            <th className="sticky left-0 z-30 border-b border-r border-[#D1D5DB] bg-[#F3F4F6] px-2 py-1.5 text-center font-mono text-[11px] text-[#6B7280] tabular-nums">
              1
            </th>
            {selectable ? (
              <th className="border-b border-r border-[#D1D5DB] bg-[#F9FAFB] px-2 py-1.5 text-center text-[10px] font-medium uppercase tracking-wider text-[#6B7280]">
                Pick
              </th>
            ) : null}
            {columns.map((col, colIdx) => (
              <th
                key={`header-${col}-${colIdx}`}
                className="whitespace-nowrap border-b border-r border-[#D1D5DB] bg-[#E6F4EC]/60 px-2.5 py-1.5 font-semibold text-[#0C5E31]"
              >
                {col}
              </th>
            ))}
          </tr>
        </thead>

        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td
                colSpan={columns.length + (selectable ? 2 : 1)}
                className="px-4 py-8 text-center text-sm text-[#6B7280]"
              >
                {emptyMessage}
              </td>
            </tr>
          ) : (
            rows.map((row, rowIdx) => {
              const excelRow = rowIdx + 2 + rowOffset;
              const isRowSelected = selectable && selectedIndices?.has(rowIdx);
              return (
                <tr
                  key={`row-${rowIdx}`}
                  className={`${
                    isRowSelected
                      ? "bg-[#E6F4EC]/50"
                      : rowIdx % 2 === 1
                      ? "bg-[#F9FAFB]"
                      : "bg-white"
                  } hover:bg-[#EFF6FF]/60`}
                >
                  {/* Row Number Index */}
                  <td className="sticky left-0 z-10 border-b border-r border-[#D1D5DB] bg-[#F3F4F6] px-2 py-1.5 text-center font-mono text-[11px] font-medium text-[#4B5563] tabular-nums">
                    {excelRow}
                  </td>

                  {selectable ? (
                    <td className="border-b border-r border-[#D1D5DB] px-2 py-1.5 text-center">
                      <input
                        type="checkbox"
                        aria-label={`Select row ${excelRow}`}
                        checked={Boolean(isRowSelected)}
                        onChange={() => onToggleRow?.(rowIdx)}
                        className="h-3.5 w-3.5 accent-[#107C41]"
                      />
                    </td>
                  ) : null}

                  {columns.map((col, colIdx) => {
                    const val = row?.[col];
                    const isActive =
                      currentCell?.rowIdx === rowIdx &&
                      currentCell?.colIdx === colIdx;
                    const isNull =
                      val === null || val === undefined || val === "";
                    const isNumeric = typeof val === "number";

                    return (
                      <td
                        key={`cell-${rowIdx}-${colIdx}`}
                        onClick={() =>
                          handleSelectCell(rowIdx, colIdx, col, val)
                        }
                        style={
                          isActive
                            ? {
                                outline: "2px solid #107C41",
                                outlineOffset: "-2px",
                              }
                            : undefined
                        }
                        className={`max-w-[260px] cursor-cell truncate border-b border-r border-[#D1D5DB] px-2.5 py-1.5 font-mono text-xs tabular-nums ${
                          isActive ? "bg-[#E6F4EC]/35" : ""
                        } ${isNumeric ? "text-right" : "text-left"}`}
                        title={isNull ? "Missing value" : String(val)}
                      >
                        {isNull ? (
                          <span className="font-sans text-[11px] italic text-[#9CA3AF]">
                            —
                          </span>
                        ) : (
                          String(val)
                        )}
                      </td>
                    );
                  })}
                </tr>
              );
            })
          )}
        </tbody>
      </table>
    </div>
  );
}
