"""Persist debt collection reminder templates and campaigns."""

from alembic import op
import sqlalchemy as sa


revision = "0071_debt_collection_reminder_campaigns"
down_revision = "0070_archive_sales_registration_reports"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "debt_collection_message_templates",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(length=120), nullable=False),
        sa.Column("message_template", sa.Text(), nullable=False),
        sa.Column("created_by_id", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["created_by_id"], ["users.id"]),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_debt_collection_message_templates_created_by_id",
        "debt_collection_message_templates",
        ["created_by_id"],
    )
    op.create_table(
        "debt_collection_reminder_campaigns",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(length=160), nullable=False),
        sa.Column("message_template", sa.Text(), nullable=False),
        sa.Column("phone_field", sa.String(length=20), nullable=False),
        sa.Column("status", sa.String(length=20), nullable=False),
        sa.Column("scheduled_at", sa.DateTime(), nullable=True),
        sa.Column("timezone_name", sa.String(length=64), nullable=False),
        sa.Column("recipient_count", sa.Integer(), nullable=False),
        sa.Column("sent_count", sa.Integer(), nullable=False),
        sa.Column("failed_count", sa.Integer(), nullable=False),
        sa.Column("excluded_count", sa.Integer(), nullable=False),
        sa.Column("skipped_count", sa.Integer(), nullable=False),
        sa.Column("started_at", sa.DateTime(), nullable=True),
        sa.Column("completed_at", sa.DateTime(), nullable=True),
        sa.Column("created_by_id", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["created_by_id"], ["users.id"]),
        sa.PrimaryKeyConstraint("id"),
    )
    for column in ("status", "scheduled_at", "created_by_id", "created_at"):
        op.create_index(
            f"ix_debt_collection_reminder_campaigns_{column}",
            "debt_collection_reminder_campaigns",
            [column],
        )
    op.create_table(
        "debt_collection_reminder_recipients",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("campaign_id", sa.Integer(), nullable=False),
        sa.Column("loan_id", sa.Integer(), nullable=True),
        sa.Column("debtor_id", sa.Integer(), nullable=True),
        sa.Column("snapshot_name", sa.String(length=255), nullable=False),
        sa.Column("snapshot_phone", sa.String(length=40), nullable=False),
        sa.Column("snapshot_balance", sa.Numeric(14, 2), nullable=False),
        sa.Column("personalized_message", sa.Text(), nullable=False),
        sa.Column("status", sa.String(length=20), nullable=False),
        sa.Column("attempts", sa.Integer(), nullable=False),
        sa.Column("last_error", sa.Text(), nullable=True),
        sa.Column("provider_reference", sa.String(length=120), nullable=True),
        sa.Column("sent_at", sa.DateTime(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(
            ["campaign_id"],
            ["debt_collection_reminder_campaigns.id"],
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["loan_id"],
            ["debt_collection_loans.id"],
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["debtor_id"],
            ["debt_collection_debtors.id"],
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "campaign_id",
            "loan_id",
            name="uq_debt_reminder_campaign_loan",
        ),
    )
    for column in ("campaign_id", "loan_id", "debtor_id", "status"):
        op.create_index(
            f"ix_debt_collection_reminder_recipients_{column}",
            "debt_collection_reminder_recipients",
            [column],
        )


def downgrade():
    for column in ("campaign_id", "loan_id", "debtor_id", "status"):
        op.drop_index(
            f"ix_debt_collection_reminder_recipients_{column}",
            table_name="debt_collection_reminder_recipients",
        )
    op.drop_table("debt_collection_reminder_recipients")
    for column in ("status", "scheduled_at", "created_by_id", "created_at"):
        op.drop_index(
            f"ix_debt_collection_reminder_campaigns_{column}",
            table_name="debt_collection_reminder_campaigns",
        )
    op.drop_table("debt_collection_reminder_campaigns")
    op.drop_index(
        "ix_debt_collection_message_templates_created_by_id",
        table_name="debt_collection_message_templates",
    )
    op.drop_table("debt_collection_message_templates")
