from datetime import datetime, timezone
from zoneinfo import ZoneInfo

from app.models import Department, User
from app.models.sales_tracking import (
    SalesTrackingPing,
    SalesTrackingTerritory,
)
from app.telemetry.sales_live_tracking import (
    _date_range,
    _geometry_valid,
    _point_in_ring,
    _recorded_at,
    _simplify,
    _territory_contains,
    _utc_iso,
)


def test_simplifies_straight_breadcrumbs_but_preserves_endpoints():
    points = [
        {"lat": 0.0, "lng": 0.0, "timestamp": "a"},
        {"lat": 0.00001, "lng": 0.00001, "timestamp": "b"},
        {"lat": 0.00002, "lng": 0.00002, "timestamp": "c"},
        {"lat": 0.001, "lng": 0.001, "timestamp": "d"},
    ]

    simplified = _simplify(points, 5)

    assert simplified[0] == points[0]
    assert simplified[-1] == points[-1]
    assert len(simplified) == 2


def test_territory_contains_polygon_and_excludes_holes():
    territory = SalesTrackingTerritory(boundary={
        "type": "Polygon",
        "coordinates": [
            [[0, 0], [4, 0], [4, 4], [0, 4], [0, 0]],
            [[1, 1], [3, 1], [3, 3], [1, 3], [1, 1]],
        ],
    })

    assert _territory_contains(territory, 0.5, 0.5)
    assert not _territory_contains(territory, 2, 2)
    assert not _territory_contains(territory, None, None)


def test_geojson_validation_rejects_unclosed_and_out_of_range_rings():
    assert not _geometry_valid({
        "type": "Polygon",
        "coordinates": [[[0, 0], [1, 0], [1, 1], [0, 1]]],
    })
    assert not _geometry_valid({
        "type": "Polygon",
        "coordinates": [[[0, 0], [181, 0], [1, 1], [0, 0]]],
    })


def test_tracking_timestamps_normalize_to_utc_and_date_uses_business_timezone():
    point_time = _recorded_at("2026-11-19T10:00:00+03:00")
    start, end = _date_range("2026-11-19")

    assert point_time == datetime(2026, 11, 19, 7)
    assert start == datetime(2026, 11, 18, 21)
    assert end == datetime(2026, 11, 19, 21)


def test_utc_timestamps_are_explicit_in_api_iso_format():
    assert _utc_iso(datetime(2026, 11, 19, 7)) == "2026-11-19T07:00:00Z"


def test_point_in_ring_handles_edge_crossings():
    square = [[0, 0], [2, 0], [2, 2], [0, 2], [0, 0]]

    assert _point_in_ring(1, 1, square)
    assert not _point_in_ring(3, 1, square)


def test_live_and_playback_apply_team_scope_and_return_zone_names(client, rbac_tokens, session):
    rep = User.query.filter_by(email="rbac.sales@example.test").one()
    leader = User.query.filter_by(email="leave.manager3@example.test").one()
    department = Department.query.filter_by(name="Sales & Marketing").one()
    now = datetime.now(timezone.utc).replace(tzinfo=None)
    territory = SalesTrackingTerritory(
        name="North Route",
        department_id=department.id,
        team_leader_id=leader.id,
        created_by_id=leader.id,
        boundary={
            "type": "Polygon",
            "coordinates": [[[35, -2], [37, -2], [37, 0], [35, 0], [35, -2]]],
        },
    )
    session.add(territory)
    session.flush()
    session.add(SalesTrackingPing(
        user_id=rep.id,
        department_id=department.id,
        territory_id=territory.id,
        latitude=-1,
        longitude=36,
        recorded_at=now,
        activity_status="MOVING",
    ))
    session.commit()
    headers = {"Authorization": f"Bearer {rbac_tokens['team_leader']}"}

    live = client.get("/api/tracking/live", headers=headers)
    assert live.status_code == 200
    live_rep = live.get_json()["data"]["reps"][0]
    assert live_rep["rep_id"] == rep.id
    assert live_rep["zone_name"] == territory.name

    playback_date = now.replace(tzinfo=timezone.utc).astimezone(
        ZoneInfo("Africa/Nairobi")
    ).date().isoformat()
    playback = client.get(
        f"/api/tracking/playback?date={playback_date}&zone_id={territory.id}",
        headers=headers,
    )
    assert playback.status_code == 200
    playback_rep = playback.get_json()["data"]["reps"][0]
    assert playback_rep["rep_id"] == rep.id
    assert playback_rep["zone_name"] == territory.name
    assert playback_rep["breadcrumbs"][0]["zone_name"] == territory.name
