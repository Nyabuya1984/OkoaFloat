"""Add soft-delete support for M-Float agent records."""

from alembic import op
import sqlalchemy as sa


revision = "0061_mfloat_agent_soft_delete"
down_revision = "0060_mfloat_crm_campaigns"
branch_labels = None
depends_on = None


def upgrade():
    with op.batch_alter_table("mfloat_agents") as batch_op:
        batch_op.add_column(
            sa.Column("is_deleted", sa.Boolean(), nullable=False, server_default=sa.false())
        )
        batch_op.create_index("ix_mfloat_agent_is_deleted", ["is_deleted"])

    op.execute("""
        CREATE OR REPLACE VIEW vw_mfloat_agents_master AS
        SELECT
            agent.id AS id,
            agent.agent_number AS agent_number,
            agent.store_number AS store_number,
            COALESCE(NULLIF(debtor.business_name, ''), NULLIF(sales_lead.company_name, ''), NULLIF(sales_lead.business_name, '')) AS business_name,
            COALESCE(NULLIF(debtor.location, ''), NULLIF(sales_lead.business_location, ''), NULLIF(sales_lead.location, ''), NULLIF(report.business_location, '')) AS business_location,
            NULLIF(report.business_owner_name, '') AS owner_name,
            COALESCE(NULLIF(debtor.owner_msisdn, ''), NULLIF(report.contact_phone, '')) AS owner_phone,
            NULLIF(agent.operator_name, '') AS operator_name,
            COALESCE(NULLIF(debtor.operator_msisdn, ''), NULLIF(agent.operator_phone, '')) AS operator_phone,
            agent.okoa_status AS okoa_status,
            agent.outreach_status AS outreach_status,
            agent.customer_status AS customer_status,
            agent.messaging_consent AS messaging_consent,
            agent.pipeline_stage AS pipeline_stage,
            agent.contact_policy AS contact_policy,
            agent.customer_type AS customer_type,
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
        WHERE agent.is_deleted = 0
    """)


def downgrade():
    op.execute("DROP VIEW IF EXISTS vw_mfloat_agents_master")
    with op.batch_alter_table("mfloat_agents") as batch_op:
        batch_op.drop_index("ix_mfloat_agent_is_deleted")
        batch_op.drop_column("is_deleted")
