"""Add in-app internal memos and recipient read receipts."""

from alembic import op
import sqlalchemy as sa


revision = "0062_internal_memos"
down_revision = "0061_mfloat_agent_soft_delete"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "internal_memos",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("sender_id", sa.Integer(), nullable=False),
        sa.Column("subject", sa.String(length=160), nullable=False),
        sa.Column("body", sa.Text(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["sender_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_table(
        "internal_memo_recipients",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("memo_id", sa.Integer(), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("read_at", sa.DateTime(), nullable=True),
        sa.ForeignKeyConstraint(["memo_id"], ["internal_memos.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("memo_id", "user_id", name="uq_internal_memo_recipient"),
    )
    op.create_index(
        "ix_internal_memo_recipient_user_read",
        "internal_memo_recipients",
        ["user_id", "read_at"],
    )


def downgrade():
    op.drop_index(
        "ix_internal_memo_recipient_user_read",
        table_name="internal_memo_recipients",
    )
    op.drop_table("internal_memo_recipients")
    op.drop_table("internal_memos")
