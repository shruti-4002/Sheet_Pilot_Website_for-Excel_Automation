from __future__ import annotations

import logging
import re
import shutil
import time
import uuid
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

import pandas as pd
from celery.result import AsyncResult
from fastapi import Depends, FastAPI, File, Form, HTTPException, Query, UploadFile, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session

from app.celery_worker import (
    celery_app,
    extract_recipient_email,
    run_excel_cleaning_task,
    send_bulk_emails_task,
)
from app.config import settings
from app.database import SessionLocal, get_db, init_db
from app.models import AuditLog, CleaningTask, EmailDispatchLog, Workbook
from app.schemas import (
    ApplyFormulaRequest,
    AuditLogItem,
    AuditLogListResponse,
    CleanWorkbookRequest,
    DashboardResponse,
    EmailDispatchResponse,
    FilterRequest,
    FilterResponse,
    FormulaRequest,
    FormulaResponse,
    SendEmailsRequest,
    TaskQueuedResponse,
    TaskStatusResponse,
    WorkbookDetailResponse,
    WorkbookListItem,
    WorkbookListResponse,
)
from app.services.ai_service import (
    AIServiceError,
    generate_excel_formula,
    parse_natural_language_filter,
)
from app.services.excel_service import (
    apply_filter_conditions,
    build_dashboard_data,
    clean_df_for_json,
    clean_structure_for_json,
    evaluate_excel_formula_full,
    evaluate_rowwise_excel_formula,
    export_styled_excel,
    inspect_excel_file,
    resolve_column_name,
    resolve_ranked_or_extrema_matches,
    strip_vba_macros_to_xlsx,
)

logging.basicConfig(
    level=getattr(logging, settings.LOG_LEVEL.upper(), logging.INFO),
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger(__name__)

ALLOWED_EXCEL_EXTENSIONS = {".xlsx", ".xlsm", ".csv"}
MAX_UPLOAD_BYTES = 25 * 1024 * 1024  # 25 MB


def _save_upload_with_limit(
    upload_file: UploadFile, dest_path: Path, max_bytes: int = MAX_UPLOAD_BYTES
) -> int:
    """Stream upload in chunks and enforce maximum upload size."""
    total_bytes = 0
    chunk_size = 1024 * 1024  # 1 MB
    try:
        with dest_path.open("wb") as buffer:
            while True:
                chunk = upload_file.file.read(chunk_size)
                if not chunk:
                    break
                total_bytes += len(chunk)
                if total_bytes > max_bytes:
                    raise HTTPException(
                        status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                        detail=f"File exceeds maximum allowed upload size of {max_bytes // (1024 * 1024)} MB.",
                    )
                buffer.write(chunk)
    except HTTPException:
        dest_path.unlink(missing_ok=True)
        raise
    except Exception as exc:
        dest_path.unlink(missing_ok=True)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to store uploaded file: {exc}",
        ) from exc
    return total_bytes


def record_audit_log(
    db: Session,
    workbook_id: int | None,
    workbook_name: str,
    action_type: str,
    summary: str,
    details: dict[str, Any] | None = None,
) -> AuditLog:
    """Persist a lightweight audit trail entry."""
    entry = AuditLog(
        workbook_id=workbook_id,
        workbook_name=workbook_name,
        action_type=action_type,
        summary=summary,
        details=clean_structure_for_json(details or {}),
    )
    db.add(entry)
    return entry


def create_sample_workbook(db: Session) -> tuple[Workbook, pd.DataFrame]:
    """Generate and register the Q4_Customer_Leads.xlsx sample workbook."""
    sample_rows = [
        {"Name": "  Aarav Sharma ", "Email": "Aarav.Sharma@Example.COM", "City": "Delhi", "Plan": "Enterprise", "Amount": 12500, "Status": "Paid", "SignupDate": "2026-10-03"},
        {"Name": "Priya Nair", "Email": "priya.nair@acme.in", "City": " Mumbai ", "Plan": "Pro", "Amount": 6800, "Status": "Paid", "SignupDate": "10/08/2026"},
        {"Name": "Rohan Verma", "Email": "rohan.verma@northstar.io", "City": "Delhi", "Plan": "Enterprise", "Amount": 9200, "Status": "Pending", "SignupDate": "2026/10/14"},
        {"Name": "Ananya Iyer  ", "Email": "ANANYA.IYER@VENTURES.CO", "City": "Bengaluru", "Plan": "Pro", "Amount": 5400, "Status": "Paid", "SignupDate": "Oct 19, 2026"},
        {"Name": "Kabir Mehta", "Email": "kabir.mehta@finpulse.com", "City": "Delhi", "Plan": "Enterprise", "Amount": 15000, "Status": "Pending", "SignupDate": "2026-10-22"},
        {"Name": "Sneha Kulkarni", "Email": "sneha.k@cloudgrid.in", "City": "Pune", "Plan": "Starter", "Amount": 2400, "Status": "Paid", "SignupDate": "25-10-2026"},
        {"Name": "Vikramaditya Rao", "Email": "vikram.rao@opsdesk.io", "City": "Hyderabad", "Plan": "Pro", "Amount": 7500, "Status": "Overdue", "SignupDate": "2026-10-29"},
        {"Name": "  Meera Joshi", "Email": "meera.joshi@brightleaf.com", "City": "Delhi", "Plan": "Pro", "Amount": 6200, "Status": "Pending", "SignupDate": "2026.11.02"},
        {"Name": "Arjun Malhotra", "Email": "arjun.m@kinetix.in", "City": "Mumbai", "Plan": "Enterprise", "Amount": 18400, "Status": "Paid", "SignupDate": "Nov 05, 2026"},
        {"Name": "Divya Menon", "Email": "divya.menon@bluewave.co", "City": "Chennai", "Plan": "Starter", "Amount": 1950, "Status": "Paid", "SignupDate": "2026-11-08"},
        {"Name": "Siddharth Kapoor", "Email": "siddharth@apexlabs.io", "City": "Delhi", "Plan": "Enterprise", "Amount": 11200, "Status": "Paid", "SignupDate": "11/11/2026"},
        {"Name": "Neha Gupta ", "Email": "Neha.Gupta@RetailHub.IN", "City": "Bengaluru", "Plan": "Pro", "Amount": 5900, "Status": "Pending", "SignupDate": "2026-11-14"},
        {"Name": "Karan Singhania", "Email": "karan.s@metrofreight.com", "City": "Delhi", "Plan": "Pro", "Amount": None, "Status": "Pending", "SignupDate": "Nov 17, 2026"},
        {"Name": "Ishita Bose", "Email": "ishita.bose@pixelcraft.in", "City": "Kolkata", "Plan": "Starter", "Amount": 2800, "Status": "Paid", "SignupDate": "2026-11-20"},
        {"Name": "Aditya Chawla", "Email": "aditya@summitai.co", "City": "Mumbai", "Plan": "Enterprise", "Amount": 14300, "Status": "Overdue", "SignupDate": "2026/11/22"},
        {"Name": "Pooja Deshmukh", "Email": "pooja.d@zenithpay.in", "City": "Pune", "Plan": "Pro", "Amount": 6400, "Status": "Paid", "SignupDate": "24-11-2026"},
        {"Name": "Nikhil Bansal", "Email": "nikhil.bansal@fasttrack.io", "City": "Delhi", "Plan": "Enterprise", "Amount": 8900, "Status": "Pending", "SignupDate": "2026-11-27"},
        {"Name": "Tanvi Saxena", "Email": "tanvi@orbitmedia.com", "City": "Bengaluru", "Plan": "Starter", "Amount": 3100, "Status": "Paid", "SignupDate": "Nov 29, 2026"},
        {"Name": "Devansh Patel", "Email": None, "City": "Ahmedabad", "Plan": "Pro", "Amount": 5200, "Status": "Pending", "SignupDate": "2026-12-01"},
        {"Name": "Rhea Krishnan", "Email": "rhea.k@harborhealth.in", "City": "Chennai", "Plan": "Enterprise", "Amount": 16200, "Status": "Paid", "SignupDate": "12/03/2026"},
        {"Name": "Manish Tiwari", "Email": "manish.t@logixcore.com", "City": "Hyderabad", "Plan": "Starter", "Amount": 2650, "Status": "Overdue", "SignupDate": "2026-12-05"},
        {"Name": "Kavya Reddy", "Email": "kavya.reddy@solargrid.in", "City": "Bengaluru", "Plan": "Enterprise", "Amount": 13750, "Status": "Paid", "SignupDate": "Dec 07, 2026"},
        {"Name": "Varun Khanna", "Email": "varun.khanna@urbanstay.co", "City": "Mumbai", "Plan": "Pro", "Amount": 7100, "Status": "Paid", "SignupDate": "2026-12-08"},
        # Intentional 2 duplicate rows for cleaning demonstration
        {"Name": "Rohan Verma", "Email": "rohan.verma@northstar.io", "City": "Delhi", "Plan": "Enterprise", "Amount": 9200, "Status": "Pending", "SignupDate": "2026/10/14"},
        {"Name": "Priya Nair", "Email": "priya.nair@acme.in", "City": " Mumbai ", "Plan": "Pro", "Amount": 6800, "Status": "Paid", "SignupDate": "10/08/2026"},
    ]

    sample_df = pd.DataFrame(sample_rows)
    original_filename = "Q4_Customer_Leads.xlsx"
    stored_filename = f"{uuid.uuid4().hex}_{original_filename}"
    dest_path = settings.uploads_dir / stored_filename

    sample_df.to_excel(
        dest_path,
        sheet_name="Leads",
        index=False,
        engine="openpyxl",
    )

    df, sheet_names, active_sheet = inspect_excel_file(dest_path, sheet_name="Leads")
    columns = [str(col) for col in df.columns]
    dtypes = {str(col): str(dtype) for col, dtype in df.dtypes.items()}

    workbook = Workbook(
        original_filename=original_filename,
        stored_filename=stored_filename,
        file_path=str(dest_path),
        sheet_names=sheet_names,
        active_sheet=active_sheet,
        row_count=int(len(df)),
        column_count=int(len(columns)),
        columns=columns,
        dtypes=dtypes,
        status="uploaded",
    )
    db.add(workbook)
    db.commit()
    db.refresh(workbook)
    return workbook, df


@asynccontextmanager
async def lifespan(_app: FastAPI):
    settings.uploads_dir
    settings.cleaned_dir

    last_error: Exception | None = None
    for attempt in range(1, 6):
        try:
            init_db()
            last_error = None
            break
        except Exception as exc:
            last_error = exc
            logger.warning("Database init attempt %s/5 failed: %s", attempt, exc)
            time.sleep(2)
    if last_error is not None:
        logger.error("Could not initialize database on startup: %s", last_error)

    yield


app = FastAPI(
    title=settings.APP_NAME,
    description="AI-powered Excel automation, cleaning, analytics, and bulk dispatch API",
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


def _get_workbook_or_404(db: Session, workbook_id: int) -> Workbook:
    workbook = db.query(Workbook).filter(Workbook.id == workbook_id).first()
    if workbook is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Workbook with id {workbook_id} not found.",
        )
    return workbook


def _resolve_workbook_source(
    workbook: Workbook, use_cleaned: bool = True
) -> tuple[Path, str]:
    if use_cleaned and workbook.cleaned_file_path:
        cleaned_path = Path(workbook.cleaned_file_path)
        if cleaned_path.exists():
            return cleaned_path, "cleaned"
    original_path = Path(workbook.file_path)
    if not original_path.exists():
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Workbook source file is missing from storage.",
        )
    return original_path, "original"


@app.get("/health", tags=["Health"])
def health_check() -> dict[str, str]:
    return {"status": "ok", "app": settings.APP_NAME}


@app.post(
    "/api/workbooks/upload",
    response_model=WorkbookDetailResponse,
    status_code=status.HTTP_201_CREATED,
    tags=["Workbooks"],
)
def upload_workbook(
    file: UploadFile = File(...),
    sheet_name: str | None = Form(default=None),
    db: Session = Depends(get_db),
) -> WorkbookDetailResponse:
    if not file.filename:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Uploaded file must have a valid filename.",
        )

    safe_filename = Path(file.filename).name
    extension = Path(safe_filename).suffix.lower()
    if extension not in ALLOWED_EXCEL_EXTENSIONS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Unsupported file type '{extension}'. Only .xlsx, .xlsm, and .csv are supported.",
        )

    if extension == ".csv":
        csv_temp_path = settings.uploads_dir / f"{uuid.uuid4().hex}_{safe_filename}"
        excel_filename = f"{Path(safe_filename).stem}.xlsx"
        stored_filename = f"{uuid.uuid4().hex}_{excel_filename}"
        dest_path = settings.uploads_dir / stored_filename
        try:
            _save_upload_with_limit(file, csv_temp_path)
            csv_df = pd.read_csv(csv_temp_path)
            csv_df.to_excel(dest_path, sheet_name="Sheet1", index=False, engine="openpyxl")
            safe_filename = excel_filename
        except HTTPException:
            if dest_path.exists():
                dest_path.unlink(missing_ok=True)
            raise
        except Exception as exc:
            if dest_path.exists():
                dest_path.unlink(missing_ok=True)
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Unable to parse CSV file: {exc}",
            ) from exc
        finally:
            file.file.close()
            if csv_temp_path.exists():
                csv_temp_path.unlink(missing_ok=True)
    elif extension == ".xlsm":
        xlsm_temp_path = settings.uploads_dir / f"{uuid.uuid4().hex}_{safe_filename}"
        excel_filename = f"{Path(safe_filename).stem}.xlsx"
        stored_filename = f"{uuid.uuid4().hex}_{excel_filename}"
        dest_path = settings.uploads_dir / stored_filename
        try:
            _save_upload_with_limit(file, xlsm_temp_path)
            strip_vba_macros_to_xlsx(xlsm_temp_path, dest_path)
            safe_filename = excel_filename
        except HTTPException:
            if dest_path.exists():
                dest_path.unlink(missing_ok=True)
            raise
        except Exception as exc:
            if dest_path.exists():
                dest_path.unlink(missing_ok=True)
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Unable to sanitize .xlsm workbook: {exc}",
            ) from exc
        finally:
            file.file.close()
            if xlsm_temp_path.exists():
                xlsm_temp_path.unlink(missing_ok=True)
    else:
        stored_filename = f"{uuid.uuid4().hex}_{safe_filename}"
        dest_path = settings.uploads_dir / stored_filename
        try:
            _save_upload_with_limit(file, dest_path)
        finally:
            file.file.close()

    try:
        df, sheet_names, active_sheet = inspect_excel_file(
            dest_path, sheet_name=sheet_name
        )
    except Exception as exc:
        if dest_path.exists():
            dest_path.unlink(missing_ok=True)
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Unable to parse Excel workbook: {exc}",
        ) from exc

    columns = [str(col) for col in df.columns]
    dtypes = {str(col): str(dtype) for col, dtype in df.dtypes.items()}

    workbook = Workbook(
        original_filename=safe_filename,
        stored_filename=stored_filename,
        file_path=str(dest_path),
        sheet_names=sheet_names,
        active_sheet=active_sheet,
        row_count=int(len(df)),
        column_count=int(len(columns)),
        columns=columns,
        dtypes=dtypes,
        status="uploaded",
    )
    db.add(workbook)
    db.commit()
    db.refresh(workbook)

    return WorkbookDetailResponse(
        id=workbook.id,
        original_filename=workbook.original_filename,
        cleaned_filename=workbook.cleaned_filename,
        sheet_names=workbook.sheet_names,
        active_sheet=workbook.active_sheet,
        row_count=workbook.row_count,
        column_count=workbook.column_count,
        columns=workbook.columns,
        dtypes=workbook.dtypes,
        status=workbook.status,
        created_at=workbook.created_at,
        updated_at=workbook.updated_at,
        preview_rows=clean_df_for_json(df.head(50)),
        cleaning_tasks=[],
    )


@app.post(
    "/api/workbooks/load-sample",
    response_model=WorkbookDetailResponse,
    status_code=status.HTTP_201_CREATED,
    tags=["Workbooks"],
)
def load_sample_workbook(
    db: Session = Depends(get_db),
) -> WorkbookDetailResponse:
    """Generate Q4_Customer_Leads.xlsx on demand and return its details."""
    try:
        workbook, df = create_sample_workbook(db)
    except Exception as exc:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to generate sample workbook: {exc}",
        ) from exc

    return WorkbookDetailResponse(
        id=workbook.id,
        original_filename=workbook.original_filename,
        cleaned_filename=workbook.cleaned_filename,
        sheet_names=workbook.sheet_names,
        active_sheet=workbook.active_sheet,
        row_count=workbook.row_count,
        column_count=workbook.column_count,
        columns=workbook.columns,
        dtypes=workbook.dtypes,
        status=workbook.status,
        created_at=workbook.created_at,
        updated_at=workbook.updated_at,
        preview_rows=clean_df_for_json(df.head(50)),
        cleaning_tasks=[],
    )


@app.get(
    "/api/workbooks",
    response_model=WorkbookListResponse,
    tags=["Workbooks"],
)
def list_workbooks(db: Session = Depends(get_db)) -> WorkbookListResponse:
    workbooks = db.query(Workbook).order_by(Workbook.created_at.desc()).all()
    items = [WorkbookListItem.model_validate(wb) for wb in workbooks]
    return WorkbookListResponse(workbooks=items, total=len(items))


def _get_imputed_metadata(
    workbook: Workbook,
) -> tuple[dict[str, int], dict[str, set[int]]]:
    """Extract imputed column counts and 0-based cleaned row indices from latest cleaning task."""
    for task in workbook.cleaning_tasks or []:
        if task.status == "SUCCESS":
            summary = task.summary or {}
            counts: dict[str, int] = {}
            if isinstance(summary.get("imputed_columns"), dict):
                counts = {str(k): int(v) for k, v in summary["imputed_columns"].items()}
            row_map: dict[str, set[int]] = {}
            if isinstance(summary.get("imputed_rows_by_col"), dict):
                row_map = {
                    str(k): {int(i) for i in v}
                    for k, v in summary["imputed_rows_by_col"].items()
                    if isinstance(v, list)
                }
            if not counts and task.change_report:
                for entry in task.change_report:
                    if entry.get("reason") in (
                        "fill_missing_numeric",
                        "imputed_median",
                        "imputed_mode",
                        "fill_missing_value",
                    ):
                        col = str(entry.get("column", ""))
                        if col:
                            counts[col] = counts.get(col, 0) + 1
            return counts, row_map
    return {}, {}


def _map_imputed_indices_for_slice(
    df_slice: pd.DataFrame, row_map: dict[str, set[int]]
) -> dict[str, list[int]]:
    """Map global 0-based imputed row indices to 0-based positions within df_slice."""
    if not row_map or df_slice.empty:
        return {}
    result: dict[str, list[int]] = {}
    slice_positions = {orig_idx: pos for pos, orig_idx in enumerate(df_slice.index)}
    for col, global_indices in row_map.items():
        matched_positions = [
            slice_positions[idx] for idx in global_indices if idx in slice_positions
        ]
        if matched_positions:
            result[col] = sorted(matched_positions)
    return result


@app.get(
    "/api/workbooks/{workbook_id}",
    response_model=WorkbookDetailResponse,
    tags=["Workbooks"],
)
def get_workbook(
    workbook_id: int,
    sheet_name: str | None = Query(default=None),
    use_cleaned: bool = Query(default=True),
    limit: int = Query(default=100, ge=1, le=2000),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
) -> WorkbookDetailResponse:
    workbook = _get_workbook_or_404(db, workbook_id)
    source_path, source_label = _resolve_workbook_source(workbook, use_cleaned=use_cleaned)

    target_sheet = sheet_name or workbook.active_sheet
    df, _, active_sheet = inspect_excel_file(source_path, sheet_name=target_sheet)
    sliced_df = df.iloc[offset : offset + limit]

    if source_label == "cleaned":
        imp_counts, imp_row_map = _get_imputed_metadata(workbook)
        imp_slice_indices = _map_imputed_indices_for_slice(sliced_df, imp_row_map)
    else:
        imp_counts, imp_slice_indices = {}, {}

    return WorkbookDetailResponse(
        id=workbook.id,
        original_filename=workbook.original_filename,
        cleaned_filename=workbook.cleaned_filename,
        sheet_names=workbook.sheet_names,
        active_sheet=active_sheet,
        row_count=int(len(df)),
        column_count=int(len(df.columns)),
        columns=[str(col) for col in df.columns],
        dtypes={str(col): str(dtype) for col, dtype in df.dtypes.items()},
        status=workbook.status,
        created_at=workbook.created_at,
        updated_at=workbook.updated_at,
        preview_rows=clean_df_for_json(sliced_df),
        cleaning_tasks=workbook.cleaning_tasks,
        imputed_columns=imp_counts,
        imputed_row_indices=imp_slice_indices,
    )


@app.post(
    "/api/workbooks/{workbook_id}/formula",
    response_model=FormulaResponse,
    tags=["AI"],
)
def generate_formula(
    workbook_id: int,
    payload: FormulaRequest,
    db: Session = Depends(get_db),
) -> FormulaResponse:
    workbook = _get_workbook_or_404(db, workbook_id)
    source_path, _ = _resolve_workbook_source(workbook, use_cleaned=True)
    target_sheet = payload.sheet_name or workbook.active_sheet
    df, _, active_sheet = inspect_excel_file(source_path, sheet_name=target_sheet)

    columns = [str(col) for col in df.columns]
    dtypes = {str(col): str(dtype) for col, dtype in df.dtypes.items()}

    try:
        plan, model_used = generate_excel_formula(
            prompt=payload.prompt,
            columns=columns,
            dtypes=dtypes,
            sample_rows=clean_df_for_json(df.head(5)),
            sheet_name=active_sheet,
            target_column=payload.target_column,
            total_rows=int(len(df)),
        )
    except AIServiceError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc

    preview_result = evaluate_excel_formula_full(df, plan.formula)
    matched_rows = resolve_ranked_or_extrema_matches(df, payload.prompt, plan.formula)

    return FormulaResponse(
        workbook_id=workbook.id,
        prompt=payload.prompt,
        formula=plan.formula,
        explanation=plan.explanation,
        target_column=plan.target_column,
        example_usage=plan.example_usage,
        model_used=model_used,
        preview_result=preview_result,
        matched_rows=matched_rows,
        matched_count=len(matched_rows),
    )


@app.post(
    "/api/workbooks/{workbook_id}/apply-formula",
    response_model=WorkbookDetailResponse,
    tags=["AI"],
)
def apply_formula_as_column(
    workbook_id: int,
    payload: ApplyFormulaRequest,
    db: Session = Depends(get_db),
) -> WorkbookDetailResponse:
    """Safely evaluate a row-wise Excel formula across all rows and materialize it as a column."""
    workbook = _get_workbook_or_404(db, workbook_id)
    source_path, _ = _resolve_workbook_source(workbook, use_cleaned=payload.use_cleaned)
    target_sheet = payload.sheet_name or workbook.active_sheet
    df, _, active_sheet = inspect_excel_file(source_path, sheet_name=target_sheet)

    try:
        updated_df = evaluate_rowwise_excel_formula(
            df=df,
            formula=payload.formula,
            column_name=payload.column_name,
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Cannot apply formula as column: {exc}",
        ) from exc

    orig_stem = Path(workbook.original_filename).stem
    download_filename = workbook.cleaned_filename or f"cleaned_{orig_stem}.xlsx"
    output_path = (
        Path(workbook.cleaned_file_path)
        if workbook.cleaned_file_path
        else settings.cleaned_dir / f"cleaned_{workbook.id}_{orig_stem}.xlsx"
    )

    export_styled_excel(updated_df, output_path, sheet_name=active_sheet)

    workbook.cleaned_filename = download_filename
    workbook.cleaned_file_path = str(output_path)
    workbook.columns = [str(col) for col in updated_df.columns]
    workbook.dtypes = {str(col): str(dtype) for col, dtype in updated_df.dtypes.items()}
    workbook.row_count = int(len(updated_df))
    workbook.column_count = int(len(updated_df.columns))
    if workbook.status == "uploaded":
        workbook.status = "cleaned"

    record_audit_log(
        db=db,
        workbook_id=workbook.id,
        workbook_name=workbook.original_filename,
        action_type="formula_applied",
        summary=f"Applied formula column '{payload.column_name.strip()}' ({payload.formula}) to {workbook.original_filename}.",
        details={
            "column_name": payload.column_name.strip(),
            "formula": payload.formula,
            "row_count": int(len(updated_df)),
        },
    )

    db.commit()
    db.refresh(workbook)

    return WorkbookDetailResponse(
        id=workbook.id,
        original_filename=workbook.original_filename,
        cleaned_filename=workbook.cleaned_filename,
        sheet_names=workbook.sheet_names,
        active_sheet=active_sheet,
        row_count=int(len(updated_df)),
        column_count=int(len(updated_df.columns)),
        columns=[str(col) for col in updated_df.columns],
        dtypes={str(col): str(dtype) for col, dtype in updated_df.dtypes.items()},
        status=workbook.status,
        created_at=workbook.created_at,
        updated_at=workbook.updated_at,
        preview_rows=clean_df_for_json(updated_df.head(500)),
        cleaning_tasks=workbook.cleaning_tasks,
    )


@app.post(
    "/api/workbooks/{workbook_id}/clean",
    response_model=TaskQueuedResponse,
    status_code=status.HTTP_202_ACCEPTED,
    tags=["Cleaning"],
)
def clean_workbook(
    workbook_id: int,
    payload: CleanWorkbookRequest | None = None,
    db: Session = Depends(get_db),
) -> TaskQueuedResponse:
    workbook = _get_workbook_or_404(db, workbook_id)
    if not Path(workbook.file_path).exists():
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Original workbook file not found on disk.",
        )

    effective_payload = payload or CleanWorkbookRequest()
    rules_dict = clean_structure_for_json(effective_payload.rules.model_dump())

    task_id = str(uuid.uuid4())
    cleaning_task = CleaningTask(
        celery_task_id=task_id,
        workbook_id=workbook.id,
        status="PENDING",
        rules=rules_dict,
    )
    workbook.status = "cleaning"
    db.add(cleaning_task)
    db.commit()

    run_excel_cleaning_task.apply_async(
        args=[workbook.id, rules_dict],
        task_id=task_id,
    )

    return TaskQueuedResponse(
        task_id=task_id,
        workbook_id=workbook.id,
        status="PENDING",
        message="Excel cleaning task queued successfully.",
    )


@app.get(
    "/api/tasks/{task_id}",
    response_model=TaskStatusResponse,
    tags=["Tasks"],
)
def get_task_status(
    task_id: str, db: Session = Depends(get_db)
) -> TaskStatusResponse:
    cleaning_task = (
        db.query(CleaningTask).filter(CleaningTask.celery_task_id == task_id).first()
    )
    async_result = AsyncResult(task_id, app=celery_app)

    if cleaning_task is not None:
        task_status = cleaning_task.status
        error_msg = cleaning_task.error_message
        if task_status in {"PENDING", "STARTED"} and async_result.state == "FAILURE":
            task_status = "FAILURE"
            error_msg = str(async_result.result)

        return TaskStatusResponse(
            task_id=task_id,
            task_type="cleaning",
            status=task_status,
            workbook_id=cleaning_task.workbook_id,
            result=clean_structure_for_json(
                async_result.result if async_result.successful() else None
            ),
            change_report=clean_structure_for_json(cleaning_task.change_report),
            summary=clean_structure_for_json(cleaning_task.summary),
            error=error_msg,
        )

    email_logs = (
        db.query(EmailDispatchLog)
        .filter(EmailDispatchLog.celery_task_id == task_id)
        .order_by(EmailDispatchLog.id.asc())
        .all()
    )
    if email_logs:
        serialized_logs = [
            {
                "id": log.id,
                "recipient_email": log.recipient_email,
                "subject": log.subject,
                "mode": log.mode,
                "status": log.status,
                "error_message": log.error_message,
                "sent_at": log.sent_at.isoformat() if log.sent_at else None,
            }
            for log in email_logs
        ]
        result_payload: dict[str, Any] = (
            clean_structure_for_json(async_result.result)
            if async_result.successful() and isinstance(async_result.result, dict)
            else {"logs": serialized_logs}
        )
        all_finished = all(
            log.status in {"sent", "dry_run_logged", "failed"} for log in email_logs
        )
        effective_state = (
            "SUCCESS"
            if async_result.state == "PENDING" and all_finished
            else async_result.state
        )
        return TaskStatusResponse(
            task_id=task_id,
            task_type="email_dispatch",
            status=effective_state,
            workbook_id=email_logs[0].workbook_id,
            result=result_payload,
            error=str(async_result.result) if async_result.failed() else None,
        )

    return TaskStatusResponse(
        task_id=task_id,
        task_type="celery_task",
        status=async_result.state,
        result=clean_structure_for_json(async_result.result)
        if async_result.successful()
        else None,
        error=str(async_result.result) if async_result.failed() else None,
    )


@app.get(
    "/api/workbooks/{workbook_id}/download-cleaned",
    tags=["Cleaning"],
)
def download_cleaned_workbook(
    workbook_id: int, db: Session = Depends(get_db)
) -> FileResponse:
    workbook = _get_workbook_or_404(db, workbook_id)
    if not workbook.cleaned_file_path:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Cleaned workbook has not been generated yet.",
        )

    cleaned_path = Path(workbook.cleaned_file_path)
    if not cleaned_path.exists():
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Cleaned workbook file is missing from storage.",
        )

    download_name = (
        workbook.cleaned_filename
        or f"cleaned_{Path(workbook.original_filename).stem}.xlsx"
    )
    return FileResponse(
        path=str(cleaned_path),
        filename=download_name,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    )


@app.get(
    "/api/workbooks/{workbook_id}/dashboard",
    response_model=DashboardResponse,
    tags=["Analytics"],
)
def get_workbook_dashboard(
    workbook_id: int,
    use_cleaned: bool = Query(default=True),
    sheet_name: str | None = Query(default=None),
    bar_category: str | None = Query(default=None),
    bar_metric: str | None = Query(default=None),
    bar_agg: str | None = Query(default=None),
    line_metric: str | None = Query(default=None),
    pie_category: str | None = Query(default=None),
    db: Session = Depends(get_db),
) -> DashboardResponse:
    workbook = _get_workbook_or_404(db, workbook_id)
    source_path, source_label = _resolve_workbook_source(
        workbook, use_cleaned=use_cleaned
    )
    target_sheet = sheet_name or workbook.active_sheet
    df, _, active_sheet = inspect_excel_file(source_path, sheet_name=target_sheet)

    dashboard_data = build_dashboard_data(
        df=df,
        workbook_id=workbook.id,
        filename=workbook.cleaned_filename
        if source_label == "cleaned" and workbook.cleaned_filename
        else workbook.original_filename,
        sheet_name=active_sheet,
        source=source_label,
        bar_category=bar_category,
        bar_metric=bar_metric,
        bar_agg=bar_agg,
        line_metric=line_metric,
        pie_category=pie_category,
    )
    return DashboardResponse(**dashboard_data)


@app.post(
    "/api/workbooks/{workbook_id}/filter",
    response_model=FilterResponse,
    tags=["Analytics"],
)
def filter_workbook(
    workbook_id: int,
    payload: FilterRequest,
    db: Session = Depends(get_db),
) -> FilterResponse:
    workbook = _get_workbook_or_404(db, workbook_id)
    source_path, source_label = _resolve_workbook_source(
        workbook, use_cleaned=payload.use_cleaned
    )
    target_sheet = payload.sheet_name or workbook.active_sheet
    df, _, _ = inspect_excel_file(source_path, sheet_name=target_sheet)

    columns = [str(col) for col in df.columns]
    dtypes = {str(col): str(dtype) for col, dtype in df.dtypes.items()}

    try:
        filter_plan, model_used = parse_natural_language_filter(
            query=payload.query,
            columns=columns,
            dtypes=dtypes,
            sample_rows=clean_df_for_json(df.head(5)),
        )
    except AIServiceError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc

    try:
        filtered_df = apply_filter_conditions(
            df, filter_plan.conditions, logic=filter_plan.logic
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc

    result_df = filtered_df.head(payload.limit) if payload.limit is not None else filtered_df

    if source_label == "cleaned":
        imp_counts, imp_row_map = _get_imputed_metadata(workbook)
        imp_slice_indices = _map_imputed_indices_for_slice(result_df, imp_row_map)
    else:
        imp_counts, imp_slice_indices = {}, {}

    return FilterResponse(
        workbook_id=workbook.id,
        query=payload.query,
        logic=filter_plan.logic,
        conditions=filter_plan.conditions,
        explanation=filter_plan.explanation,
        total_rows=int(len(df)),
        matched_rows=int(len(filtered_df)),
        columns=columns,
        rows=clean_df_for_json(result_df),
        model_used=model_used,
        imputed_columns=imp_counts,
        imputed_row_indices=imp_slice_indices,
    )


PLACEHOLDER_EXTRACT_RE = re.compile(r"\{\{\s*([^{}]+?)\s*\}\}")


def _validate_email_placeholders(
    subject_template: str, body_template: str, valid_columns: list[str]
) -> None:
    """Validate that every {{ColumnName}} placeholder exists in the active sheet."""
    valid_lower = {str(col).strip().lower() for col in valid_columns}
    referenced = PLACEHOLDER_EXTRACT_RE.findall(subject_template) + PLACEHOLDER_EXTRACT_RE.findall(
        body_template
    )
    invalid: list[str] = []
    seen_invalid: set[str] = set()
    for token in referenced:
        clean_tok = token.strip()
        if clean_tok.lower() not in valid_lower and clean_tok not in seen_invalid:
            seen_invalid.add(clean_tok)
            invalid.append(clean_tok)

    if invalid:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                f"Invalid email placeholder(s): {', '.join(f'{{{{{c}}}}}' for c in invalid)}. "
                f"Available columns: {', '.join(valid_columns)}"
            ),
        )


def _deduplicate_recipients(
    recipients: list[dict[str, Any]], sheet_columns: list[str]
) -> tuple[list[dict[str, Any]], int]:
    """Deduplicate recipients by normalized email address and primary ID column."""
    id_col = next(
        (
            c
            for c in sheet_columns
            if re.search(
                r"(^id$|_id$|employeeid|studentid|customerid|userid|orderid|empid)",
                c,
                re.IGNORECASE,
            )
        ),
        None,
    )
    seen_emails: set[str] = set()
    seen_ids: set[str] = set()
    deduped: list[dict[str, Any]] = []
    skipped = 0

    for row in recipients:
        email = extract_recipient_email(row).lower()
        id_val = str(row.get(id_col)).strip().lower() if id_col and row.get(id_col) is not None else ""

        if email and email in seen_emails:
            skipped += 1
            continue
        if id_val and id_val in seen_ids:
            skipped += 1
            continue

        if email:
            seen_emails.add(email)
        if id_val:
            seen_ids.add(id_val)
        deduped.append(row)

    return deduped, skipped


@app.post(
    "/api/workbooks/{workbook_id}/send-emails",
    response_model=EmailDispatchResponse,
    status_code=status.HTTP_202_ACCEPTED,
    tags=["Email"],
)
def send_workbook_emails(
    workbook_id: int,
    payload: SendEmailsRequest,
    db: Session = Depends(get_db),
) -> EmailDispatchResponse:
    if payload.confirmed is not True:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Human-in-the-loop confirmation required: 'confirmed' must be true to send emails.",
        )

    workbook = _get_workbook_or_404(db, workbook_id)
    source_path, _ = _resolve_workbook_source(
        workbook, use_cleaned=payload.use_cleaned
    )
    df, _, _ = inspect_excel_file(source_path, sheet_name=workbook.active_sheet)
    sheet_columns = [str(col) for col in df.columns]

    _validate_email_placeholders(
        payload.subject_template, payload.body_template, sheet_columns
    )

    recipients: list[dict[str, Any]]
    if payload.recipients:
        recipients = clean_structure_for_json(payload.recipients)
    elif payload.email_column:
        try:
            resolved_col = resolve_column_name(df, payload.email_column)
        except ValueError as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)
            ) from exc

        rows = clean_df_for_json(df)
        recipients = []
        for row in rows:
            email_val = row.get(resolved_col)
            if email_val:
                row_copy = dict(row)
                row_copy.setdefault("email", str(email_val).strip())
                recipients.append(row_copy)
    else:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Provide either a non-empty 'recipients' list or 'email_column' to extract recipients from the workbook.",
        )

    if not recipients:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="No recipients resolved for email dispatch.",
        )

    recipients, duplicates_skipped = _deduplicate_recipients(recipients, sheet_columns)

    if payload.limit is not None:
        recipients = recipients[: payload.limit]

    task_id = str(uuid.uuid4())
    mode = "dry_run" if payload.dry_run_only or not settings.smtp_configured else "smtp"

    send_bulk_emails_task.apply_async(
        args=[
            workbook.id,
            recipients,
            payload.subject_template,
            payload.body_template,
            payload.dry_run_only,
        ],
        task_id=task_id,
    )

    record_audit_log(
        db=db,
        workbook_id=workbook.id,
        workbook_name=workbook.original_filename,
        action_type="email_dry_run_test" if payload.dry_run_only else "email_dispatched",
        summary=(
            f"{'Dry-run test email' if payload.dry_run_only else 'Confirmed email dispatch'} "
            f"for {len(recipients)} unique recipient(s) via {mode.upper()} ({workbook.original_filename})"
            + (f" ({duplicates_skipped} duplicate(s) skipped)." if duplicates_skipped else ".")
        ),
        details={
            "task_id": task_id,
            "recipient_count": len(recipients),
            "duplicates_skipped": duplicates_skipped,
            "mode": mode,
            "dry_run_only": payload.dry_run_only,
            "subject_template": payload.subject_template,
        },
    )
    db.commit()

    dedupe_note = (
        f" ({duplicates_skipped} duplicate recipient(s) removed)."
        if duplicates_skipped
        else "."
    )

    return EmailDispatchResponse(
        task_id=task_id,
        workbook_id=workbook.id,
        recipient_count=len(recipients),
        mode=mode,
        status="PENDING",
        message=(
            f"Dry-run test email check logged for {len(recipients)} recipient(s){dedupe_note}"
            if payload.dry_run_only
            else f"Queued {len(recipients)} unique email(s) via SMTP{dedupe_note}"
            if mode == "smtp"
            else f"Queued {len(recipients)} unique email(s) in safe dry-run logging mode (SMTP credentials empty){dedupe_note}"
        ),
    )


@app.get(
    "/api/audit-logs",
    response_model=AuditLogListResponse,
    tags=["Audit"],
)
def list_audit_logs(
    workbook_id: int | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
    db: Session = Depends(get_db),
) -> AuditLogListResponse:
    query = db.query(AuditLog)
    if workbook_id is not None:
        query = query.filter(AuditLog.workbook_id == workbook_id)
    logs = query.order_by(AuditLog.created_at.desc(), AuditLog.id.desc()).limit(limit).all()
    items = [AuditLogItem.model_validate(entry) for entry in logs]
    return AuditLogListResponse(logs=items, total=len(items))
