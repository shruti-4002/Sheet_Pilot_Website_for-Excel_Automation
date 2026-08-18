from __future__ import annotations

import datetime
import math
import re
from decimal import Decimal
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd
from openpyxl import Workbook as OpenpyxlWorkbook
from openpyxl import load_workbook as openpyxl_load_workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import column_index_from_string, get_column_letter

from app.schemas import CleaningRules, FilterCondition


def clean_scalar_for_json(value: Any) -> Any:
    """Convert pandas/numpy/datetime scalars into native JSON-safe Python values."""
    if value is None:
        return None

    # Check pandas NA / NaT / NaN before type checks because NaT subclasses datetime.
    try:
        if pd.isna(value):
            return None
    except (TypeError, ValueError):
        pass

    if isinstance(value, np.bool_):
        return bool(value)
    if isinstance(value, np.integer):
        return int(value)
    if isinstance(value, np.floating):
        f_val = float(value)
        return None if (math.isnan(f_val) or math.isinf(f_val)) else f_val
    if isinstance(value, float):
        return None if (math.isnan(value) or math.isinf(value)) else value
    if isinstance(value, Decimal):
        f_val = float(value)
        return None if (math.isnan(f_val) or math.isinf(f_val)) else f_val
    if isinstance(value, (pd.Timestamp, datetime.datetime, datetime.date, datetime.time)):
        return value.isoformat()
    if isinstance(value, pd.Timedelta):
        return str(value)
    if isinstance(value, np.ndarray):
        return [clean_scalar_for_json(item) for item in value.tolist()]
    if isinstance(value, (bool, int, str)):
        return value
    return str(value)


def clean_structure_for_json(data: Any) -> Any:
    """Recursively sanitize dicts, lists, and scalars for JSON serialization."""
    if isinstance(data, dict):
        return {str(k): clean_structure_for_json(v) for k, v in data.items()}
    if isinstance(data, (list, tuple)):
        return [clean_structure_for_json(item) for item in data]
    return clean_scalar_for_json(data)


def clean_df_for_json(df: pd.DataFrame) -> list[dict[str, Any]]:
    """Convert a DataFrame into a list of JSON-safe Python dicts (NaN/NaT -> None)."""
    if df is None or df.empty:
        return []

    str_columns = [str(col) for col in df.columns]
    records: list[dict[str, Any]] = []
    for row_values in df.itertuples(index=False, name=None):
        record = {
            col_name: clean_scalar_for_json(val)
            for col_name, val in zip(str_columns, row_values)
        }
        records.append(record)
    return records


def strip_vba_macros_to_xlsx(xlsm_path: str | Path, dest_xlsx_path: str | Path) -> Path:
    """Load an .xlsm workbook with keep_vba=False to strip macros and save as clean .xlsx."""
    wb = openpyxl_load_workbook(filename=str(xlsm_path), keep_vba=False)
    target = Path(dest_xlsx_path)
    target.parent.mkdir(parents=True, exist_ok=True)
    wb.save(str(target))
    wb.close()
    return target


def inspect_excel_file(
    file_path: str | Path, sheet_name: str | None = None
) -> tuple[pd.DataFrame, list[str], str]:
    """Read an Excel file using openpyxl and return (DataFrame, sheet_names, active_sheet)."""
    excel_file = pd.ExcelFile(file_path, engine="openpyxl")
    sheet_names = [str(name) for name in excel_file.sheet_names]
    if not sheet_names:
        raise ValueError("Uploaded workbook contains no worksheets.")

    active_sheet = sheet_name if sheet_name and sheet_name in sheet_names else sheet_names[0]
    df = pd.read_excel(excel_file, sheet_name=active_sheet, engine="openpyxl")
    df.columns = [str(col) for col in df.columns]
    return df, sheet_names, active_sheet


def resolve_column_name(df: pd.DataFrame, column_name: str) -> str:
    """Resolve exact or case-insensitive column name in DataFrame."""
    col_map = {str(c): str(c) for c in df.columns}
    if column_name in col_map:
        return col_map[column_name]

    lower_map = {str(c).strip().lower(): str(c) for c in df.columns}
    candidate = column_name.strip().lower()
    if candidate in lower_map:
        return lower_map[candidate]

    available = ", ".join(str(c) for c in df.columns)
    raise ValueError(
        f"Column '{column_name}' does not exist. Available columns: {available}"
    )


def apply_filter_conditions(
    df: pd.DataFrame, conditions: list[FilterCondition], logic: str = "AND"
) -> pd.DataFrame:
    """Apply structured filter conditions safely via pandas boolean masking (no eval)."""
    # Always validate every referenced column first, even if df is empty.
    resolved_cols = [resolve_column_name(df, cond.column) for cond in conditions]

    if df.empty or not conditions:
        return df.copy()

    use_or = str(logic).upper() == "OR"
    mask = pd.Series(not use_or, index=df.index, dtype=bool)

    for cond, col in zip(conditions, resolved_cols):
        series = df[col]
        op = cond.operator
        val = cond.value

        if op == "contains":
            if val is None:
                cond_mask = pd.Series(False, index=df.index, dtype=bool)
            else:
                cond_mask = series.notna() & series.astype(str).str.contains(
                    str(val), case=False, na=False, regex=False
                )

        elif op in ("eq", "ne", "neq"):
            if val is None:
                eq_mask = series.isna()
            elif pd.api.types.is_bool_dtype(series):
                if isinstance(val, bool):
                    bool_val = val
                else:
                    bool_val = str(val).strip().lower() in {"true", "1", "yes"}
                eq_mask = (series == bool_val).fillna(False)
            elif pd.api.types.is_numeric_dtype(series):
                num_val = pd.to_numeric(val, errors="coerce")
                if pd.isna(num_val):
                    eq_mask = pd.Series(False, index=df.index, dtype=bool)
                else:
                    eq_mask = (
                        pd.to_numeric(series, errors="coerce") == float(num_val)
                    ).fillna(False)
            elif pd.api.types.is_datetime64_any_dtype(series):
                dt_val = pd.to_datetime(val, errors="coerce")
                if pd.isna(dt_val):
                    eq_mask = pd.Series(False, index=df.index, dtype=bool)
                else:
                    eq_mask = (
                        pd.to_datetime(series, format="mixed", errors="coerce") == dt_val
                    ).fillna(False)
            else:
                target = str(val).strip().lower()
                eq_mask = series.notna() & (
                    series.astype(str).str.strip().str.lower() == target
                )

            cond_mask = eq_mask if op == "eq" else ~eq_mask

        elif op in ("gt", "lt", "gte", "lte"):
            if val is None:
                raise ValueError(
                    f"Operator '{op}' on column '{col}' requires a non-null comparison value."
                )

            num_val = pd.to_numeric(val, errors="coerce")
            num_series = pd.to_numeric(series, errors="coerce")

            if not pd.isna(num_val) and num_series.notna().any():
                if op == "gt":
                    cond_mask = (num_series > float(num_val)).fillna(False)
                elif op == "lt":
                    cond_mask = (num_series < float(num_val)).fillna(False)
                elif op == "gte":
                    cond_mask = (num_series >= float(num_val)).fillna(False)
                else:
                    cond_mask = (num_series <= float(num_val)).fillna(False)
            else:
                dt_val = pd.to_datetime(val, errors="coerce")
                dt_series = pd.to_datetime(series, format="mixed", errors="coerce")
                if not pd.isna(dt_val) and dt_series.notna().any():
                    if op == "gt":
                        cond_mask = (dt_series > dt_val).fillna(False)
                    elif op == "lt":
                        cond_mask = (dt_series < dt_val).fillna(False)
                    elif op == "gte":
                        cond_mask = (dt_series >= dt_val).fillna(False)
                    else:
                        cond_mask = (dt_series <= dt_val).fillna(False)
                else:
                    raise ValueError(
                        f"Column '{col}' cannot be compared using '{op}' with value '{val}'."
                    )
        else:
            raise ValueError(f"Unsupported filter operator: {op}")

        if use_or:
            mask |= cond_mask
        else:
            mask &= cond_mask

    return df.loc[mask].copy()


SLASH_DATE_RE = re.compile(r"^\s*(\d{1,2})/(\d{1,2})/(\d{2,4})\s*$")


def _parse_date_series_smart(series: pd.Series) -> pd.Series:
    """Parse mixed date strings (ISO, month-name, DD/MM/YYYY, MM/DD/YYYY) into datetime64[ns]."""
    use_dayfirst = False
    for raw_val in series.dropna():
        if isinstance(raw_val, str):
            m = SLASH_DATE_RE.match(raw_val)
            if m and int(m.group(1)) > 12:
                use_dayfirst = True
                break

    slash_mask = series.apply(
        lambda v: isinstance(v, str) and bool(SLASH_DATE_RE.match(v))
    )
    parsed_dates = pd.Series(pd.NaT, index=series.index, dtype="datetime64[ns]")
    if slash_mask.any():
        parsed_dates.loc[slash_mask] = pd.to_datetime(
            series.loc[slash_mask].astype(str).str.strip(),
            dayfirst=use_dayfirst,
            errors="coerce",
        )
    non_slash_mask = ~slash_mask
    if non_slash_mask.any():
        parsed_dates.loc[non_slash_mask] = pd.to_datetime(
            series.loc[non_slash_mask],
            format="mixed",
            errors="coerce",
        )
    return parsed_dates


def _values_equal(a: Any, b: Any) -> bool:
    a_clean = clean_scalar_for_json(a)
    b_clean = clean_scalar_for_json(b)
    return a_clean == b_clean


def clean_dataframe(
    df: pd.DataFrame, rules: CleaningRules
) -> tuple[pd.DataFrame, list[dict[str, Any]], dict[str, Any]]:
    """Clean a DataFrame according to structured rules and track every cell/row change."""
    cleaned = df.copy()
    cleaned.columns = [str(col) for col in cleaned.columns]
    change_report: list[dict[str, Any]] = []

    rows_before = int(len(cleaned))
    columns_before = int(len(cleaned.columns))
    cells_modified = 0
    rows_removed = 0
    duplicates_removed = 0
    columns_renamed = 0
    columns_dropped = 0
    removed_rows_detail: list[dict[str, Any]] = []

    def record_change(
        row_num: int,
        column: str,
        action: str,
        old_val: Any,
        new_val: Any,
        reason: str,
    ) -> None:
        change_report.append(
            {
                "row": int(row_num),
                "column": str(column),
                "action": action,
                "old_value": clean_scalar_for_json(old_val),
                "new_value": clean_scalar_for_json(new_val),
                "reason": reason,
            }
        )

    # 0a. Optional column renames
    if rules.column_renames:
        valid_renames: dict[str, str] = {}
        for old_col, new_col in rules.column_renames.items():
            if old_col in cleaned.columns and new_col and old_col != new_col:
                valid_renames[old_col] = str(new_col).strip()
        if valid_renames:
            cleaned = cleaned.rename(columns=valid_renames)
            columns_renamed += len(valid_renames)

    # 0b. Optional drop completely empty columns
    if rules.drop_empty_columns:
        empty_cols: list[str] = []
        for col in list(cleaned.columns):
            series = cleaned[col]
            is_all_empty = series.isna().all() or (
                series.dropna().astype(str).str.strip() == ""
            ).all()
            if is_all_empty:
                empty_cols.append(col)
        if empty_cols:
            cleaned = cleaned.drop(columns=empty_cols)
            columns_dropped += len(empty_cols)

    # 0c. Drop completely empty rows
    if rules.drop_empty_rows and not cleaned.empty:
        row_is_empty = cleaned.apply(
            lambda r: all(
                pd.isna(v) or (isinstance(v, str) and v.strip() == "") for v in r
            ),
            axis=1,
        )
        empty_indices = cleaned.index[row_is_empty].tolist()
        for idx in empty_indices:
            rows_removed += 1
            removed_rows_detail.append(
                {
                    "row": int(idx) + 2,
                    "reason": "drop_empty_rows",
                    "values": clean_structure_for_json(cleaned.loc[idx].to_dict()),
                }
            )
        if empty_indices:
            cleaned = cleaned.drop(index=empty_indices)

    # (1) Trim whitespace in string/object values
    if rules.trim_whitespace and not cleaned.empty:
        for col in cleaned.columns:
            if pd.api.types.is_object_dtype(cleaned[col]) or pd.api.types.is_string_dtype(
                cleaned[col]
            ):
                for idx in cleaned.index:
                    val = cleaned.at[idx, col]
                    if isinstance(val, str):
                        trimmed = val.strip()
                        new_val: Any = None if trimmed == "" else trimmed
                        if not _values_equal(val, new_val):
                            cleaned.at[idx, col] = new_val
                            cells_modified += 1
                            record_change(
                                int(idx) + 2,
                                col,
                                "cell_modified",
                                val,
                                new_val,
                                "trim_whitespace",
                            )

    # (2) Normalize email casing (and optional general case standardization)
    if rules.normalize_email_casing and not cleaned.empty:
        for col in cleaned.columns:
            col_lower = str(col).lower()
            is_email_col = "email" in col_lower or "e-mail" in col_lower
            if not is_email_col and (
                pd.api.types.is_object_dtype(cleaned[col])
                or pd.api.types.is_string_dtype(cleaned[col])
            ):
                sample_vals = cleaned[col].dropna().astype(str).head(10)
                is_email_col = any("@" in v and "." in v for v in sample_vals)
            if is_email_col:
                for idx in cleaned.index:
                    val = cleaned.at[idx, col]
                    if isinstance(val, str) and val != "":
                        lowered = val.lower()
                        if lowered != val:
                            cleaned.at[idx, col] = lowered
                            cells_modified += 1
                            record_change(
                                int(idx) + 2,
                                col,
                                "cell_modified",
                                val,
                                lowered,
                                "normalize_email_casing",
                            )

    if rules.standardize_case != "none" and not cleaned.empty:
        for col in cleaned.columns:
            if pd.api.types.is_object_dtype(cleaned[col]) or pd.api.types.is_string_dtype(
                cleaned[col]
            ):
                for idx in cleaned.index:
                    val = cleaned.at[idx, col]
                    if isinstance(val, str) and val != "":
                        if rules.standardize_case == "title":
                            cased = val.title()
                        elif rules.standardize_case == "lower":
                            cased = val.lower()
                        else:
                            cased = val.upper()
                        if cased != val:
                            cleaned.at[idx, col] = cased
                            cells_modified += 1
                            record_change(
                                int(idx) + 2,
                                col,
                                "cell_modified",
                                val,
                                cased,
                                f"standardize_case_{rules.standardize_case}",
                            )

    # Optional explicit numeric column coercion
    if rules.numeric_columns and not cleaned.empty:
        for target_col in rules.numeric_columns:
            if target_col not in cleaned.columns:
                continue
            coerced = pd.to_numeric(cleaned[target_col], errors="coerce")
            for idx in cleaned.index:
                old_val = cleaned.at[idx, target_col]
                new_val = coerced.at[idx]
                if not _values_equal(old_val, new_val):
                    cells_modified += 1
                    record_change(
                        int(idx) + 2,
                        target_col,
                        "cell_modified",
                        old_val,
                        new_val,
                        "numeric_coercion",
                    )
            cleaned[target_col] = coerced

    # (3) Standardize dates (YYYY-MM-DD)
    date_targets: list[str] = []
    if rules.date_columns:
        date_targets = [c for c in rules.date_columns if c in cleaned.columns]
    elif rules.standardize_dates:
        date_targets = [
            c
            for c in cleaned.columns
            if pd.api.types.is_datetime64_any_dtype(cleaned[c])
            or "date" in c.lower()
            or "time" in c.lower()
        ]

    for col in date_targets:
        parsed_dates = _parse_date_series_smart(cleaned[col])
        for idx in cleaned.index:
            old_val = cleaned.at[idx, col]
            parsed_val = parsed_dates.at[idx]
            if pd.isna(old_val) and pd.isna(parsed_val):
                continue
            new_val = None if pd.isna(parsed_val) else parsed_val.strftime("%Y-%m-%d")
            if not _values_equal(old_val, new_val):
                cleaned.at[idx, col] = new_val
                cells_modified += 1
                record_change(
                    int(idx) + 2,
                    col,
                    "cell_modified",
                    old_val,
                    new_val,
                    "standardize_dates",
                )

    # (4) Remove duplicate rows AFTER trim, email normalization, and date standardization
    if rules.drop_duplicates and not cleaned.empty:
        dup_mask = cleaned.duplicated(keep="first")
        dup_indices = cleaned.index[dup_mask].tolist()
        for idx in dup_indices:
            rows_removed += 1
            duplicates_removed += 1
            removed_rows_detail.append(
                {
                    "row": int(idx) + 2,
                    "reason": "drop_duplicates",
                    "values": clean_structure_for_json(cleaned.loc[idx].to_dict()),
                }
            )
        if dup_indices:
            cleaned = cleaned.drop(index=dup_indices)

    # Filter diff entries to surviving rows so Cells Modified reflects only edits in the final dataset
    surviving_excel_rows = {int(idx) + 2 for idx in cleaned.index}
    change_report = [
        entry for entry in change_report if entry["row"] in surviving_excel_rows
    ]
    cells_modified = len(change_report)
    imputed_columns: dict[str, int] = {}
    imputed_rows_by_col_raw: dict[str, list[Any]] = {}

    # (5) Fill missing values (including numeric median imputation after deduplication)
    if rules.fill_missing_strategy == "drop_rows" and not cleaned.empty:
        rows_with_na = cleaned.isna().any(axis=1)
        drop_indices = cleaned.index[rows_with_na].tolist()
        for idx in drop_indices:
            rows_removed += 1
            removed_rows_detail.append(
                {
                    "row": int(idx) + 2,
                    "reason": "drop_missing_rows",
                    "values": clean_structure_for_json(cleaned.loc[idx].to_dict()),
                }
            )
        if drop_indices:
            cleaned = cleaned.drop(index=drop_indices)

    elif rules.fill_missing_strategy == "fill_value" and not cleaned.empty:
        fill_val = rules.fill_value if rules.fill_value is not None else ""
        for col in cleaned.columns:
            na_indices = cleaned.index[cleaned[col].isna()].tolist()
            for idx in na_indices:
                old_val = cleaned.at[idx, col]
                cleaned.at[idx, col] = fill_val
                cells_modified += 1
                record_change(
                    int(idx) + 2,
                    col,
                    "cell_modified",
                    old_val,
                    fill_val,
                    "fill_missing_value",
                )

    elif rules.fill_missing_strategy in ("mean_median_mode", "numeric_median") and not cleaned.empty:
        for col in cleaned.columns:
            na_indices = cleaned.index[cleaned[col].isna()].tolist()
            if not na_indices:
                continue

            is_num_col = pd.api.types.is_numeric_dtype(cleaned[col]) and not pd.api.types.is_bool_dtype(cleaned[col])
            numeric_series = cleaned[col]

            # Handle object-typed columns containing numbers + blanks/whitespace
            if not is_num_col and not pd.api.types.is_bool_dtype(cleaned[col]):
                non_na_raw = cleaned[col].dropna()
                if not non_na_raw.empty:
                    coerced_non_na = pd.to_numeric(non_na_raw, errors="coerce")
                    valid_ratio = coerced_non_na.notna().sum() / len(non_na_raw)
                    if valid_ratio >= 0.8:
                        is_num_col = True
                        numeric_series = pd.to_numeric(cleaned[col], errors="coerce")
                        na_indices = cleaned.index[numeric_series.isna()].tolist()
                        if not na_indices:
                            continue

            if is_num_col:
                non_na = numeric_series.dropna()
                if non_na.empty:
                    continue
                median_raw = non_na.median()
                # Preserve clean integer formatting when all non-null values are whole numbers
                if pd.notna(median_raw) and float(median_raw).is_integer() and (non_na % 1 == 0).all():
                    fill_val = int(round(float(median_raw)))
                else:
                    fill_val = clean_scalar_for_json(round(float(median_raw), 2))
                reason = (
                    "fill_missing_numeric"
                    if rules.fill_missing_strategy == "numeric_median"
                    else "imputed_median"
                )
            elif rules.fill_missing_strategy == "numeric_median":
                continue
            else:
                modes = cleaned[col].dropna().mode()
                if modes.empty:
                    continue
                fill_val = clean_scalar_for_json(modes.iloc[0])
                reason = "imputed_mode"

            for idx in na_indices:
                old_val = cleaned.at[idx, col]
                cleaned.at[idx, col] = fill_val
                cells_modified += 1
                imputed_columns[str(col)] = imputed_columns.get(str(col), 0) + 1
                imputed_rows_by_col_raw.setdefault(str(col), []).append(idx)
                record_change(
                    int(idx) + 2,
                    col,
                    "cell_modified",
                    old_val,
                    fill_val,
                    reason,
                )

    old_to_new_pos = {old_idx: new_pos for new_pos, old_idx in enumerate(cleaned.index)}
    imputed_rows_by_col = {
        col: [old_to_new_pos[old_idx] for old_idx in idx_list if old_idx in old_to_new_pos]
        for col, idx_list in imputed_rows_by_col_raw.items()
    }

    cleaned = cleaned.reset_index(drop=True)

    summary = {
        "rows_before": rows_before,
        "rows_after": int(len(cleaned)),
        "columns_before": columns_before,
        "columns_after": int(len(cleaned.columns)),
        "cells_modified": cells_modified,
        "rows_removed": rows_removed,
        "duplicates_removed": duplicates_removed,
        "columns_renamed": columns_renamed,
        "columns_dropped": columns_dropped,
        "total_changes_logged": len(change_report),
        "imputed_columns": imputed_columns,
        "imputed_rows_by_col": imputed_rows_by_col,
        "removed_rows_detail": removed_rows_detail,
    }

    return cleaned, clean_structure_for_json(change_report), clean_structure_for_json(summary)


def export_styled_excel(
    df: pd.DataFrame, output_path: str | Path, sheet_name: str = "CleanedData"
) -> Path:
    """Export DataFrame to a styled .xlsx workbook using openpyxl."""
    target = Path(output_path)
    target.parent.mkdir(parents=True, exist_ok=True)

    wb = OpenpyxlWorkbook()
    ws = wb.active
    safe_title = (sheet_name or "CleanedData")[:31]
    ws.title = safe_title

    header_fill = PatternFill(
        start_color="107C41", end_color="107C41", fill_type="solid"
    )
    header_font = Font(name="Calibri", size=11, bold=True, color="FFFFFF")
    header_alignment = Alignment(horizontal="left", vertical="center")

    columns = [str(col) for col in df.columns]

    # Write styled header row
    for col_idx, col_name in enumerate(columns, start=1):
        cell = ws.cell(row=1, column=col_idx, value=col_name)
        cell.fill = header_fill
        cell.font = header_font
        cell.alignment = header_alignment
    ws.row_dimensions[1].height = 24

    # Write sanitized data rows
    for row_idx, row_values in enumerate(df.itertuples(index=False, name=None), start=2):
        for col_idx, raw_val in enumerate(row_values, start=1):
            ws.cell(row=row_idx, column=col_idx, value=clean_scalar_for_json(raw_val))

    # Auto-adjust column widths based on header & cell content
    for col_idx, col_name in enumerate(columns, start=1):
        max_len = len(col_name)
        for row_idx in range(2, len(df) + 2):
            cell_val = ws.cell(row=row_idx, column=col_idx).value
            if cell_val is not None:
                val_len = len(str(cell_val))
                if val_len > max_len:
                    max_len = val_len
        col_letter = get_column_letter(col_idx)
        ws.column_dimensions[col_letter].width = min(max(max_len + 4, 12), 50)

    ws.freeze_panes = "A2"
    if columns:
        last_col_letter = get_column_letter(len(columns))
        ws.auto_filter.ref = f"A1:{last_col_letter}{max(len(df) + 1, 1)}"

    wb.save(target)
    return target


ID_NAME_PATTERN = re.compile(
    r"(^id$|_id$|id$|code$|roll|reg_?no|uuid|phone|mobile|email|e-mail)",
    re.IGNORECASE,
)
PERSONAL_NAME_PATTERN = re.compile(
    r"(^name$|_name$|full_?name|first_?name|last_?name|employee_?name|student_?name|customer_?name)",
    re.IGNORECASE,
)
SCORE_NAME_PATTERN = re.compile(
    r"(score|pct|percent|percentage|rate|ratio|avg|average|gpa|cgpa|marks|attendance|grade|rating)",
    re.IGNORECASE,
)


def _is_date_column(series: pd.Series, col_name: str) -> bool:
    if pd.api.types.is_datetime64_any_dtype(series):
        return True
    if pd.api.types.is_numeric_dtype(series) or pd.api.types.is_bool_dtype(series):
        return False
    non_na = series.dropna().astype(str).str.strip()
    non_na = non_na[non_na != ""]
    if non_na.empty:
        return False
    col_lower = col_name.lower()
    if "date" in col_lower or "time" in col_lower or "dob" in col_lower:
        parsed = pd.to_datetime(non_na.head(25), format="mixed", errors="coerce")
        return float(parsed.notna().mean()) >= 0.5
    return False


def build_dashboard_data(
    df: pd.DataFrame,
    workbook_id: int,
    filename: str,
    sheet_name: str,
    source: str,
    bar_category: str | None = None,
    bar_metric: str | None = None,
    bar_agg: str | None = None,
    line_metric: str | None = None,
    pie_category: str | None = None,
) -> dict[str, Any]:
    """Compute summary KPIs, missingness, numeric stats, and full-dataset chart aggregations."""
    total_rows = int(len(df))
    total_columns = int(len(df.columns))
    total_cells = total_rows * total_columns
    missing_cells = int(df.isna().sum().sum()) if total_cells > 0 else 0
    completeness_pct = (
        round(((total_cells - missing_cells) / total_cells) * 100, 2)
        if total_cells > 0
        else 100.0
    )
    duplicate_rows = int(df.duplicated().sum()) if total_rows > 0 else 0
    memory_kb = round(float(df.memory_usage(deep=True).sum()) / 1024.0, 2)

    missing_by_column = {
        str(col): int(df[col].isna().sum()) for col in df.columns
    }

    date_columns: list[str] = []
    id_columns: list[str] = []
    score_columns: list[str] = []
    personal_name_columns: list[str] = []

    for col in df.columns:
        col_str = str(col)
        series = df[col]
        non_na = series.dropna()
        non_na_count = int(len(non_na))
        unique_ratio = (
            float(non_na.astype(str).nunique()) / non_na_count
            if non_na_count > 0
            else 0.0
        )

        if _is_date_column(series, col_str):
            date_columns.append(col_str)
            continue

        is_numeric = pd.api.types.is_numeric_dtype(series) and not pd.api.types.is_bool_dtype(series)
        if ID_NAME_PATTERN.search(col_str) and non_na_count >= 3 and unique_ratio >= 0.8:
            id_columns.append(col_str)
            continue
        if PERSONAL_NAME_PATTERN.search(col_str):
            personal_name_columns.append(col_str)
            id_columns.append(col_str)
            continue
        if not is_numeric and non_na_count >= 5 and unique_ratio >= 0.9:
            id_columns.append(col_str)

    numeric_summary: dict[str, dict[str, float | int | None]] = {}
    for col in df.columns:
        col_str = str(col)
        if col_str in id_columns:
            continue
        if pd.api.types.is_numeric_dtype(df[col]) and not pd.api.types.is_bool_dtype(df[col]):
            series = df[col].dropna()
            if SCORE_NAME_PATTERN.search(col_str):
                score_columns.append(col_str)
            if series.empty:
                numeric_summary[col_str] = {
                    "count": 0,
                    "mean": None,
                    "median": None,
                    "min": None,
                    "max": None,
                    "sum": None,
                    "std": None,
                }
            else:
                numeric_summary[col_str] = {
                    "count": int(series.count()),
                    "mean": clean_scalar_for_json(round(float(series.mean()), 4)),
                    "median": clean_scalar_for_json(round(float(series.median()), 4)),
                    "min": clean_scalar_for_json(series.min()),
                    "max": clean_scalar_for_json(series.max()),
                    "sum": clean_scalar_for_json(round(float(series.sum()), 4)),
                    "std": clean_scalar_for_json(
                        round(float(series.std()), 4) if len(series) > 1 else 0.0
                    ),
                }

    categorical_summary: dict[str, list[dict[str, Any]]] = {}
    candidate_cat_cols = [
        str(col)
        for col in df.columns
        if str(col) not in numeric_summary
        and str(col) not in id_columns
        and str(col) not in date_columns
        and str(col) not in personal_name_columns
    ]
    for col in candidate_cat_cols[:10]:
        vc = df[col].dropna().astype(str).value_counts().head(5)
        categorical_summary[col] = [
            {"value": clean_scalar_for_json(val), "count": int(cnt)}
            for val, cnt in vc.items()
        ]

    # Full-dataset chart aggregations (100% of rows, zero row cap)
    numeric_cols_list = list(numeric_summary.keys())
    cat_cols_list = list(categorical_summary.keys())

    eff_bar_metric = (
        bar_metric if bar_metric in numeric_cols_list else (numeric_cols_list[0] if numeric_cols_list else "")
    )
    eff_bar_cat = (
        bar_category if bar_category in cat_cols_list else (cat_cols_list[0] if cat_cols_list else "")
    )
    eff_bar_agg = (
        bar_agg
        if bar_agg in ("mean", "sum")
        else ("mean" if eff_bar_metric in score_columns else "sum")
    )

    bar_data: list[dict[str, Any]] = []
    if eff_bar_cat and eff_bar_metric and not df.empty:
        cat_series = df[eff_bar_cat].fillna("(Blank)").astype(str).replace("", "(Blank)")
        num_series = pd.to_numeric(df[eff_bar_metric], errors="coerce")
        temp_df = pd.DataFrame({"cat": cat_series, "val": num_series}).dropna(subset=["val"])
        if not temp_df.empty:
            grouped = (
                temp_df.groupby("cat")["val"].mean()
                if eff_bar_agg == "mean"
                else temp_df.groupby("cat")["val"].sum()
            )
            grouped = grouped.sort_values(ascending=False).head(10)
            bar_data = [
                {"name": clean_scalar_for_json(k), "value": round(float(v), 2)}
                for k, v in grouped.items()
            ]

    eff_line_metric = (
        line_metric if line_metric in numeric_cols_list else (numeric_cols_list[0] if numeric_cols_list else "")
    )
    line_chart: dict[str, Any] = {
        "metric_col": eff_line_metric,
        "date_col": date_columns[0] if date_columns else None,
        "valid": False,
        "reason": "No date column detected for a time-series trend.",
        "data": [],
    }
    if eff_line_metric and date_columns and not df.empty:
        d_col = date_columns[0]
        parsed_dt_series = _parse_date_series_smart(df[d_col])
        canonical_dates = parsed_dt_series.dt.strftime("%Y-%m-%d")
        valid_date_mask = parsed_dt_series.notna()
        unique_dates = int(canonical_dates[valid_date_mask].nunique())
        non_null_dates = int(valid_date_mask.sum())

        if non_null_dates >= 2 and unique_dates < non_null_dates:
            use_mean = eff_line_metric in score_columns
            temp_line = pd.DataFrame(
                {
                    "dt": canonical_dates,
                    "val": pd.to_numeric(df[eff_line_metric], errors="coerce"),
                }
            )
            temp_line = temp_line.loc[valid_date_mask].dropna(subset=["val"])
            if not temp_line.empty:
                grouped_line = (
                    temp_line.groupby("dt")["val"].mean()
                    if use_mean
                    else temp_line.groupby("dt")["val"].sum()
                )
                grouped_line = grouped_line.sort_index()
                if len(grouped_line) >= 2:
                    line_chart = {
                        "metric_col": eff_line_metric,
                        "date_col": d_col,
                        "valid": True,
                        "reason": "",
                        "data": [
                            {"label": str(k), "value": round(float(v), 2)}
                            for k, v in grouped_line.items()
                        ],
                    }
        else:
            line_chart["reason"] = (
                f'Dates in "{d_col}" are unique per record ({unique_dates} unique dates across {non_null_dates} rows).'
            )

    eff_pie_cat = (
        pie_category
        if pie_category in cat_cols_list
        else (cat_cols_list[1] if len(cat_cols_list) > 1 else (cat_cols_list[0] if cat_cols_list else ""))
    )
    pie_data: list[dict[str, Any]] = []
    if eff_pie_cat and not df.empty:
        vc_pie = df[eff_pie_cat].fillna("(Blank)").astype(str).replace("", "(Blank)").value_counts().head(6)
        pie_data = [
            {"name": clean_scalar_for_json(k), "value": int(v)}
            for k, v in vc_pie.items()
        ]

    return {
        "workbook_id": workbook_id,
        "filename": filename,
        "sheet_name": sheet_name,
        "source": source,
        "kpis": {
            "total_rows": total_rows,
            "total_columns": total_columns,
            "total_cells": total_cells,
            "missing_cells": missing_cells,
            "completeness_pct": completeness_pct,
            "duplicate_rows": duplicate_rows,
            "memory_usage_kb": memory_kb,
        },
        "missing_by_column": missing_by_column,
        "numeric_summary": numeric_summary,
        "categorical_summary": categorical_summary,
        "id_columns": id_columns,
        "score_columns": score_columns,
        "date_columns": date_columns,
        "charts": {
            "bar": {
                "category_col": eff_bar_cat,
                "metric_col": eff_bar_metric,
                "aggregation": eff_bar_agg,
                "data": bar_data,
            },
            "line": line_chart,
            "pie": {
                "category_col": eff_pie_cat,
                "data": pie_data,
            },
        },
        "sample_rows": clean_df_for_json(df.head(10)),
    }


# ---------------------------------------------------------------------------
# Safe Row-Wise Excel Formula Evaluator (Zero eval())
# ---------------------------------------------------------------------------

_TOKEN_REGEX = re.compile(
    r"""
    \s*(?:
        (?P<STRING>"(?:[^"]|"")*")
      | (?P<OP><=|>=|<>|!=|[+\-*/&<>=(),])
      | (?P<CELL>\$?[A-Za-z]{1,3}\$?\d+)
      | (?P<NUMBER>\d+(?:\.\d+)?|\.\d+)
      | (?P<IDENT>[A-Za-z_][A-Za-z0-9_]*)
    )
    """,
    re.VERBOSE,
)


def _tokenize_excel_formula(formula: str) -> list[tuple[str, str]]:
    expr = formula.strip()
    if expr.startswith("="):
        expr = expr[1:].strip()
    if not expr:
        raise ValueError("Formula cannot be empty.")

    tokens: list[tuple[str, str]] = []
    pos = 0
    while pos < len(expr):
        match = _TOKEN_REGEX.match(expr, pos)
        if not match:
            raise ValueError(f"Unexpected token near: '{expr[pos:pos + 20]}'")
        pos = match.end()
        kind = match.lastgroup
        value = match.group(kind)
        if kind == "STRING":
            unquoted = value[1:-1].replace('""', '"')
            tokens.append(("STRING", unquoted))
        elif kind == "IDENT":
            upper = value.upper()
            if upper == "TRUE":
                tokens.append(("BOOL", "TRUE"))
            elif upper == "FALSE":
                tokens.append(("BOOL", "FALSE"))
            else:
                tokens.append(("IDENT", upper))
        elif kind is not None:
            tokens.append((kind, value))
    return tokens


def _to_number(val: Any) -> float | None:
    if val is None:
        return None
    try:
        if pd.isna(val):
            return None
    except (TypeError, ValueError):
        pass
    if isinstance(val, bool):
        return 1.0 if val else 0.0
    if isinstance(val, (int, float, np.integer, np.floating)):
        f = float(val)
        return None if (math.isnan(f) or math.isinf(f)) else f
    try:
        return float(str(val).strip())
    except (ValueError, TypeError):
        return None


def _to_bool(val: Any) -> bool:
    if val is None:
        return False
    if isinstance(val, bool):
        return val
    num = _to_number(val)
    if num is not None:
        return num != 0.0
    return str(val).strip().lower() in {"true", "yes", "1"}


class _RowFormulaParser:
    def __init__(self, tokens: list[tuple[str, str]], columns: list[str], row_data: dict[str, Any]) -> None:
        self.tokens = tokens
        self.pos = 0
        self.columns = columns
        self.row_data = row_data

    def _peek(self) -> tuple[str, str] | None:
        return self.tokens[self.pos] if self.pos < len(self.tokens) else None

    def _consume(self) -> tuple[str, str]:
        tok = self.tokens[self.pos]
        self.pos += 1
        return tok

    def parse(self) -> Any:
        val = self._parse_comparison()
        if self.pos < len(self.tokens):
            raise ValueError(f"Unexpected trailing token '{self.tokens[self.pos][1]}'")
        return val

    def _parse_comparison(self) -> Any:
        left = self._parse_concat()
        while (tok := self._peek()) and tok[0] == "OP" and tok[1] in ("=", "<>", "!=", "<", "<=", ">", ">="):
            op = self._consume()[1]
            right = self._parse_concat()
            left = self._eval_compare(left, op, right)
        return left

    def _eval_compare(self, left: Any, op: str, right: Any) -> bool:
        l_num = _to_number(left)
        r_num = _to_number(right)
        if op in ("=", "<>", "!="):
            if l_num is not None and r_num is not None:
                eq = l_num == r_num
            elif left is None and right is None:
                eq = True
            elif left is None or right is None:
                eq = (left is None and right == "") or (right is None and left == "")
            else:
                eq = str(left).strip().lower() == str(right).strip().lower()
            return eq if op == "=" else not eq

        if l_num is None or r_num is None:
            return False
        if op == "<":
            return l_num < r_num
        if op == "<=":
            return l_num <= r_num
        if op == ">":
            return l_num > r_num
        return l_num >= r_num

    def _parse_concat(self) -> Any:
        left = self._parse_additive()
        while (tok := self._peek()) and tok == ("OP", "&"):
            self._consume()
            right = self._parse_additive()
            l_clean = clean_scalar_for_json(left)
            r_clean = clean_scalar_for_json(right)
            l_str = "" if l_clean is None else str(l_clean)
            r_str = "" if r_clean is None else str(r_clean)
            left = f"{l_str}{r_str}"
        return left

    def _parse_additive(self) -> Any:
        left = self._parse_multiplicative()
        while (tok := self._peek()) and tok[0] == "OP" and tok[1] in ("+", "-"):
            op = self._consume()[1]
            right = self._parse_multiplicative()
            l_num = _to_number(left)
            r_num = _to_number(right)
            if l_num is None or r_num is None:
                left = None
            else:
                left = (l_num + r_num) if op == "+" else (l_num - r_num)
        return left

    def _parse_multiplicative(self) -> Any:
        left = self._parse_unary()
        while (tok := self._peek()) and tok[0] == "OP" and tok[1] in ("*", "/"):
            op = self._consume()[1]
            right = self._parse_unary()
            l_num = _to_number(left)
            r_num = _to_number(right)
            if l_num is None or r_num is None:
                left = None
            elif op == "*":
                left = l_num * r_num
            else:
                left = None if r_num == 0 else (l_num / r_num)
        return left

    def _parse_unary(self) -> Any:
        tok = self._peek()
        if tok and tok[0] == "OP" and tok[1] in ("+", "-"):
            op = self._consume()[1]
            val = self._parse_unary()
            num = _to_number(val)
            if num is None:
                return None
            return -num if op == "-" else num
        return self._parse_primary()

    def _parse_primary(self) -> Any:
        tok = self._peek()
        if not tok:
            raise ValueError("Unexpected end of formula.")

        kind, val = self._consume()
        if kind == "NUMBER":
            return float(val) if "." in val else int(val)
        if kind == "STRING":
            return val
        if kind == "BOOL":
            return val == "TRUE"
        if kind == "CELL":
            col_match = re.match(r"^\$?([A-Za-z]{1,3})\$?\d+$", val)
            if not col_match:
                raise ValueError(f"Invalid cell reference '{val}'.")
            col_idx = column_index_from_string(col_match.group(1).upper()) - 1
            if col_idx < 0 or col_idx >= len(self.columns):
                raise ValueError(
                    f"Cell reference '{val}' points outside sheet columns (1..{len(self.columns)})."
                )
            col_name = self.columns[col_idx]
            return clean_scalar_for_json(self.row_data.get(col_name))
        if kind == "IDENT":
            next_tok = self._peek()
            if next_tok == ("OP", "("):
                return self._parse_function_call(val)
            # Allow direct column name reference if matching a column header
            for col in self.columns:
                if col.strip().upper() == val:
                    return clean_scalar_for_json(self.row_data.get(col))
            raise ValueError(f"Unknown identifier '{val}' in formula.")
        if kind == "OP" and val == "(":
            inner = self._parse_comparison()
            closing = self._peek()
            if closing != ("OP", ")"):
                raise ValueError("Missing closing parenthesis ')'.")
            self._consume()
            return inner
        raise ValueError(f"Unexpected token '{val}' in formula.")

    def _parse_function_call(self, fn_name: str) -> Any:
        self._consume()  # consume '('
        args: list[Any] = []
        if self._peek() != ("OP", ")"):
            while True:
                args.append(self._parse_comparison())
                if self._peek() == ("OP", ","):
                    self._consume()
                else:
                    break
        if self._peek() != ("OP", ")"):
            raise ValueError(f"Missing closing ')' for function {fn_name}.")
        self._consume()

        if fn_name == "IF":
            if len(args) < 2 or len(args) > 3:
                raise ValueError("IF() expects 2 or 3 arguments.")
            cond = _to_bool(args[0])
            return args[1] if cond else (args[2] if len(args) == 3 else False)
        if fn_name == "AND":
            return all(_to_bool(a) for a in args)
        if fn_name == "OR":
            return any(_to_bool(a) for a in args)
        if fn_name == "NOT":
            if len(args) != 1:
                raise ValueError("NOT() expects 1 argument.")
            return not _to_bool(args[0])
        if fn_name == "ISBLANK":
            if len(args) != 1:
                raise ValueError("ISBLANK() expects 1 argument.")
            return args[0] is None or args[0] == ""
        if fn_name == "ROUND":
            if len(args) != 2:
                raise ValueError("ROUND() expects 2 arguments.")
            num = _to_number(args[0])
            digits = _to_number(args[1])
            if num is None or digits is None:
                return None
            return round(num, int(digits))
        if fn_name == "ABS":
            if len(args) != 1:
                raise ValueError("ABS() expects 1 argument.")
            num = _to_number(args[0])
            return None if num is None else abs(num)
        if fn_name in ("SUM", "AVERAGE", "MIN", "MAX"):
            nums = [n for n in (_to_number(a) for a in args) if n is not None]
            if not nums:
                return 0
            if fn_name == "SUM":
                return sum(nums)
            if fn_name == "AVERAGE":
                return sum(nums) / len(nums)
            if fn_name == "MIN":
                return min(nums)
            return max(nums)
        if fn_name in ("CONCAT", "CONCATENATE"):
            return "".join("" if a is None else str(a) for a in args)
        if fn_name == "UPPER":
            return "" if not args or args[0] is None else str(args[0]).upper()
        if fn_name == "LOWER":
            return "" if not args or args[0] is None else str(args[0]).lower()
        if fn_name == "TRIM":
            return "" if not args or args[0] is None else str(args[0]).strip()
        if fn_name == "LEN":
            return 0 if not args or args[0] is None else len(str(args[0]))

        raise ValueError(
            f"Unsupported row-wise Excel function '{fn_name}'. Supported: IF, AND, OR, NOT, ISBLANK, ROUND, ABS, SUM, AVERAGE, MIN, MAX, CONCAT, UPPER, LOWER, TRIM, LEN."
        )


def evaluate_rowwise_excel_formula(
    df: pd.DataFrame, formula: str, column_name: str
) -> pd.DataFrame:
    """Safely evaluate a row-wise Excel formula across all rows and append/update column_name."""
    clean_col_name = column_name.strip()
    if not clean_col_name:
        raise ValueError("Target column name cannot be empty.")

    tokens = _tokenize_excel_formula(formula)
    columns = [str(c) for c in df.columns]
    records = clean_df_for_json(df)

    computed: list[Any] = []
    for row in records:
        parser = _RowFormulaParser(tokens, columns, row)
        val = parser.parse()
        if isinstance(val, float) and val.is_integer():
            val = int(val)
        computed.append(val)

    updated = df.copy()
    updated[clean_col_name] = computed
    return updated


def _split_top_level_args(arg_string: str) -> list[str]:
    args: list[str] = []
    current: list[str] = []
    in_quotes = False
    depth = 0
    for i, ch in enumerate(arg_string):
        if ch == '"' and (i == 0 or arg_string[i - 1] != "\\"):
            in_quotes = not in_quotes
            current.append(ch)
        elif not in_quotes and ch == "(":
            depth += 1
            current.append(ch)
        elif not in_quotes and ch == ")":
            depth -= 1
            current.append(ch)
        elif not in_quotes and ch == "," and depth == 0:
            args.append("".join(current).strip())
            current = []
        else:
            current.append(ch)
    tail = "".join(current).strip()
    if tail:
        args.append(tail)
    return args


def _resolve_range_series(df: pd.DataFrame, range_token: str) -> pd.Series | None:
    cleaned = re.sub(r"^\s*[^!]+!", "", range_token).replace("$", "").strip()
    m = re.match(r"^([A-Za-z]{1,3})(\d*):([A-Za-z]{1,3})(\d*)$", cleaned)
    if m:
        start_col = column_index_from_string(m.group(1).upper()) - 1
        end_col = column_index_from_string(m.group(3).upper()) - 1
        if start_col != end_col or start_col < 0 or start_col >= len(df.columns):
            return None
        col_name = df.columns[start_col]
        start_row = max(0, int(m.group(2)) - 2) if m.group(2) else 0
        end_row = min(len(df), int(m.group(4)) - 1) if m.group(4) else len(df)
        return df.iloc[start_row:end_row][col_name]
    return None


def _criterion_mask(series: pd.Series, criterion_raw: str) -> pd.Series:
    crit = criterion_raw.strip()
    if (crit.startswith('"') and crit.endswith('"')) or (
        crit.startswith("'") and crit.endswith("'")
    ):
        crit = crit[1:-1]

    op_m = re.match(r"^(>=|<=|<>|!=|>|<|=)(.*)$", crit)
    if op_m:
        op, target_raw = op_m.group(1), op_m.group(2).strip()
        num_target = pd.to_numeric(target_raw, errors="coerce")
        num_series = pd.to_numeric(series, errors="coerce")
        if op in (">", "<", ">=", "<=") and not pd.isna(num_target):
            if op == ">":
                return (num_series > float(num_target)).fillna(False)
            if op == "<":
                return (num_series < float(num_target)).fillna(False)
            if op == ">=":
                return (num_series >= float(num_target)).fillna(False)
            return (num_series <= float(num_target)).fillna(False)
        if op in ("=", "<>", "!="):
            if not pd.isna(num_target) and num_series.notna().any():
                eq = (num_series == float(num_target)).fillna(False)
            else:
                eq = series.notna() & (
                    series.astype(str).str.strip().str.lower() == target_raw.lower()
                )
            return eq if op == "=" else ~eq

    num_crit = pd.to_numeric(crit, errors="coerce")
    if crit != "" and not pd.isna(num_crit) and pd.api.types.is_numeric_dtype(series):
        return (pd.to_numeric(series, errors="coerce") == float(num_crit)).fillna(False)
    if crit == "":
        return series.isna() | (series.astype(str).str.strip() == "")
    return series.notna() & (series.astype(str).str.strip().str.lower() == crit.lower())


def _format_preview_number(val: float | int) -> dict[str, Any]:
    if isinstance(val, float) and val.is_integer():
        clean_val: int | float = int(val)
    elif isinstance(val, float):
        clean_val = round(val, 2)
    else:
        clean_val = int(val)
    formatted = (
        f"{clean_val:,}"
        if isinstance(clean_val, int)
        else f"{clean_val:,.2f}".rstrip("0").rstrip(".")
    )
    return {"value": clean_val, "formatted": formatted}


def evaluate_excel_formula_full(df: pd.DataFrame, formula: str) -> dict[str, Any]:
    """Safely evaluate an aggregate or row-wise Excel formula against the entire DataFrame."""
    total_rows = int(len(df))
    if not formula or df.empty:
        return {"supported": False, "row_wise": False, "value": None, "formatted": "—", "rows_evaluated": total_rows}

    expr = formula.strip()
    if expr.startswith("="):
        expr = expr[1:].strip()

    has_range = bool(re.search(r"[A-Za-z]{1,3}\d*:[A-Za-z]{1,3}\d*", expr))
    fn_m = re.match(r"^([A-Z0-9_]+)\(([\s\S]*)\)$", expr, re.IGNORECASE)

    if fn_m and has_range:
        fn_name = fn_m.group(1).upper()
        args = _split_top_level_args(fn_m.group(2))

        if fn_name in ("SUM", "AVERAGE", "MIN", "MAX", "COUNT") and args:
            ser = _resolve_range_series(df, args[0])
            if ser is not None:
                nums = pd.to_numeric(ser, errors="coerce").dropna()
                if fn_name == "COUNT":
                    res = _format_preview_number(int(len(nums)))
                elif nums.empty:
                    res = _format_preview_number(0)
                elif fn_name == "SUM":
                    res = _format_preview_number(float(nums.sum()))
                elif fn_name == "AVERAGE":
                    res = _format_preview_number(float(nums.mean()))
                elif fn_name == "MIN":
                    res = _format_preview_number(float(nums.min()))
                else:
                    res = _format_preview_number(float(nums.max()))
                return {"supported": True, "row_wise": False, **res, "rows_evaluated": total_rows}

        if fn_name == "COUNTA" and args:
            ser = _resolve_range_series(df, args[0])
            if ser is not None:
                cnt = int((ser.notna() & (ser.astype(str).str.strip() != "")).sum())
                res = _format_preview_number(cnt)
                return {"supported": True, "row_wise": False, **res, "rows_evaluated": total_rows}

        if fn_name == "COUNTIF" and len(args) >= 2:
            ser = _resolve_range_series(df, args[0])
            if ser is not None:
                cnt = int(_criterion_mask(ser, args[1]).sum())
                res = _format_preview_number(cnt)
                return {"supported": True, "row_wise": False, **res, "rows_evaluated": total_rows}

        if fn_name == "COUNTIFS" and len(args) >= 2 and len(args) % 2 == 0:
            mask = pd.Series(True, index=df.index, dtype=bool)
            valid = True
            for i in range(0, len(args), 2):
                ser = _resolve_range_series(df, args[i])
                if ser is None:
                    valid = False
                    break
                mask &= _criterion_mask(ser, args[i + 1]).reindex(df.index, fill_value=False)
            if valid:
                res = _format_preview_number(int(mask.sum()))
                return {"supported": True, "row_wise": False, **res, "rows_evaluated": total_rows}

        if fn_name in ("SUMIF", "AVERAGEIF") and len(args) >= 2:
            crit_ser = _resolve_range_series(df, args[0])
            sum_ser = _resolve_range_series(df, args[2]) if len(args) >= 3 else crit_ser
            if crit_ser is not None and sum_ser is not None:
                mask = _criterion_mask(crit_ser, args[1])
                nums = pd.to_numeric(sum_ser.loc[mask], errors="coerce").dropna()
                val = float(nums.sum()) if fn_name == "SUMIF" else (float(nums.mean()) if not nums.empty else 0.0)
                res = _format_preview_number(val)
                return {"supported": True, "row_wise": False, **res, "rows_evaluated": total_rows}

        if fn_name == "SUMIFS" and len(args) >= 3 and len(args) % 2 == 1:
            sum_ser = _resolve_range_series(df, args[0])
            if sum_ser is not None:
                mask = pd.Series(True, index=sum_ser.index, dtype=bool)
                valid = True
                for i in range(1, len(args), 2):
                    crit_ser = _resolve_range_series(df, args[i])
                    if crit_ser is None:
                        valid = False
                        break
                    mask &= _criterion_mask(crit_ser, args[i + 1]).reindex(sum_ser.index, fill_value=False)
                if valid:
                    nums = pd.to_numeric(sum_ser.loc[mask], errors="coerce").dropna()
                    res = _format_preview_number(float(nums.sum()))
                    return {"supported": True, "row_wise": False, **res, "rows_evaluated": total_rows}

        if fn_name in ("LARGE", "SMALL") and len(args) >= 2:
            ser = _resolve_range_series(df, args[0])
            k_num = pd.to_numeric(args[1].strip(), errors="coerce")
            if ser is not None and not pd.isna(k_num) and int(k_num) >= 1:
                k = int(k_num)
                nums = pd.to_numeric(ser, errors="coerce").dropna()
                if len(nums) >= k:
                    sorted_vals = nums.sort_values(ascending=(fn_name == "SMALL"))
                    target_val = float(sorted_vals.iloc[k - 1])
                    res = _format_preview_number(target_val)
                    return {"supported": True, "row_wise": False, **res, "rows_evaluated": total_rows}

    # Otherwise try row-wise evaluation on Row 2
    if not has_range:
        try:
            tokens = _tokenize_excel_formula(formula)
            columns = [str(c) for c in df.columns]
            first_row = clean_df_for_json(df.head(1))[0]
            val = _RowFormulaParser(tokens, columns, first_row).parse()
            display = (
                "NULL"
                if val is None
                else (_format_preview_number(val)["formatted"] if isinstance(val, (int, float)) and not isinstance(val, bool) else str(val))
            )
            return {
                "supported": True,
                "row_wise": True,
                "value": clean_scalar_for_json(val),
                "formatted": f"Row 2: {display}",
                "rows_evaluated": total_rows,
            }
        except Exception:
            pass

    return {"supported": False, "row_wise": False, "value": None, "formatted": "Copy formula into Excel to evaluate", "rows_evaluated": total_rows}


_ORDINAL_WORDS = {
    "first": 1,
    "1st": 1,
    "second": 2,
    "2nd": 2,
    "third": 3,
    "3rd": 3,
    "fourth": 4,
    "4th": 4,
    "fifth": 5,
    "5th": 5,
    "sixth": 6,
    "6th": 6,
    "seventh": 7,
    "7th": 7,
    "eighth": 8,
    "8th": 8,
    "ninth": 9,
    "9th": 9,
    "tenth": 10,
    "10th": 10,
}


def resolve_ranked_or_extrema_matches(
    df: pd.DataFrame, prompt: str, formula: str, max_matches: int = 200
) -> list[dict[str, Any]]:
    """Resolve all exact matching rows (including ties) for ranked/extrema formula queries."""
    if df.empty:
        return []

    expr = (formula or "").strip()
    if expr.startswith("="):
        expr = expr[1:].strip()
    prompt_lower = (prompt or "").lower()

    target_col: str | None = None
    mode: str | None = None  # "rank_desc", "rank_asc", "top_n", "bottom_n"
    k = 1

    # 1. Inspect formula first: LARGE(range, k), SMALL(range, k), MAX(range), MIN(range)
    fn_m = re.match(r"^([A-Z0-9_]+)\(([\s\S]*)\)$", expr, re.IGNORECASE)
    if fn_m:
        fn_name = fn_m.group(1).upper()
        args = _split_top_level_args(fn_m.group(2))
        if fn_name in ("LARGE", "SMALL") and len(args) >= 2:
            ser = _resolve_range_series(df, args[0])
            k_num = pd.to_numeric(args[1].strip(), errors="coerce")
            if ser is not None and not pd.isna(k_num) and int(k_num) >= 1:
                target_col = str(ser.name)
                mode = "rank_desc" if fn_name == "LARGE" else "rank_asc"
                k = int(k_num)
        elif fn_name in ("MAX", "MIN") and args:
            ser = _resolve_range_series(df, args[0])
            if ser is not None:
                target_col = str(ser.name)
                mode = "rank_desc" if fn_name == "MAX" else "rank_asc"
                k = 1

    # 2. Check top N / bottom N in prompt (overrides single-rank if explicitly "top N" or "bottom N")
    top_m = re.search(r"\btop\s+(\d+)\b", prompt_lower)
    bottom_m = re.search(r"\bbottom\s+(\d+)\b", prompt_lower)
    if top_m:
        mode = "top_n"
        k = max(1, min(int(top_m.group(1)), 100))
    elif bottom_m:
        mode = "bottom_n"
        k = max(1, min(int(bottom_m.group(1)), 100))

    # 3. Fallback prompt inspection if formula didn't directly expose LARGE/SMALL/MAX/MIN
    if mode is None:
        is_high = bool(re.search(r"\b(highest|largest|max|maximum|greatest|top)\b", prompt_lower))
        is_low = bool(re.search(r"\b(lowest|smallest|min|minimum|bottom)\b", prompt_lower))
        if is_high or is_low:
            mode = "rank_desc" if is_high else "rank_asc"
            ord_m = re.search(
                r"\b(\d+(?:st|nd|rd|th)|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth)\b",
                prompt_lower,
            )
            if ord_m:
                token = ord_m.group(1)
                if token in _ORDINAL_WORDS:
                    k = _ORDINAL_WORDS[token]
                else:
                    digits = re.match(r"(\d+)", token)
                    if digits:
                        k = int(digits.group(1))

    if mode is None:
        return []

    # Resolve target column from prompt if not already found from formula range
    if target_col is None:
        for col in df.columns:
            if str(col).lower() in prompt_lower and pd.api.types.is_numeric_dtype(
                pd.to_numeric(df[col], errors="coerce")
            ):
                target_col = str(col)
                break
        if target_col is None and fn_m:
            # Try first range arg in any formula (e.g. SUM(LARGE(E:E, {1,2,3})))
            range_m = re.search(r"([A-Za-z]{1,3}\d*:[A-Za-z]{1,3}\d*)", expr)
            if range_m:
                ser = _resolve_range_series(df, range_m.group(1))
                if ser is not None:
                    target_col = str(ser.name)

    if target_col is None or target_col not in df.columns:
        return []

    num_series = pd.to_numeric(df[target_col], errors="coerce")
    valid_nums = num_series.dropna()
    if valid_nums.empty:
        return []

    if mode in ("rank_desc", "rank_asc"):
        if k > len(valid_nums):
            return []
        ascending = mode == "rank_asc"
        sorted_vals = valid_nums.sort_values(ascending=ascending)
        target_val = float(sorted_vals.iloc[k - 1])
        match_mask = num_series == target_val
    elif mode == "top_n":
        cutoff = float(valid_nums.nlargest(k).min())
        match_mask = num_series >= cutoff
    else:  # bottom_n
        cutoff = float(valid_nums.nsmallest(k).max())
        match_mask = num_series <= cutoff

    matched_positions = [
        pos for pos, flag in enumerate(match_mask.tolist()) if flag
    ]
    if mode in ("top_n", "bottom_n"):
        matched_positions.sort(
            key=lambda p: float(num_series.iloc[p]),
            reverse=(mode == "top_n"),
        )

    results: list[dict[str, Any]] = []
    for pos in matched_positions[:max_matches]:
        row_dict = clean_df_for_json(df.iloc[[pos]])[0]
        results.append(
            {
                "row_number": int(pos) + 2,
                "values": row_dict,
            }
        )
    return results
