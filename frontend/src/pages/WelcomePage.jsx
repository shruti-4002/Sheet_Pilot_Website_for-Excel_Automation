import React from "react";
import {
  ArrowRight,
  BarChart3,
  FileSpreadsheet,
  Filter,
  FunctionSquare,
  Loader2,
  Sparkles,
  TableProperties,
} from "lucide-react";

const WORKFLOW_PILLS = [
  { label: "1. AI Brief & Audit", icon: TableProperties },
  { label: "2. Formula Studio", icon: FunctionSquare },
  { label: "3. Clean & Export", icon: Sparkles },
  { label: "4. Filter & Email", icon: Filter },
];

export default function WelcomePage({
  onGetStarted,
  onLaunchSample,
  loadingSample,
}) {
  return (
    <div className="excel-grid-bg flex min-h-screen flex-col">
      {/* Top Minimal Excel Title Strip */}
      <header className="flex h-12 items-center justify-between border-b border-[#107C41]/20 bg-[#107C41] px-5 text-white">
        <div className="flex items-center gap-2.5">
          <div className="flex h-7 w-7 items-center justify-center rounded bg-white/15">
            <FileSpreadsheet className="h-4 w-4 text-white" />
          </div>
          <span className="text-sm font-semibold tracking-tight">
            SheetPilot
          </span>
          <span className="hidden rounded bg-white/15 px-2 py-0.5 font-mono text-[11px] sm:inline-block">
            Excel Automation Platform
          </span>
        </div>
        <span className="font-mono text-[11px] text-white/85">
        React . FastAPI . OpenAI . PostgreSQL .Redis
        </span>
      </header>

      {/* Main Hero Canvas */}
      <main className="flex flex-1 items-center justify-center px-4 py-10">
        <div className="animate-welcome-enter grid w-full max-w-5xl grid-cols-1 items-center gap-10 lg:grid-cols-12">
          {/* Left: Headline, Workflow Pills & Actions */}
          <div className="space-y-5 lg:col-span-6">
            <div className="inline-flex items-center gap-2 rounded border border-[#107C41]/30 bg-[#E6F4EC] px-2.5 py-1 text-xs font-semibold text-[#0C5E31]">
              <span className="h-2 w-2 rounded-full bg-[#107C41]" />
            Lets automate your Excel workflows
            </div>

            <h1 className="text-3xl font-bold tracking-tight text-[#111827] sm:text-4xl">
               Full-Stack AI Website for data analysts...
            </h1>

            <p className="text-sm leading-relaxed text-[#4B5563] sm:text-base">
              Plain-English to Excel formulas, automated data cleaning, instant
              dashboards, and safe bulk email.
            </p>

            {/* 4 Compact Workflow Pills */}
            <div className="flex flex-wrap gap-2">
              {WORKFLOW_PILLS.map((pill) => {
                const Icon = pill.icon;
                return (
                  <span
                    key={pill.label}
                    className="inline-flex items-center gap-1.5 rounded border border-[#D1D5DB] bg-[#F9FAFB] px-2.5 py-1.5 text-xs font-medium text-[#111827]"
                  >
                    <Icon className="h-3.5 w-3.5 text-[#107C41]" />
                    {pill.label}
                  </span>
                );
              })}
            </div>

        

            

            {/* Primary & Secondary Actions */}
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="button"
                onClick={onGetStarted}
                disabled={loadingSample}
                className="inline-flex h-10 items-center gap-2 rounded bg-[#107C41] px-5 text-sm font-semibold text-white shadow-sm transition hover:bg-[#0C5E31] disabled:opacity-60"
              >
                <span>Get Started</span>
                <ArrowRight className="h-4 w-4" />
              </button>

              <button
                type="button"
                onClick={onLaunchSample}
                disabled={loadingSample}
                className="inline-flex h-10 items-center gap-2 rounded border border-[#107C41] bg-white px-4 text-sm font-semibold text-[#107C41] transition hover:bg-[#E6F4EC] disabled:opacity-60"
              >
                {loadingSample ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Loading Sample Sheet...
                  </>
                ) : (
                  <>
                    <Sparkles className="h-4 w-4" />
                    Try with Sample Sheet
                  </>
                )}
              </button>
            </div>

                <br>
                </br>
                {/* Red & Blue Dot Stack Indicators */}
            <div className="flex flex-wrap items-center gap-3">
              <span className="inline-flex items-center gap-2.5 rounded border border-[#E5E7EB] bg-white px-3 py-1.5 font-mono text-sm text-[#374151]">
                <span className="h-3 w-3 rounded-full bg-red-500" />
                <span>
                  <strong className="font-semibold text-[#111827]">
                    Frontend:
                  </strong>{" "}
                  React, Tailwind CSS
                </span>
              </span>

              <span className="inline-flex items-center gap-2.5 rounded border border-[#E5E7EB] bg-white px-3 py-1.5 font-mono text-sm text-[#374151]">
                <span className="h-3 w-3 rounded-full bg-blue-600" />
                <span>
                  <strong className="font-semibold text-[#111827]">
                    Backend:
                  </strong>{" "}
                  FastAPI, Python , PostgreSQL
                </span>
              </span>
            </div>


          </div>

          

          {/* Right: Animated Crisp Spreadsheet Preview */}
          <div className="relative lg:col-span-6">
            {/* Floating Formula Badges */}
            <div className="animate-sheet-float absolute -top-4 right-4 z-10 rounded border border-[#107C41]/40 bg-white px-2.5 py-1 font-mono text-xs font-semibold text-[#107C41] shadow-sm">
              =SUMIF()
            </div>
            <div className="animate-sheet-float-delayed absolute -bottom-3 left-6 z-10 rounded border border-[#185ABD]/40 bg-white px-2.5 py-1 font-mono text-xs font-semibold text-[#185ABD] shadow-sm">
              =CLEAN()
            </div>
            <div className="animate-sheet-float absolute -left-2 top-1/2 z-10 hidden -translate-y-1/2 items-center gap-1 rounded border border-[#D1D5DB] bg-white px-2.5 py-1 text-xs font-semibold text-[#111827] shadow-sm sm:inline-flex">
              <BarChart3 className="h-3.5 w-3.5 text-[#107C41]" />
              AI Brief
            </div>

            {/* Excel Window Mock Card */}
            <div className="overflow-hidden rounded border border-[#D1D5DB] bg-white shadow-md">
              {/* Mini Ribbon & Formula Bar */}
              <div className="flex items-center justify-between border-b border-[#D1D5DB] bg-[#F3F4F6] px-3 py-2 text-[11px]">
                <span className="font-semibold text-[#107C41]">
                  Q4_Customer_Leads.xlsx
                </span>
                <span className="font-mono text-[#6B7280]">25 rows · 7 cols</span>
              </div>

              <div className="flex items-center gap-2 border-b border-[#D1D5DB] bg-white px-3 py-1.5 font-mono text-[11px]">
                <span className="rounded border border-[#D1D5DB] bg-[#F9FAFB] px-1.5 py-0.5 text-[#374151]">
                  E2
                </span>
                <span className="font-serif font-semibold italic text-[#107C41]">
                  fx
                </span>
                <span className="truncate text-[#111827]">
                  =IF(E2&lt;75, &quot;Attention&quot;, &quot;On Track&quot;)
                </span>
              </div>

              {/* Mini Spreadsheet Grid */}
              <table className="w-full border-collapse text-left font-mono text-xs tabular-nums">
                <thead>
                  <tr className="bg-[#F3F4F6] text-[10px] text-[#6B7280]">
                    <th className="w-8 border-b border-r border-[#D1D5DB] py-1 text-center">
                      #
                    </th>
                    <th className="border-b border-r border-[#D1D5DB] px-2.5 py-1 text-center">
                      A
                    </th>
                    <th className="border-b border-r border-[#D1D5DB] px-2.5 py-1 text-center">
                      B
                    </th>
                    <th className="border-b border-r border-[#D1D5DB] px-2.5 py-1 text-center">
                      C
                    </th>
                    <th className="border-b border-[#D1D5DB] px-2.5 py-1 text-center">
                      D
                    </th>
                  </tr>
                  <tr className="bg-[#E6F4EC]/70 text-[11px] font-semibold text-[#0C5E31]">
                    <th className="border-b border-r border-[#D1D5DB] bg-[#F3F4F6] py-1.5 text-center text-[#6B7280]">
                      1
                    </th>
                    <th className="border-b border-r border-[#D1D5DB] px-2.5 py-1.5">
                      Name
                    </th>
                    <th className="border-b border-r border-[#D1D5DB] px-2.5 py-1.5">
                      City
                    </th>
                    <th className="border-b border-r border-[#D1D5DB] px-2.5 py-1.5 text-right">
                      Amount
                    </th>
                    <th className="border-b border-[#D1D5DB] px-2.5 py-1.5">
                      Status
                    </th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td className="border-b border-r border-[#D1D5DB] bg-[#F3F4F6] py-2 text-center text-[11px] text-[#6B7280]">
                      2
                    </td>
                    <td className="border-b border-r border-[#D1D5DB] px-2.5 py-2">
                      Aarav Sharma
                    </td>
                    <td className="border-b border-r border-[#D1D5DB] px-2.5 py-2">
                      Delhi
                    </td>
                    <td className="animate-cell-green border-b border-r border-[#D1D5DB] px-2.5 py-2 text-right font-semibold text-[#0C5E31]">
                      12,500
                    </td>
                    <td className="border-b border-[#D1D5DB] px-2.5 py-2 text-[#107C41]">
                      Paid
                    </td>
                  </tr>
                  <tr className="bg-[#F9FAFB]">
                    <td className="border-b border-r border-[#D1D5DB] bg-[#F3F4F6] py-2 text-center text-[11px] text-[#6B7280]">
                      3
                    </td>
                    <td className="border-b border-r border-[#D1D5DB] px-2.5 py-2">
                      Rohan Verma
                    </td>
                    <td className="border-b border-r border-[#D1D5DB] px-2.5 py-2">
                      Delhi
                    </td>
                    <td className="border-b border-r border-[#D1D5DB] px-2.5 py-2 text-right">
                      9,200
                    </td>
                    <td className="animate-cell-blue border-b border-[#D1D5DB] px-2.5 py-2 font-semibold text-[#185ABD]">
                      Pending
                    </td>
                  </tr>
                  <tr>
                    <td className="border-b border-r border-[#D1D5DB] bg-[#F3F4F6] py-2 text-center text-[11px] text-[#6B7280]">
                      4
                    </td>
                    <td className="border-b border-r border-[#D1D5DB] px-2.5 py-2">
                      Priya Nair
                    </td>
                    <td className="border-b border-r border-[#D1D5DB] px-2.5 py-2">
                      Mumbai
                    </td>
                    <td className="border-b border-r border-[#D1D5DB] px-2.5 py-2 text-right">
                      6,800
                    </td>
                    <td className="border-b border-[#D1D5DB] px-2.5 py-2 text-[#107C41]">
                      Paid
                    </td>
                  </tr>
                  <tr className="bg-[#F9FAFB]">
                    <td className="border-r border-[#D1D5DB] bg-[#F3F4F6] py-2 text-center text-[11px] text-[#6B7280]">
                      5
                    </td>
                    <td className="border-r border-[#D1D5DB] px-2.5 py-2">
                      Kabir Mehta
                    </td>
                    <td className="border-r border-[#D1D5DB] px-2.5 py-2">
                      Delhi
                    </td>
                    <td className="border-r border-[#D1D5DB] px-2.5 py-2 text-right">
                      15,000
                    </td>
                    <td className="px-2.5 py-2 text-amber-700">Pending</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
