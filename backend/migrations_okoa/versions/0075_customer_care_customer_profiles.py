"""Add CRM profile fields and saved segments for Customer Care."""

from alembic import op
import sqlalchemy as sa


revision = "0075_customer_care_customer_profiles"
down_revision = "0074_customer_care_sms_campaigns"
branch_labels = None
depends_on = None


def upgrade():
    with op.batch_alter_table("customer_care_customers") as batch_op:
        batch_op.add_column(sa.Column("customer_category", sa.String(length=80), nullable=True))
        batch_op.add_column(
            sa.Column("customer_status", sa.String(length=30), nullable=False, server_default="Active")
        )
        batch_op.add_column(sa.Column("alternative_phone", sa.String(length=40), nullable=True))
        batch_op.add_column(sa.Column("customer_tags", sa.JSON(), nullable=True))
        batch_op.add_column(sa.Column("communication_preferences", sa.JSON(), nullable=True))
        batch_op.add_column(
            sa.Column("is_deleted", sa.Boolean(), nullable=False, server_default=sa.false())
        )
        batch_op.add_column(
            sa.Column("contact_policy", sa.String(length=20), nullable=False, server_default="Allowed")
        )
        batch_op.add_column(sa.Column("contact_policy_reason", sa.String(length=500), nullable=True))
        batch_op.add_column(sa.Column("contact_policy_updated_by_id", sa.Integer(), nullable=True))
        batch_op.add_column(sa.Column("contact_policy_updated_at", sa.DateTime(), nullable=True))
        batch_op.create_foreign_key(
            "fk_customer_care_customer_contact_policy_actor",
            "users",
            ["contact_policy_updated_by_id"],
            ["id"],
            ondelete="SET NULL",
        )
        batch_op.create_index("ix_customer_care_customers_customer_category", ["customer_category"])
        batch_op.create_index("ix_customer_care_customers_customer_status", ["customer_status"])
        batch_op.create_index("ix_customer_care_customers_is_deleted", ["is_deleted"])

    op.create_table(
        "customer_care_customer_segments",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("name", sa.String(length=160), nullable=False),
        sa.Column("description", sa.String(length=500), nullable=True),
        sa.Column("rules", sa.JSON(), nullable=False),
        sa.Column("created_by_id", sa.Integer(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["created_by_id"], ["users.id"], ondelete="SET NULL"),
    )
    op.create_index(
        "ix_customer_care_segment_owner_updated",
        "customer_care_customer_segments",
        ["created_by_id", "updated_at"],
    )


def downgrade():
    op.drop_index(
        "ix_customer_care_segment_owner_updated",
        table_name="customer_care_customer_segments",
    )
    op.drop_table("customer_care_customer_segments")
    with op.batch_alter_table("customer_care_customers") as batch_op:
        batch_op.drop_index("ix_customer_care_customers_is_deleted")
        batch_op.drop_index("ix_customer_care_customers_customer_status")
        batch_op.drop_index("ix_customer_care_customers_customer_category")
        batch_op.drop_constraint("fk_customer_care_customer_contact_policy_actor", type_="foreignkey")
        batch_op.drop_column("contact_policy_updated_at")
        batch_op.drop_column("contact_policy_updated_by_id")
        batch_op.drop_column("contact_policy_reason")
        batch_op.drop_column("contact_policy")
        batch_op.drop_column("is_deleted")
        batch_op.drop_column("communication_preferences")
        batch_op.drop_column("customer_tags")
        batch_op.drop_column("alternative_phone")
        batch_op.drop_column("customer_status")
        batch_op.drop_column("customer_category")
