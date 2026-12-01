"""Persist each field agent's browser location permission state."""

from alembic import op
import sqlalchemy as sa


revision = "0065_agent_location_permission"
down_revision = "0064_agent_location_territory"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "agent_location_permissions",
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("permission_status", sa.String(length=16), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(
            ["user_id"], ["users.id"], ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("user_id"),
    )


def downgrade():
    op.drop_table("agent_location_permissions")
