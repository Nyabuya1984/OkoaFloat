"""Add leave request archive tracking."""

from alembic import op
import sqlalchemy as sa


revision = "0063_leave_request_archive"
down_revision = "0062_internal_memos"
branch_labels = None
depends_on = None


def upgrade():
    with op.batch_alter_table("leave_requests") as batch_op:
        batch_op.add_column(sa.Column("archived_at", sa.DateTime(), nullable=True))
        batch_op.add_column(sa.Column("archived_by", sa.Integer(), nullable=True))
        batch_op.create_foreign_key(
            "fk_leave_requests_archived_by_users",
            "users",
            ["archived_by"],
            ["id"],
            ondelete="SET NULL",
        )


def downgrade():
    with op.batch_alter_table("leave_requests") as batch_op:
        batch_op.drop_constraint(
            "fk_leave_requests_archived_by_users",
            type_="foreignkey",
        )
        batch_op.drop_column("archived_by")
        batch_op.drop_column("archived_at")
