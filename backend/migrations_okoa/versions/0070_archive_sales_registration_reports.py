"""Allow Sales registration reports to be archived and restored."""

from alembic import op
import sqlalchemy as sa


revision = "0070_archive_sales_registration_reports"
down_revision = "0069_sales_appointment_reminder_controls"
branch_labels = None
depends_on = None


def upgrade():
    with op.batch_alter_table("sales_daily_reports") as batch_op:
        batch_op.add_column(sa.Column("archived_at", sa.DateTime(), nullable=True))
        batch_op.add_column(sa.Column("archived_by_id", sa.Integer(), nullable=True))
        batch_op.create_foreign_key(
            "fk_sales_daily_reports_archived_by_id_users",
            "users",
            ["archived_by_id"],
            ["id"],
            ondelete="SET NULL",
        )
    op.create_index(
        "ix_sales_daily_reports_archived_at",
        "sales_daily_reports",
        ["archived_at"],
    )


def downgrade():
    op.drop_index(
        "ix_sales_daily_reports_archived_at",
        table_name="sales_daily_reports",
    )
    with op.batch_alter_table("sales_daily_reports") as batch_op:
        batch_op.drop_constraint(
            "fk_sales_daily_reports_archived_by_id_users",
            type_="foreignkey",
        )
        batch_op.drop_column("archived_by_id")
        batch_op.drop_column("archived_at")
