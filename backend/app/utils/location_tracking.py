"""Schedule and manager-override evaluation for field-agent GPS collection."""
from datetime import date, datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from sqlalchemy import or_

from app.models import (
    AgentLocationOverride,
    AgentLocationPolicy,
    DepartmentAssignmentHistory,
    User,
)
from app.utils.organization import get_active_assignment


WEEKDAY_NAMES = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")
WORKDAY_NAMES = WEEKDAY_NAMES[:5]
DEFAULT_TIMEZONE = "Africa/Nairobi"
DEFAULT_START_TIME = "08:00"
DEFAULT_END_TIME = "17:00"
SATURDAY_START_TIME = time(8, 0)
SATURDAY_END_TIME = time(17, 0)


def default_policy_dict():
    return {
        "enabled": True,
        "timezone": DEFAULT_TIMEZONE,
        "days": list(WORKDAY_NAMES),
        "start_time": DEFAULT_START_TIME,
        "end_time": DEFAULT_END_TIME,
        "updated_at": None,
    }


def location_tracking_policy():
    return AgentLocationPolicy.query.filter_by(id=1).one_or_none()


def policy_data(policy=None):
    if policy is None:
        return default_policy_dict()
    data = policy.to_dict()
    data.update({
        "timezone": DEFAULT_TIMEZONE,
        "days": list(WORKDAY_NAMES),
        "start_time": DEFAULT_START_TIME,
        "end_time": DEFAULT_END_TIME,
    })
    return data


def _policy_enabled(policy):
    return bool(policy.is_enabled) if policy is not None else True


def _policy_timezone(policy):
    return DEFAULT_TIMEZONE


def saturday_tracking_window(policy=None, now=None):
    if not _policy_enabled(policy):
        return False
    try:
        zone = ZoneInfo(_policy_timezone(policy))
    except ZoneInfoNotFoundError:
        return False
    local_now = _utc_datetime(now).astimezone(zone)
    current_time = local_now.timetz().replace(tzinfo=None)
    return (
        local_now.weekday() == 5
        and SATURDAY_START_TIME <= current_time < SATURDAY_END_TIME
    )


def saturday_tracking_end(policy=None, now=None):
    zone = ZoneInfo(_policy_timezone(policy))
    local_now = _utc_datetime(now).astimezone(zone)
    return datetime.combine(
        local_now.date(),
        SATURDAY_END_TIME,
        tzinfo=zone,
    ).astimezone(timezone.utc).replace(tzinfo=None)


def _utc_datetime(value):
    if value is None:
        return datetime.now(timezone.utc)
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


def schedule_is_active(policy, now=None):
    if not _policy_enabled(policy):
        return False
    zone = ZoneInfo(DEFAULT_TIMEZONE)
    start = time.fromisoformat(DEFAULT_START_TIME)
    end = time.fromisoformat(DEFAULT_END_TIME)
    days = set(WORKDAY_NAMES)
    local_now = _utc_datetime(now).astimezone(zone)
    if local_now.weekday() == 5:
        return False
    today = WEEKDAY_NAMES[local_now.weekday()]
    current_time = local_now.timetz().replace(tzinfo=None)
    return today in days and start <= current_time < end


def next_schedule_boundary(policy, now=None):
    if not _policy_enabled(policy):
        return None
    zone = ZoneInfo(DEFAULT_TIMEZONE)
    start = time.fromisoformat(DEFAULT_START_TIME)
    end = time.fromisoformat(DEFAULT_END_TIME)
    days = set(WORKDAY_NAMES)

    now_utc = _utc_datetime(now)
    local_today = now_utc.astimezone(zone).date()
    selected_days = days
    candidates = set()
    for offset in range(-1, 9):
        day = local_today + timedelta(days=offset)
        if WEEKDAY_NAMES[day.weekday()] not in selected_days:
            continue
        start_local = datetime.combine(day, start, tzinfo=zone)
        end_local = datetime.combine(day, end, tzinfo=zone)
        candidates.add(start_local.astimezone(timezone.utc))
        candidates.add(end_local.astimezone(timezone.utc))

    for boundary in sorted(candidate for candidate in candidates if candidate > now_utc):
        before = boundary - timedelta(seconds=1)
        after = boundary + timedelta(seconds=1)
        if schedule_is_active(policy, before) != schedule_is_active(policy, after):
            return boundary.replace(tzinfo=None)
    return None


def manager_location_scope(actor):
    assignment = get_active_assignment(actor.id) if actor else None
    if not assignment:
        return None
    if assignment.organizational_role == "general_manager":
        return {"type": "organization", "id": 0, "label": "Organization"}
    if assignment.organizational_role == "department_manager":
        if assignment.department_id is None:
            return None
        return {
            "type": "department",
            "id": assignment.department_id,
            "label": assignment.department_name,
        }
    if assignment.organizational_role == "team_leader":
        return {
            "type": "team",
            "id": actor.id,
            "department_id": assignment.department_id,
            "label": f"Team led by {actor.full_name}",
        }
    return None


def location_scope_for_agent(
    agent,
    assignment=None,
    manager=None,
    manager_assignment=None,
):
    assignment = assignment or (get_active_assignment(agent.id) if agent else None)
    if not assignment:
        return []
    scopes = []
    if manager is None and agent.manager_id:
        manager = User.query.filter_by(id=agent.manager_id).one_or_none()
    if manager_assignment is None and manager:
        manager_assignment = get_active_assignment(manager.id)
    if (
        manager
        and manager_assignment
        and manager_assignment.organizational_role == "team_leader"
        and manager_assignment.department_id == assignment.department_id
    ):
        scopes.append(("team", manager.id, 3))
    if assignment.department_id is not None:
        scopes.append(("department", assignment.department_id, 2))
    scopes.append(("organization", 0, 1))
    return scopes


def _scope_override(scopes, now, overrides_by_scope=None):
    if not scopes:
        return None
    ranks = {(scope_type, scope_id): rank for scope_type, scope_id, rank in scopes}
    if overrides_by_scope is None:
        keys = list(ranks)
        if not keys:
            return None
        predicate = or_(*[
            (AgentLocationOverride.scope_type == scope_type)
            & (AgentLocationOverride.scope_id == scope_id)
            for scope_type, scope_id in keys
        ])
        overrides_by_scope = {
            (override.scope_type, override.scope_id): override
            for override in AgentLocationOverride.query.filter(
                AgentLocationOverride.expires_at > now,
                predicate,
            ).all()
        }
    matching = [
        override
        for key in ranks
        if (override := overrides_by_scope.get(key)) is not None
    ]
    return max(matching, key=lambda override: ranks[(override.scope_type, override.scope_id)]) if matching else None


def _tracking_state(policy, now_utc, override):
    scheduled_enabled = schedule_is_active(policy, now_utc)
    saturday_available = saturday_tracking_window(policy, now_utc)
    override_active = bool(override and (scheduled_enabled or saturday_available))
    saturday_override_active = bool(override and saturday_available)
    enabled = bool(override.is_enabled) if override_active else scheduled_enabled
    next_boundary = (
        override.expires_at if saturday_override_active
        else next_schedule_boundary(policy, now_utc)
    )
    return {
        "enabled": enabled,
        "scheduled_enabled": scheduled_enabled,
        "schedule_configured": _policy_enabled(policy),
        "override_active": override_active,
        "saturday_available": saturday_available,
        "saturday_override_active": saturday_override_active,
        "override_expires_at": override.expires_at.isoformat()
        if override_active and override and override.expires_at else None,
        "next_transition_at": next_boundary.isoformat() if next_boundary else None,
    }


def tracking_state_for_agent(agent, policy=None, now=None):
    policy = policy if policy is not None else location_tracking_policy()
    now_utc = _utc_datetime(now)
    now_naive = now_utc.replace(tzinfo=None)
    override = _scope_override(location_scope_for_agent(agent), now_naive)
    return _tracking_state(policy, now_utc, override)


def tracking_states_for_agents(agents, policy=None, now=None):
    policy = policy if policy is not None else location_tracking_policy()
    now_utc = _utc_datetime(now)
    now_naive = now_utc.replace(tzinfo=None)
    user_ids = {agent.id for agent in agents}
    manager_ids = {agent.manager_id for agent in agents if agent.manager_id}
    manager_users = {
        user.id: user
        for user in User.query.filter(User.id.in_(manager_ids)).all()
    } if manager_ids else {}
    assignment_user_ids = user_ids | manager_ids
    assignments = {}
    if assignment_user_ids:
        assignment_rows = (
            DepartmentAssignmentHistory.query
            .filter(
                DepartmentAssignmentHistory.user_id.in_(assignment_user_ids),
                DepartmentAssignmentHistory.ended_at.is_(None),
            )
            .order_by(
                DepartmentAssignmentHistory.started_at.desc(),
                DepartmentAssignmentHistory.id.desc(),
            )
            .all()
        )
        for assignment in assignment_rows:
            assignments.setdefault(assignment.user_id, assignment)
    scopes_by_agent = {
        agent.id: location_scope_for_agent(
            agent,
            assignment=assignments.get(agent.id),
            manager=manager_users.get(agent.manager_id),
            manager_assignment=assignments.get(agent.manager_id),
        )
        for agent in agents
    }
    keys = {
        (scope_type, scope_id)
        for scopes in scopes_by_agent.values()
        for scope_type, scope_id, _rank in scopes
    }
    overrides_by_scope = {}
    if keys:
        predicate = or_(*[
            (AgentLocationOverride.scope_type == scope_type)
            & (AgentLocationOverride.scope_id == scope_id)
            for scope_type, scope_id in keys
        ])
        overrides_by_scope = {
            (override.scope_type, override.scope_id): override
            for override in AgentLocationOverride.query.filter(
                AgentLocationOverride.expires_at > now_naive,
                predicate,
            ).all()
        }
    return {
        agent.id: _tracking_state(
            policy,
            now_utc,
            _scope_override(
                scopes_by_agent[agent.id],
                now_naive,
                overrides_by_scope,
            ),
        )
        for agent in agents
    }


def tracking_state_for_scope(scope, policy=None, now=None):
    policy = policy if policy is not None else location_tracking_policy()
    now_utc = _utc_datetime(now)
    now_naive = now_utc.replace(tzinfo=None)
    if scope["type"] == "team":
        scopes = [
            ("team", scope["id"], 3),
            ("department", scope["department_id"], 2),
            ("organization", 0, 1),
        ]
    elif scope["type"] == "department":
        scopes = [
            ("department", scope["id"], 2),
            ("organization", 0, 1),
        ]
    else:
        scopes = [("organization", 0, 1)]
    override = _scope_override(scopes, now_naive)
    state = _tracking_state(policy, now_utc, override)
    return {
        "scope": scope,
        **state,
        "timezone": _policy_timezone(policy),
    }
