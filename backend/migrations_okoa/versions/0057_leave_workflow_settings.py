"""Persist leave handover workflow settings."""

from alembic import op
import sqlalchemy as sa


revision = "0057_leave_workflow_settings"
down_revision = "0056_sales_live_tracking"
branch_labels = None
depends_on = None


def upgrade():
    settings = op.create_table(
        "leave_workflow_settings",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("handover_threshold_days", sa.Integer(), nullable=False),
        sa.Column("handover_report_threshold_days", sa.Integer(), nullable=False),
        sa.Column("require_delegate_for_extended_leave", sa.Boolean(), nullable=False),
        sa.Column(
            "updated_at",
            sa.DateTime(),
            nullable=False,
            server_default=sa.func.now(),
        ),
    )
    op.bulk_insert(settings, [{
        "id": 1,
        "handover_threshold_days": 2,
        "handover_report_threshold_days": 3,
        "require_delegate_for_extended_leave": True,
    }])


def downgrade():
    op.drop_table("leave_workflow_settings")
