"""Add M-Pesa agent approval, status, and immutable telesales audit fields."""

from alembic import op
import sqlalchemy as sa


revision = "0053_telesales_agent_approval"
down_revision = "0052_unified_user_categories"
branch_labels = None
depends_on = None


def _lead_id_foreign_key_name(table_name):
    for foreign_key in sa.inspect(op.get_bind()).get_foreign_keys(table_name):
        if (
            foreign_key["constrained_columns"] == ["lead_id"]
            and foreign_key["referred_table"] == "sales_leads"
        ):
            return foreign_key["name"]
    raise RuntimeError(f"No lead_id foreign key found on {table_name}")


def upgrade():
    op.add_column(
        "sales_leads",
        sa.Column(
            "approval_status",
            sa.String(length=24),
            nullable=False,
            server_default="APPROVED",
        ),
    )
    op.add_column(
        "sales_leads",
        sa.Column("approval_reviewer_id", sa.Integer(), nullable=True),
    )
    with op.batch_alter_table(
        "sales_leads",
        naming_convention={
            "fk": "fk_%(table_name)s_%(column_0_name)s_%(referred_table_name)s",
        },
    ) as batch:
        batch.create_foreign_key(
            "fk_sales_leads_approval_reviewer_id_users",
            "users",
            ["approval_reviewer_id"],
            ["id"],
        )
    op.add_column(
        "sales_leads",
        sa.Column(
            "approval_reviewed_at",
            sa.DateTime(),
            nullable=True,
        ),
    )
    op.add_column(
        "sales_leads",
        sa.Column(
            "operational_status",
            sa.String(length=24),
            nullable=False,
            server_default="OPERATIONAL",
        ),
    )
    op.add_column(
        "sales_leads",
        sa.Column(
            "registration_status",
            sa.String(length=24),
            nullable=True,
            server_default="NOT_REGISTERED",
        ),
    )
    op.add_column(
        "sales_leads",
        sa.Column(
            "is_do_not_contact",
            sa.Boolean(),
            nullable=False,
            server_default=sa.false(),
        ),
    )
    op.execute(
        """
        UPDATE sales_leads
        SET registration_status = 'REGISTERED'
        WHERE EXISTS (
            SELECT 1
            FROM sales_registrations
            WHERE sales_registrations.lead_id = sales_leads.id
              AND sales_registrations.status = 'COMPLETE'
        )
        """
    )
    op.create_index("ix_sales_leads_approval_status", "sales_leads", ["approval_status"])
    op.create_index("ix_sales_leads_operational_status", "sales_leads", ["operational_status"])
    op.create_index("ix_sales_leads_registration_status", "sales_leads", ["registration_status"])
    op.create_index("ix_sales_leads_is_do_not_contact", "sales_leads", ["is_do_not_contact"])

    op.rename_table("sales_call_logs", "telesales_call_logs")
    for old_name, new_name in (
        ("ix_sales_call_logs_lead_id", "ix_telesales_call_logs_lead_id"),
        (
            "ix_sales_call_logs_contacted_by_user_id",
            "ix_telesales_call_logs_contacted_by_user_id",
        ),
        (
            "ix_sales_call_logs_contact_datetime",
            "ix_telesales_call_logs_contact_datetime",
        ),
        ("ix_sales_call_logs_contact_date", "ix_telesales_call_logs_contact_date"),
        ("ix_sales_call_logs_response", "ix_telesales_call_logs_response"),
        ("ix_sales_call_logs_reached", "ix_telesales_call_logs_reached"),
    ):
        op.execute(
            f"ALTER TABLE telesales_call_logs RENAME INDEX {old_name} TO {new_name}"
        )

    op.add_column(
        "telesales_call_logs",
        sa.Column("mpesa_agent_id", sa.Integer(), nullable=True),
    )
    op.execute(
        "UPDATE telesales_call_logs SET mpesa_agent_id = lead_id"
    )
    op.add_column(
        "telesales_call_logs",
        sa.Column("outcome_category", sa.String(length=48), nullable=True),
    )
    op.add_column(
        "telesales_call_logs",
        sa.Column("outcome_detail", sa.String(length=100), nullable=True),
    )
    op.add_column(
        "telesales_call_logs",
        sa.Column("next_followup_at", sa.DateTime(), nullable=True),
    )
    op.create_index(
        "ix_telesales_call_logs_mpesa_agent_id",
        "telesales_call_logs",
        ["mpesa_agent_id"],
    )
    op.create_index(
        "ix_telesales_call_logs_outcome_category",
        "telesales_call_logs",
        ["outcome_category"],
    )
    lead_id_foreign_key = _lead_id_foreign_key_name("telesales_call_logs")
    with op.batch_alter_table(
        "telesales_call_logs",
        naming_convention={
            "fk": "fk_%(table_name)s_%(column_0_name)s_%(referred_table_name)s",
        },
    ) as batch:
        batch.drop_constraint(
            lead_id_foreign_key,
            type_="foreignkey",
        )
        batch.alter_column(
            "lead_id",
            existing_type=sa.Integer(),
            nullable=True,
        )
        batch.alter_column(
            "mpesa_agent_id",
            existing_type=sa.Integer(),
            nullable=False,
        )
        batch.create_foreign_key(
            "fk_telesales_call_logs_lead_id_sales_leads",
            "sales_leads",
            ["lead_id"],
            ["id"],
            ondelete="SET NULL",
        )


def downgrade():
    bind = op.get_bind()
    orphaned_logs = bind.execute(
        sa.text("SELECT 1 FROM telesales_call_logs WHERE lead_id IS NULL LIMIT 1")
    ).first()
    if orphaned_logs:
        raise RuntimeError(
            "Cannot downgrade while permanent call-history records reference deleted leads."
        )

    with op.batch_alter_table(
        "telesales_call_logs",
        naming_convention={
            "fk": "fk_%(table_name)s_%(column_0_name)s_%(referred_table_name)s",
        },
    ) as batch:
        batch.drop_constraint(
            "fk_telesales_call_logs_lead_id_sales_leads",
            type_="foreignkey",
        )
        batch.alter_column(
            "lead_id",
            existing_type=sa.Integer(),
            nullable=False,
        )
        batch.create_foreign_key(
            "fk_telesales_call_logs_lead_id_sales_leads",
            "sales_leads",
            ["lead_id"],
            ["id"],
        )

    op.drop_index("ix_telesales_call_logs_outcome_category", table_name="telesales_call_logs")
    op.drop_index("ix_telesales_call_logs_mpesa_agent_id", table_name="telesales_call_logs")
    op.drop_column("telesales_call_logs", "next_followup_at")
    op.drop_column("telesales_call_logs", "outcome_detail")
    op.drop_column("telesales_call_logs", "outcome_category")
    op.drop_column("telesales_call_logs", "mpesa_agent_id")
    for index_name in (
        "ix_telesales_call_logs_lead_id",
        "ix_telesales_call_logs_contacted_by_user_id",
        "ix_telesales_call_logs_contact_datetime",
        "ix_telesales_call_logs_contact_date",
        "ix_telesales_call_logs_response",
        "ix_telesales_call_logs_reached",
    ):
        op.drop_index(index_name, table_name="telesales_call_logs")
    op.rename_table("telesales_call_logs", "sales_call_logs")
    for index_name, column in (
        ("ix_sales_call_logs_lead_id", "lead_id"),
        ("ix_sales_call_logs_contacted_by_user_id", "contacted_by_user_id"),
        ("ix_sales_call_logs_contact_datetime", "contact_datetime"),
        ("ix_sales_call_logs_contact_date", "contact_date"),
        ("ix_sales_call_logs_response", "response"),
        ("ix_sales_call_logs_reached", "reached"),
    ):
        op.create_index(index_name, "sales_call_logs", [column])
    op.drop_index("ix_sales_leads_is_do_not_contact", table_name="sales_leads")
    op.drop_index("ix_sales_leads_registration_status", table_name="sales_leads")
    op.drop_index("ix_sales_leads_operational_status", table_name="sales_leads")
    op.drop_index("ix_sales_leads_approval_status", table_name="sales_leads")
    with op.batch_alter_table(
        "sales_leads",
        naming_convention={
            "fk": "fk_%(table_name)s_%(column_0_name)s_%(referred_table_name)s",
        },
    ) as batch:
        batch.drop_constraint(
            "fk_sales_leads_approval_reviewer_id_users",
            type_="foreignkey",
        )
    op.drop_column("sales_leads", "is_do_not_contact")
    op.drop_column("sales_leads", "registration_status")
    op.drop_column("sales_leads", "operational_status")
    op.drop_column("sales_leads", "approval_reviewed_at")
    op.drop_column("sales_leads", "approval_reviewer_id")
    op.drop_column("sales_leads", "approval_status")
