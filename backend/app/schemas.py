












from datetime import datetime
from typing import Any, Literal
from pydantic import BaseModel, ConfigDict, Field


class CleaningTaskSummary(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    celery_task_id: str
    status: str
    summary: dict[str, Any] = Field(default_factory=dict)
    error_message: str | None = None
    created_at: datetime
    completed_at: datetime | None = None


class WorkbookListItem(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    original_filename: str
    cleaned_filename: str | None = None
    sheet_names: list[str]
    active_sheet: str
    row_count: int
    column_count: int
    columns: list[str]
    status: str
    created_at: datetime
    updated_at: datetime


class WorkbookListResponse(BaseModel):
    workbooks: list[WorkbookListItem]
    total: int


class WorkbookDetailResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    original_filename: str
    cleaned_filename: str | None = None
    sheet_names: list[str]
    active_sheet: str
    row_count: int
    column_count: int
    columns: list[str]
    dtypes: dict[str, str]
    status: str
    created_at: datetime
    updated_at: datetime
    preview_rows: list[dict[str, Any]] = Field(default_factory=list)
    cleaning_tasks: list[CleaningTaskSummary] = Field(default_factory=list)
    imputed_columns: dict[str, int] = Field(default_factory=dict)
    imputed_row_indices: dict[str, list[int]] = Field(default_factory=dict)


class FormulaRequest(BaseModel):
    prompt: str = Field(..., min_length=1, max_length=2000)
    sheet_name: str | None = None
    target_column: str | None = None


class ApplyFormulaRequest(BaseModel):
    formula: str = Field(..., min_length=1, max_length=2000)
    column_name: str = Field(..., min_length=1, max_length=120)
    sheet_name: str | None = None
    use_cleaned: bool = True


class MatchedFormulaRow(BaseModel):
    row_number: int
    values: dict[str, Any]


class FormulaResponse(BaseModel):
    workbook_id: int
    prompt: str
    formula: str
    explanation: str
    target_column: str | None = None
    example_usage: str | None = None
    model_used: str | None = None
    preview_result: dict[str, Any] | None = None
    matched_rows: list[MatchedFormulaRow] = Field(default_factory=list)
    matched_count: int = 0


class CleaningRules(BaseModel):
    drop_duplicates: bool = True
    trim_whitespace: bool = True
    normalize_email_casing: bool = False
    standardize_case: Literal["none", "title", "lower", "upper"] = "none"
    fill_missing_strategy: Literal[
        "none", "drop_rows", "fill_value", "mean_median_mode", "numeric_median"
    ] = "none"
    fill_value: str | int | float | None = None
    drop_empty_rows: bool = True
    drop_empty_columns: bool = False
    standardize_dates: bool = False
    date_columns: list[str] = Field(default_factory=list)
    numeric_columns: list[str] = Field(default_factory=list)
    column_renames: dict[str, str] = Field(default_factory=dict)
    sheet_name: str | None = None


class CleanWorkbookRequest(BaseModel):
    rules: CleaningRules = Field(default_factory=CleaningRules)


class TaskQueuedResponse(BaseModel):
    task_id: str
    workbook_id: int
    status: str
    message: str


class TaskStatusResponse(BaseModel):
    task_id: str
    task_type: str
    status: str
    workbook_id: int | None = None
    result: dict[str, Any] | None = None
    change_report: list[dict[str, Any]] | None = None
    summary: dict[str, Any] | None = None
    error: str | None = None


class FilterCondition(BaseModel):
    column: str
    operator: Literal["eq", "ne", "neq", "gt", "lt", "gte", "lte", "contains"]
    value: str | int | float | bool | None


class AIFilterPlan(BaseModel):
    logic: Literal["AND", "OR"] = "AND"
    conditions: list[FilterCondition] = Field(default_factory=list)
    explanation: str = ""


class AIFormulaPlan(BaseModel):
    formula: str
    explanation: str
    target_column: str | None = None
    example_usage: str | None = None


class FilterRequest(BaseModel):
    query: str = Field(..., min_length=1, max_length=1000)
    sheet_name: str | None = None
    use_cleaned: bool = True
    limit: int | None = Field(default=None, ge=1, le=50000)


class FilterResponse(BaseModel):
    workbook_id: int
    query: str
    logic: Literal["AND", "OR"] = "AND"
    conditions: list[FilterCondition]
    explanation: str
    total_rows: int
    matched_rows: int
    columns: list[str]
    rows: list[dict[str, Any]]
    model_used: str | None = None
    imputed_columns: dict[str, int] = Field(default_factory=dict)
    imputed_row_indices: dict[str, list[int]] = Field(default_factory=dict)


class DashboardResponse(BaseModel):
    workbook_id: int
    filename: str
    sheet_name: str
    source: Literal["cleaned", "original"]
    kpis: dict[str, Any]
    missing_by_column: dict[str, int]
    numeric_summary: dict[str, dict[str, float | int | None]]
    categorical_summary: dict[str, list[dict[str, Any]]]
    id_columns: list[str] = Field(default_factory=list)
    score_columns: list[str] = Field(default_factory=list)
    date_columns: list[str] = Field(default_factory=list)
    charts: dict[str, Any] = Field(default_factory=dict)
    sample_rows: list[dict[str, Any]]


class SendEmailsRequest(BaseModel):
    confirmed: bool = False
    dry_run_only: bool = False
    subject_template: str = Field(..., min_length=1, max_length=500)
    body_template: str = Field(..., min_length=1, max_length=10000)
    recipients: list[dict[str, Any]] = Field(default_factory=list)
    email_column: str | None = None
    use_cleaned: bool = True
    limit: int | None = Field(default=None, ge=1, le=50000)


class EmailDispatchResponse(BaseModel):
    task_id: str
    workbook_id: int
    recipient_count: int
    mode: Literal["gmail_oauth2", "smtp", "dry_run"]
    status: str
    message: str


class AuditLogItem(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    workbook_id: int | None = None
    workbook_name: str
    action_type: str
    summary: str
    details: dict[str, Any] = Field(default_factory=dict)
    created_at: datetime


class AuditLogListResponse(BaseModel):
    logs: list[AuditLogItem]
    total: int
