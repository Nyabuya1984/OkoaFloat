"""Store the configured territory for each agent location sample."""

from alembic import op
import sqlalchemy as sa


revision = "0064_agent_location_territory"
down_revision = "0063_leave_request_archive"
branch_labels = None
depends_on = None


def upgrade():
    with op.batch_alter_table("agent_locations") as batch_op:
        batch_op.add_column(sa.Column("territory_id", sa.Integer(), nullable=True))
        batch_op.create_foreign_key(
            "fk_agent_locations_territory",
            "sales_tracking_territories",
            ["territory_id"],
            ["id"],
            ondelete="SET NULL",
        )


def downgrade():
    with op.batch_alter_table("agent_locations") as batch_op:
        batch_op.drop_constraint("fk_agent_locations_territory", type_="foreignkey")
        batch_op.drop_column("territory_id")
