const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL || (import.meta.env.VITE_API_URL || "http://localhost:8000");

export class ApiError extends Error {
  constructor(message, status, data = null) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.data = data;
  }
}

async function request(path, options = {}) {
  const url = `${API_BASE_URL}${path}`;
  const response = await fetch(url, options);

  if (!response.ok) {
    let message = `Request failed with status ${response.status}`;
    let data = null;
    try {
      data = await response.json();
      if (data?.detail) {
        message =
          typeof data.detail === "string"
            ? data.detail
            : JSON.stringify(data.detail);
      }
    } catch {
      try {
        const text = await response.text();
        if (text) message = text;
      } catch {
        // ignore parse fallback errors
      }
    }
    throw new ApiError(message, response.status, data);
  }

  return response.json();
}

export async function listWorkbooks() {
  return request("/api/workbooks");
}

export async function uploadWorkbook(file, sheetName = null) {
  const formData = new FormData();
  formData.append("file", file);
  if (sheetName) {
    formData.append("sheet_name", sheetName);
  }
  return request("/api/workbooks/upload", {
    method: "POST",
    body: formData,
  });
}

export async function loadSampleWorkbook() {
  return request("/api/workbooks/load-sample", {
    method: "POST",
  });
}

export async function getWorkbook(
  workbookId,
  { sheetName = null, useCleaned = true, limit = 500, offset = 0 } = {}
) {
  const params = new URLSearchParams();
  params.set("use_cleaned", String(useCleaned));
  params.set("limit", String(limit));
  params.set("offset", String(offset));
  if (sheetName) {
    params.set("sheet_name", sheetName);
  }
  return request(`/api/workbooks/${workbookId}?${params.toString()}`);
}

export async function getAuditLogs({ workbookId = null, limit = 50 } = {}) {
  const params = new URLSearchParams();
  params.set("limit", String(limit));
  if (workbookId !== null && workbookId !== undefined) {
    params.set("workbook_id", String(workbookId));
  }
  return request(`/api/audit-logs?${params.toString()}`);
}

export async function generateFormula(
  workbookId,
  { prompt, sheet_name = null, target_column = null }
) {
  return request(`/api/workbooks/${workbookId}/formula`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ prompt, sheet_name, target_column }),
  });
}

export async function applyFormulaAsColumn(
  workbookId,
  { formula, column_name, sheet_name = null, use_cleaned = true }
) {
  return request(`/api/workbooks/${workbookId}/apply-formula`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ formula, column_name, sheet_name, use_cleaned }),
  });
}

export async function cleanWorkbook(workbookId, rules) {
  return request(`/api/workbooks/${workbookId}/clean`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ rules }),
  });
}

export async function getTaskStatus(taskId) {
  return request(`/api/tasks/${encodeURIComponent(taskId)}`);
}

export function getDownloadCleanedUrl(workbookId) {
  return `${API_BASE_URL}/api/workbooks/${workbookId}/download-cleaned`;
}

export async function downloadCleanedWorkbook(workbookId, fallbackFilename) {
  const response = await fetch(getDownloadCleanedUrl(workbookId));
  if (!response.ok) {
    let message = `Download failed with status ${response.status}`;
    try {
      const err = await response.json();
      if (err?.detail) message = err.detail;
    } catch {
      // ignore
    }
    throw new ApiError(message, response.status);
  }

  const blob = await response.blob();
  const disposition = response.headers.get("Content-Disposition") || "";
  const match = disposition.match(/filename\*?=(?:UTF-8'')?["']?([^"';\n]+)["']?/i);
  const filename = match?.[1] || fallbackFilename || `cleaned_workbook_${workbookId}.xlsx`;

  const objectUrl = window.URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = objectUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.URL.revokeObjectURL(objectUrl);
  return filename;
}

export async function getDashboard(
  workbookId,
  {
    useCleaned = true,
    sheetName = null,
    barCategory = null,
    barMetric = null,
    barAgg = null,
    lineMetric = null,
    pieCategory = null,
  } = {}
) {
  const params = new URLSearchParams();
  params.set("use_cleaned", String(useCleaned));
  if (sheetName) params.set("sheet_name", sheetName);
  if (barCategory) params.set("bar_category", barCategory);
  if (barMetric) params.set("bar_metric", barMetric);
  if (barAgg) params.set("bar_agg", barAgg);
  if (lineMetric) params.set("line_metric", lineMetric);
  if (pieCategory) params.set("pie_category", pieCategory);
  return request(`/api/workbooks/${workbookId}/dashboard?${params.toString()}`);
}

export async function filterWorkbook(
  workbookId,
  { query, sheet_name = null, use_cleaned = true, limit = null }
) {
  return request(`/api/workbooks/${workbookId}/filter`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query, sheet_name, use_cleaned, limit }),
  });
}

export async function sendEmails(workbookId, payload) {
  return request(`/api/workbooks/${workbookId}/send-emails`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}
