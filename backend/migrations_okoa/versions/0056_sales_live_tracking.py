"""Add isolated sales field telemetry, territories, and registration events."""

from alembic import op
import sqlalchemy as sa


revision = "0056_sales_live_tracking"
down_revision = "0055_debt_collection_lifecycle"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "sales_tracking_territories",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("name", sa.String(120), nullable=False),
        sa.Column("description", sa.String(500), nullable=True),
        sa.Column("department_id", sa.Integer(), nullable=False),
        sa.Column("team_leader_id", sa.Integer(), nullable=True),
        sa.Column("boundary", sa.JSON(), nullable=False),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("created_by_id", sa.Integer(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(
            ["department_id"], ["departments.id"], ondelete="CASCADE",
            name="fk_tracking_territory_department",
        ),
        sa.ForeignKeyConstraint(
            ["team_leader_id"], ["users.id"], ondelete="SET NULL",
            name="fk_tracking_territory_team_leader",
        ),
        sa.ForeignKeyConstraint(
            ["created_by_id"], ["users.id"], ondelete="SET NULL",
            name="fk_tracking_territory_created_by",
        ),
    )
    op.create_index(
        "ix_tracking_territory_department_active",
        "sales_tracking_territories",
        ["department_id", "is_active"],
    )
    op.create_index(
        "ix_tracking_territory_leader_active",
        "sales_tracking_territories",
        ["team_leader_id", "is_active"],
    )

    op.create_table(
        "sales_tracking_pings",
        sa.Column("id", sa.BigInteger(), autoincrement=True, primary_key=True),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("department_id", sa.Integer(), nullable=True),
        sa.Column("territory_id", sa.Integer(), nullable=True),
        sa.Column("client_id", sa.Integer(), nullable=True),
        sa.Column("latitude", sa.Float(), nullable=False),
        sa.Column("longitude", sa.Float(), nullable=False),
        sa.Column("recorded_at", sa.DateTime(), nullable=False),
        sa.Column("speed", sa.Float(), nullable=True),
        sa.Column("battery", sa.Integer(), nullable=True),
        sa.Column("activity_status", sa.String(16), nullable=False),
        sa.Column("registration_event", sa.JSON(), nullable=True),
        sa.Column(
            "is_simulated",
            sa.Boolean(),
            nullable=False,
            server_default=sa.false(),
        ),
        sa.CheckConstraint(
            "activity_status IN ('MOVING', 'IDLE', 'CHECKED_IN', 'OFFLINE')",
            name="ck_tracking_ping_activity_status",
        ),
        sa.ForeignKeyConstraint(
            ["user_id"], ["users.id"], ondelete="CASCADE",
            name="fk_tracking_ping_user",
        ),
        sa.ForeignKeyConstraint(
            ["department_id"], ["departments.id"], ondelete="SET NULL",
            name="fk_tracking_ping_department",
        ),
        sa.ForeignKeyConstraint(
            ["territory_id"], ["sales_tracking_territories.id"], ondelete="SET NULL",
            name="fk_tracking_ping_territory",
        ),
        sa.ForeignKeyConstraint(
            ["client_id"], ["clients.id"], ondelete="SET NULL",
            name="fk_tracking_ping_client",
        ),
    )
    op.create_index(
        "ix_tracking_ping_user_recorded",
        "sales_tracking_pings",
        ["user_id", "recorded_at"],
    )
    op.create_index(
        "ix_tracking_ping_recorded_coords",
        "sales_tracking_pings",
        ["recorded_at", "latitude", "longitude"],
    )
    op.create_index(
        "ix_tracking_ping_territory_recorded",
        "sales_tracking_pings",
        ["territory_id", "recorded_at"],
    )

    op.create_table(
        "sales_tracking_events",
        sa.Column("id", sa.BigInteger(), autoincrement=True, primary_key=True),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("department_id", sa.Integer(), nullable=True),
        sa.Column("territory_id", sa.Integer(), nullable=True),
        sa.Column("client_id", sa.Integer(), nullable=True),
        sa.Column("event_type", sa.String(32), nullable=False),
        sa.Column("latitude", sa.Float(), nullable=False),
        sa.Column("longitude", sa.Float(), nullable=False),
        sa.Column("recorded_at", sa.DateTime(), nullable=False),
        sa.Column("details", sa.JSON(), nullable=False),
        sa.ForeignKeyConstraint(
            ["user_id"], ["users.id"], ondelete="CASCADE",
            name="fk_tracking_event_user",
        ),
        sa.ForeignKeyConstraint(
            ["department_id"], ["departments.id"], ondelete="SET NULL",
            name="fk_tracking_event_department",
        ),
        sa.ForeignKeyConstraint(
            ["territory_id"], ["sales_tracking_territories.id"], ondelete="SET NULL",
            name="fk_tracking_event_territory",
        ),
        sa.ForeignKeyConstraint(
            ["client_id"], ["clients.id"], ondelete="SET NULL",
            name="fk_tracking_event_client",
        ),
    )
    op.create_index(
        "ix_tracking_event_user_recorded",
        "sales_tracking_events",
        ["user_id", "recorded_at"],
    )
    op.create_index(
        "ix_tracking_event_department_recorded",
        "sales_tracking_events",
        ["department_id", "recorded_at"],
    )


def downgrade():
    op.drop_index("ix_tracking_event_department_recorded", table_name="sales_tracking_events")
    op.drop_index("ix_tracking_event_user_recorded", table_name="sales_tracking_events")
    op.drop_table("sales_tracking_events")
    op.drop_index("ix_tracking_ping_territory_recorded", table_name="sales_tracking_pings")
    op.drop_index("ix_tracking_ping_recorded_coords", table_name="sales_tracking_pings")
    op.drop_index("ix_tracking_ping_user_recorded", table_name="sales_tracking_pings")
    op.drop_table("sales_tracking_pings")
    op.drop_index(
        "ix_tracking_territory_leader_active",
        table_name="sales_tracking_territories",
    )
    op.drop_index(
        "ix_tracking_territory_department_active",
        table_name="sales_tracking_territories",
    )
    op.drop_table("sales_tracking_territories")
