from datetime import datetime, timezone
from types import SimpleNamespace

from app.utils.location_tracking import (
    _tracking_state,
    default_policy_dict,
    next_schedule_boundary,
    policy_data,
    saturday_tracking_end,
    saturday_tracking_window,
    schedule_is_active,
)


def _policy(**overrides):
    values = {
        "is_enabled": True,
        "timezone": "Africa/Nairobi",
        "days": ["mon", "tue", "wed", "thu", "fri"],
        "start_time": "08:00",
        "end_time": "17:00",
    }
    values.update(overrides)
    return SimpleNamespace(**values)


def test_tracking_schedule_uses_local_weekdays_and_end_time():
    policy = _policy()

    monday_work_hours = datetime(2026, 10, 26, 6, 0, tzinfo=timezone.utc)
    monday_after_hours = datetime(2026, 10, 26, 15, 0, tzinfo=timezone.utc)
    saturday = datetime(2026, 10, 24, 6, 0, tzinfo=timezone.utc)

    assert schedule_is_active(policy, monday_work_hours) is True
    assert schedule_is_active(policy, monday_after_hours) is False
    assert schedule_is_active(policy, saturday) is False


def test_legacy_overnight_settings_do_not_extend_tracking_into_saturday():
    policy = _policy(days=["fri"], start_time="22:00", end_time="02:00")

    friday_night = datetime(2026, 10, 23, 19, 0, tzinfo=timezone.utc)
    saturday_early_morning = datetime(2026, 10, 23, 22, 0, tzinfo=timezone.utc)

    assert schedule_is_active(policy, friday_night) is False
    assert schedule_is_active(policy, saturday_early_morning) is False


def test_next_boundary_uses_fixed_hours_for_legacy_overnight_policy():
    policy = _policy(days=["fri"], start_time="22:00", end_time="02:00")
    friday_night = datetime(2026, 10, 23, 20, 0, tzinfo=timezone.utc)

    assert next_schedule_boundary(policy, friday_night) == datetime(2026, 10, 26, 5, 0)


def test_next_transition_is_returned_as_utc():
    policy = _policy()
    now = datetime(2026, 10, 26, 6, 0, tzinfo=timezone.utc)

    assert next_schedule_boundary(policy, now) == datetime(2026, 10, 26, 14, 0)


def test_disabled_schedule_never_tracks_or_has_a_next_boundary():
    policy = _policy(is_enabled=False)
    now = datetime(2026, 10, 26, 6, 0, tzinfo=timezone.utc)

    assert schedule_is_active(policy, now) is False
    assert next_schedule_boundary(policy, now) is None


def test_default_schedule_is_weekdays_from_eight_to_five():
    monday_work_hours = datetime(2026, 10, 26, 6, 0, tzinfo=timezone.utc)
    saturday_work_hours = datetime(2026, 10, 24, 6, 0, tzinfo=timezone.utc)

    assert default_policy_dict()["days"] == ["mon", "tue", "wed", "thu", "fri"]
    assert default_policy_dict()["start_time"] == "08:00"
    assert default_policy_dict()["end_time"] == "17:00"
    assert schedule_is_active(None, monday_work_hours) is True
    assert schedule_is_active(None, saturday_work_hours) is False


def test_legacy_policy_values_cannot_expand_the_fixed_schedule():
    legacy_policy = _policy(
        timezone="UTC",
        days=["sat"],
        start_time="09:00",
        end_time="18:00",
    )
    legacy_policy.to_dict = lambda: {
        "enabled": True,
        "timezone": "UTC",
        "days": ["sat"],
        "start_time": "09:00",
        "end_time": "18:00",
        "updated_at": None,
    }
    monday_work_hours = datetime(2026, 10, 26, 6, 0, tzinfo=timezone.utc)
    monday_after_hours = datetime(2026, 10, 26, 15, 0, tzinfo=timezone.utc)
    saturday_work_hours = datetime(2026, 10, 24, 6, 0, tzinfo=timezone.utc)

    assert schedule_is_active(legacy_policy, monday_work_hours) is True
    assert schedule_is_active(legacy_policy, monday_after_hours) is False
    assert schedule_is_active(legacy_policy, saturday_work_hours) is False
    assert saturday_tracking_window(legacy_policy, saturday_work_hours) is True
    displayed_policy = policy_data(legacy_policy)
    assert displayed_policy["timezone"] == "Africa/Nairobi"
    assert displayed_policy["days"] == ["mon", "tue", "wed", "thu", "fri"]
    assert displayed_policy["start_time"] == "08:00"
    assert displayed_policy["end_time"] == "17:00"


def test_saturday_manager_override_is_limited_to_eight_to_five():
    policy = _policy()
    saturday_start = datetime(2026, 10, 24, 5, 0, tzinfo=timezone.utc)
    saturday_end = datetime(2026, 10, 24, 14, 0, tzinfo=timezone.utc)
    override = SimpleNamespace(
        is_enabled=True,
        expires_at=datetime(2026, 10, 24, 14, 0),
    )

    assert saturday_tracking_window(policy, saturday_start) is True
    assert saturday_tracking_window(policy, saturday_end) is False
    assert saturday_tracking_end(policy, saturday_start) == datetime(2026, 10, 24, 14, 0)
    state = _tracking_state(policy, saturday_start, override)
    assert state["enabled"] is True
    assert state["saturday_override_active"] is True

    override.is_enabled = False
    assert _tracking_state(policy, saturday_start, override)["enabled"] is False
