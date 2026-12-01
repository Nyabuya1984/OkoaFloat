"""Add M-Float field prospect and M-Float-only care workflow fields."""

from alembic import op
import sqlalchemy as sa


revision = "0049_mfloat_field_and_care_workflows"
down_revision = "0048_mfloat_outreach_lifecycle"
branch_labels = None
depends_on = None


MASTER_VIEW_SQL = """
CREATE OR REPLACE VIEW vw_mfloat_agents_master AS
SELECT
    agent.id AS id,
    agent.agent_number AS agent_number,
    agent.store_number AS store_number,
    COALESCE(NULLIF(agent.business_name, ''), NULLIF(debtor.business_name, ''), NULLIF(sales_lead.company_name, ''), NULLIF(sales_lead.business_name, '')) AS business_name,
    COALESCE(NULLIF(agent.business_location, ''), NULLIF(debtor.location, ''), NULLIF(sales_lead.business_location, ''), NULLIF(sales_lead.location, ''), NULLIF(report.business_location, '')) AS business_location,
    COALESCE(NULLIF(agent.owner_name, ''), NULLIF(report.business_owner_name, '')) AS owner_name,
    COALESCE(NULLIF(agent.owner_phone, ''), NULLIF(debtor.owner_msisdn, ''), NULLIF(report.contact_phone, '')) AS owner_phone,
    NULLIF(agent.operator_name, '') AS operator_name,
    COALESCE(NULLIF(debtor.operator_msisdn, ''), NULLIF(agent.operator_phone, '')) AS operator_phone,
    agent.okoa_status AS okoa_status,
    agent.outreach_status AS outreach_status,
    agent.pipeline_stage AS pipeline_stage,
    agent.contact_policy AS contact_policy,
    (SELECT MAX(interaction.created_at)
       FROM mfloat_interactions AS interaction
      WHERE interaction.agent_id = agent.id) AS last_contacted_at,
    agent.updated_at AS updated_at
FROM mfloat_agents AS agent
LEFT JOIN debt_collection_debtors AS debtor
  ON LOWER(TRIM(debtor.agent_no)) = agent.agent_number_key
 AND LOWER(TRIM(debtor.store_number)) = agent.store_number_key
 AND debtor.is_deleted = 0
LEFT JOIN sales_leads AS sales_lead
  ON sales_lead.id = (
      SELECT candidate.id
        FROM sales_leads AS candidate
       WHERE LOWER(TRIM(candidate.mpesa_agent_number)) = agent.agent_number_key
         AND LOWER(TRIM(candidate.mpesa_store_number)) = agent.store_number_key
         AND candidate.is_archived = 0
       ORDER BY candidate.updated_at DESC, candidate.id DESC
       LIMIT 1
  )
LEFT JOIN sales_daily_reports AS report
  ON report.id = (
      SELECT candidate.id
        FROM sales_daily_reports AS candidate
       WHERE LOWER(TRIM(candidate.agent_number)) = agent.agent_number_key
         AND LOWER(TRIM(candidate.store_number)) = agent.store_number_key
       ORDER BY candidate.date_visited DESC, candidate.id DESC
       LIMIT 1
  )
"""


def upgrade():
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    agent_columns = {column["name"] for column in inspector.get_columns("mfloat_agents")}
    interaction_columns = {column["name"] for column in inspector.get_columns("mfloat_interactions")}

    for name, column in (
        ("business_name", sa.Column("business_name", sa.String(160), nullable=True)),
        ("business_location", sa.Column("business_location", sa.String(255), nullable=True)),
        ("owner_name", sa.Column("owner_name", sa.String(160), nullable=True)),
        ("owner_phone", sa.Column("owner_phone", sa.String(40), nullable=True)),
        ("customer_type", sa.Column("customer_type", sa.String(40), nullable=True)),
    ):
        if name not in agent_columns:
            op.add_column("mfloat_agents", column)

    for name, column in (
        ("outreach_response", sa.Column("outreach_response", sa.String(40), nullable=True)),
        ("customer_care_category", sa.Column("customer_care_category", sa.String(40), nullable=True)),
    ):
        if name not in interaction_columns:
            op.add_column("mfloat_interactions", column)

    op.execute("ALTER TABLE mfloat_field_visits MODIFY pledge_status ENUM('none','pledged','pledged_later','declined','self_reported_converted') NOT NULL DEFAULT 'none'")
    op.execute("DROP VIEW IF EXISTS vw_mfloat_agents_master")
    op.execute(MASTER_VIEW_SQL)


def downgrade():
    op.execute("DROP VIEW IF EXISTS vw_mfloat_agents_master")
    op.execute("ALTER TABLE mfloat_field_visits MODIFY pledge_status ENUM('none','pledged','declined','self_reported_converted') NOT NULL DEFAULT 'none'")
    op.drop_column("mfloat_interactions", "customer_care_category")
    op.drop_column("mfloat_interactions", "outreach_response")
    op.drop_column("mfloat_agents", "customer_type")
    op.drop_column("mfloat_agents", "owner_phone")
    op.drop_column("mfloat_agents", "owner_name")
    op.drop_column("mfloat_agents", "business_location")
    op.drop_column("mfloat_agents", "business_name")
