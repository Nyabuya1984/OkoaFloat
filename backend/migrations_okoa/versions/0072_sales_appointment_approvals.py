"""Add approval decisions to sales appointments."""

from alembic import op
import sqlalchemy as sa


revision = "0072_sales_appointment_approvals"
down_revision = "0071_debt_collection_reminder_campaigns"
branch_labels = None
depends_on = None


def upgrade():
    with op.batch_alter_table("sales_appointments") as batch_op:
        batch_op.add_column(
            sa.Column(
                "approval_status",
                sa.String(length=24),
                nullable=False,
                server_default="pending",
            ),
        )
        batch_op.add_column(
            sa.Column("approval_decided_by_id", sa.Integer(), nullable=True),
        )
        batch_op.add_column(
            sa.Column("approval_decided_at", sa.DateTime(), nullable=True),
        )
        batch_op.add_column(
            sa.Column("approval_rejection_reason", sa.Text(), nullable=True),
        )
        batch_op.create_foreign_key(
            "fk_sales_appointments_approval_decided_by_id_users",
            "users",
            ["approval_decided_by_id"],
            ["id"],
            ondelete="SET NULL",
        )
    op.create_index(
        "ix_sales_appointment_approval_due",
        "sales_appointments",
        ["approval_status", "start_at_utc"],
    )
    op.execute(
        "UPDATE sales_appointments SET approval_status = 'approved'"
    )


def downgrade():
    op.drop_index(
        "ix_sales_appointment_approval_due",
        table_name="sales_appointments",
    )
    with op.batch_alter_table("sales_appointments") as batch_op:
        batch_op.drop_constraint(
            "fk_sales_appointments_approval_decided_by_id_users",
            type_="foreignkey",
        )
        batch_op.drop_column("approval_rejection_reason")
        batch_op.drop_column("approval_decided_at")
        batch_op.drop_column("approval_decided_by_id")
        batch_op.drop_column("approval_status")
