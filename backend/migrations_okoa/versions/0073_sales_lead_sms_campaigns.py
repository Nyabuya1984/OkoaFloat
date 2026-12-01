"""Add scheduled SMS campaigns for Telesales leads."""

from alembic import op
import sqlalchemy as sa


revision = "0073_sales_lead_sms_campaigns"
down_revision = "0072_sales_appointment_approvals"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "sales_lead_sms_campaigns",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("name", sa.String(length=160), nullable=False),
        sa.Column("message_template", sa.Text(), nullable=False),
        sa.Column("status", sa.String(length=30), nullable=False, server_default="QUEUED"),
        sa.Column("scheduled_at", sa.DateTime(), nullable=True),
        sa.Column(
            "timezone_name",
            sa.String(length=64),
            nullable=False,
            server_default="Africa/Nairobi",
        ),
        sa.Column("representative_id", sa.Integer(), nullable=True),
        sa.Column("representative_name", sa.String(length=160), nullable=False),
        sa.Column("representative_phone", sa.String(length=40), nullable=False),
        sa.Column("recipient_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("sent_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("failed_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("started_at", sa.DateTime(), nullable=True),
        sa.Column("completed_at", sa.DateTime(), nullable=True),
        sa.Column("created_by_id", sa.Integer(), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(),
            nullable=False,
            server_default=sa.text("CURRENT_TIMESTAMP"),
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(),
            nullable=False,
            server_default=sa.text("CURRENT_TIMESTAMP"),
        ),
        sa.ForeignKeyConstraint(
            ["representative_id"],
            ["users.id"],
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["created_by_id"],
            ["users.id"],
            ondelete="SET NULL",
        ),
    )
    op.create_index(
        "ix_sales_lead_sms_status_schedule",
        "sales_lead_sms_campaigns",
        ["status", "scheduled_at"],
    )
    op.create_index(
        "ix_sales_lead_sms_owner_created",
        "sales_lead_sms_campaigns",
        ["created_by_id", "created_at"],
    )
    op.create_table(
        "sales_lead_sms_deliveries",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("campaign_id", sa.Integer(), nullable=False),
        sa.Column("lead_id", sa.Integer(), nullable=True),
        sa.Column("recipient_name", sa.String(length=160), nullable=False),
        sa.Column("business_name", sa.String(length=160), nullable=False),
        sa.Column("phone_number", sa.String(length=40), nullable=False),
        sa.Column("message", sa.Text(), nullable=False),
        sa.Column("status", sa.String(length=30), nullable=False, server_default="PENDING"),
        sa.Column("provider_reference", sa.String(length=160), nullable=True),
        sa.Column("error_message", sa.String(length=1000), nullable=True),
        sa.Column("attempts", sa.Integer(), nullable=False, server_default="0"),
        sa.Column(
            "queued_at",
            sa.DateTime(),
            nullable=False,
            server_default=sa.text("CURRENT_TIMESTAMP"),
        ),
        sa.Column("sent_at", sa.DateTime(), nullable=True),
        sa.Column("completed_at", sa.DateTime(), nullable=True),
        sa.ForeignKeyConstraint(
            ["campaign_id"],
            ["sales_lead_sms_campaigns.id"],
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(["lead_id"], ["sales_leads.id"], ondelete="SET NULL"),
        sa.UniqueConstraint(
            "campaign_id",
            "lead_id",
            name="uq_sales_lead_sms_campaign_lead",
        ),
    )
    op.create_index(
        "ix_sales_lead_sms_delivery_status",
        "sales_lead_sms_deliveries",
        ["campaign_id", "status"],
    )


def downgrade():
    op.drop_index(
        "ix_sales_lead_sms_delivery_status",
        table_name="sales_lead_sms_deliveries",
    )
    op.drop_table("sales_lead_sms_deliveries")
    op.drop_index(
        "ix_sales_lead_sms_owner_created",
        table_name="sales_lead_sms_campaigns",
    )
    op.drop_index(
        "ix_sales_lead_sms_status_schedule",
        table_name="sales_lead_sms_campaigns",
    )
    op.drop_table("sales_lead_sms_campaigns")
