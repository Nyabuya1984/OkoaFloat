"""Unify administrator roles and department staff categories."""

from alembic import op
import sqlalchemy as sa


revision = "0052_unified_user_categories"
down_revision = "0051_mfloat_sales_only_view"
branch_labels = None
depends_on = None


ROLE_CASE = """
CASE
    WHEN LOWER(department_name) LIKE '%sales%'
      OR LOWER(department_name) LIKE '%marketing%' THEN 'sales'
    WHEN LOWER(department_name) LIKE '%debt%'
      OR LOWER(department_name) LIKE '%collection%' THEN 'debt_collection'
    WHEN LOWER(department_name) LIKE '%care%' THEN 'customer_care'
    ELSE 'office_staff'
END
"""


def upgrade():
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    if "uq_active_team_leader_per_department" in {
        constraint.get("name")
        for constraint in inspector.get_unique_constraints(
            "department_assignment_history"
        )
    }:
        op.drop_constraint(
            "uq_active_team_leader_per_department",
            "department_assignment_history",
            type_="unique",
        )

    op.execute(
        """
        UPDATE users
        SET role = 'SYSTEM_ADMIN'
        WHERE is_superuser = TRUE
           OR UPPER(REPLACE(REPLACE(role, '-', '_'), ' ', '_')) IN (
            'SYSTEM_ADMIN', 'SYSTEMADMIN', 'SYSTEM_ADMINISTRATOR',
            'SUPER_ADMIN', 'SUPERADMIN', 'SUPERUSER',
            'HR_ADMIN', 'HRADMIN', 'HR_ADMINISTRATOR', 'ADMIN'
        )
        """
    )

    op.execute(
        """
        INSERT INTO roles (name, level)
        SELECT categories.name, 4
        FROM (
            SELECT 'sales' AS name
            UNION ALL SELECT 'debt_collection'
            UNION ALL SELECT 'customer_care'
            UNION ALL SELECT 'office_staff'
        ) AS categories
        LEFT JOIN roles existing ON existing.name = categories.name
        WHERE existing.id IS NULL
        """
    )

    op.execute(
        f"""
        UPDATE department_assignment_history
        SET role_name = {ROLE_CASE}
        WHERE organizational_role = 'field_agent'
          AND department_id IS NOT NULL
          AND (
              role_name IS NULL
              OR role_name NOT IN (
                  'sales', 'debt_collection', 'customer_care', 'office_staff'
              )
          )
        """
    )
    op.execute(
        """
        UPDATE department_assignment_history
        SET role_id = (
            SELECT id
            FROM roles
            WHERE roles.name = department_assignment_history.role_name
        )
        WHERE organizational_role = 'field_agent'
          AND role_name IN (
              'sales', 'debt_collection', 'customer_care', 'office_staff'
          )
        """
    )
    op.execute(
        """
        UPDATE user_roles
        SET role_id = (
            SELECT assignment.role_id
            FROM department_assignment_history assignment
            WHERE assignment.user_id = user_roles.user_id
              AND assignment.ended_at IS NULL
              AND assignment.organizational_role = 'field_agent'
              AND assignment.role_id IS NOT NULL
            ORDER BY assignment.started_at DESC, assignment.id DESC
            LIMIT 1
        )
        WHERE EXISTS (
            SELECT 1
            FROM department_assignment_history assignment
            WHERE assignment.user_id = user_roles.user_id
              AND assignment.ended_at IS NULL
              AND assignment.organizational_role = 'field_agent'
              AND assignment.role_id IS NOT NULL
        )
        """
    )
    op.execute(
        """
        INSERT INTO user_roles (user_id, role_id)
        SELECT assignment.user_id, assignment.role_id
        FROM department_assignment_history assignment
        LEFT JOIN user_roles existing ON existing.user_id = assignment.user_id
        WHERE assignment.ended_at IS NULL
          AND assignment.organizational_role = 'field_agent'
          AND assignment.role_id IS NOT NULL
          AND existing.id IS NULL
        """
    )


def downgrade():
    bind = op.get_bind()
    duplicate_team_leader = bind.execute(
        sa.text(
            """
            SELECT 1
            FROM department_assignment_history
            WHERE ended_at IS NULL AND organizational_role = 'team_leader'
            GROUP BY department_id
            HAVING COUNT(*) > 1
            LIMIT 1
            """
        )
    ).first()
    if duplicate_team_leader:
        raise RuntimeError(
            "Cannot restore the single-Team-Leader constraint while departments "
            "have multiple active Team Leaders."
        )
    op.create_unique_constraint(
        "uq_active_team_leader_per_department",
        "department_assignment_history",
        ["active_team_leader_key"],
    )
