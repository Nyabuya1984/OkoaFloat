"""Add M-Float CRM metadata and outreach records."""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import mysql


revision = "0047_mfloat_crm"
down_revision = "0046_remove_chat_messages"
branch_labels = None
depends_on = None


MASTER_VIEW_SQL = """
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


def _create_agent_table():
    op.create_table(
        "mfloat_agents",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("agent_number", sa.String(length=80), nullable=False),
        sa.Column("store_number", sa.String(length=80), nullable=False),
        sa.Column("agent_number_key", sa.String(length=80), nullable=False),
        sa.Column("store_number_key", sa.String(length=80), nullable=False),
        sa.Column("operator_name", sa.String(length=160), nullable=True),
        sa.Column("operator_phone", sa.String(length=40), nullable=True),
        sa.Column(
            "okoa_status",
            mysql.ENUM("Registered", "Not registered", "Unknown", name="mfloat_okoa_status"),
            nullable=False,
            server_default="Unknown",
        ),
        sa.Column(
            "outreach_status",
            mysql.ENUM(
                "New Lead", "Contacted", "Visit Scheduled", "Pledged to Buy",
                "Active Buyer", "Do Not Contact", name="mfloat_outreach_status",
            ),
            nullable=False,
            server_default="New Lead",
        ),
        sa.Column("updated_by_id", sa.Integer(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False, server_default=sa.text("CURRENT_TIMESTAMP")),
        sa.Column("updated_at", sa.DateTime(), nullable=False, server_default=sa.text("CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP")),
        sa.ForeignKeyConstraint(["updated_by_id"], ["users.id"], ondelete="SET NULL"),
        sa.UniqueConstraint("agent_number_key", "store_number_key", name="uq_mfloat_agent_identity"),
    )
    op.create_index("ix_mfloat_agent_outreach", "mfloat_agents", ["outreach_status", "updated_at"])
    op.create_index("ix_mfloat_agent_okoa", "mfloat_agents", ["okoa_status"])


def upgrade():
    _create_agent_table()
    op.create_table(
        "mfloat_user_roles",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("role", mysql.ENUM("desk_agent", "field_agent", "supervisor", name="mfloat_role"), nullable=False),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("assigned_by_id", sa.Integer(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False, server_default=sa.text("CURRENT_TIMESTAMP")),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["assigned_by_id"], ["users.id"], ondelete="SET NULL"),
        sa.UniqueConstraint("user_id", "role", name="uq_mfloat_user_role"),
    )
    op.create_index("ix_mfloat_user_role_active", "mfloat_user_roles", ["role", "is_active"])

    op.create_table(
        "mfloat_interactions",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("agent_id", sa.Integer(), nullable=False),
        sa.Column("staff_user_id", sa.Integer(), nullable=False),
        sa.Column("interaction_type", mysql.ENUM("inbound", "outbound", "field_visit", name="mfloat_interaction_type"), nullable=False),
        sa.Column("channel", mysql.ENUM("Phone", "WhatsApp", "In-Person Visit", name="mfloat_interaction_channel"), nullable=False),
        sa.Column("inquiry", sa.Text(), nullable=True),
        sa.Column("objection", sa.Text(), nullable=True),
        sa.Column("resolution", sa.Text(), nullable=True),
        sa.Column("next_follow_up_at", sa.DateTime(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False, server_default=sa.text("CURRENT_TIMESTAMP")),
        sa.ForeignKeyConstraint(["agent_id"], ["mfloat_agents.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["staff_user_id"], ["users.id"]),
    )
    op.create_index("ix_mfloat_interaction_agent_created", "mfloat_interactions", ["agent_id", "created_at"])
    op.create_index("ix_mfloat_interaction_staff_created", "mfloat_interactions", ["staff_user_id", "created_at"])
    op.create_index("ix_mfloat_interaction_follow_up", "mfloat_interactions", ["next_follow_up_at"])

    op.create_table(
        "mfloat_field_visits",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("agent_id", sa.Integer(), nullable=False),
        sa.Column("interaction_id", sa.Integer(), nullable=False),
        sa.Column("field_agent_id", sa.Integer(), nullable=False),
        sa.Column("visited_at", sa.DateTime(), nullable=False, server_default=sa.text("CURRENT_TIMESTAMP")),
        sa.Column("location", sa.String(length=255), nullable=True),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.Column("pledge_status", mysql.ENUM("none", "pledged", "declined", "self_reported_converted", name="mfloat_pledge_status"), nullable=False, server_default="none"),
        sa.Column("estimated_amount", sa.Numeric(14, 2), nullable=True),
        sa.Column("target_outlet", sa.String(length=180), nullable=True),
        sa.Column("follow_up_status", mysql.ENUM("not_required", "pending", "scheduled", "completed", name="mfloat_visit_follow_up_status"), nullable=False, server_default="pending"),
        sa.Column("created_at", sa.DateTime(), nullable=False, server_default=sa.text("CURRENT_TIMESTAMP")),
        sa.ForeignKeyConstraint(["agent_id"], ["mfloat_agents.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["interaction_id"], ["mfloat_interactions.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["field_agent_id"], ["users.id"]),
        sa.UniqueConstraint("interaction_id", name="uq_mfloat_field_visit_interaction"),
    )
    op.create_index("ix_mfloat_field_visit_staff_date", "mfloat_field_visits", ["field_agent_id", "visited_at"])
    op.create_index("ix_mfloat_field_visit_pledge", "mfloat_field_visits", ["pledge_status", "visited_at"])

    # Register only complete, source-backed composite identities. The agent's business profile
    # remains in its source table; this registry stores M-Float-only status and operator overlays.
    op.execute("""
        INSERT IGNORE INTO mfloat_agents
            (agent_number, store_number, agent_number_key, store_number_key)
        SELECT MAX(source.agent_number), MAX(source.store_number),
               source.agent_number_key, source.store_number_key
          FROM (
              SELECT TRIM(agent_no) AS agent_number, TRIM(store_number) AS store_number,
                     LOWER(TRIM(agent_no)) AS agent_number_key,
                     LOWER(TRIM(store_number)) AS store_number_key
                FROM debt_collection_debtors
               WHERE agent_no IS NOT NULL AND TRIM(agent_no) <> ''
                 AND store_number IS NOT NULL AND TRIM(store_number) <> ''
              UNION ALL
              SELECT TRIM(mpesa_agent_number), TRIM(mpesa_store_number),
                     LOWER(TRIM(mpesa_agent_number)), LOWER(TRIM(mpesa_store_number))
                FROM sales_leads
               WHERE mpesa_agent_number IS NOT NULL AND TRIM(mpesa_agent_number) <> ''
                 AND mpesa_store_number IS NOT NULL AND TRIM(mpesa_store_number) <> ''
              UNION ALL
              SELECT TRIM(agent_number), TRIM(store_number),
                     LOWER(TRIM(agent_number)), LOWER(TRIM(store_number))
                FROM sales_daily_reports
               WHERE agent_number IS NOT NULL AND TRIM(agent_number) <> ''
                 AND store_number IS NOT NULL AND TRIM(store_number) <> ''
          ) AS source
         GROUP BY source.agent_number_key, source.store_number_key
    """)
    op.execute(MASTER_VIEW_SQL)


def downgrade():
    op.execute("DROP VIEW IF EXISTS vw_mfloat_agents_master")
    op.drop_index("ix_mfloat_field_visit_pledge", table_name="mfloat_field_visits")
    op.drop_index("ix_mfloat_field_visit_staff_date", table_name="mfloat_field_visits")
    op.drop_table("mfloat_field_visits")
    op.drop_index("ix_mfloat_interaction_follow_up", table_name="mfloat_interactions")
    op.drop_index("ix_mfloat_interaction_staff_created", table_name="mfloat_interactions")
    op.drop_index("ix_mfloat_interaction_agent_created", table_name="mfloat_interactions")
    op.drop_table("mfloat_interactions")
    op.drop_index("ix_mfloat_user_role_active", table_name="mfloat_user_roles")
    op.drop_table("mfloat_user_roles")
    op.drop_index("ix_mfloat_agent_okoa", table_name="mfloat_agents")
    op.drop_index("ix_mfloat_agent_outreach", table_name="mfloat_agents")
    op.drop_table("mfloat_agents")