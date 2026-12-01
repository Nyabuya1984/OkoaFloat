"""Add M-Float call outcomes, source details, and follow-up schedules."""

from alembic import op
import sqlalchemy as sa


revision = "0050_mfloat_call_history_followups"
down_revision = "0049_mfloat_field_and_care_workflows"
branch_labels = None
depends_on = None


MASTER_VIEW_SQL = """
CREATE OR REPLACE VIEW vw_mfloat_agents_master AS
SELECT
    agent.id AS id,
    agent.agent_number AS agent_number,
    agent.store_number AS store_number,
    COALESCE(NULLIF(agent.business_name, ''), NULLIF(debtor.business_name, ''), NULLIF(sales_lead.company_name, ''), NULLIF(sales_lead.business_name, ''), NULLIF(report.business_owner_name, '')) AS business_name,
    COALESCE(NULLIF(agent.business_location, ''), NULLIF(debtor.location, ''), NULLIF(sales_lead.business_location, ''), NULLIF(sales_lead.location, ''), NULLIF(report.business_location, '')) AS business_location,
    COALESCE(NULLIF(agent.owner_name, ''), NULLIF(report.business_owner_name, '')) AS owner_name,
    COALESCE(NULLIF(agent.owner_phone, ''), NULLIF(report.contact_phone, ''), NULLIF(sales_lead.phone_number, '')) AS owner_phone,
    COALESCE(NULLIF(report.contact_phone, ''), NULLIF(sales_lead.phone_number, '')) AS client_phone,
    COALESCE(NULLIF(agent.operator_phone, '')) AS operator_phone,
    NULLIF(agent.operator_name, '') AS operator_name,
    CASE
        WHEN sales_lead.id IS NOT NULL THEN 'Sales & Marketing'
        WHEN report.id IS NOT NULL THEN 'Sales & Marketing'
        ELSE 'M-Float Field'
    END AS source_department,
    agent.customer_type AS customer_type,
    agent.okoa_status AS okoa_status,
    agent.outreach_status AS outreach_status,
    agent.pipeline_stage AS pipeline_stage,
    agent.contact_policy AS contact_policy,
    (SELECT MAX(interaction.created_at) FROM mfloat_interactions interaction WHERE interaction.agent_id = agent.id) AS last_contacted_at,
    (SELECT interaction.outreach_response FROM mfloat_interactions interaction WHERE interaction.agent_id = agent.id ORDER BY interaction.created_at DESC, interaction.id DESC LIMIT 1) AS last_response,
    (SELECT follow_up.due_at FROM mfloat_follow_up_schedules follow_up WHERE follow_up.agent_id = agent.id AND follow_up.status = 'Pending' ORDER BY follow_up.due_at ASC LIMIT 1) AS next_follow_up_at,
    agent.updated_at AS updated_at
FROM mfloat_agents AS agent
LEFT JOIN debt_collection_debtors AS debtor
  ON 1 = 0
LEFT JOIN sales_leads AS sales_lead
  ON sales_lead.id = (
      SELECT candidate.id FROM sales_leads candidate
       WHERE LOWER(TRIM(candidate.mpesa_agent_number)) = agent.agent_number_key
         AND LOWER(TRIM(candidate.mpesa_store_number)) = agent.store_number_key
         AND candidate.is_archived = 0
       ORDER BY candidate.updated_at DESC, candidate.id DESC LIMIT 1
  )
LEFT JOIN sales_daily_reports AS report
  ON report.id = (
      SELECT candidate.id FROM sales_daily_reports candidate
       WHERE LOWER(TRIM(candidate.agent_number)) = agent.agent_number_key
         AND LOWER(TRIM(candidate.store_number)) = agent.store_number_key
       ORDER BY candidate.date_visited DESC, candidate.id DESC LIMIT 1
  )
"""


def upgrade():
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    interaction_columns = {column["name"] for column in inspector.get_columns("mfloat_interactions")}
    for name, column in (
        ("promised_date", sa.Column("promised_date", sa.Date(), nullable=True)),
        ("promised_time", sa.Column("promised_time", sa.String(20), nullable=True)),
        ("promised_amount", sa.Column("promised_amount", sa.Numeric(14, 2), nullable=True)),
        ("callback_date", sa.Column("callback_date", sa.Date(), nullable=True)),
        ("callback_time", sa.Column("callback_time", sa.String(20), nullable=True)),
    ):
        if name not in interaction_columns:
            op.add_column("mfloat_interactions", column)

    if inspector.has_table("mfloat_follow_up_schedules"):
        return
    op.create_table(
        "mfloat_follow_up_schedules",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("agent_id", sa.Integer(), nullable=False),
        sa.Column("representative_id", sa.Integer(), nullable=False),
        sa.Column("interaction_id", sa.Integer(), nullable=True),
        sa.Column("follow_up_type", sa.String(40), nullable=False, server_default="Callback"),
        sa.Column("due_at", sa.DateTime(), nullable=False),
        sa.Column("status", sa.String(30), nullable=False, server_default="Pending"),
        sa.Column("created_at", sa.DateTime(), nullable=False, server_default=sa.text("CURRENT_TIMESTAMP")),
        sa.ForeignKeyConstraint(["agent_id"], ["mfloat_agents.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["representative_id"], ["users.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["interaction_id"], ["mfloat_interactions.id"], ondelete="SET NULL"),
    )
    op.create_index("ix_mfloat_follow_up_agent_due", "mfloat_follow_up_schedules", ["agent_id", "due_at", "status"])
    op.create_index("ix_mfloat_follow_up_owner_due", "mfloat_follow_up_schedules", ["representative_id", "due_at", "status"])
    op.execute("DROP VIEW IF EXISTS vw_mfloat_agents_master")
    op.execute(MASTER_VIEW_SQL)


def downgrade():
    op.execute("DROP VIEW IF EXISTS vw_mfloat_agents_master")
    op.drop_index("ix_mfloat_follow_up_owner_due", table_name="mfloat_follow_up_schedules")
    op.drop_index("ix_mfloat_follow_up_agent_due", table_name="mfloat_follow_up_schedules")
    op.drop_table("mfloat_follow_up_schedules")
    op.drop_column("mfloat_interactions", "callback_time")
    op.drop_column("mfloat_interactions", "callback_date")
    op.drop_column("mfloat_interactions", "promised_amount")
    op.drop_column("mfloat_interactions", "promised_time")
    op.drop_column("mfloat_interactions", "promised_date")
