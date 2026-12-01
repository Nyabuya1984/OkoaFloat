"""Make M-Float source-of-truth Sales & Marketing and field entries only."""

from alembic import op


revision = "0051_mfloat_sales_only_view"
down_revision = "0050_mfloat_call_history_followups"
branch_labels = None
depends_on = None


MASTER_VIEW_SQL = """
CREATE OR REPLACE VIEW vw_mfloat_agents_master AS
SELECT
    agent.id AS id,
    agent.agent_number AS agent_number,
    agent.store_number AS store_number,
    COALESCE(NULLIF(agent.business_name, ''), NULLIF(sales_lead.company_name, ''), NULLIF(sales_lead.business_name, ''), NULLIF(report.business_owner_name, '')) AS business_name,
    COALESCE(NULLIF(agent.business_location, ''), NULLIF(sales_lead.business_location, ''), NULLIF(sales_lead.location, ''), NULLIF(report.business_location, '')) AS business_location,
    COALESCE(NULLIF(agent.owner_name, ''), NULLIF(report.business_owner_name, '')) AS owner_name,
    COALESCE(NULLIF(agent.owner_phone, ''), NULLIF(report.contact_phone, ''), NULLIF(sales_lead.phone_number, '')) AS owner_phone,
    COALESCE(NULLIF(report.contact_phone, ''), NULLIF(sales_lead.phone_number, '')) AS client_phone,
    NULLIF(agent.operator_phone, '') AS operator_phone,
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
    op.execute("DROP VIEW IF EXISTS vw_mfloat_agents_master")
    op.execute(MASTER_VIEW_SQL)


def downgrade():
    op.execute("DROP VIEW IF EXISTS vw_mfloat_agents_master")
