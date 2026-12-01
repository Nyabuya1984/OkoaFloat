"""Add SMS handover and pinned two-stage leave approvals."""

from alembic import op
import sqlalchemy as sa


revision = "0054_leave_sms_approval_chain"
down_revision = "0053_telesales_agent_approval"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column(
        "leave_requests",
        sa.Column(
            "handover_status",
            sa.String(length=24),
            nullable=False,
            server_default="not_required",
        ),
    )
    op.add_column(
        "leave_requests",
        sa.Column(
            "approval_stage",
            sa.String(length=32),
            nullable=False,
            server_default="legacy",
        ),
    )
    op.add_column(
        "leave_requests",
        sa.Column("department_manager_id", sa.Integer(), nullable=True),
    )
    op.add_column(
        "leave_requests",
        sa.Column("general_manager_id", sa.Integer(), nullable=True),
    )
    op.add_column(
        "leave_requests",
        sa.Column("handover_sms_sent_at", sa.DateTime(), nullable=True),
    )
    op.add_column(
        "leave_requests",
        sa.Column("department_manager_sms_sent_at", sa.DateTime(), nullable=True),
    )
    op.add_column(
        "leave_requests",
        sa.Column("general_manager_sms_sent_at", sa.DateTime(), nullable=True),
    )
    op.add_column(
        "leave_requests",
        sa.Column("final_sms_sent_at", sa.DateTime(), nullable=True),
    )
    op.create_foreign_key(
        "fk_leave_requests_department_manager_id_users",
        "leave_requests",
        "users",
        ["department_manager_id"],
        ["id"],
    )
    op.create_foreign_key(
        "fk_leave_requests_general_manager_id_users",
        "leave_requests",
        "users",
        ["general_manager_id"],
        ["id"],
    )
    op.create_index(
        "ix_leave_requests_approval_stage",
        "leave_requests",
        ["approval_stage"],
    )
    op.execute(
        """
        UPDATE leave_requests
        SET handover_status = CASE
                WHEN handover_user_id IS NULL THEN 'not_required'
                WHEN handover_agreed_at IS NOT NULL THEN 'accepted'
                ELSE 'pending'
            END,
            approval_stage = CASE
                WHEN workflow_state = 'handover_pending'
                    THEN 'handover'
                WHEN workflow_state = 'department_manager_pending'
                    THEN 'department_manager'
                WHEN workflow_state = 'team_leader_pending'
                    THEN 'team_leader'
                WHEN workflow_state = 'general_manager_pending'
                    THEN 'general_manager'
                WHEN workflow_state IN ('approved', 'completed', 'rejected', 'deferred')
                    THEN 'complete'
                ELSE 'legacy'
            END
        """
    )


def downgrade():
    op.drop_index("ix_leave_requests_approval_stage", table_name="leave_requests")
    op.drop_constraint(
        "fk_leave_requests_general_manager_id_users",
        "leave_requests",
        type_="foreignkey",
    )
    op.drop_constraint(
        "fk_leave_requests_department_manager_id_users",
        "leave_requests",
        type_="foreignkey",
    )
    op.drop_column("leave_requests", "final_sms_sent_at")
    op.drop_column("leave_requests", "general_manager_sms_sent_at")
    op.drop_column("leave_requests", "department_manager_sms_sent_at")
    op.drop_column("leave_requests", "handover_sms_sent_at")
    op.drop_column("leave_requests", "general_manager_id")
    op.drop_column("leave_requests", "department_manager_id")
    op.drop_column("leave_requests", "approval_stage")
    op.drop_column("leave_requests", "handover_status")
