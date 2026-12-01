"""Add M-Float CRM customers, segments, templates and campaigns."""

from alembic import op
import sqlalchemy as sa


revision = "0060_mfloat_crm_campaigns"
down_revision = "0059_leave_verification_columns"
branch_labels = None
depends_on = None


def upgrade():
    with op.batch_alter_table("mfloat_agents") as batch_op:
        batch_op.add_column(sa.Column("alternative_phone", sa.String(length=40), nullable=True))
        batch_op.add_column(sa.Column("email", sa.String(length=255), nullable=True))
        batch_op.add_column(sa.Column("customer_category", sa.String(length=80), nullable=True))
        batch_op.add_column(sa.Column("customer_status", sa.String(length=30), nullable=False, server_default="Active"))
        batch_op.add_column(sa.Column("messaging_consent", sa.Boolean(), nullable=False, server_default=sa.true()))
        batch_op.add_column(sa.Column("communication_preferences", sa.JSON(), nullable=True))
        batch_op.add_column(sa.Column("customer_tags", sa.JSON(), nullable=True))
        batch_op.add_column(sa.Column("last_communication_at", sa.DateTime(), nullable=True))
        batch_op.create_index("ix_mfloat_agent_customer_status", ["customer_status"])
        batch_op.create_index("ix_mfloat_agent_messaging_consent", ["messaging_consent"])

    op.create_table(
        "mfloat_customer_segments",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("name", sa.String(length=160), nullable=False),
        sa.Column("description", sa.String(length=500), nullable=True),
        sa.Column("rules", sa.JSON(), nullable=False),
        sa.Column("created_by_id", sa.Integer(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False, server_default=sa.text("CURRENT_TIMESTAMP")),
        sa.Column("updated_at", sa.DateTime(), nullable=False, server_default=sa.text("CURRENT_TIMESTAMP")),
        sa.ForeignKeyConstraint(["created_by_id"], ["users.id"], ondelete="SET NULL"),
    )
    op.create_index(
        "ix_mfloat_segment_owner_updated",
        "mfloat_customer_segments",
        ["created_by_id", "updated_at"],
    )

    op.create_table(
        "mfloat_message_templates",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("name", sa.String(length=160), nullable=False),
        sa.Column("channel", sa.String(length=20), nullable=False, server_default="SMS"),
        sa.Column("body", sa.Text(), nullable=False),
        sa.Column("created_by_id", sa.Integer(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False, server_default=sa.text("CURRENT_TIMESTAMP")),
        sa.Column("updated_at", sa.DateTime(), nullable=False, server_default=sa.text("CURRENT_TIMESTAMP")),
        sa.ForeignKeyConstraint(["created_by_id"], ["users.id"], ondelete="SET NULL"),
    )
    op.create_index(
        "ix_mfloat_template_owner_updated",
        "mfloat_message_templates",
        ["created_by_id", "updated_at"],
    )

    op.create_table(
        "mfloat_campaigns",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("name", sa.String(length=160), nullable=False),
        sa.Column("channel", sa.String(length=20), nullable=False, server_default="SMS"),
        sa.Column("message_template", sa.Text(), nullable=False),
        sa.Column("status", sa.String(length=30), nullable=False, server_default="DRAFT"),
        sa.Column("scheduled_at", sa.DateTime(), nullable=True),
        sa.Column("timezone_name", sa.String(length=64), nullable=False, server_default="Africa/Nairobi"),
        sa.Column("segment_id", sa.Integer(), nullable=True),
        sa.Column("recipient_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("sent_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("failed_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("started_at", sa.DateTime(), nullable=True),
        sa.Column("completed_at", sa.DateTime(), nullable=True),
        sa.Column("claimed_at", sa.DateTime(), nullable=True),
        sa.Column("claimed_by", sa.String(length=128), nullable=True),
        sa.Column("cancel_reason", sa.String(length=500), nullable=True),
        sa.Column("created_by_id", sa.Integer(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False, server_default=sa.text("CURRENT_TIMESTAMP")),
        sa.Column("updated_at", sa.DateTime(), nullable=False, server_default=sa.text("CURRENT_TIMESTAMP")),
        sa.ForeignKeyConstraint(["segment_id"], ["mfloat_customer_segments.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["created_by_id"], ["users.id"], ondelete="SET NULL"),
    )
    op.create_index("ix_mfloat_campaign_status_scheduled", "mfloat_campaigns", ["status", "scheduled_at"])
    op.create_index("ix_mfloat_campaign_owner_created", "mfloat_campaigns", ["created_by_id", "created_at"])

    op.create_table(
        "mfloat_campaign_recipients",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("campaign_id", sa.Integer(), nullable=False),
        sa.Column("agent_id", sa.Integer(), nullable=False),
        sa.Column("snapshot_name", sa.String(length=160), nullable=True),
        sa.Column("snapshot_phone", sa.String(length=40), nullable=True),
        sa.Column("snapshot_customer_id", sa.String(length=80), nullable=True),
        sa.Column("personalized_message", sa.Text(), nullable=False),
        sa.Column("status", sa.String(length=30), nullable=False, server_default="PENDING"),
        sa.Column("delivery_attempts", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("last_error", sa.String(length=500), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False, server_default=sa.text("CURRENT_TIMESTAMP")),
        sa.ForeignKeyConstraint(["campaign_id"], ["mfloat_campaigns.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["agent_id"], ["mfloat_agents.id"], ondelete="CASCADE"),
        sa.UniqueConstraint("campaign_id", "agent_id", name="uq_mfloat_campaign_recipient"),
    )
    op.create_index(
        "ix_mfloat_campaign_recipient_campaign_status",
        "mfloat_campaign_recipients",
        ["campaign_id", "status"],
    )

    op.create_table(
        "mfloat_campaign_deliveries",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("campaign_id", sa.Integer(), nullable=False),
        sa.Column("recipient_id", sa.Integer(), nullable=False),
        sa.Column("channel", sa.String(length=20), nullable=False, server_default="SMS"),
        sa.Column("phone_number", sa.String(length=40), nullable=False),
        sa.Column("message", sa.Text(), nullable=False),
        sa.Column("status", sa.String(length=30), nullable=False, server_default="QUEUED"),
        sa.Column("provider_reference", sa.String(length=160), nullable=True),
        sa.Column("error_message", sa.String(length=500), nullable=True),
        sa.Column("attempts", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("queued_at", sa.DateTime(), nullable=False, server_default=sa.text("CURRENT_TIMESTAMP")),
        sa.Column("sent_at", sa.DateTime(), nullable=True),
        sa.Column("completed_at", sa.DateTime(), nullable=True),
        sa.ForeignKeyConstraint(["campaign_id"], ["mfloat_campaigns.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["recipient_id"], ["mfloat_campaign_recipients.id"], ondelete="CASCADE"),
        sa.UniqueConstraint("recipient_id", name="uq_mfloat_campaign_delivery_recipient"),
    )
    op.create_index(
        "ix_mfloat_campaign_delivery_campaign_status",
        "mfloat_campaign_deliveries",
        ["campaign_id", "status"],
    )


def downgrade():
    op.drop_index("ix_mfloat_campaign_delivery_campaign_status", table_name="mfloat_campaign_deliveries")
    op.drop_table("mfloat_campaign_deliveries")
    op.drop_index("ix_mfloat_campaign_recipient_campaign_status", table_name="mfloat_campaign_recipients")
    op.drop_table("mfloat_campaign_recipients")
    op.drop_index("ix_mfloat_campaign_owner_created", table_name="mfloat_campaigns")
    op.drop_index("ix_mfloat_campaign_status_scheduled", table_name="mfloat_campaigns")
    op.drop_table("mfloat_campaigns")
    op.drop_index("ix_mfloat_template_owner_updated", table_name="mfloat_message_templates")
    op.drop_table("mfloat_message_templates")
    op.drop_index("ix_mfloat_segment_owner_updated", table_name="mfloat_customer_segments")
    op.drop_table("mfloat_customer_segments")
    with op.batch_alter_table("mfloat_agents") as batch_op:
        batch_op.drop_index("ix_mfloat_agent_messaging_consent")
        batch_op.drop_index("ix_mfloat_agent_customer_status")
        batch_op.drop_column("last_communication_at")
        batch_op.drop_column("customer_tags")
        batch_op.drop_column("communication_preferences")
        batch_op.drop_column("messaging_consent")
        batch_op.drop_column("customer_status")
        batch_op.drop_column("customer_category")
        batch_op.drop_column("email")
        batch_op.drop_column("alternative_phone")
