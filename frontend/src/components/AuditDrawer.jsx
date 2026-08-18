import React, { useCallback, useEffect, useState } from "react";
import {
  ClipboardList,
  FunctionSquare,
  Loader2,
  Mail,
  RefreshCw,
  Sparkles,
  X,
} from "lucide-react";
import { getAuditLogs } from "../api/client";

const ACTION_META = {
  cleaning_completed: {
    label: "Cleaning",
    badgeClass: "border-[#107C41]/30 bg-[#E6F4EC] text-[#0C5E31]",
    icon: Sparkles,
  },
  formula_applied: {
    label: "Formula Column",
    badgeClass: "border-[#185ABD]/30 bg-[#EFF6FF] text-[#185ABD]",
    icon: FunctionSquare,
  },
  email_dispatched: {
    label: "Email Sent",
    badgeClass: "border-[#107C41]/30 bg-[#E6F4EC] text-[#0C5E31]",
    icon: Mail,
  },
  email_dry_run_test: {
    label: "Dry-Run Test",
    badgeClass: "border-amber-300 bg-amber-50 text-amber-800",
    icon: Mail,
  },
};

export default function AuditDrawer({ open, onClose }) {
  const [logs, setLogs] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const fetchLogs = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const data = await getAuditLogs({ limit: 50 });
      setLogs(data.logs || []);
    } catch (err) {
      setError(err.message || "Failed to load audit log.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open) {
      fetchLogs();
    }
  }, [open, fetchLogs]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/30">
      <div className="flex h-full w-full max-w-md flex-col border-l border-[#D1D5DB] bg-white shadow-xl">
        {/* Drawer Header */}
        <div className="flex items-center justify-between border-b border-[#D1D5DB] bg-[#F3F4F6] px-4 py-3">
          <div className="flex items-center gap-2">
            <ClipboardList className="h-4 w-4 text-[#107C41]" />
            <h2 className="text-sm font-bold text-[#111827]">
              Activity &amp; Audit Log
            </h2>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={fetchLogs}
              disabled={loading}
              className="inline-flex h-7 items-center gap-1 rounded border border-[#D1D5DB] bg-white px-2 text-[11px] font-medium text-[#374151] hover:bg-[#F9FAFB]"
            >
              <RefreshCw
                className={`h-3 w-3 ${loading ? "animate-spin" : ""}`}
              />
              Refresh
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close audit log"
              className="rounded p-1 text-[#6B7280] hover:bg-[#E5E7EB]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Drawer Body */}
        <div className="flex-1 overflow-auto p-3">
          {error ? (
            <div className="rounded border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-800">
              {error}
            </div>
          ) : loading && logs.length === 0 ? (
            <div className="flex h-40 items-center justify-center gap-2 text-xs text-[#6B7280]">
              <Loader2 className="h-4 w-4 animate-spin text-[#107C41]" />
              Loading verified actions...
            </div>
          ) : logs.length === 0 ? (
            <div className="rounded border border-dashed border-[#D1D5DB] bg-[#F9FAFB] p-6 text-center text-xs text-[#6B7280]">
              No verified actions recorded yet. Run a cleaning pipeline, apply a
              formula column, or dispatch emails to create audit entries.
            </div>
          ) : (
            <div className="space-y-2">
              {logs.map((entry) => {
                const meta = ACTION_META[entry.action_type] || {
                  label: entry.action_type,
                  badgeClass: "border-[#D1D5DB] bg-[#F3F4F6] text-[#374151]",
                  icon: ClipboardList,
                };
                const Icon = meta.icon;
                const formattedTime = entry.created_at
                  ? new Date(entry.created_at).toLocaleString()
                  : "";

                return (
                  <div
                    key={entry.id}
                    className="rounded border border-[#D1D5DB] bg-[#F9FAFB] p-2.5 text-xs"
                  >
                    <div className="mb-1 flex items-center justify-between gap-2">
                      <span
                        className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-semibold ${meta.badgeClass}`}
                      >
                        <Icon className="h-3 w-3" />
                        {meta.label}
                      </span>
                      <span className="font-mono text-[10px] text-[#6B7280] tabular-nums">
                        {formattedTime}
                      </span>
                    </div>
                    <p className="font-medium text-[#111827]">{entry.summary}</p>
                    <p className="mt-1 font-mono text-[10px] text-[#6B7280]">
                      Workbook: {entry.workbook_name}
                    </p>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
