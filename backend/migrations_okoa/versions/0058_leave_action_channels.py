"""Add leave action tokens and decision channels."""

from alembic import op
import sqlalchemy as sa


revision = "0058_leave_action_channels"
down_revision = "0057_leave_workflow_settings"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column(
        "leave_requests",
        sa.Column("handover_sms_action_token_hash", sa.String(length=64), nullable=True),
    )
    op.add_column(
        "leave_requests",
        sa.Column("department_manager_sms_action_token_hash", sa.String(length=64), nullable=True),
    )
    op.add_column(
        "leave_requests",
        sa.Column("general_manager_sms_action_token_hash", sa.String(length=64), nullable=True),
    )
    op.add_column(
        "audit_logs",
        sa.Column(
            "channel",
            sa.String(length=16),
            nullable=False,
            server_default="SYSTEM",
        ),
    )
    op.add_column(
        "leave_approval_steps",
        sa.Column(
            "channel",
            sa.String(length=16),
            nullable=False,
            server_default="UNKNOWN",
        ),
    )


def downgrade():
    op.drop_column("leave_approval_steps", "channel")
    op.drop_column("audit_logs", "channel")
    op.drop_column("leave_requests", "general_manager_sms_action_token_hash")
    op.drop_column("leave_requests", "department_manager_sms_action_token_hash")
    op.drop_column("leave_requests", "handover_sms_action_token_hash")
