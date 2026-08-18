from __future__ import annotations

import json
import logging
import re
from typing import Any, TypeVar

from google import genai
from google.genai import types
from openpyxl.utils import get_column_letter
from pydantic import BaseModel

from app.config import settings
from app.schemas import AIFilterPlan, AIFormulaPlan

logger = logging.getLogger(__name__)

TModel = TypeVar("TModel", bound=BaseModel)

DEFAULT_FALLBACK_MODELS = [
    "gemini-2.5-flash",
    "gemini-2.5-flash-lite",
    "gemini-2.0-flash",
]


class AIServiceError(Exception):
    """Raised when Gemini is misconfigured or returns an invalid structured payload."""

    def __init__(self, message: str, status_code: int = 502) -> None:
        super().__init__(message)
        self.message = message
        self.status_code = status_code


_PII_EMAIL_COL = re.compile(r"(e-?mail)", re.IGNORECASE)
_PII_NAME_COL = re.compile(
    r"(^name$|_name$|full_?name|first_?name|last_?name|employee_?name|student_?name|customer_?name)",
    re.IGNORECASE,
)
_PII_PHONE_COL = re.compile(r"(phone|mobile|tel|contact_?no)", re.IGNORECASE)
_PII_ID_COL = re.compile(
    r"(^id$|_id$|id$|employeeid|studentid|customerid|userid|orderid|ssn|pan|aadhaar|passport)",
    re.IGNORECASE,
)


def _mask_sample_rows_for_llm(
    sample_rows: list[dict[str, Any]], columns: list[str]
) -> list[dict[str, Any]]:
    """Mask PII/sensitive values in-place in top-5 sample rows while preserving types and categories."""
    masked_rows: list[dict[str, Any]] = []
    for idx, row in enumerate(sample_rows[:5], start=1):
        masked: dict[str, Any] = {}
        for col in columns:
            val = row.get(col)
            if val is None:
                masked[col] = None
            elif _PII_EMAIL_COL.search(col) or (isinstance(val, str) and "@" in val and "." in val):
                masked[col] = f"user{idx}@example.com"
            elif _PII_NAME_COL.search(col):
                masked[col] = f"User_{idx}"
            elif _PII_PHONE_COL.search(col):
                masked[col] = f"+1-555-010{idx}"
            elif _PII_ID_COL.search(col):
                masked[col] = (1000 + idx) if isinstance(val, (int, float)) else f"ID_{idx:05d}"
            elif isinstance(val, int) and not isinstance(val, bool):
                # Mask real numeric values (e.g. Salary) with synthetic dummy integers preserving type
                masked[col] = (50000 + idx * 1000) if abs(val) >= 1000 else (10 + idx * 5)
            elif isinstance(val, float):
                masked[col] = round(1.5 + idx * 0.5, 2)
            else:
                # Keep non-PII categorical labels (e.g. Department, Status) intact for accurate filtering
                masked[col] = val
        masked_rows.append(masked)
    return masked_rows


def _get_gemini_clients() -> list[tuple[str, genai.Client]]:
    """Return configured Gemini clients in priority order (primary, then fallback key)."""
    clients: list[tuple[str, genai.Client]] = []
    primary_key = settings.GEMINI_API_KEY.strip()
    if primary_key and primary_key != "your-gemini-api-key-here":
        clients.append(("primary", genai.Client(api_key=primary_key)))

    fallback_key = settings.GEMINI_API_KEY_FALLBACK.strip()
    if (
        fallback_key
        and fallback_key != "your-gemini-api-key-here"
        and fallback_key != primary_key
    ):
        clients.append(("fallback", genai.Client(api_key=fallback_key)))

    if not clients:
        raise AIServiceError(
            "GEMINI_API_KEY is not configured. Set a valid GEMINI_API_KEY in backend/.env.",
            status_code=503,
        )
    return clients


def _get_model_fallback_chain() -> list[str]:
    primary = settings.GEMINI_MODEL.strip() or "gemini-2.5-flash"
    chain: list[str] = [primary]
    for candidate in DEFAULT_FALLBACK_MODELS:
        if candidate not in chain:
            chain.append(candidate)
    return chain


def _is_transient_gemini_error(exc: Exception) -> bool:
    code = getattr(exc, "code", None) or getattr(exc, "status_code", None)
    if code in {429, 500, 502, 503, 504}:
        return True
    msg = str(exc).lower()
    return any(
        token in msg
        for token in (
            "503",
            "429",
            "unavailable",
            "resource_exhausted",
            "overloaded",
            "rate limit",
            "quota",
            "high demand",
            "temporarily",
            "api key",
            "permission_denied",
        )
    )


def _generate_with_fallback(
    client_or_clients: genai.Client | list[tuple[str, genai.Client]],
    contents: str,
    config: types.GenerateContentConfig,
    schema_cls: type[TModel],
    task_label: str,
) -> tuple[TModel, str]:
    clients = (
        client_or_clients
        if isinstance(client_or_clients, list)
        else [("primary", client_or_clients)]
    )
    models = _get_model_fallback_chain()
    last_exc: Exception | None = None

    for model_idx, model_name in enumerate(models):
        for key_idx, (key_label, client) in enumerate(clients):
            try:
                response = client.models.generate_content(
                    model=model_name,
                    contents=contents,
                    config=config,
                )
                if getattr(response, "parsed", None) is not None:
                    return schema_cls.model_validate(response.parsed), model_name
                raw_content = getattr(response, "text", None)
                if not raw_content:
                    raise AIServiceError(
                        f"Gemini ({model_name}, {key_label} key) returned an empty response for {task_label}."
                    )
                return schema_cls.model_validate_json(raw_content), model_name
            except AIServiceError:
                raise
            except Exception as exc:
                last_exc = exc
                has_next_key = key_idx < len(clients) - 1
                has_next_model = model_idx < len(models) - 1
                if _is_transient_gemini_error(exc):
                    if has_next_key:
                        logger.warning(
                            "Gemini model '%s' with %s API key failed (%s); retrying with %s API key.",
                            model_name,
                            key_label,
                            exc,
                            clients[key_idx + 1][0],
                        )
                        continue
                    if has_next_model:
                        logger.warning(
                            "Gemini model '%s' failed across %d key(s) (%s); falling back to '%s'.",
                            model_name,
                            len(clients),
                            exc,
                            models[model_idx + 1],
                        )
                        break
                raise AIServiceError(
                    f"Failed to complete {task_label} via Gemini: {exc}"
                ) from exc

    raise AIServiceError(
        f"Failed to complete {task_label} via Gemini: {last_exc}"
    ) from last_exc


def generate_excel_formula(
    prompt: str,
    columns: list[str],
    dtypes: dict[str, str],
    sample_rows: list[dict[str, Any]],
    sheet_name: str,
    target_column: str | None = None,
    total_rows: int | None = None,
) -> tuple[AIFormulaPlan, str]:
    """Use Gemini structured JSON output with dual API key + model fallback and PII-masked sample rows."""
    clients = _get_gemini_clients()

    column_mapping = [
        {
            "column_letter": get_column_letter(idx),
            "header": col,
            "dtype": dtypes.get(col, "object"),
        }
        for idx, col in enumerate(columns, start=1)
    ]

    row_hint = (
        f"There are {total_rows} total data rows (rows 2 to {total_rows + 1}). "
        f"For full-column aggregates, ALWAYS use full-column notation (e.g., E:E) or E2:E{total_rows + 1}, never just the 5 sample rows."
        if total_rows
        else ""
    )

    system_instruction = (
        "You are an expert Excel formula engineer. "
        "Given worksheet column headers (with Excel column letters A, B, C... and dtypes) and up to 5 masked sample rows, "
        "generate an accurate Excel formula starting with '=' for the user's request. "
        f"Note: Header row is Row 1 and data rows start at Row 2. {row_hint} "
        "For Nth highest/lowest queries (e.g. '2nd highest salary', '3rd lowest rating'), use =LARGE(range, N) or =SMALL(range, N) over the full column (e.g. =LARGE(E:E, 2)). "
        "For row-wise per-record formulas (e.g. IF, ROUND, CONCAT), reference row 2 cells like E2."
    )

    # PII Privacy Shield: send ONLY schema, dtypes, and masked top 5 sample rows.
    user_payload = {
        "sheet_name": sheet_name,
        "total_rows": total_rows,
        "columns": column_mapping,
        "sample_rows": _mask_sample_rows_for_llm(sample_rows, columns),
        "target_column": target_column,
        "request": prompt,
    }

    return _generate_with_fallback(
        client_or_clients=clients,
        contents=json.dumps(user_payload, default=str),
        config=types.GenerateContentConfig(
            system_instruction=system_instruction,
            temperature=0.1,
            response_mime_type="application/json",
            response_schema=AIFormulaPlan,
        ),
        schema_cls=AIFormulaPlan,
        task_label="formula generation",
    )


def parse_natural_language_filter(
    query: str,
    columns: list[str],
    dtypes: dict[str, str],
    sample_rows: list[dict[str, Any]],
) -> tuple[AIFilterPlan, str]:
    """Translate natural language filter query into structured filter conditions with dual key + model fallback."""
    clients = _get_gemini_clients()

    system_instruction = (
        "You translate natural-language spreadsheet filter queries into structured filter conditions.\n"
        "Strict rules:\n"
        "1. Set `logic` to 'OR' if the conditions are joined by 'or' / 'either', otherwise 'AND'.\n"
        "2. Use ONLY operators from: `eq`, `ne`, `gt`, `lt`, `gte`, `lte`, `contains`.\n"
        "3. Match column names from `columns` (case-insensitive). If the user explicitly asks for a column that does NOT exist in `columns`, keep that requested column name in `column` so the backend validator can reject it explicitly.\n"
        "4. Never output executable code or expressions."
    )

    # PII Privacy Shield: send ONLY column names, dtypes, and masked top 5 sample rows.
    user_payload = {
        "columns": columns,
        "dtypes": dtypes,
        "sample_rows": _mask_sample_rows_for_llm(sample_rows, columns),
        "query": query,
    }

    return _generate_with_fallback(
        client_or_clients=clients,
        contents=json.dumps(user_payload, default=str),
        config=types.GenerateContentConfig(
            system_instruction=system_instruction,
            temperature=0.0,
            response_mime_type="application/json",
            response_schema=AIFilterPlan,
        ),
        schema_cls=AIFilterPlan,
        task_label="filter parsing",
    )
