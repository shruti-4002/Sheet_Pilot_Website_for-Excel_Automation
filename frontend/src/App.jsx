import React, { useCallback, useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import {
  getWorkbook,
  listWorkbooks,
  loadSampleWorkbook,
  uploadWorkbook,
} from "./api/client";
import AuditDrawer from "./components/AuditDrawer";
import ExcelShell from "./components/ExcelShell";
import AutoDashboardPage from "./pages/AutoDashboardPage";
import DataCleanerPage from "./pages/DataCleanerPage";
import FilterEmailPage from "./pages/FilterEmailPage";
import FormulaStudioPage from "./pages/FormulaStudioPage";
import UploadSummaryPage from "./pages/UploadSummaryPage";
import WelcomePage from "./pages/WelcomePage";

const PAGE_SIZE = 200;

export default function App() {
  const [showWelcome, setShowWelcome] = useState(true);
  const [auditOpen, setAuditOpen] = useState(false);

  const [workbooks, setWorkbooks] = useState([]);
  const [activeWorkbookId, setActiveWorkbookId] = useState(null);
  const [activeWorkbook, setActiveWorkbook] = useState(null);
  const [activeTab, setActiveTab] = useState("summary");
  const [useCleaned, setUseCleaned] = useState(true);
  const [pageOffset, setPageOffset] = useState(0);

  const [loadingList, setLoadingList] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [loadingSample, setLoadingSample] = useState(false);
  const [uploadError, setUploadError] = useState("");
  const [apiError, setApiError] = useState("");

  const [activeCell, setActiveCell] = useState(null);
  const [generatedFormula, setGeneratedFormula] = useState("");

  const refreshWorkbooks = useCallback(async (preferredId = null) => {
    try {
      setApiError("");
      const data = await listWorkbooks();
      const items = data.workbooks || [];
      setWorkbooks(items);
      if (preferredId) {
        setActiveWorkbookId(preferredId);
      } else if (items.length > 0) {
        setActiveWorkbookId((prev) =>
          prev && items.some((w) => w.id === prev) ? prev : null
        );
      } else {
        setActiveWorkbookId(null);
        setActiveWorkbook(null);
      }
    } catch (err) {
      setApiError(
        err.message || "Unable to connect to SheetPilot backend API."
      );
    } finally {
      setLoadingList(false);
    }
  }, []);

  const loadActiveWorkbook = useCallback(
    async (id, cleanedFlag, offset = 0) => {
      if (!id) return;
      try {
        const detail = await getWorkbook(id, {
          useCleaned: cleanedFlag,
          limit: PAGE_SIZE,
          offset,
        });
        setActiveWorkbook(detail);
        if (detail.columns?.length && detail.preview_rows?.length) {
          setActiveCell({
            ref: `A${2 + offset}`,
            column: detail.columns[0],
            rowNumber: 2 + offset,
            value: detail.preview_rows[0]?.[detail.columns[0]],
            coords: { rowIdx: 0, colIdx: 0 },
          });
        } else {
          setActiveCell(null);
        }
      } catch (err) {
        setApiError(err.message || "Failed to load workbook details.");
      }
    },
    []
  );

  useEffect(() => {
    refreshWorkbooks();
  }, [refreshWorkbooks]);

  useEffect(() => {
    if (activeWorkbookId) {
      loadActiveWorkbook(activeWorkbookId, useCleaned, pageOffset);
    }
  }, [activeWorkbookId, useCleaned, pageOffset, loadActiveWorkbook]);

  const handleUploadFile = async (file) => {
    setUploading(true);
    setUploadError("");
    try {
      const created = await uploadWorkbook(file);
      setActiveWorkbook(created);
      setGeneratedFormula("");
      setPageOffset(0);
      await refreshWorkbooks(created.id);
      setActiveTab("summary");
      setShowWelcome(false);
    } catch (err) {
      setUploadError(err.message || "Failed to upload file.");
    } finally {
      setUploading(false);
    }
  };

  const handleLoadSample = async () => {
    setLoadingSample(true);
    setUploadError("");
    try {
      const created = await loadSampleWorkbook();
      setActiveWorkbook(created);
      setGeneratedFormula("");
      setUseCleaned(true);
      setPageOffset(0);
      await refreshWorkbooks(created.id);
      setActiveTab("summary");
      setShowWelcome(false);
    } catch (err) {
      setUploadError(err.message || "Failed to load sample workbook.");
    } finally {
      setLoadingSample(false);
    }
  };

  const handleSelectWorkbook = (id) => {
    if (!id) return;
    setGeneratedFormula("");
    setPageOffset(0);
    setActiveWorkbookId(id);
  };

  const handleWorkbookUpdated = async () => {
    await refreshWorkbooks(activeWorkbookId);
    if (activeWorkbookId) {
      await loadActiveWorkbook(activeWorkbookId, true, pageOffset);
      setUseCleaned(true);
    }
  };

  const handleGetStarted = () => {
    setActiveWorkbookId(null);
    setActiveWorkbook(null);
    setActiveCell(null);
    setGeneratedFormula("");
    setPageOffset(0);
    setActiveTab("summary");
    setShowWelcome(false);
  };

  if (showWelcome) {
    return (
      <WelcomePage
        onGetStarted={handleGetStarted}
        onLaunchSample={handleLoadSample}
        loadingSample={loadingSample}
      />
    );
  }

  const isFormulaMode = activeTab === "formula" && Boolean(generatedFormula);

  return (
    <>
      <ExcelShell
        workbooks={workbooks}
        activeWorkbook={activeWorkbook}
        onSelectWorkbook={handleSelectWorkbook}
        onUploadFile={handleUploadFile}
        uploading={uploading}
        activeTab={activeTab}
        onTabChange={setActiveTab}
        activeCell={activeCell}
        formulaBarValue={isFormulaMode ? generatedFormula : undefined}
        isFormulaMode={isFormulaMode}
        onLogoClick={() => setShowWelcome(true)}
        onOpenAuditLog={() => setAuditOpen(true)}
      >
        {apiError ? (
          <div className="m-3 rounded border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-800">
            {apiError}
          </div>
        ) : null}

        {loadingList && !activeWorkbook ? (
          <div className="flex h-full items-center justify-center gap-2 text-xs text-[#4B5563]">
            <Loader2 className="h-4 w-4 animate-spin text-[#107C41]" />
            <span>Loading SheetPilot workspace...</span>
          </div>
        ) : !activeWorkbook || activeTab === "summary" ? (
          <UploadSummaryPage
            workbook={activeWorkbook}
            onUploadFile={handleUploadFile}
            uploading={uploading}
            onLoadSample={handleLoadSample}
            loadingSample={loadingSample}
            uploadError={uploadError}
            activeCell={activeCell}
            onCellSelect={setActiveCell}
            useCleaned={useCleaned}
            onToggleUseCleaned={(flag) => {
              setPageOffset(0);
              setUseCleaned(flag);
            }}
            pageOffset={pageOffset}
            pageSize={PAGE_SIZE}
            onPageChange={setPageOffset}
          />
        ) : activeTab === "formula" ? (
          <FormulaStudioPage
            workbook={activeWorkbook}
            activeCell={activeCell}
            onCellSelect={setActiveCell}
            onFormulaGenerated={setGeneratedFormula}
            onWorkbookUpdated={handleWorkbookUpdated}
            useCleaned={useCleaned}
          />
        ) : activeTab === "clean" ? (
          <DataCleanerPage
            workbook={activeWorkbook}
            onWorkbookUpdated={handleWorkbookUpdated}
          />
        ) : activeTab === "dashboard" ? (
          <AutoDashboardPage
            workbook={activeWorkbook}
            useCleaned={useCleaned}
            onToggleUseCleaned={setUseCleaned}
          />
        ) : (
          <FilterEmailPage
            workbook={activeWorkbook}
            activeCell={activeCell}
            onCellSelect={setActiveCell}
            useCleaned={useCleaned}
            onToggleUseCleaned={(flag) => {
              setPageOffset(0);
              setUseCleaned(flag);
            }}
          />
        )}
      </ExcelShell>

      <AuditDrawer open={auditOpen} onClose={() => setAuditOpen(false)} />
    </>
  );
}
