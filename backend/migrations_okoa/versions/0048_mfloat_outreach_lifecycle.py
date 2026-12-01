"""Add M-Float outreach lifecycle, queue assignments, and integration events."""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import mysql


revision = "0048_mfloat_outreach_lifecycle"
down_revision = "0047_mfloat_crm"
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
    op.add_column(
        "mfloat_agents",
        sa.Column(
            "pipeline_stage",
            mysql.ENUM(
                "Uncontacted", "In Engagement", "Interested", "Active", "Inactive",
                name="mfloat_pipeline_stage",
            ),
            nullable=False,
            server_default="Uncontacted",
        ),
    )
    op.add_column(
        "mfloat_agents",
        sa.Column(
            "contact_policy",
            mysql.ENUM("Allowed", "Do Not Contact", name="mfloat_contact_policy"),
            nullable=False,
            server_default="Allowed",
        ),
    )
    op.add_column("mfloat_agents", sa.Column("contact_policy_reason", sa.String(500)))
    op.add_column(
        "mfloat_agents",
        sa.Column("contact_policy_updated_by_id", sa.Integer(), nullable=True),
    )
    op.add_column(
        "mfloat_agents",
        sa.Column("contact_policy_updated_at", sa.DateTime(), nullable=True),
    )
    op.add_column("mfloat_agents", sa.Column("core_subject_ref", sa.String(160)))
    op.create_foreign_key(
        "fk_mfloat_agent_contact_policy_actor",
        "mfloat_agents",
        "users",
        ["contact_policy_updated_by_id"],
        ["id"],
        ondelete="SET NULL",
    )
    op.create_index(
        "ix_mfloat_agent_pipeline", "mfloat_agents", ["pipeline_stage", "contact_policy"]
    )
    op.execute("""
        UPDATE mfloat_agents
           SET pipeline_stage = CASE
               WHEN outreach_status IN ('Contacted', 'Visit Scheduled') THEN 'In Engagement'
               WHEN outreach_status IN ('Pledged to Buy', 'Active Buyer') THEN 'Interested'
               ELSE 'Uncontacted'
           END,
               contact_policy = CASE
                   WHEN outreach_status = 'Do Not Contact' THEN 'Do Not Contact'
                   ELSE 'Allowed'
               END
    """)
    op.execute(MASTER_VIEW_SQL)

    op.create_table(
        "mfloat_agent_assignments",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("agent_id", sa.Integer(), nullable=False),
        sa.Column("assigned_to_id", sa.Integer(), nullable=False),
        sa.Column("assigned_by_id", sa.Integer(), nullable=True),
        sa.Column("team_supervisor_id", sa.Integer(), nullable=True),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("assigned_at", sa.DateTime(), nullable=False, server_default=sa.text("CURRENT_TIMESTAMP")),
        sa.Column("ended_at", sa.DateTime(), nullable=True),
        sa.ForeignKeyConstraint(["agent_id"], ["mfloat_agents.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["assigned_to_id"], ["users.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["assigned_by_id"], ["users.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["team_supervisor_id"], ["users.id"], ondelete="SET NULL"),
        sa.UniqueConstraint("agent_id", "assigned_to_id", name="uq_mfloat_agent_assignee"),
    )
    op.create_index(
        "ix_mfloat_assignment_assignee_active",
        "mfloat_agent_assignments",
        ["assigned_to_id", "is_active"],
    )
    op.create_index(
        "ix_mfloat_assignment_supervisor_active",
        "mfloat_agent_assignments",
        ["team_supervisor_id", "is_active"],
    )

    op.create_table(
        "mfloat_inbound_events",
        sa.Column("event_id", sa.String(128), primary_key=True),
        sa.Column("event_type", sa.String(80), nullable=False),
        sa.Column("payload", sa.JSON(), nullable=False),
        sa.Column("received_at", sa.DateTime(), nullable=False, server_default=sa.text("CURRENT_TIMESTAMP")),
        sa.Column("processed_at", sa.DateTime(), nullable=False, server_default=sa.text("CURRENT_TIMESTAMP")),
    )
    op.create_table(
        "mfloat_outbox_events",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("event_id", sa.String(128), nullable=False),
        sa.Column("event_type", sa.String(80), nullable=False),
        sa.Column("payload", sa.JSON(), nullable=False),
        sa.Column("occurred_at", sa.DateTime(), nullable=False, server_default=sa.text("CURRENT_TIMESTAMP")),
        sa.Column("created_at", sa.DateTime(), nullable=False, server_default=sa.text("CURRENT_TIMESTAMP")),
        sa.Column("published_at", sa.DateTime(), nullable=True),
        sa.UniqueConstraint("event_id", name="uq_mfloat_outbox_event_id"),
    )
    op.create_index(
        "ix_mfloat_outbox_pending",
        "mfloat_outbox_events",
        ["published_at", "created_at"],
    )


def downgrade():
    op.drop_index("ix_mfloat_outbox_pending", table_name="mfloat_outbox_events")
    op.drop_table("mfloat_outbox_events")
    op.drop_table("mfloat_inbound_events")
    op.drop_index(
        "ix_mfloat_assignment_supervisor_active", table_name="mfloat_agent_assignments"
    )
    op.drop_index(
        "ix_mfloat_assignment_assignee_active", table_name="mfloat_agent_assignments"
    )
    op.drop_table("mfloat_agent_assignments")
    op.drop_index("ix_mfloat_agent_pipeline", table_name="mfloat_agents")
    op.drop_constraint("fk_mfloat_agent_contact_policy_actor", "mfloat_agents", type_="foreignkey")
    for column in (
        "core_subject_ref",
        "contact_policy_updated_at",
        "contact_policy_updated_by_id",
        "contact_policy_reason",
        "contact_policy",
        "pipeline_stage",
    ):
        op.drop_column("mfloat_agents", column)