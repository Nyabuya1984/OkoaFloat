"""Add global appointment reminder controls."""

from alembic import op
import sqlalchemy as sa


revision = "0069_sales_appointment_reminder_controls"
down_revision = "0068_sales_appointment_reminder_settings"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column(
        "sales_appointment_reminder_settings",
        sa.Column(
            "allow_representative_custom_reminders",
            sa.Boolean(),
            nullable=False,
            server_default=sa.true(),
        ),
    )
    op.add_column(
        "sales_appointment_reminder_settings",
        sa.Column(
            "notifications_enabled",
            sa.Boolean(),
            nullable=False,
            server_default=sa.true(),
        ),
    )


def downgrade():
    op.drop_column(
        "sales_appointment_reminder_settings",
        "notifications_enabled",
    )
    op.drop_column(
        "sales_appointment_reminder_settings",
        "allow_representative_custom_reminders",
    )
