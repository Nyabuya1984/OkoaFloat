"""Add opt-in and bulk SMS delivery records for Customer Care clients."""

from alembic import op
import sqlalchemy as sa


revision = "0074_customer_care_sms_campaigns"
down_revision = "0073_sales_lead_sms_campaigns"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column(
        "customer_care_customers",
        sa.Column("messaging_consent", sa.Boolean(), nullable=False, server_default=sa.true()),
    )
    op.create_table(
        "customer_care_sms_campaigns",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("name", sa.String(length=160), nullable=False),
        sa.Column("message_template", sa.Text(), nullable=False),
        sa.Column("status", sa.String(length=30), nullable=False, server_default="QUEUED"),
        sa.Column("recipient_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("sent_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("failed_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("created_by_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("completed_at", sa.DateTime(), nullable=True),
    )
    op.create_index(
        "ix_customer_care_sms_campaigns_status",
        "customer_care_sms_campaigns",
        ["status"],
    )
    op.create_index(
        "ix_customer_care_sms_campaigns_created_by_id",
        "customer_care_sms_campaigns",
        ["created_by_id"],
    )
    op.create_index(
        "ix_customer_care_sms_campaigns_created_at",
        "customer_care_sms_campaigns",
        ["created_at"],
    )
    op.create_table(
        "customer_care_sms_recipients",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("campaign_id", sa.Integer(), nullable=False),
        sa.Column("customer_id", sa.Integer(), nullable=True),
        sa.Column("snapshot_name", sa.String(length=160), nullable=False),
        sa.Column("snapshot_phone", sa.String(length=40), nullable=False),
        sa.Column("personalized_message", sa.Text(), nullable=False),
        sa.Column("status", sa.String(length=30), nullable=False, server_default="PENDING"),
        sa.Column("attempts", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("last_error", sa.String(length=1000), nullable=True),
        sa.Column("provider_reference", sa.String(length=160), nullable=True),
        sa.Column("sent_at", sa.DateTime(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(
            ["campaign_id"],
            ["customer_care_sms_campaigns.id"],
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["customer_id"],
            ["customer_care_customers.id"],
            ondelete="SET NULL",
        ),
    )
    for column in ("campaign_id", "customer_id", "status"):
        op.create_index(
            f"ix_customer_care_sms_recipients_{column}",
            "customer_care_sms_recipients",
            [column],
        )


def downgrade():
    for column in ("campaign_id", "customer_id", "status"):
        op.drop_index(
            f"ix_customer_care_sms_recipients_{column}",
            table_name="customer_care_sms_recipients",
        )
    op.drop_table("customer_care_sms_recipients")
    for column in ("status", "created_by_id", "created_at"):
        op.drop_index(
            f"ix_customer_care_sms_campaigns_{column}",
            table_name="customer_care_sms_campaigns",
        )
    op.drop_table("customer_care_sms_campaigns")
    op.drop_column("customer_care_customers", "messaging_consent")
