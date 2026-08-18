from datetime import datetime, timezone
from sqlalchemy import Column, DateTime, ForeignKey, Integer, JSON, String, Text
from sqlalchemy.orm import relationship

from app.database import Base


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


class Workbook(Base):
    """Represents an uploaded Excel workbook and its metadata."""

    __tablename__ = "workbooks"

    id = Column(Integer, primary_key=True, index=True)
    original_filename = Column(String(255), nullable=False)
    stored_filename = Column(String(255), nullable=False)
    file_path = Column(String(1024), nullable=False)
    cleaned_filename = Column(String(255), nullable=True)
    cleaned_file_path = Column(String(1024), nullable=True)
    sheet_names = Column(JSON, nullable=False, default=list)
    active_sheet = Column(String(255), nullable=False)
    row_count = Column(Integer, nullable=False, default=0)
    column_count = Column(Integer, nullable=False, default=0)
    columns = Column(JSON, nullable=False, default=list)
    dtypes = Column(JSON, nullable=False, default=dict)
    status = Column(String(50), nullable=False, default="uploaded")
    created_at = Column(DateTime(timezone=True), nullable=False, default=utc_now)
    updated_at = Column(
        DateTime(timezone=True), nullable=False, default=utc_now, onupdate=utc_now
    )

    cleaning_tasks = relationship(
        "CleaningTask",
        back_populates="workbook",
        cascade="all, delete-orphan",
        order_by="desc(CleaningTask.created_at)",
    )
    email_logs = relationship(
        "EmailDispatchLog",
        back_populates="workbook",
        cascade="all, delete-orphan",
        order_by="desc(EmailDispatchLog.created_at)",
    )


class CleaningTask(Base):
    """Tracks asynchronous Celery cleaning tasks and cell-level change reports."""

    __tablename__ = "cleaning_tasks"

    id = Column(Integer, primary_key=True, index=True)
    celery_task_id = Column(String(255), unique=True, index=True, nullable=False)
    workbook_id = Column(
        Integer,
        ForeignKey("workbooks.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    status = Column(String(50), nullable=False, default="PENDING")
    rules = Column(JSON, nullable=False, default=dict)
    change_report = Column(JSON, nullable=False, default=list)
    summary = Column(JSON, nullable=False, default=dict)
    error_message = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), nullable=False, default=utc_now)
    completed_at = Column(DateTime(timezone=True), nullable=True)

    workbook = relationship("Workbook", back_populates="cleaning_tasks")


class EmailDispatchLog(Base):
    """Logs individual emails sent or dry-run simulated via Celery bulk dispatch."""

    __tablename__ = "email_dispatch_logs"

    id = Column(Integer, primary_key=True, index=True)
    celery_task_id = Column(String(255), index=True, nullable=False)
    workbook_id = Column(
        Integer,
        ForeignKey("workbooks.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    recipient_email = Column(String(320), nullable=False, index=True)
    subject = Column(String(500), nullable=False)
    body = Column(Text, nullable=False)
    mode = Column(String(50), nullable=False, default="dry_run")
    status = Column(String(50), nullable=False, default="queued")
    error_message = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), nullable=False, default=utc_now)
    sent_at = Column(DateTime(timezone=True), nullable=True)

    workbook = relationship("Workbook", back_populates="email_logs")


class AuditLog(Base):
    """Lightweight activity and audit trail for cleaning, formulas, and email dispatches."""

    __tablename__ = "audit_logs"

    id = Column(Integer, primary_key=True, index=True)
    workbook_id = Column(
        Integer,
        ForeignKey("workbooks.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    workbook_name = Column(String(255), nullable=False)
    action_type = Column(String(64), nullable=False, index=True)
    summary = Column(String(500), nullable=False)
    details = Column(JSON, nullable=False, default=dict)
    created_at = Column(DateTime(timezone=True), nullable=False, default=utc_now)
