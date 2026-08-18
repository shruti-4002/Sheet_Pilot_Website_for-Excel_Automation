from __future__ import annotations

import logging
import re
import smtplib
from email.message import EmailMessage
from pathlib import Path
from typing import Any

from celery import Celery

from app.config import settings
from app.database import SessionLocal
from app.models import AuditLog, CleaningTask, EmailDispatchLog, Workbook, utc_now
from app.schemas import CleaningRules
from app.services.excel_service import (
    clean_dataframe,
    clean_scalar_for_json,
    clean_structure_for_json,
    export_styled_excel,
    inspect_excel_file,
)

logger = logging.getLogger(__name__)

broker_url = "memory://" if settings.CELERY_EAGER_MODE else settings.CELERY_BROKER_URL
result_backend = (
    "cache+memory://"
    if settings.CELERY_EAGER_MODE
    else settings.CELERY_RESULT_BACKEND
)

celery_app = Celery(
    "sheetpilot",
    broker=broker_url,
    backend=result_backend,
)

celery_app.conf.update(
    broker_url=broker_url,
    result_backend=result_backend,
    task_always_eager=settings.CELERY_EAGER_MODE,
    task_eager_propagates=settings.CELERY_EAGER_MODE,
    task_store_eager_result=settings.CELERY_EAGER_MODE,
    task_serializer="json",
    accept_content=["json"],
    result_serializer="json",
    timezone="UTC",
    enable_utc=True,
    task_track_started=True,
    result_expires=86400,
)

PLACEHOLDER_PATTERN = re.compile(r"\{\{\s*([^{}]+?)\s*\}\}")


def render_template(template: str, row_data: dict[str, Any]) -> str:
    """Render {{column_name}} placeholders safely using recipient row data."""
    lower_lookup = {str(k).strip().lower(): v for k, v in row_data.items()}

    def _replace(match: re.Match[str]) -> str:
        key = match.group(1).strip()
        if key in row_data:
            val = clean_scalar_for_json(row_data[key])
            return "" if val is None else str(val)
        lower_key = key.lower()
        if lower_key in lower_lookup:
            val = clean_scalar_for_json(lower_lookup[lower_key])
            return "" if val is None else str(val)
        return ""

    return PLACEHOLDER_PATTERN.sub(_replace, template)


def extract_recipient_email(recipient: dict[str, Any]) -> str:
    """Extract an email address from common recipient keys or email-like values."""
    preferred_keys = ("email", "Email", "EMAIL", "e-mail", "recipient_email", "to")
    for key in preferred_keys:
        val = recipient.get(key)
        if val and isinstance(val, str) and "@" in val:
            return val.strip()

    for key, val in recipient.items():
        if "email" in str(key).lower() and isinstance(val, str) and "@" in val:
            return val.strip()

    return ""


@celery_app.task(bind=True, name="app.celery_worker.run_excel_cleaning_task")
def run_excel_cleaning_task(
    self, workbook_id: int, rules: dict[str, Any]
) -> dict[str, Any]:
    """Clean an Excel workbook with pandas, log cell changes, and export styled .xlsx."""
    db = SessionLocal()
    task_id = self.request.id
    task_record: CleaningTask | None = None
    workbook: Workbook | None = None

    try:
        workbook = db.query(Workbook).filter(Workbook.id == workbook_id).first()
        if workbook is None:
            raise ValueError(f"Workbook {workbook_id} not found.")

        task_record = (
            db.query(CleaningTask)
            .filter(CleaningTask.celery_task_id == task_id)
            .first()
        )
        if task_record is None:
            task_record = CleaningTask(
                celery_task_id=task_id,
                workbook_id=workbook_id,
                status="STARTED",
                rules=clean_structure_for_json(rules),
            )
            db.add(task_record)
        else:
            task_record.status = "STARTED"

        workbook.status = "cleaning"
        db.commit()

        rules_obj = CleaningRules.model_validate(rules or {})
        target_sheet = rules_obj.sheet_name or workbook.active_sheet

        df, _, active_sheet = inspect_excel_file(
            workbook.file_path, sheet_name=target_sheet
        )
        cleaned_df, change_report, summary = clean_dataframe(df, rules_obj)

        orig_stem = Path(workbook.original_filename).stem
        download_filename = f"cleaned_{orig_stem}.xlsx"
        disk_filename = f"cleaned_{workbook.id}_{orig_stem}.xlsx"
        output_path = settings.cleaned_dir / disk_filename

        export_styled_excel(cleaned_df, output_path, sheet_name=active_sheet)

        workbook.cleaned_filename = download_filename
        workbook.cleaned_file_path = str(output_path)
        workbook.status = "cleaned"

        task_record.status = "SUCCESS"
        task_record.change_report = change_report
        task_record.summary = summary
        task_record.completed_at = utc_now()

        audit_entry = AuditLog(
            workbook_id=workbook.id,
            workbook_name=workbook.original_filename,
            action_type="cleaning_completed",
            summary=(
                f"Cleaned {workbook.original_filename}: "
                f"{summary.get('cells_modified', 0)} cell(s) modified, "
                f"{summary.get('duplicates_removed', 0)} duplicate(s) removed."
            ),
            details={
                "task_id": task_id,
                "rows_before": summary.get("rows_before"),
                "rows_after": summary.get("rows_after"),
                "cells_modified": summary.get("cells_modified"),
                "duplicates_removed": summary.get("duplicates_removed"),
            },
        )
        db.add(audit_entry)
        db.commit()

        return {
            "workbook_id": workbook_id,
            "cleaned_filename": download_filename,
            "summary": summary,
            "change_report": change_report,
        }

    except Exception as exc:
        logger.exception("Cleaning task %s failed for workbook %s", task_id, workbook_id)
        db.rollback()
        if task_record is not None:
            task_record.status = "FAILURE"
            task_record.error_message = str(exc)
            task_record.completed_at = utc_now()
        if workbook is not None:
            workbook.status = "failed"
        db.commit()
        raise
    finally:
        db.close()


@celery_app.task(bind=True, name="app.celery_worker.send_bulk_emails_task")
def send_bulk_emails_task(
    self,
    workbook_id: int,
    recipients: list[dict[str, Any]],
    subject_template: str,
    body_template: str,
    force_dry_run: bool = False,
) -> dict[str, Any]:
    """Render {{column_name}} templates and send via SMTP or log safely in dry-run mode."""
    db = SessionLocal()
    task_id = self.request.id
    use_smtp = settings.smtp_configured and not force_dry_run
    mode = "smtp" if use_smtp else "dry_run"

    sent_count = 0
    dry_run_count = 0
    failed_count = 0
    results: list[dict[str, Any]] = []

    smtp_client: smtplib.SMTP | None = None
    try:
        if use_smtp:
            smtp_client = smtplib.SMTP(
                settings.SMTP_HOST.strip(), settings.SMTP_PORT, timeout=20
            )
            if settings.SMTP_USE_TLS:
                smtp_client.starttls()
            smtp_client.login(
                settings.SMTP_USERNAME.strip(), settings.SMTP_PASSWORD
            )

        for recipient in recipients:
            to_email = extract_recipient_email(recipient)
            rendered_subject = render_template(subject_template, recipient)
            rendered_body = render_template(body_template, recipient)

            log_entry = EmailDispatchLog(
                celery_task_id=task_id,
                workbook_id=workbook_id,
                recipient_email=to_email or "missing@invalid",
                subject=rendered_subject,
                body=rendered_body,
                mode=mode,
                status="queued",
            )

            if not to_email:
                log_entry.status = "failed"
                log_entry.error_message = "Missing valid recipient email address."
                failed_count += 1
                db.add(log_entry)
                results.append(
                    {"email": "", "status": "failed", "error": log_entry.error_message}
                )
                continue

            if use_smtp and smtp_client is not None:
                try:
                    msg = EmailMessage()
                    msg["From"] = settings.SMTP_FROM_EMAIL
                    msg["To"] = to_email
                    msg["Subject"] = rendered_subject
                    msg.set_content(rendered_body)

                    smtp_client.send_message(msg)
                    log_entry.status = "sent"
                    log_entry.sent_at = utc_now()
                    sent_count += 1
                    results.append({"email": to_email, "status": "sent"})
                except Exception as send_exc:
                    log_entry.status = "failed"
                    log_entry.error_message = str(send_exc)
                    failed_count += 1
                    results.append(
                        {"email": to_email, "status": "failed", "error": str(send_exc)}
                    )
            else:
                logger.info(
                    "[DRY-RUN EMAIL] workbook_id=%s to=%s subject=%r body=%r",
                    workbook_id,
                    to_email,
                    rendered_subject,
                    rendered_body[:200],
                )
                log_entry.status = "dry_run_logged"
                log_entry.sent_at = utc_now()
                dry_run_count += 1
                results.append({"email": to_email, "status": "dry_run_logged"})

            db.add(log_entry)

        db.commit()

        return {
            "workbook_id": workbook_id,
            "mode": mode,
            "total": len(recipients),
            "sent": sent_count,
            "dry_run_logged": dry_run_count,
            "failed": failed_count,
            "results": results,
        }
    finally:
        if smtp_client is not None:
            try:
                smtp_client.quit()
            except Exception:
                pass
        db.close()
