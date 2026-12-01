"""Add structured sales appointments and reminder delivery tracking."""

import json
from datetime import date, datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

from alembic import op
import sqlalchemy as sa


revision = "0066_sales_appointments"
down_revision = "0065_agent_location_permission"
branch_labels = None
depends_on = None

LOCAL_TIMEZONE = ZoneInfo("Africa/Nairobi")


def _utc_datetime(date_value, time_value):
    local_start = datetime.combine(
        date.fromisoformat(str(date_value)),
        time.fromisoformat(str(time_value)),
        tzinfo=LOCAL_TIMEZONE,
    )
    return local_start.astimezone(timezone.utc).replace(tzinfo=None)


def upgrade():
    op.create_table(
        "sales_appointments",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("report_id", sa.Integer(), nullable=False),
        sa.Column("employee_id", sa.Integer(), nullable=False),
        sa.Column("client_name", sa.String(length=160), nullable=False),
        sa.Column("business_name", sa.String(length=160), nullable=False),
        sa.Column("client_phone", sa.String(length=40), nullable=False),
        sa.Column("representative_name", sa.String(length=160), nullable=False),
        sa.Column("representative_phone", sa.String(length=40), nullable=True),
        sa.Column("start_at_utc", sa.DateTime(), nullable=False),
        sa.Column("end_at_utc", sa.DateTime(), nullable=False),
        sa.Column("timezone_name", sa.String(length=64), nullable=False, server_default="Africa/Nairobi"),
        sa.Column("channel", sa.String(length=24), nullable=False, server_default="in_person"),
        sa.Column("location", sa.String(length=240), nullable=True),
        sa.Column("meeting_link", sa.String(length=1000), nullable=True),
        sa.Column("status", sa.String(length=24), nullable=False, server_default="scheduled"),
        sa.Column("reminder_status", sa.String(length=24), nullable=False, server_default="pending"),
        sa.Column("reminder_claimed_at", sa.DateTime(), nullable=True),
        sa.Column("reminder_sent_at", sa.DateTime(), nullable=True),
        sa.Column("reminder_attempts", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("reminder_last_error", sa.String(length=1000), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False, server_default=sa.text("CURRENT_TIMESTAMP")),
        sa.Column("updated_at", sa.DateTime(), nullable=False, server_default=sa.text("CURRENT_TIMESTAMP")),
        sa.ForeignKeyConstraint(["employee_id"], ["users.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["report_id"], ["sales_daily_reports.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("report_id", name="uq_sales_appointment_report"),
    )
    op.create_index(
        "ix_sales_appointment_employee_schedule",
        "sales_appointments",
        ["employee_id", "status", "start_at_utc"],
    )
    op.create_index("ix_sales_appointments_employee_id", "sales_appointments", ["employee_id"])
    op.create_index("ix_sales_appointments_start_at_utc", "sales_appointments", ["start_at_utc"])
    op.create_index("ix_sales_appointments_status", "sales_appointments", ["status"])
    op.create_index("ix_sales_appointments_reminder_status", "sales_appointments", ["reminder_status"])

    op.create_table(
        "sales_appointment_reminder_deliveries",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("appointment_id", sa.Integer(), nullable=False),
        sa.Column("scheduled_start_at_utc", sa.DateTime(), nullable=False),
        sa.Column("recipient_role", sa.String(length=24), nullable=False),
        sa.Column("recipient_name", sa.String(length=160), nullable=False),
        sa.Column("phone_number", sa.String(length=40), nullable=True),
        sa.Column("channel", sa.String(length=16), nullable=False),
        sa.Column("message", sa.Text(), nullable=False),
        sa.Column("status", sa.String(length=24), nullable=False, server_default="queued"),
        sa.Column("attempts", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("claimed_at", sa.DateTime(), nullable=True),
        sa.Column("sent_at", sa.DateTime(), nullable=True),
        sa.Column("provider_reference", sa.String(length=160), nullable=True),
        sa.Column("last_error", sa.String(length=1000), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False, server_default=sa.text("CURRENT_TIMESTAMP")),
        sa.Column("updated_at", sa.DateTime(), nullable=False, server_default=sa.text("CURRENT_TIMESTAMP")),
        sa.ForeignKeyConstraint(["appointment_id"], ["sales_appointments.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "appointment_id",
            "scheduled_start_at_utc",
            "recipient_role",
            name="uq_sales_appointment_reminder_recipient",
        ),
    )
    op.create_index(
        "ix_sales_appointment_reminder_dispatch",
        "sales_appointment_reminder_deliveries",
        ["status", "claimed_at"],
    )

    bind = op.get_bind()
    reports = sa.table(
        "sales_daily_reports",
        sa.column("id", sa.Integer()),
        sa.column("employee_id", sa.Integer()),
        sa.column("agent_name", sa.String()),
        sa.column("business_owner_name", sa.String()),
        sa.column("contact_phone", sa.String()),
        sa.column("business_location", sa.String()),
        sa.column("outcome", sa.String()),
        sa.column("report_data", sa.JSON()),
    )
    users = sa.table(
        "users",
        sa.column("id", sa.Integer()),
        sa.column("full_name", sa.String()),
        sa.column("phone_number", sa.String()),
        sa.column("contact_phone", sa.String()),
    )
    rows = bind.execute(
        sa.select(
            reports.c.id,
            reports.c.employee_id,
            reports.c.agent_name,
            reports.c.business_owner_name,
            reports.c.contact_phone,
            reports.c.business_location,
            reports.c.report_data,
            users.c.full_name,
            users.c.phone_number,
            users.c.contact_phone.label("representative_contact_phone"),
        )
        .select_from(reports.join(users, users.c.id == reports.c.employee_id))
        .where(reports.c.outcome == "appointment")
    )
    appointments = sa.table(
        "sales_appointments",
        sa.column("report_id", sa.Integer()),
        sa.column("employee_id", sa.Integer()),
        sa.column("client_name", sa.String()),
        sa.column("business_name", sa.String()),
        sa.column("client_phone", sa.String()),
        sa.column("representative_name", sa.String()),
        sa.column("representative_phone", sa.String()),
        sa.column("start_at_utc", sa.DateTime()),
        sa.column("end_at_utc", sa.DateTime()),
        sa.column("timezone_name", sa.String()),
        sa.column("channel", sa.String()),
        sa.column("location", sa.String()),
        sa.column("meeting_link", sa.String()),
        sa.column("status", sa.String()),
        sa.column("reminder_status", sa.String()),
    )
    for row in rows:
        report_data = row.report_data or {}
        if isinstance(report_data, str):
            try:
                report_data = json.loads(report_data)
            except json.JSONDecodeError:
                continue
        if not isinstance(report_data, dict):
            continue
        try:
            start_at_utc = _utc_datetime(
                report_data.get("appointment_date"),
                report_data.get("appointment_time"),
            )
        except (TypeError, ValueError):
            continue
        end_at_utc = start_at_utc + timedelta(minutes=30)
        requested_status = str(report_data.get("appointment_status") or "scheduled").lower()
        status = requested_status if requested_status in {
            "scheduled", "rescheduled", "cancelled", "completed"
        } else "scheduled"
        bind.execute(
            appointments.insert().values(
                report_id=row.id,
                employee_id=row.employee_id,
                client_name=row.business_owner_name or row.agent_name,
                business_name=row.agent_name,
                client_phone=row.contact_phone or "",
                representative_name=row.full_name or "Sales representative",
                representative_phone=row.phone_number or row.representative_contact_phone,
                start_at_utc=start_at_utc,
                end_at_utc=end_at_utc,
                timezone_name="Africa/Nairobi",
                channel=report_data.get("appointment_channel") or "in_person",
                location=row.business_location,
                meeting_link=report_data.get("appointment_meeting_link"),
                status=status,
                reminder_status="pending" if status in {"scheduled", "rescheduled"} else "cancelled",
            )
        )


def downgrade():
    op.drop_index(
        "ix_sales_appointment_reminder_dispatch",
        table_name="sales_appointment_reminder_deliveries",
    )
    op.drop_table("sales_appointment_reminder_deliveries")
    op.drop_index("ix_sales_appointments_status", table_name="sales_appointments")
    op.drop_index("ix_sales_appointments_reminder_status", table_name="sales_appointments")
    op.drop_index("ix_sales_appointments_start_at_utc", table_name="sales_appointments")
    op.drop_index("ix_sales_appointments_employee_id", table_name="sales_appointments")
    op.drop_index(
        "ix_sales_appointment_employee_schedule",
        table_name="sales_appointments",
    )
    op.drop_table("sales_appointments")
