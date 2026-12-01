"""Add legacy leave verification columns used by the leave request model."""

from alembic import op
import sqlalchemy as sa


revision = "0059_leave_verification_columns"
down_revision = "0058_leave_action_channels"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column(
        "leave_requests",
        sa.Column("verification_manager", sa.String(length=160), nullable=True),
    )
    op.add_column(
        "leave_requests",
        sa.Column("manager_verification_date", sa.DateTime(), nullable=True),
    )
    op.add_column(
        "leave_requests",
        sa.Column("manager_verification_status", sa.String(length=32), nullable=True),
    )


def downgrade():
    op.drop_column("leave_requests", "manager_verification_status")
    op.drop_column("leave_requests", "manager_verification_date")
    op.drop_column("leave_requests", "verification_manager")
