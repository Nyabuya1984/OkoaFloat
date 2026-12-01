import pytest

from app.models import User
from app.utils.rbac import ROLE_TIERS, SUPERUSER_TIER, user_tier


def make_user(role, is_superuser=False):
    return User(
        role=role,
        is_superuser=is_superuser,
        is_active=True,
        is_archived=False,
        is_deleted=False,
    )


@pytest.mark.parametrize(
    ("role", "is_superuser", "expected"),
    [
        ("employee", False, 1),
        ("manager", False, 2),
        ("SYSTEM_ADMIN", False, SUPERUSER_TIER),
        ("super_admin", False, SUPERUSER_TIER),
    ],
)
def test_user_tier_matches_frozen_roles(role, is_superuser, expected):
    assert user_tier(make_user(role, is_superuser)) == expected


def test_unknown_role_falls_back_to_employee_tier():
    assert user_tier(make_user("invalid")) == ROLE_TIERS["EMPLOYEE"]
    assert ROLE_TIERS == {"EMPLOYEE": 1, "MANAGER": 2, "SYSTEM_ADMIN": 4}


def test_legacy_superuser_flag_retains_system_administrator_privileges():
    user = make_user("manager", is_superuser=True)
    assert user_tier(user) == SUPERUSER_TIER
