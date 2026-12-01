"""Allow sales appointments to be archived and restored."""

from alembic import op
import sqlalchemy as sa


revision = "0067_archive_sales_appointments"
down_revision = "0066_sales_appointments"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column(
        "sales_appointments",
        sa.Column("archived_at", sa.DateTime(), nullable=True),
    )
    op.create_index(
        "ix_sales_appointments_archived_at",
        "sales_appointments",
        ["archived_at"],
    )


def downgrade():
    op.drop_index(
        "ix_sales_appointments_archived_at",
        table_name="sales_appointments",
    )
    op.drop_column("sales_appointments", "archived_at")
