
# 🏢Live Demo: [https://sheetpilot-eight.vercel.app](https://sheetpilot-eight.vercel.app)



# SheetPilot — AI Spreadsheet Automation & Audit Engine
[![Live Demo](https://img.shields.io/badge/Live_Demo-Vercel-black?style=for-the-badge&logo=vercel)](https://sheetpilot-eight.vercel.app)
[![Python](https://img.shields.io/badge/Python-3.11+-blue?style=for-the-badge&logo=python&logoColor=white)](https://www.python.org/)
[![FastAPI](https://img.shields.io/badge/FastAPI-Backend-009688?style=for-the-badge&logo=fastapi&logoColor=white)](https://fastapi.tiangolo.com/)
[![Celery](https://img.shields.io/badge/Celery-Async_Tasks-37814A?style=for-the-badge&logo=celery&logoColor=white)](https://docs.celeryq.dev/)
[![React](https://img.shields.io/badge/React-Vite-61DAFB?style=for-the-badge&logo=react&logoColor=black)](https://react.dev/)

SheetPilot is an AI-powered spreadsheet automation and data auditing platform built with **FastAPI**, **React**, **Google Gemini**, **Celery**, and **Pandas**. It enables users to generate complex spreadsheet formulas from natural language, run non-blocking background audits on large Excel/CSV files, detect data anomalies early, and export clean, structured reports.

---

## Key Features

- **AI Formula & Transformation Engine:** Translates plain-English instructions into accurate spreadsheet formulas and automated column operations using **Google Gemini**.
- **Asynchronous Background Processing:** Powered by **Celery** workers to handle heavy Excel (`.xlsx`) and `.csv` parsing, auditing, and report generation without blocking API requests.
- **Automated Data Validation & Anomaly Checks:** Scans datasets using **Pandas** to catch missing values, schema mismatches, duplicate records, and statistical outliers before downstream reporting.
- **Clean Report Exports:** Generates downloadable, audit-ready spreadsheet exports alongside clear issue summaries.
- **Responsive Spreadsheet Workspace:** Interactive **React + Vite + Tailwind CSS** interface for uploading sheets, inspecting flagged anomalies, and running AI transformations.

---

## Tech Stack

| Layer | Technologies |
| :--- | :--- |
| **Frontend** | React.js, Vite, Tailwind CSS |
| **Backend** | Python, FastAPI, Pydantic |
| **Async Task Queue** | Celery, Redis |
| **Data Processing & AI** | Pandas, OpenPyXL, Google Gemini API |
| **Deployment** | Vercel (Frontend), Render (Backend) |

---

## Architecture Overview

1. **File Ingestion & Validation (FastAPI + Pandas):** Uploaded `.xlsx` and `.csv` files are validated and parsed into structured DataFrames for schema and integrity inspection.
2. **Non-Blocking Task Execution (Celery):** Long-running spreadsheet audits and batch AI formula evaluations are offloaded to Celery background workers for responsive UI performance.
3. **AI Reasoning Layer (Gemini API):** Interprets user prompts to synthesize spreadsheet formulas, explain anomalies, and suggest automated fixes.
4. **Export Pipeline:** Produces clean, formatted spreadsheets ready for immediate download on the React/Vite client hosted on Vercel.

---

## Local Setup & Installation

### Prerequisites
- Python 3.11+
- Node.js 18+
- Redis server (for Celery broker/backend)
- **Google Gemini** API key

### 1. Clone the Repository
```bash
git clone [https://github.com/shruti-4002/SheetPilot.git](https://github.com/shruti-4002/SheetPilot.git)
cd SheetPilot
