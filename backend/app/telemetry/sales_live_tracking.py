import json
import math
from datetime import date, datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

from flask import Blueprint, current_app, jsonify, request
from flask_jwt_extended import get_jwt_identity, jwt_required
from sqlalchemy import and_, func, or_
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import joinedload

from app.extensions import db
from app.models import (
    AgentLocation,
    AgentLocationPermission,
    Client,
    Department,
    DepartmentAssignmentHistory,
    SalesTrackingEvent,
    SalesTrackingPing,
    SalesTrackingTerritory,
    User,
)
from app.utils.location_tracking import tracking_state_for_agent
from app.utils.organization import LOCATION_PING_INTERVAL_SECONDS, LOCATION_RETENTION_DAYS, get_active_assignment
from app.utils.rbac import is_system_admin


tracking_bp = Blueprint("sales_tracking", __name__, url_prefix="/api/tracking")
BUSINESS_TIMEZONE = ZoneInfo("Africa/Nairobi")
ACTIVITY_STATUSES = {"MOVING", "IDLE", "CHECKED_IN", "OFFLINE"}
PING_MAX_AGE = timedelta(days=30)
LIVE_WINDOW = timedelta(minutes=3)
MAX_SPEED_MPS = 100
MAX_EVENT_BYTES = 8192


class OkoaHostAdapter:
    """Maps the tracking module to Okoa's existing people and registration schema."""

    @staticmethod
    def sales_reps_query():
        return (
            db.session.query(User, DepartmentAssignmentHistory)
            .options(joinedload(User.manager))
            .join(
                DepartmentAssignmentHistory,
                and_(
                    DepartmentAssignmentHistory.user_id == User.id,
                    DepartmentAssignmentHistory.ended_at.is_(None),
                    DepartmentAssignmentHistory.organizational_role == "field_agent",
                ),
            )
            .outerjoin(Department, Department.id == DepartmentAssignmentHistory.department_id)
            .filter(
                User.is_active.is_(True),
                User.is_archived.is_(False),
                User.is_deleted.is_(False),
                User.account_status == "approved",
                DepartmentAssignmentHistory.department_id == User.department_id,
                or_(
                    func.lower(Department.name).like("%sales%"),
                    func.lower(Department.name).like("%marketing%"),
                    func.lower(DepartmentAssignmentHistory.department_name).like("%sales%"),
                    func.lower(DepartmentAssignmentHistory.department_name).like("%marketing%"),
                ),
            )
        )

    @staticmethod
    def client_event_data(client):
        return {
            "id": client.id,
            "name": client.name,
            "business_name": client.business_name,
            "client_type": client.client_type,
            "client_status": client.client_status,
            "latitude": client.latitude,
            "longitude": client.longitude,
            "created_at": _utc_iso(client.created_at),
        }


host_adapter = OkoaHostAdapter()


def _utc_iso(value):
    if value is None:
        return None
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    else:
        value = value.astimezone(timezone.utc)
    return value.isoformat().replace("+00:00", "Z")


def _error(message, status=400, code="VALIDATION_ERROR"):
    return jsonify({"data": None, "error": {"code": code, "message": message}}), status


def _actor():
    try:
        return db.session.get(User, int(get_jwt_identity()))
    except (TypeError, ValueError):
        return None


def _active_actor():
    actor = _actor()
    if not actor or not actor.is_currently_active() or actor.account_status != "approved":
        return None
    return actor


def _is_sales_department(name):
    normalized = " ".join(str(name or "").casefold().replace("&", " and ").split())
    return "sales" in normalized or "marketing" in normalized


def _manager_scope(actor):
    if is_system_admin(actor):
        return {"kind": "organization", "department_id": None}
    assignment = get_active_assignment(actor.id)
    if not assignment:
        return None
    if assignment.organizational_role == "general_manager":
        return {"kind": "organization", "department_id": None}
    if not _is_sales_department(assignment.department_name):
        return None
    if assignment.organizational_role == "department_manager":
        return {"kind": "department", "department_id": assignment.department_id}
    if assignment.organizational_role == "team_leader":
        return {
            "kind": "team",
            "department_id": assignment.department_id,
            "team_leader_id": actor.id,
        }
    return None


def _visible_reps(actor, team_id=None):
    scope = _manager_scope(actor)
    if not scope:
        return None, None
    query = host_adapter.sales_reps_query()
    if scope["department_id"] is not None:
        query = query.filter(
            DepartmentAssignmentHistory.department_id == scope["department_id"]
        )
    if scope["kind"] == "team":
        query = query.filter(User.manager_id == scope["team_leader_id"])
    if team_id is not None:
        try:
            team_id = int(team_id)
        except (TypeError, ValueError):
            return None, _error("team_id must be a team leader user ID")
        team_assignment = DepartmentAssignmentHistory.query.filter_by(
            user_id=team_id, ended_at=None, organizational_role="team_leader"
        ).order_by(DepartmentAssignmentHistory.started_at.desc()).first()
        if (
            not team_assignment
            or not _is_sales_department(team_assignment.department_name)
            or (
                scope["department_id"] is not None
                and team_assignment.department_id != scope["department_id"]
            )
            or (
                scope["kind"] == "team"
                and team_id != scope["team_leader_id"]
            )
        ):
            return None, _error("The requested team is outside your tracking scope", 403, "FORBIDDEN")
        query = query.filter(User.manager_id == team_id)
    rows = query.order_by(User.full_name.asc(), User.id.asc()).all()
    return rows, None


def cleanup_tracking_telemetry():
    cutoff = datetime.utcnow() - timedelta(days=LOCATION_RETENTION_DAYS)
    removed_events = SalesTrackingEvent.query.filter(
        SalesTrackingEvent.recorded_at < cutoff
    ).delete(synchronize_session=False)
    removed_pings = SalesTrackingPing.query.filter(
        SalesTrackingPing.recorded_at < cutoff
    ).delete(synchronize_session=False)
    db.session.commit()
    return {"events": removed_events, "pings": removed_pings}


def _coordinate(value, low, high, field):
    if isinstance(value, bool):
        raise ValueError(f"{field} must be a valid coordinate")
    try:
        result = float(value)
    except (TypeError, ValueError) as error:
        raise ValueError(f"{field} must be a valid coordinate") from error
    if not math.isfinite(result) or not low <= result <= high:
        raise ValueError(f"{field} must be between {low} and {high}")
    return result


def _recorded_at(value):
    if not isinstance(value, str):
        raise ValueError("timestamp must be an ISO-8601 datetime")
    try:
        result = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError as error:
        raise ValueError("timestamp must be an ISO-8601 datetime") from error
    if result.tzinfo is None:
        result = result.replace(tzinfo=timezone.utc)
    result = result.astimezone(timezone.utc)
    now = datetime.now(timezone.utc)
    if result > now + timedelta(minutes=5) or result < now - PING_MAX_AGE:
        raise ValueError("timestamp must be within the last 30 days and not in the future")
    return result.replace(tzinfo=None)


def _date_range(date_value):
    try:
        selected = date.fromisoformat(date_value)
    except (TypeError, ValueError) as error:
        raise ValueError("date must use YYYY-MM-DD format") from error
    start = datetime.combine(selected, time.min, tzinfo=BUSINESS_TIMEZONE)
    end = datetime.combine(selected + timedelta(days=1), time.min, tzinfo=BUSINESS_TIMEZONE)
    return start.astimezone(timezone.utc).replace(tzinfo=None), end.astimezone(timezone.utc).replace(tzinfo=None)


def _point_in_ring(longitude, latitude, ring):
    inside = False
    previous = ring[-1]
    for current in ring:
        x1, y1 = previous[:2]
        x2, y2 = current[:2]
        if (y1 > latitude) != (y2 > latitude):
            intersection = (x2 - x1) * (latitude - y1) / (y2 - y1) + x1
            if longitude < intersection:
                inside = not inside
        previous = current
    return inside


def _territory_contains(territory, longitude, latitude):
    try:
        longitude = float(longitude)
        latitude = float(latitude)
    except (TypeError, ValueError):
        return False
    if (
        not math.isfinite(longitude)
        or not math.isfinite(latitude)
    ):
        return False
    geometry = territory.boundary or {}
    if geometry.get("type") == "Feature":
        geometry = geometry.get("geometry") or {}
    if geometry.get("type") == "Polygon":
        polygons = [geometry.get("coordinates") or []]
    elif geometry.get("type") == "MultiPolygon":
        polygons = geometry.get("coordinates") or []
    else:
        return False
    for rings in polygons:
        if not rings or not _point_in_ring(longitude, latitude, rings[0]):
            continue
        if not any(_point_in_ring(longitude, latitude, hole) for hole in rings[1:]):
            return True
    return False


def _territories_for_department(department_id, team_leader_id=None):
    query = SalesTrackingTerritory.query.filter_by(
        department_id=department_id,
        is_active=True,
    )
    if team_leader_id is not None:
        query = query.filter(
            or_(
                SalesTrackingTerritory.team_leader_id.is_(None),
                SalesTrackingTerritory.team_leader_id == team_leader_id,
            )
        )
    return query.order_by(SalesTrackingTerritory.name.asc()).all()


def _territory_for_point(territories, longitude, latitude):
    return next(
        (
            territory for territory in territories
            if _territory_contains(territory, longitude, latitude)
        ),
        None,
    )


def territory_for_agent_point(department_id, team_leader_id, longitude, latitude):
    territories = _territories_for_department(department_id, team_leader_id)
    return _territory_for_point(territories, longitude, latitude)


def _rep_data(
    user,
    assignment,
    ping,
    territory=None,
    now=None,
    visit_count=0,
    registration_count=0,
    out_of_zone=False,
    location_permission_status=None,
):
    now = now or datetime.utcnow()
    fresh = bool(ping and ping.recorded_at >= now - LIVE_WINDOW)
    leader = user.manager
    return {
        "rep_id": user.id,
        "rep_name": user.full_name,
        "team_id": user.manager_id,
        "team_name": leader.full_name if leader else "Unassigned",
        "department_id": assignment.department_id,
        "department_name": assignment.department_name,
        "zone_id": territory.id if territory else (ping.territory_id if ping else None),
        "zone_name": territory.name if territory else None,
        "lat": ping.latitude if ping else None,
        "lng": ping.longitude if ping else None,
        "latitude": ping.latitude if ping else None,
        "longitude": ping.longitude if ping else None,
        "timestamp": _utc_iso(ping.recorded_at) if ping else None,
        "last_ping_at": _utc_iso(ping.recorded_at) if ping else None,
        "speed": ping.speed if ping else None,
        "battery": ping.battery if ping else None,
        "activity_status": ping.activity_status if fresh else "OFFLINE",
        "is_live": fresh and ping.activity_status != "OFFLINE",
        "location_permission_status": location_permission_status,
        "visit_count": visit_count,
        "registration_count": registration_count,
        "out_of_zone": out_of_zone,
    }


def _simplify(points, tolerance_meters):
    if len(points) <= 2 or tolerance_meters <= 0:
        return points

    average_lat = sum(point["lat"] for point in points) / len(points)
    scale_x = 111320 * math.cos(math.radians(average_lat))
    scale_y = 110540

    def distance(point, start, end):
        px, py = point["lng"] * scale_x, point["lat"] * scale_y
        sx, sy = start["lng"] * scale_x, start["lat"] * scale_y
        ex, ey = end["lng"] * scale_x, end["lat"] * scale_y
        dx, dy = ex - sx, ey - sy
        if dx == 0 and dy == 0:
            return math.hypot(px - sx, py - sy)
        ratio = max(0, min(1, ((px - sx) * dx + (py - sy) * dy) / (dx * dx + dy * dy)))
        return math.hypot(px - (sx + ratio * dx), py - (sy + ratio * dy))

    keep = {0, len(points) - 1}
    stack = [(0, len(points) - 1)]
    while stack:
        start_index, end_index = stack.pop()
        furthest_index = None
        furthest_distance = tolerance_meters
        for index in range(start_index + 1, end_index):
            candidate_distance = distance(points[index], points[start_index], points[end_index])
            if candidate_distance > furthest_distance:
                furthest_distance = candidate_distance
                furthest_index = index
        if furthest_index is not None:
            keep.add(furthest_index)
            stack.extend(((start_index, furthest_index), (furthest_index, end_index)))
    return [point for index, point in enumerate(points) if index in keep]


@tracking_bp.post("/ping")
@jwt_required()
def ingest_ping():
    actor = _active_actor()
    if not actor:
        return _error("Active, approved account required", 403, "FORBIDDEN")
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return _error("A JSON request body is required")
    if str(payload.get("rep_id", "")) != str(actor.id):
        return _error("A representative can only submit their own location", 403, "FORBIDDEN")
    assignment = get_active_assignment(actor.id)
    if (
        not assignment
        or assignment.organizational_role != "field_agent"
        or not _is_sales_department(assignment.department_name)
    ):
        return _error("Only active Sales & Marketing representatives can send telemetry", 403, "FORBIDDEN")
    if not tracking_state_for_agent(actor).get("enabled"):
        return _error("Location tracking is outside its scheduled or authorized period", 403, "LOCATION_TRACKING_DISABLED")
    try:
        latitude = _coordinate(payload.get("lat"), -90, 90, "lat")
        longitude = _coordinate(payload.get("lng"), -180, 180, "lng")
        recorded_at = _recorded_at(payload.get("timestamp"))
    except ValueError as error:
        return _error(str(error))

    status = payload.get("activity_status")
    if not isinstance(status, str) or status not in ACTIVITY_STATUSES:
        return _error("activity_status must be MOVING, IDLE, CHECKED_IN, or OFFLINE")
    speed = payload.get("speed")
    if speed is not None:
        if isinstance(speed, bool):
            return _error("speed must be a non-negative number")
        try:
            speed = float(speed)
        except (TypeError, ValueError):
            return _error("speed must be a non-negative number")
        if not math.isfinite(speed) or not 0 <= speed <= MAX_SPEED_MPS:
            return _error(f"speed must be between 0 and {MAX_SPEED_MPS} meters per second")
    battery = payload.get("battery")
    if battery is not None and (
        isinstance(battery, bool) or not isinstance(battery, int) or not 0 <= battery <= 100
    ):
        return _error("battery must be an integer between 0 and 100")
    registration_event = payload.get("registration_event")
    if registration_event is not None:
        if not isinstance(registration_event, dict):
            return _error("registration_event must be an object")
        try:
            if len(json.dumps(registration_event)) > MAX_EVENT_BYTES:
                return _error("registration_event must be no larger than 8 KB")
        except (TypeError, ValueError):
            return _error("registration_event must contain JSON-compatible values")

    client = None
    client_id = payload.get("client_id")
    if client_id is not None:
        if isinstance(client_id, bool):
            return _error("client_id must be a valid client identifier")
        try:
            client_id = int(client_id)
        except (TypeError, ValueError):
            return _error("client_id must be a valid client identifier")
        client = db.session.get(Client, client_id)
        if not client or (
            client.created_by_id != actor.id
            and client.department_id != assignment.department_id
        ):
            return _error("The client is outside the representative's scope", 403, "FORBIDDEN")
    territories = _territories_for_department(assignment.department_id, actor.manager_id)
    territory = _territory_for_point(territories, longitude, latitude)
    if payload.get("zone_id") is not None:
        try:
            requested_zone_id = int(payload["zone_id"])
        except (TypeError, ValueError):
            return _error("zone_id must be a valid territory identifier")
        requested_zone = next((item for item in territories if item.id == requested_zone_id), None)
        if not requested_zone:
            return _error("The requested territory is outside the representative's scope", 403, "FORBIDDEN")
        territory = requested_zone

    now = datetime.utcnow()
    previous_ping = (
        AgentLocation.query.filter_by(user_id=actor.id)
        .filter(AgentLocation.is_simulated.is_(False))
        .order_by(AgentLocation.recorded_at.desc())
        .first()
    )
    if (
        previous_ping
        and (now - previous_ping.recorded_at).total_seconds()
        < LOCATION_PING_INTERVAL_SECONDS
    ):
        return _error(
            f"Location updates are limited to one every {LOCATION_PING_INTERVAL_SECONDS} seconds",
            429,
            "RATE_LIMITED",
        )
    ping = SalesTrackingPing(
        user_id=actor.id,
        department_id=assignment.department_id,
        territory_id=territory.id if territory else None,
        client_id=client.id if client else None,
        latitude=latitude,
        longitude=longitude,
        recorded_at=recorded_at,
        speed=speed,
        battery=battery,
        activity_status=status,
        registration_event=registration_event,
    )
    db.session.add(ping)
    db.session.add(AgentLocation(
        user_id=actor.id,
        department_id=assignment.department_id,
        latitude=latitude,
        longitude=longitude,
        recorded_at=recorded_at,
    ))
    if registration_event is not None or client is not None or status == "CHECKED_IN":
        details = registration_event or (host_adapter.client_event_data(client) if client else {})
        event = SalesTrackingEvent(
            user_id=actor.id,
            department_id=assignment.department_id,
            territory_id=territory.id if territory else None,
            client_id=client.id if client else None,
            event_type="CLIENT_REGISTRATION" if registration_event or client else "CHECK_IN",
            latitude=client.latitude if client and client.latitude is not None else latitude,
            longitude=client.longitude if client and client.longitude is not None else longitude,
            recorded_at=recorded_at,
            details=details,
        )
        db.session.add(event)
    try:
        db.session.commit()
    except SQLAlchemyError:
        db.session.rollback()
        current_app.logger.exception("Unable to persist sales tracking telemetry")
        return _error("Unable to store the location update", 500, "TRACKING_PING_FAILED")
    return jsonify({"data": {"id": ping.id, "recorded_at": _utc_iso(ping.recorded_at)}, "error": None}), 201


@tracking_bp.get("/live")
@jwt_required()
def live_fleet():
    actor = _active_actor()
    if not actor:
        return _error("Active, approved account required", 403, "FORBIDDEN")
    reps, error = _visible_reps(actor, request.args.get("team_id"))
    if error:
        return error
    rep_ids = [user.id for user, _assignment in reps]
    now = datetime.utcnow()
    latest_times = (
        db.session.query(
            SalesTrackingPing.user_id,
            func.max(SalesTrackingPing.recorded_at).label("latest_at"),
        )
        .filter(SalesTrackingPing.user_id.in_(rep_ids))
        .group_by(SalesTrackingPing.user_id)
        .subquery()
    )
    latest_pings = {}
    if rep_ids:
        for ping in SalesTrackingPing.query.join(
            latest_times,
            and_(
                SalesTrackingPing.user_id == latest_times.c.user_id,
                SalesTrackingPing.recorded_at == latest_times.c.latest_at,
            ),
        ).order_by(SalesTrackingPing.id.desc()).all():
            latest_pings.setdefault(ping.user_id, ping)
    location_permissions = {
        permission.user_id: permission.permission_status
        for permission in AgentLocationPermission.query.filter(
            AgentLocationPermission.user_id.in_(rep_ids)
        ).all()
    } if rep_ids else {}
    territory_ids = {
        ping.territory_id for ping in latest_pings.values() if ping.territory_id
    }
    territory_by_id = {
        territory.id: territory
        for territory in SalesTrackingTerritory.query.filter(
            SalesTrackingTerritory.id.in_(territory_ids),
            SalesTrackingTerritory.is_active.is_(True),
        ).all()
    } if territory_ids else {}
    department_ids = {
        assignment.department_id for _user, assignment in reps
        if assignment.department_id is not None
    }
    all_territories = SalesTrackingTerritory.query.filter(
        SalesTrackingTerritory.department_id.in_(department_ids),
        SalesTrackingTerritory.is_active.is_(True),
    ).all() if department_ids else []
    territories_by_department = {}
    for territory in all_territories:
        territories_by_department.setdefault(territory.department_id, []).append(territory)
    day_start, next_day = _date_range(
        datetime.now(BUSINESS_TIMEZONE).date().isoformat()
    )
    visit_counts = dict(
        db.session.query(SalesTrackingEvent.user_id, func.count(SalesTrackingEvent.id))
        .filter(
            SalesTrackingEvent.user_id.in_(rep_ids),
            SalesTrackingEvent.event_type == "CHECK_IN",
            SalesTrackingEvent.recorded_at >= day_start,
            SalesTrackingEvent.recorded_at < next_day,
        )
        .group_by(SalesTrackingEvent.user_id)
        .all()
    ) if rep_ids else {}
    registration_counts = dict(
        db.session.query(Client.created_by_id, func.count(Client.id))
        .filter(
            Client.created_by_id.in_(rep_ids),
            Client.created_at >= day_start,
            Client.created_at < next_day,
        )
        .group_by(Client.created_by_id)
        .all()
    ) if rep_ids else {}
    data = []
    for user, assignment in reps:
        point = latest_pings.get(user.id)
        zones = [
            zone for zone in territories_by_department.get(assignment.department_id, [])
            if zone.team_leader_id in {None, user.manager_id}
        ]
        matched_zone = (
            territory_by_id.get(point.territory_id)
            if point and point.territory_id else
            _territory_for_point(zones, point.longitude, point.latitude)
            if point else None
        )
        out_of_zone = bool(
            point
            and zones
            and not any(
                _territory_contains(zone, point.longitude, point.latitude)
                for zone in zones
            )
        )
        data.append(_rep_data(
            user,
            assignment,
            point,
            matched_zone,
            now=now,
            visit_count=visit_counts.get(user.id, 0),
            registration_count=registration_counts.get(user.id, 0),
            out_of_zone=out_of_zone,
            location_permission_status=location_permissions.get(user.id),
        ))
    event_counts = SalesTrackingEvent.query.filter(
            SalesTrackingEvent.user_id.in_(rep_ids),
            SalesTrackingEvent.recorded_at >= day_start,
            SalesTrackingEvent.recorded_at < next_day,
            SalesTrackingEvent.event_type == "CHECK_IN",
        ).count() if rep_ids else 0
    registrations = Client.query.filter(
        Client.created_by_id.in_(rep_ids),
        Client.created_at >= day_start,
        Client.created_at < next_day,
    ).count() if rep_ids else 0
    event_rows = SalesTrackingEvent.query.filter(
        SalesTrackingEvent.user_id.in_(rep_ids),
        SalesTrackingEvent.recorded_at >= day_start,
        SalesTrackingEvent.recorded_at < next_day,
    ).order_by(SalesTrackingEvent.recorded_at.desc()).limit(5000).all() if rep_ids else []
    linked_client_ids = {
        event.client_id for event in event_rows if event.client_id is not None
    }
    client_rows = Client.query.filter(
        Client.created_by_id.in_(rep_ids),
        Client.created_at >= day_start,
        Client.created_at < next_day,
    ).order_by(Client.created_at.desc()).limit(5000).all() if rep_ids else []
    territory_ids = {
        event.territory_id for event in event_rows if event.territory_id
    }
    territories = {
        territory.id: territory.name
        for territory in SalesTrackingTerritory.query.filter(
            SalesTrackingTerritory.id.in_(territory_ids)
        ).all()
    } if territory_ids else {}
    clients_by_id = {
        client.id: client
        for client in Client.query.filter(
            Client.id.in_([event.client_id for event in event_rows if event.client_id])
        ).all()
    } if any(event.client_id for event in event_rows) else {}
    reps_by_id = {user.id: (user, assignment) for user, assignment in reps}
    live_events = []
    for event in event_rows:
        client = clients_by_id.get(event.client_id)
        live_events.append({
            "id": event.id,
            "rep_id": event.user_id,
            "event_type": event.event_type,
            "timestamp": _utc_iso(event.recorded_at),
            "lat": event.latitude,
            "lng": event.longitude,
            "zone_id": event.territory_id,
            "territory_name": territories.get(event.territory_id),
            "client_id": event.client_id,
            "client": host_adapter.client_event_data(client) if client else None,
            "details": event.details or {},
        })
    for client in client_rows:
        if client.id in linked_client_ids:
            continue
        rep = reps_by_id.get(client.created_by_id)
        territory = None
        if rep:
            user, assignment = rep
            zones = [
                zone for zone in territories_by_department.get(assignment.department_id, [])
                if zone.team_leader_id in {None, user.manager_id}
            ]
            territory = _territory_for_point(zones, client.longitude, client.latitude)
        live_events.append({
            "id": f"client-{client.id}",
            "rep_id": client.created_by_id,
            "event_type": "CLIENT_REGISTRATION",
            "timestamp": _utc_iso(client.created_at),
            "lat": client.latitude,
            "lng": client.longitude,
            "zone_id": territory.id if territory else None,
            "territory_name": territory.name if territory else None,
            "client_id": client.id,
            "client": host_adapter.client_event_data(client),
            "details": {},
        })
    live_events.sort(key=lambda event: event["timestamp"])
    return jsonify({
        "data": {
            "reps": data,
            "agents": data,
            "total_reps": len(data),
            "active_reps": sum(rep["is_live"] for rep in data),
            "total_client_visits": event_counts + registrations,
            "total_registrations": registrations,
            "events": live_events,
            "refreshed_at": _utc_iso(now),
        },
        "error": None,
    })


@tracking_bp.get("/playback")
@jwt_required()
def playback():
    actor = _active_actor()
    if not actor:
        return _error("Active, approved account required", 403, "FORBIDDEN")
    try:
        start, end = _date_range(request.args.get("date"))
    except ValueError as error:
        return _error(str(error))
    reps, error = _visible_reps(actor, request.args.get("team_id"))
    if error:
        return error
    rep_ids = [user.id for user, _assignment in reps]
    zone_territory = None
    try:
        page = max(1, int(request.args.get("page", 1)))
        per_page = min(5000, max(1, int(request.args.get("per_page", 2000))))
        tolerance = float(request.args.get("tolerance_meters", 0))
    except (TypeError, ValueError):
        return _error("page, per_page, and tolerance_meters must be valid numbers")
    if not math.isfinite(tolerance) or tolerance < 0 or tolerance > 10000:
        return _error("tolerance_meters must be between 0 and 10000")
    query = SalesTrackingPing.query.filter(
        SalesTrackingPing.user_id.in_(rep_ids),
        SalesTrackingPing.recorded_at >= start,
        SalesTrackingPing.recorded_at < end,
    )
    if request.args.get("zone_id"):
        try:
            zone_id = int(request.args["zone_id"])
        except (TypeError, ValueError):
            return _error("zone_id must be a valid territory identifier")
        department_ids = {assignment.department_id for _user, assignment in reps}
        zone_query = SalesTrackingTerritory.query.filter(
            SalesTrackingTerritory.department_id.in_(department_ids),
            SalesTrackingTerritory.is_active.is_(True),
        )
        if _manager_scope(actor)["kind"] == "team":
            zone_query = zone_query.filter(
                or_(
                    SalesTrackingTerritory.team_leader_id.is_(None),
                    SalesTrackingTerritory.team_leader_id == actor.id,
                )
            )
        visible_zones = zone_query.all() if department_ids else []
        zone_territory = next(
            (territory for territory in visible_zones if territory.id == zone_id),
            None,
        )
        if not zone_territory:
            return _error("The requested territory is outside your tracking scope", 403, "FORBIDDEN")
        query = query.filter(SalesTrackingPing.territory_id == zone_id)
    total = query.count()
    page_rows = (
        query.order_by(SalesTrackingPing.recorded_at.asc(), SalesTrackingPing.id.asc())
        .offset((page - 1) * per_page)
        .limit(per_page)
        .all()
    )
    ping_territory_ids = {
        ping.territory_id for ping in page_rows if ping.territory_id is not None
    }
    territory_names = {
        territory.id: territory.name
        for territory in SalesTrackingTerritory.query.filter(
            SalesTrackingTerritory.id.in_(ping_territory_ids)
        ).all()
    } if ping_territory_ids else {}
    user_by_id = {user.id: (user, assignment) for user, assignment in reps}
    pings_by_rep = {}
    for ping in page_rows:
        pings_by_rep.setdefault(ping.user_id, []).append({
            "id": ping.id,
            "lat": ping.latitude,
            "lng": ping.longitude,
            "timestamp": _utc_iso(ping.recorded_at),
            "speed": ping.speed,
            "battery": ping.battery,
            "activity_status": ping.activity_status,
            "zone_id": ping.territory_id,
            "zone_name": territory_names.get(ping.territory_id),
            "client_id": ping.client_id,
        })
    if tolerance:
        pings_by_rep = {
            rep_id: _simplify(points, tolerance)
            for rep_id, points in pings_by_rep.items()
        }
    events = SalesTrackingEvent.query.filter(
        SalesTrackingEvent.user_id.in_(rep_ids),
        SalesTrackingEvent.recorded_at >= start,
        SalesTrackingEvent.recorded_at < end,
    )
    if request.args.get("zone_id"):
        events = events.filter(SalesTrackingEvent.territory_id == int(request.args["zone_id"]))
    event_rows = events.order_by(
        SalesTrackingEvent.recorded_at.asc(),
        SalesTrackingEvent.id.asc(),
    ).limit(10000).all() if rep_ids else []
    client_rows = Client.query.filter(
        Client.created_by_id.in_(rep_ids),
        Client.created_at >= start,
        Client.created_at < end,
    ).order_by(Client.created_at.asc(), Client.id.asc()).limit(10000).all() if rep_ids else []
    event_territory_ids = {
        event.territory_id for event in event_rows if event.territory_id is not None
    }
    territory_names.update({
        territory.id: territory.name
        for territory in SalesTrackingTerritory.query.filter(
            SalesTrackingTerritory.id.in_(event_territory_ids)
        ).all()
    } if event_territory_ids else {})
    clients_by_id = {
        client.id: client
        for client in Client.query.filter(
            Client.id.in_([event.client_id for event in event_rows if event.client_id])
        ).all()
    } if any(event.client_id for event in event_rows) else {}
    grouped = []
    for user_id, points in pings_by_rep.items():
        user, assignment = user_by_id[user_id]
        grouped.append({
            "rep_id": user_id,
            "rep_name": user.full_name,
            "team_id": user.manager_id,
            "team_name": user.manager.full_name if user.manager else "Unassigned",
            "department_id": assignment.department_id,
            "zone_name": points[0].get("zone_name") if points else (
                zone_territory.name if zone_territory else None
            ),
            "breadcrumbs": points,
            "events": [],
        })
    grouped_by_id = {item["rep_id"]: item for item in grouped}
    for event in event_rows:
        item = grouped_by_id.get(event.user_id)
        if not item:
            user, assignment = user_by_id[event.user_id]
            item = {
                "rep_id": event.user_id,
                "rep_name": user.full_name,
                "team_id": user.manager_id,
                "team_name": user.manager.full_name if user.manager else "Unassigned",
                "department_id": assignment.department_id,
                "zone_name": zone_territory.name if zone_territory else None,
                "breadcrumbs": [],
                "events": [],
            }
            grouped_by_id[event.user_id] = item
        client = clients_by_id.get(event.client_id)
        item["events"].append({
            "id": event.id,
            "event_type": event.event_type,
            "timestamp": _utc_iso(event.recorded_at),
            "lat": event.latitude,
            "lng": event.longitude,
            "zone_id": event.territory_id,
            "territory_name": territory_names.get(event.territory_id),
            "client_id": event.client_id,
            "client": host_adapter.client_event_data(client) if client else None,
            "details": event.details or {},
        })
    linked_client_ids = {
        event.client_id for event in event_rows if event.client_id is not None
    }
    for client in client_rows:
        if client.id in linked_client_ids:
            continue
        if zone_territory and not _territory_contains(
            zone_territory, client.longitude, client.latitude
        ):
            continue
        item = grouped_by_id.get(client.created_by_id)
        if not item:
            user, assignment = user_by_id[client.created_by_id]
            item = {
                "rep_id": user.id,
                "rep_name": user.full_name,
                "team_id": user.manager_id,
                "team_name": user.manager.full_name if user.manager else "Unassigned",
                "department_id": assignment.department_id,
                "zone_name": zone_territory.name if zone_territory else None,
                "breadcrumbs": [],
                "events": [],
            }
            grouped_by_id[user.id] = item
        item["events"].append({
            "id": f"client-{client.id}",
            "event_type": "CLIENT_REGISTRATION",
            "timestamp": _utc_iso(client.created_at),
            "lat": client.latitude,
            "lng": client.longitude,
            "zone_id": zone_territory.id if zone_territory else None,
            "territory_name": zone_territory.name if zone_territory else None,
            "client_id": client.id,
            "client": host_adapter.client_event_data(client),
            "details": {},
        })
    return jsonify({
        "data": {
            "date": request.args["date"],
            "timezone": str(BUSINESS_TIMEZONE),
            "reps": list(grouped_by_id.values()),
            "pagination": {
                "page": page,
                "per_page": per_page,
                "total_points": total,
                "has_more": page * per_page < total,
            },
        },
        "error": None,
    })


@tracking_bp.get("/who-was-where")
@jwt_required()
def who_was_where():
    actor = _active_actor()
    if not actor:
        return _error("Active, approved account required", 403, "FORBIDDEN")
    try:
        latitude = _coordinate(request.args.get("lat"), -90, 90, "lat")
        longitude = _coordinate(request.args.get("lng"), -180, 180, "lng")
        radius = float(request.args.get("radius", 100))
        start, end = _date_range(request.args.get("date"))
    except ValueError as error:
        return _error(str(error))
    if not math.isfinite(radius) or not 1 <= radius <= 5000:
        return _error("radius must be between 1 and 5000 meters")
    reps, error = _visible_reps(actor, request.args.get("team_id"))
    if error:
        return error
    rep_ids = [user.id for user, _assignment in reps]
    lat_delta = radius / 110540
    lon_delta = radius / max(1, 111320 * abs(math.cos(math.radians(latitude))))
    query = SalesTrackingPing.query.filter(
        SalesTrackingPing.user_id.in_(rep_ids),
        SalesTrackingPing.recorded_at >= start,
        SalesTrackingPing.recorded_at < end,
        SalesTrackingPing.latitude.between(latitude - lat_delta, latitude + lat_delta),
        SalesTrackingPing.longitude.between(longitude - lon_delta, longitude + lon_delta),
    )
    try:
        page = max(1, int(request.args.get("page", 1)))
        per_page = min(2000, max(1, int(request.args.get("per_page", 500))))
    except (TypeError, ValueError):
        return _error("page and per_page must be valid integers")
    candidates = query.order_by(
        SalesTrackingPing.user_id.asc(),
        SalesTrackingPing.recorded_at.asc(),
    ).limit(50000).all()

    def meters_between(point):
        earth_radius = 6371000
        lat1, lat2 = math.radians(latitude), math.radians(point.latitude)
        delta_lat = lat2 - lat1
        delta_lon = math.radians(point.longitude - longitude)
        value = (
            math.sin(delta_lat / 2) ** 2
            + math.cos(lat1) * math.cos(lat2) * math.sin(delta_lon / 2) ** 2
        )
        return 2 * earth_radius * math.asin(min(1, math.sqrt(value)))

    hits_by_user = {}
    for point in candidates:
        if meters_between(point) <= radius:
            hits_by_user.setdefault(point.user_id, []).append(point)
    visits = []
    users = {user.id: user for user, _assignment in reps}
    for user_id, points in hits_by_user.items():
        segments = []
        current = [points[0]]
        for point in points[1:]:
            if point.recorded_at - current[-1].recorded_at > timedelta(minutes=30):
                segments.append(current)
                current = []
            current.append(point)
        if current:
            segments.append(current)
        user = users[user_id]
        for segment in segments:
            arrival, departure = segment[0].recorded_at, segment[-1].recorded_at
            visits.append({
                "rep_id": user_id,
                "rep_name": user.full_name,
                "team_id": user.manager_id,
                "team_name": user.manager.full_name if user.manager else "Unassigned",
                "arrival": _utc_iso(arrival),
                "departure": _utc_iso(departure),
                "dwell_seconds": max(0, int((departure - arrival).total_seconds())),
                "point_count": len(segment),
            })
    visits.sort(key=lambda visit: (visit["arrival"], visit["rep_id"]))
    total = len(visits)
    offset = (page - 1) * per_page
    return jsonify({
        "data": {
            "visits": visits[offset:offset + per_page],
            "pagination": {
                "page": page,
                "per_page": per_page,
                "total_visits": total,
                "has_more": offset + per_page < total,
                "candidate_points_truncated": len(candidates) >= 50000,
            },
        },
        "error": None,
    })


@tracking_bp.get("/territories")
@jwt_required()
def list_territories():
    actor = _active_actor()
    if not actor:
        return _error("Active, approved account required", 403, "FORBIDDEN")
    scope = _manager_scope(actor)
    if not scope:
        return _error("Sales & Marketing management access is required", 403, "FORBIDDEN")
    query = SalesTrackingTerritory.query.join(
        Department, Department.id == SalesTrackingTerritory.department_id
    ).filter(
        SalesTrackingTerritory.is_active.is_(True),
        or_(
            func.lower(Department.name).like("%sales%"),
            func.lower(Department.name).like("%marketing%"),
        ),
    )
    if scope["department_id"] is not None:
        query = query.filter(
            SalesTrackingTerritory.department_id == scope["department_id"]
        )
    if scope and scope["kind"] == "team":
        query = query.filter(
            or_(
                SalesTrackingTerritory.team_leader_id.is_(None),
                SalesTrackingTerritory.team_leader_id == actor.id,
            )
        )
    territories = query.order_by(SalesTrackingTerritory.name.asc()).all()
    return jsonify({
        "data": {
            "territories": [
                {
                    "id": item.id,
                    "name": item.name,
                    "description": item.description,
                    "department_id": item.department_id,
                    "team_leader_id": item.team_leader_id,
                    "geometry": item.boundary,
                }
                for item in territories
            ],
            "type": "FeatureCollection",
            "features": [
                {
                    "type": "Feature",
                    "id": item.id,
                    "properties": {
                        "id": item.id,
                        "name": item.name,
                        "department_id": item.department_id,
                        "team_leader_id": item.team_leader_id,
                    },
                    "geometry": (
                        item.boundary.get("geometry")
                        if item.boundary.get("type") == "Feature"
                        else item.boundary
                    ),
                }
                for item in territories
            ],
        },
        "error": None,
    })


@tracking_bp.post("/territories")
@jwt_required()
def create_territory():
    actor = _active_actor()
    if not actor:
        return _error("Active, approved account required", 403, "FORBIDDEN")
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return _error("A JSON request body is required")
    name = str(payload.get("name", "")).strip()
    if not name or len(name) > 120:
        return _error("name must contain 1 to 120 characters")
    boundary = payload.get("boundary")
    if not isinstance(boundary, dict):
        return _error("boundary must be a GeoJSON Polygon or MultiPolygon")
    geometry = boundary.get("geometry") if boundary.get("type") == "Feature" else boundary
    if not isinstance(geometry, dict) or geometry.get("type") not in {"Polygon", "MultiPolygon"}:
        return _error("boundary must be a GeoJSON Polygon or MultiPolygon")
    try:
        serialized = json.dumps(boundary)
    except (TypeError, ValueError):
        return _error("boundary must contain JSON-compatible coordinates")
    if len(serialized) > 100000:
        return _error("boundary must be no larger than 100 KB")
    if not _geometry_valid(geometry):
        return _error("boundary contains invalid longitude/latitude coordinates")
    try:
        department_id = int(payload.get("department_id"))
    except (TypeError, ValueError):
        return _error("department_id is required")
    department = db.session.get(Department, department_id)
    scope = _manager_scope(actor)
    if not department or not _is_sales_department(department.name):
        return _error("Territories must belong to a Sales & Marketing department")
    if not scope:
        return _error("Sales & Marketing management access is required", 403, "FORBIDDEN")
    if scope["department_id"] is not None and scope["department_id"] != department_id:
        return _error("The department is outside your territory configuration scope", 403, "FORBIDDEN")
    team_leader_id = payload.get("team_leader_id")
    if team_leader_id is not None:
        try:
            team_leader_id = int(team_leader_id)
        except (TypeError, ValueError):
            return _error("team_leader_id must be a valid user ID")
        team_assignment = DepartmentAssignmentHistory.query.filter_by(
            user_id=team_leader_id,
            department_id=department_id,
            ended_at=None,
            organizational_role="team_leader",
        ).first()
        if not team_assignment:
            return _error("team_leader_id must be an active team leader in the selected department")
        if scope["kind"] == "team" and team_leader_id != actor.id:
            return _error("Team leaders can only configure their own territory", 403, "FORBIDDEN")
    territory = SalesTrackingTerritory(
        name=name,
        description=str(payload.get("description") or "")[:500] or None,
        department_id=department_id,
        team_leader_id=team_leader_id,
        boundary=boundary,
        created_by_id=actor.id,
    )
    db.session.add(territory)
    try:
        db.session.commit()
    except SQLAlchemyError:
        db.session.rollback()
        current_app.logger.exception("Unable to create sales tracking territory")
        return _error("Unable to save the territory", 500, "TRACKING_TERRITORY_FAILED")
    return jsonify({
        "data": {"id": territory.id, "name": territory.name, "geometry": territory.boundary},
        "error": None,
    }), 201


@tracking_bp.put("/territories/<int:territory_id>")
@jwt_required()
def update_territory(territory_id):
    actor = _active_actor()
    if not actor:
        return _error("Active, approved account required", 403, "FORBIDDEN")
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return _error("A JSON request body is required")
    territory = db.session.get(SalesTrackingTerritory, territory_id)
    if not territory:
        return _error("Territory not found", 404, "NOT_FOUND")
    scope = _manager_scope(actor)
    if (
        not scope
        or (
            scope["department_id"] is not None
            and territory.department_id != scope["department_id"]
        )
        or (
            scope["kind"] == "team"
            and territory.team_leader_id not in {None, actor.id}
        )
    ):
        return _error("The territory is outside your configuration scope", 403, "FORBIDDEN")

    name = payload.get("name", territory.name)
    if not isinstance(name, str) or not name.strip() or len(name.strip()) > 120:
        return _error("name must contain 1 to 120 characters")
    territory.name = name.strip()
    if "description" in payload:
        description = payload["description"]
        if description is not None and not isinstance(description, str):
            return _error("description must be a string")
        territory.description = description[:500] if description else None
    if "boundary" in payload:
        boundary = payload["boundary"]
        geometry = boundary.get("geometry") if isinstance(boundary, dict) and boundary.get("type") == "Feature" else boundary
        if (
            not isinstance(boundary, dict)
            or not isinstance(geometry, dict)
            or geometry.get("type") not in {"Polygon", "MultiPolygon"}
            or not _geometry_valid(geometry)
        ):
            return _error("boundary must be a valid GeoJSON Polygon or MultiPolygon")
        if len(json.dumps(boundary)) > 100000:
            return _error("boundary must be no larger than 100 KB")
        territory.boundary = boundary
    if "is_active" in payload:
        if not isinstance(payload["is_active"], bool):
            return _error("is_active must be true or false")
        territory.is_active = payload["is_active"]
    if "team_leader_id" in payload:
        team_leader_id = payload["team_leader_id"]
        if team_leader_id is not None:
            try:
                team_leader_id = int(team_leader_id)
            except (TypeError, ValueError):
                return _error("team_leader_id must be a valid user ID")
            assignment = DepartmentAssignmentHistory.query.filter_by(
                user_id=team_leader_id,
                department_id=territory.department_id,
                ended_at=None,
                organizational_role="team_leader",
            ).first()
            if not assignment:
                return _error("team_leader_id must be an active team leader in the territory department")
            if scope["kind"] == "team" and team_leader_id != actor.id:
                return _error("Team leaders can only assign their own territory", 403, "FORBIDDEN")
        territory.team_leader_id = team_leader_id
    try:
        db.session.commit()
    except SQLAlchemyError:
        db.session.rollback()
        current_app.logger.exception("Unable to update sales tracking territory")
        return _error("Unable to update the territory", 500, "TRACKING_TERRITORY_FAILED")
    return jsonify({
        "data": {
            "id": territory.id,
            "name": territory.name,
            "description": territory.description,
            "department_id": territory.department_id,
            "team_leader_id": territory.team_leader_id,
            "is_active": territory.is_active,
            "geometry": territory.boundary,
        },
        "error": None,
    })


def _geometry_valid(geometry):
    coordinates = geometry.get("coordinates")
    if not isinstance(coordinates, list) or not coordinates:
        return False
    polygons = [coordinates] if geometry["type"] == "Polygon" else coordinates
    for rings in polygons:
        if not isinstance(rings, list) or not rings:
            return False
        for ring in rings:
            if not isinstance(ring, list) or len(ring) < 4:
                return False
            try:
                points = [
                    (
                        _coordinate(point[0], -180, 180, "longitude"),
                        _coordinate(point[1], -90, 90, "latitude"),
                    )
                    for point in ring
                    if isinstance(point, (list, tuple)) and len(point) >= 2
                ]
            except ValueError:
                return False
            if len(points) != len(ring) or points[0] != points[-1]:
                return False
    return True
