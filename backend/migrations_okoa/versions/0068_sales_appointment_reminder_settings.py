"""Configure appointment reminder schedules and per-appointment overrides."""

from alembic import op
import sqlalchemy as sa


revision = "0068_sales_appointment_reminder_settings"
down_revision = "0067_archive_sales_appointments"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column(
        "sales_appointments",
        sa.Column("custom_reminder_at_utc", sa.DateTime(), nullable=True),
    )
    op.add_column(
        "sales_appointments",
        sa.Column("reminder_schedule_override_by", sa.String(length=24), nullable=True),
    )
    op.create_index(
        "ix_sales_appointments_custom_reminder_at_utc",
        "sales_appointments",
        ["custom_reminder_at_utc"],
    )
    op.add_column(
        "sales_appointment_reminder_deliveries",
        sa.Column("scheduled_reminder_at_utc", sa.DateTime(), nullable=True),
    )
    op.create_table(
        "sales_appointment_reminder_settings",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column(
            "default_send_time",
            sa.Time(),
            nullable=False,
            server_default="18:00:00",
        ),
        sa.Column("updated_by_id", sa.Integer(), nullable=True),
        sa.Column(
            "updated_at",
            sa.DateTime(),
            nullable=False,
            server_default=sa.text("CURRENT_TIMESTAMP"),
        ),
        sa.ForeignKeyConstraint(["updated_by_id"], ["users.id"]),
        sa.PrimaryKeyConstraint("id"),
    )


def downgrade():
    op.drop_table("sales_appointment_reminder_settings")
    op.drop_column(
        "sales_appointment_reminder_deliveries",
        "scheduled_reminder_at_utc",
    )
    op.drop_index(
        "ix_sales_appointments_custom_reminder_at_utc",
        table_name="sales_appointments",
    )
    op.drop_column("sales_appointments", "reminder_schedule_override_by")
    op.drop_column("sales_appointments", "custom_reminder_at_utc")
