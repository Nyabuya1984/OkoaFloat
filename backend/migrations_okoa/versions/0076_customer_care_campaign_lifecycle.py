"""Add Customer Care SMS templates and scheduled campaign lifecycle fields."""

from alembic import op
import sqlalchemy as sa


revision = "0076_customer_care_campaign_lifecycle"
down_revision = "0075_customer_care_customer_profiles"
branch_labels = None
depends_on = None


def upgrade():
    with op.batch_alter_table("customer_care_sms_campaigns") as batch_op:
        batch_op.add_column(sa.Column("scheduled_at", sa.DateTime(), nullable=True))
        batch_op.add_column(
            sa.Column("timezone_name", sa.String(length=64), nullable=False, server_default="Africa/Nairobi")
        )
        batch_op.add_column(sa.Column("segment_id", sa.Integer(), nullable=True))
        batch_op.add_column(sa.Column("started_at", sa.DateTime(), nullable=True))
        batch_op.add_column(
            sa.Column(
                "updated_at",
                sa.DateTime(),
                nullable=False,
                server_default=sa.text("CURRENT_TIMESTAMP"),
            )
        )
        batch_op.add_column(sa.Column("cancel_reason", sa.String(length=500), nullable=True))
        batch_op.create_foreign_key(
            "fk_customer_care_sms_campaign_segment",
            "customer_care_customer_segments",
            ["segment_id"],
            ["id"],
            ondelete="SET NULL",
        )
        batch_op.create_index(
            "ix_customer_care_sms_campaigns_status_scheduled",
            ["status", "scheduled_at"],
        )

    op.create_table(
        "customer_care_message_templates",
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
        "ix_customer_care_template_owner_updated",
        "customer_care_message_templates",
        ["created_by_id", "updated_at"],
    )


def downgrade():
    op.drop_index(
        "ix_customer_care_template_owner_updated",
        table_name="customer_care_message_templates",
    )
    op.drop_table("customer_care_message_templates")
    with op.batch_alter_table("customer_care_sms_campaigns") as batch_op:
        batch_op.drop_index("ix_customer_care_sms_campaigns_status_scheduled")
        batch_op.drop_constraint("fk_customer_care_sms_campaign_segment", type_="foreignkey")
        batch_op.drop_column("cancel_reason")
        batch_op.drop_column("updated_at")
        batch_op.drop_column("started_at")
        batch_op.drop_column("segment_id")
        batch_op.drop_column("timezone_name")
        batch_op.drop_column("scheduled_at")
