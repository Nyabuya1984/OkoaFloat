import csv
import io
from datetime import date, datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

from openpyxl import Workbook, load_workbook

from app.api.sales import _appointment_availability_error
from app.extensions import db
from app.models import (
    SalesAppointment,
    SalesAppointmentReminderDelivery,
    SalesDailyReport,
    User,
)


def _headers(token):
    return {"Authorization": f"Bearer {token}"}


def _report(employee, category, outcome, name, documents=None):
    return SalesDailyReport(
        employee_id=employee.id,
        created_by_id=employee.id,
        department=employee.department,
        agent_name=name,
        business_location="Nairobi",
        date_visited=date(2026, 10, 20),
        registration_date=date(2026, 10, 20) if outcome == "ready_to_register" else None,
        customer_type=category,
        outcome=outcome,
        visit_mode="field_visit",
        witness_name="Witness" if outcome == "ready_to_register" else None,
        witness_id_number="W-100" if outcome == "ready_to_register" else None,
        witness_phone="0711000000" if outcome == "ready_to_register" else None,
        documents=documents or {},
        report_data={
            "new_client": True,
            "registration_status": "INCOMPLETE" if outcome == "ready_to_register" else None,
        },
    )


def test_sales_manager_can_archive_and_restore_visit_reports(client, app, rbac_tokens):
    with app.app_context():
        employee = User.query.filter_by(email="rbac.sales@example.test").one()
        report = _report(employee, "agent", "interested", "Archive Workflow Shop")
        db.session.add(report)
        db.session.commit()
        report_id = report.id

    manager_headers = _headers(rbac_tokens["general_manager"])
    archived = client.post(
        "/api/sales/reports/archive",
        headers=manager_headers,
        json={"report_ids": [report_id]},
    )
    assert archived.status_code == 200, archived.get_json()
    assert archived.get_json()["data"] == {
        "report_ids": [report_id],
        "archived_count": 1,
    }

    active_reports = client.get("/api/sales/reports", headers=manager_headers)
    archived_reports = client.get(
        "/api/sales/reports?archived=true",
        headers=manager_headers,
    )
    assert active_reports.status_code == 200
    assert report_id not in {row["id"] for row in active_reports.get_json()["data"]}
    assert [row["id"] for row in archived_reports.get_json()["data"]] == [report_id]

    denied = client.post(
        "/api/sales/reports/archive",
        headers=_headers(rbac_tokens["sales"]),
        json={"report_ids": [report_id]},
    )
    assert denied.status_code == 403

    restored = client.post(
        f"/api/sales/reports/{report_id}/restore",
        headers=manager_headers,
    )
    assert restored.status_code == 200, restored.get_json()
    assert restored.get_json()["data"] == {"id": report_id, "is_archived": False}
    active_reports = client.get("/api/sales/reports", headers=manager_headers)
    assert report_id in {row["id"] for row in active_reports.get_json()["data"]}

    invalid_body = client.post(
        "/api/sales/reports/archive",
        headers=manager_headers,
        json=[report_id],
    )
    assert invalid_body.status_code == 422


def test_field_agent_analytics_is_date_filtered_and_scope_limited(client, app, rbac_tokens):
    with app.app_context():
        employee = User.query.filter_by(email="rbac.sales@example.test").one()
        db.session.add_all([
            _report(employee, "agent", "ready_to_register", "Incomplete Shop"),
            _report(
                employee, "sub_agent", "ready_to_register", "Complete Shop",
                documents={
                    "business_permit": True,
                    "individual_kra_pin": True,
                    "six_months_commission": True,
                    "subagent_agent_contract": True,
                    "owner_national_id": True,
                    "sign_contract": True,
                },
            ),
            SalesDailyReport(
                employee_id=employee.id,
                agent_name="Outside date",
                business_location="Nairobi",
                date_visited=date(2026, 9, 1),
                customer_type="agent",
                outcome="interested",
                visit_mode="field_visit",
                documents={},
                report_data={"new_client": True},
            ),
        ])
        db.session.commit()

    response = client.get(
        "/api/sales/analytics/field-agents?from=2026-10-01&to=2026-10-31",
        headers=_headers(rbac_tokens["sales"]),
    )
    assert response.status_code == 200, response.get_json()
    result = response.get_json()["data"]
    assert result["scope"] == "mine"
    assert result["totals"] == {
        "visits": 2,
        "eligible_visits": 2,
        "registrations_started": 2,
        "complete": 1,
        "incomplete": 1,
    }
    agent = result["agents"][0]
    assert agent["by_category"]["agent"]["incomplete"] == 1
    assert agent["by_category"]["sub_agent"]["complete"] == 1
    assert agent["completion_rate"] == 50
    assert result["incomplete_visits"][0]["missing_requirements"]
    csv_export = client.get(
        "/api/sales/analytics/field-agents/export.csv?from=2026-10-01&to=2026-10-31",
        headers=_headers(rbac_tokens["sales"]),
    )
    assert csv_export.status_code == 200
    assert "employee_id,employee_name,category,visits" in csv_export.get_data(as_text=True)
    assert "sub_agent" in csv_export.get_data(as_text=True)

    xlsx_export = client.get(
        "/api/sales/analytics/field-agents/export.xlsx?from=2026-10-01&to=2026-10-31",
        headers=_headers(rbac_tokens["sales"]),
    )
    assert xlsx_export.status_code == 200
    export_book = load_workbook(io.BytesIO(xlsx_export.data), read_only=True, data_only=True)
    export_rows = list(export_book.active.iter_rows(values_only=True))
    export_book.close()
    assert export_rows[0][0:3] == ("employee_id", "employee_name", "category")
    assert any(row[2] == "sub_agent" and row[3] == 1 for row in export_rows[1:])

    team_response = client.get(
        "/api/sales/analytics/field-agents?from=2026-10-01&to=2026-10-31",
        headers=_headers(rbac_tokens["department_manager"]),
    )
    assert team_response.status_code == 200
    assert team_response.get_json()["data"]["scope"] == "team"
    assert team_response.get_json()["data"]["totals"]["visits"] == 2

    org_response = client.get(
        "/api/sales/analytics/field-agents?from=2026-10-01&to=2026-10-31",
        headers=_headers(rbac_tokens["general_manager"]),
    )
    assert org_response.status_code == 200
    assert org_response.get_json()["data"]["scope"] == "org"
    assert org_response.get_json()["data"]["totals"]["visits"] == 2


def test_field_agent_calendar_returns_scoped_year_visits_and_appointments(
    client, app, rbac_tokens
):
    with app.app_context():
        employee = User.query.filter_by(email="rbac.sales@example.test").one()
        complete_report = _report(
            employee, "sub_agent", "ready_to_register", "Calendar Complete Shop",
            documents={
                "business_permit": True,
                "individual_kra_pin": True,
                "six_months_commission": True,
                "subagent_agent_contract": True,
                "owner_national_id": True,
                "sign_contract": True,
            },
        )
        complete_report.date_visited = date(2026, 11, 25)
        complete_report.visit_mode = "other_report"
        incomplete_report = _report(
            employee, "agent", "ready_to_register", "Calendar Incomplete Shop"
        )
        incomplete_report.date_visited = date(2026, 11, 25)
        db.session.add_all([complete_report, incomplete_report])
        db.session.flush()
        db.session.add(SalesAppointment(
            report_id=incomplete_report.id,
            employee_id=employee.id,
            client_name="Calendar Incomplete Shop",
            business_name="Calendar Incomplete Shop",
            client_phone="+254700000001",
            representative_name=employee.full_name,
            representative_phone=employee.phone_number,
            start_at_utc=datetime(2026, 11, 26, 7, 0),
            end_at_utc=datetime(2026, 11, 26, 7, 30),
            timezone_name="Africa/Nairobi",
            status="scheduled",
            channel="in_person",
        ))
        incomplete_report_id = incomplete_report.id
        db.session.commit()
        employee_id = employee.id

    headers = _headers(rbac_tokens["sales"])
    directory = client.get(
        "/api/sales/analytics/field-agents/calendar?year=2026",
        headers=headers,
    )
    assert directory.status_code == 200, directory.get_json()
    directory_data = directory.get_json()["data"]
    assert directory_data["employees"] == [{"id": employee_id, "name": "RBAC sales"}]
    assert directory_data["visits"] == []

    calendar = client.get(
        "/api/sales/analytics/field-agents/calendar"
        f"?year=2026&employee_id={employee_id}",
        headers=headers,
    )
    assert calendar.status_code == 200, calendar.get_json()
    calendar_data = calendar.get_json()["data"]
    assert [visit["status"] for visit in calendar_data["visits"]] == [
        "complete", "incomplete",
    ]
    assert [visit["category"] for visit in calendar_data["visits"]] == [
        "sub_agent", "agent",
    ]
    assert len(calendar_data["appointments"]) == 1
    appointment = calendar_data["appointments"][0]
    assert appointment == {
        "id": appointment["id"],
        "report_id": incomplete_report_id,
        "date": "2026-11-26",
        "time": "10:00",
        "client_name": "Calendar Incomplete Shop",
        "business_name": "Calendar Incomplete Shop",
        "status": "scheduled",
        "channel": "in_person",
        "location": "",
        "meeting_link": None,
    }
    assert client.get(
        "/api/sales/analytics/field-agents/calendar?year=10000",
        headers=headers,
    ).status_code == 422
    assert client.get(
        "/api/sales/analytics/field-agents/calendar?year=2026&employee_id=999999",
        headers=headers,
    ).status_code == 403


def test_incomplete_registration_recovery_completes_and_notifies_scope(
    client, app, rbac_tokens
):
    with app.app_context():
        employee = User.query.filter_by(email="rbac.sales@example.test").one()
        report = _report(employee, "agent", "ready_to_register", "Recovery Shop")
        report.contact_phone = "0712345678"
        db.session.add(report)
        db.session.commit()
        report_id = report.id

    employee_headers = _headers(rbac_tokens["sales"])
    tasks = client.get(
        "/api/sales/reports/recovery-follow-ups", headers=employee_headers
    )
    assert tasks.status_code == 200
    assert tasks.get_json()["data"][0]["report_id"] == report_id
    assert tasks.get_json()["data"][0]["has_contact_phone"] is True
    assert "certificate_of_incorporation" in tasks.get_json()["data"][0]["missing_requirements"]

    update = client.patch(
        f"/api/sales/reports/{report_id}/recovery-follow-up",
        headers=employee_headers,
        json={
            "documents": {
                "certificate_of_incorporation": True,
                "company_kra_pin": True,
                "six_months_commission": True,
                "owners_directors_national_ids": True,
                "cr12_directors": True,
            },
            "notes": "Documents verified at the outlet.",
        },
    )
    assert update.status_code == 200, update.get_json()
    assert update.get_json()["data"]["status"] == "COMPLETE"
    assert update.get_json()["data"]["follow_up"]["status"] == "completed"
    assert client.get(
        "/api/sales/reports/recovery-follow-ups", headers=employee_headers
    ).get_json()["data"] == []


def test_appointment_actions_can_reschedule_complete_and_reject_invalid_dates(
    client, app, rbac_tokens, admin_token
):
    first_date = date.today() + timedelta(days=30)
    scheduled_date = first_date + timedelta(days=1)
    rescheduled_date = first_date + timedelta(days=2)
    with app.app_context():
        employee = User.query.filter_by(email="rbac.sales@example.test").one()
        report = _report(employee, "agent", "appointment", "Appointment Shop")
        report.business_owner_name = "Appointment Owner"
        report.contact_phone = "0712345678"
        report.report_data = {
            "new_client": True,
            "interest_status": "interested",
            "interest_next_step": "appointment",
            "appointment_date": first_date.isoformat(),
            "appointment_time": "14:30",
            "appointment_status": "scheduled",
        }
        db.session.add(report)
        db.session.commit()
        report_id = report.id

    headers = _headers(rbac_tokens["sales"])
    scheduled = client.patch(
        f"/api/sales/reports/{report_id}/appointment",
        headers=headers,
        json={
            "status": "scheduled",
            "appointment_date": scheduled_date.isoformat(),
            "appointment_time": "15:45",
        },
    )
    assert scheduled.status_code == 200, scheduled.get_json()
    assert scheduled.get_json()["data"]["appointment_date"] == scheduled_date.isoformat()
    assert scheduled.get_json()["data"]["appointment_time"] == "15:45"
    assert scheduled.get_json()["data"]["appointment_status"] == "rescheduled"
    expected_start = datetime.combine(
        scheduled_date,
        time(15, 45),
        tzinfo=ZoneInfo("Africa/Nairobi"),
    ).astimezone(timezone.utc)
    appointment_data = scheduled.get_json()["data"]["appointment"]
    assert appointment_data["start_at_utc"] == expected_start.isoformat().replace("+00:00", "Z")
    assert appointment_data["end_at_utc"] == (expected_start + timedelta(minutes=30)).isoformat().replace("+00:00", "Z")

    with app.app_context():
        appointment = SalesAppointment.query.filter_by(report_id=report_id).one()
        db.session.add(SalesAppointmentReminderDelivery(
            appointment_id=appointment.id,
            scheduled_start_at_utc=appointment.start_at_utc,
            recipient_role="client",
            recipient_name="Appointment Owner",
            phone_number="0712345678",
            channel="sms",
            message="Appointment reminder",
            status="queued",
        ))
        employee = User.query.filter_by(email="rbac.sales@example.test").one()
        conflict = _report(employee, "agent", "appointment", "Conflicting Shop")
        conflict.business_owner_name = "Conflicting Owner"
        conflict.contact_phone = "0712345679"
        conflict.report_data = {
            "new_client": True,
            "interest_status": "interested",
            "interest_next_step": "appointment",
            "appointment_date": scheduled_date.isoformat(),
            "appointment_time": "15:45",
        }
        db.session.add(conflict)
        db.session.commit()
        conflict_error = _appointment_availability_error(
            employee.id,
            appointment.start_at_utc,
            appointment.end_at_utc,
            exclude_report_id=conflict.id,
        )
        assert conflict_error == "The representative already has an appointment during that time"
        db.session.rollback()

    rescheduled = client.patch(
        f"/api/sales/reports/{report_id}/appointment",
        headers=headers,
        json={
            "status": "rescheduled",
            "appointment_date": rescheduled_date.isoformat(),
            "appointment_time": "16:15",
        },
    )
    assert rescheduled.status_code == 200, rescheduled.get_json()
    assert rescheduled.get_json()["data"]["appointment_status"] == "rescheduled"
    assert rescheduled.get_json()["data"]["appointment"]["reminder_status"] == "pending"
    with app.app_context():
        delivery = SalesAppointmentReminderDelivery.query.filter_by(
            appointment_id=SalesAppointment.query.filter_by(report_id=report_id).one().id,
            recipient_role="client",
        ).one()
        assert delivery.status == "cancelled"

    representative_reminder = client.patch(
        f"/api/sales/reports/{report_id}/appointment",
        headers=headers,
        json={
            "status": "rescheduled",
            "appointment_date": rescheduled_date.isoformat(),
            "appointment_time": "16:15",
            "custom_reminder_at": (
                f"{(rescheduled_date - timedelta(days=1)).isoformat()}T18:30"
            ),
        },
    )
    assert representative_reminder.status_code == 200, representative_reminder.get_json()
    assert representative_reminder.get_json()["data"]["appointment"]["reminder_schedule_override_by"] == "representative"
    assert representative_reminder.get_json()["data"]["appointment"]["custom_reminder_at"].startswith(
        f"{(rescheduled_date - timedelta(days=1)).isoformat()}T18:30"
    )

    administrator_reminder = client.patch(
        f"/api/sales/reports/{report_id}/appointment",
        headers=_headers(admin_token),
        json={
            "status": "rescheduled",
            "appointment_date": rescheduled_date.isoformat(),
            "appointment_time": "16:15",
            "custom_reminder_at": (
                f"{(rescheduled_date - timedelta(days=1)).isoformat()}T19:00"
            ),
        },
    )
    assert administrator_reminder.status_code == 200, administrator_reminder.get_json()
    assert administrator_reminder.get_json()["data"]["appointment"]["reminder_schedule_override_by"] == "system_admin"

    locked_reminder = client.patch(
        f"/api/sales/reports/{report_id}/appointment",
        headers=headers,
        json={
            "status": "rescheduled",
            "appointment_date": rescheduled_date.isoformat(),
            "appointment_time": "16:15",
            "custom_reminder_at": (
                f"{(rescheduled_date - timedelta(days=1)).isoformat()}T19:30"
            ),
        },
    )
    assert locked_reminder.status_code == 403

    cleared_reminder = client.patch(
        f"/api/sales/reports/{report_id}/appointment",
        headers=_headers(admin_token),
        json={
            "status": "rescheduled",
            "appointment_date": rescheduled_date.isoformat(),
            "appointment_time": "16:15",
            "custom_reminder_at": None,
        },
    )
    assert cleared_reminder.status_code == 200, cleared_reminder.get_json()
    assert cleared_reminder.get_json()["data"]["appointment"]["custom_reminder_at"] is None
    assert cleared_reminder.get_json()["data"]["appointment"]["reminder_schedule_override_by"] is None

    completed = client.patch(
        f"/api/sales/reports/{report_id}/appointment",
        headers=headers,
        json={"status": "completed"},
    )
    assert completed.status_code == 200, completed.get_json()
    assert completed.get_json()["data"]["appointment_status"] == "completed"

    archived = client.patch(
        f"/api/sales/reports/{report_id}/appointment/archive",
        headers=_headers(rbac_tokens["team_leader"]),
        json={"archived": True},
    )
    assert archived.status_code == 200, archived.get_json()
    assert archived.get_json()["data"]["appointment"]["archived_at"]

    restored = client.patch(
        f"/api/sales/reports/{report_id}/appointment/archive",
        headers=_headers(rbac_tokens["team_leader"]),
        json={"archived": False},
    )
    assert restored.status_code == 200, restored.get_json()
    assert restored.get_json()["data"]["appointment"]["archived_at"] is None

    invalid = client.patch(
        f"/api/sales/reports/{report_id}/appointment",
        headers=headers,
        json={
            "status": "scheduled",
            "appointment_date": "not-a-date",
            "appointment_time": "15:45",
        },
    )
    assert invalid.status_code == 422


def test_sales_management_can_decide_appointments_once_and_rejection_needs_reason(
    client,
    app,
    rbac_tokens,
):
    with app.app_context():
        employee = User.query.filter_by(email="rbac.sales@example.test").one()
        report_ids = []
        for index in range(3):
            appointment_date = date.today() + timedelta(days=30 + index)
            report = _report(
                employee,
                "agent",
                "appointment",
                f"Approval Shop {index}",
            )
            report.business_owner_name = f"Approval Owner {index}"
            report.contact_phone = f"071234567{index}"
            report.report_data = {
                "new_client": True,
                "interest_status": "interested",
                "interest_next_step": "appointment",
                "appointment_date": appointment_date.isoformat(),
                "appointment_time": "14:30",
                "appointment_status": "scheduled",
            }
            db.session.add(report)
            db.session.flush()
            report_ids.append(report.id)
        db.session.commit()

    sales_headers = _headers(rbac_tokens["sales"])
    for report_id, day in zip(report_ids, range(30, 33)):
        schedule_date = (date.today() + timedelta(days=day)).isoformat()
        scheduled = client.patch(
            f"/api/sales/reports/{report_id}/appointment",
            headers=sales_headers,
            json={
                "status": "scheduled",
                "appointment_date": schedule_date,
                "appointment_time": "14:30",
            },
        )
        assert scheduled.status_code == 200, scheduled.get_json()
        assert scheduled.get_json()["data"]["appointment"]["approval_status"] == "pending"

    unauthorized = client.post(
        f"/api/sales/reports/{report_ids[0]}/appointment/approval",
        headers=sales_headers,
        json={"decision": "approved"},
    )
    assert unauthorized.status_code == 403

    team_leader_headers = _headers(rbac_tokens["team_leader"])
    missing_reason = client.post(
        f"/api/sales/reports/{report_ids[0]}/appointment/approval",
        headers=team_leader_headers,
        json={"decision": "rejected"},
    )
    assert missing_reason.status_code == 422
    assert "reason is required" in missing_reason.get_json()["error"]["message"]

    rejected = client.post(
        f"/api/sales/reports/{report_ids[0]}/appointment/approval",
        headers=team_leader_headers,
        json={
            "decision": "rejected",
            "rejection_reason": "Client documents are incomplete.",
        },
    )
    assert rejected.status_code == 200, rejected.get_json()
    assert rejected.get_json()["data"]["appointment"]["approval_status"] == "rejected"
    assert rejected.get_json()["data"]["appointment"]["approval_rejection_reason"] == (
        "Client documents are incomplete."
    )
    assert rejected.get_json()["data"]["appointment"]["approval_decided_by_name"] == (
        "Leave Test Team Leader"
    )
    assert rejected.get_json()["data"]["appointment"]["approval_decided_by_designation"] == (
        "Team Leader"
    )

    department_manager_approval = client.post(
        f"/api/sales/reports/{report_ids[1]}/appointment/approval",
        headers=_headers(rbac_tokens["department_manager"]),
        json={"decision": "approved"},
    )
    assert department_manager_approval.status_code == 200, department_manager_approval.get_json()
    assert department_manager_approval.get_json()["data"]["appointment"]["approval_status"] == "approved"

    general_manager_approval = client.post(
        f"/api/sales/reports/{report_ids[2]}/appointment/approval",
        headers=_headers(rbac_tokens["general_manager"]),
        json={"decision": "approved"},
    )
    assert general_manager_approval.status_code == 200, general_manager_approval.get_json()
    general_manager_appointment = general_manager_approval.get_json()["data"]["appointment"]
    assert general_manager_appointment["approval_decided_by_name"] == (
        "Leave Test General Manager"
    )
    assert general_manager_appointment["approval_decided_by_designation"] == (
        "General Manager"
    )

    duplicate_decision = client.post(
        f"/api/sales/reports/{report_ids[0]}/appointment/approval",
        headers=_headers(rbac_tokens["general_manager"]),
        json={"decision": "approved"},
    )
    assert duplicate_decision.status_code == 409
    assert "already been rejected" in duplicate_decision.get_json()["error"]["message"]


def test_due_appointment_auto_approves_before_a_late_rejection(
    client,
    app,
    rbac_tokens,
):
    with app.app_context():
        employee = User.query.filter_by(email="rbac.sales@example.test").one()
        report = _report(employee, "agent", "appointment", "Due Approval Shop")
        report.business_owner_name = "Due Approval Owner"
        report.contact_phone = "0712345678"
        report.report_data = {
            "new_client": True,
            "interest_status": "interested",
            "interest_next_step": "appointment",
            "appointment_date": (date.today() - timedelta(days=1)).isoformat(),
            "appointment_time": "14:30",
            "appointment_status": "scheduled",
        }
        db.session.add(report)
        db.session.flush()
        start_at_utc = datetime.now(timezone.utc).replace(tzinfo=None) - timedelta(minutes=1)
        appointment = SalesAppointment(
            report_id=report.id,
            employee_id=employee.id,
            client_name=report.business_owner_name,
            business_name=report.agent_name,
            client_phone=report.contact_phone,
            representative_name=employee.full_name,
            representative_phone=employee.phone_number or employee.contact_phone,
            start_at_utc=start_at_utc,
            end_at_utc=start_at_utc + timedelta(minutes=30),
            timezone_name="Africa/Nairobi",
            channel="in_person",
            location="Nairobi",
            status="scheduled",
        )
        db.session.add(appointment)
        db.session.commit()
        report_id = report.id
        appointment_id = appointment.id

    late_rejection = client.post(
        f"/api/sales/reports/{report_id}/appointment/approval",
        headers=_headers(rbac_tokens["team_leader"]),
        json={
            "decision": "rejected",
            "rejection_reason": "Late review",
        },
    )
    assert late_rejection.status_code == 409
    assert "automatically approved" in late_rejection.get_json()["error"]["message"]
    with app.app_context():
        appointment = db.session.get(SalesAppointment, appointment_id)
        assert appointment.approval_status == "approved"
        assert appointment.approval_rejection_reason is None


def test_referral_follow_up_can_be_completed_and_reopened(client, app, rbac_tokens):
    with app.app_context():
        employee = User.query.filter_by(email="rbac.sales@example.test").one()
        report = _report(employee, "agent", "existing", "Referral Shop")
        report.report_data = {
            "new_client": False,
            "referral_count": "2",
            "referral_name": "Referral Contact",
        }
        db.session.add(report)
        db.session.commit()
        report_id = report.id

    headers = _headers(rbac_tokens["sales"])
    completed = client.patch(
        f"/api/sales/reports/{report_id}/referral-follow-up",
        headers=headers,
        json={
            "status": "completed",
            "due_date": "2026-11-02",
            "notes": "Called the referral and shared product details.",
        },
    )
    assert completed.status_code == 200, completed.get_json()
    follow_up = completed.get_json()["data"]["referral_follow_up"]
    assert follow_up["status"] == "completed"
    assert follow_up["due_date"] == "2026-11-02"
    assert follow_up["notes"] == "Called the referral and shared product details."
    assert follow_up["completed_at"]

    reopened = client.patch(
        f"/api/sales/reports/{report_id}/referral-follow-up",
        headers=headers,
        json={"status": "open"},
    )
    assert reopened.status_code == 200, reopened.get_json()
    follow_up = reopened.get_json()["data"]["referral_follow_up"]
    assert follow_up["status"] == "open"
    assert follow_up["due_date"] == "2026-11-02"
    assert follow_up["notes"] == "Called the referral and shared product details."
    assert "completed_at" not in follow_up


def test_xlsx_template_export_and_import_use_the_report_contract(
    client, app, rbac_tokens
):
    headers = _headers(rbac_tokens["sales"])
    template = client.get("/api/sales/reports/template.xlsx", headers=headers)
    assert template.status_code == 200
    workbook = load_workbook(io.BytesIO(template.data), read_only=True, data_only=True)
    columns = list(next(workbook.active.iter_rows(values_only=True)))
    assert {"agent_name", "date_visited", "customer_type", "outcome"} <= set(columns)
    workbook.close()

    output = io.BytesIO()
    workbook = Workbook()
    sheet = workbook.active
    sheet.append(["agent_name", "date_visited", "customer_type", "outcome", "visit_mode"])
    sheet.append(["Imported Agent", "2026-10-25", "agent", "interested", "field_visit"])
    workbook.save(output)
    output.seek(0)
    imported = client.post(
        "/api/sales/reports/import",
        headers=headers,
        data={"file": (output, "reports.xlsx")},
        content_type="multipart/form-data",
    )
    assert imported.status_code == 201, imported.get_json()
    assert imported.get_json()["data"]["created"] == 1

    exported = client.get("/api/sales/reports/export.xlsx", headers=headers)
    assert exported.status_code == 200
    workbook = load_workbook(io.BytesIO(exported.data), read_only=True, data_only=True)
    rows = list(workbook.active.iter_rows(values_only=True))
    workbook.close()
    assert rows[0] == tuple(columns)
    assert any("Imported Agent" in row for row in rows[1:])


def test_invalid_report_import_is_atomic(client, rbac_tokens):
    output = io.StringIO()
    writer = csv.DictWriter(output, fieldnames=["agent_name", "date_visited", "customer_type", "outcome"])
    writer.writeheader()
    writer.writerow({"agent_name": "Valid Agent", "date_visited": "2026-10-25", "customer_type": "agent", "outcome": "interested"})
    writer.writerow({"agent_name": "Invalid Agent", "date_visited": "not-a-date", "customer_type": "agent", "outcome": "interested"})
    response = client.post(
        "/api/sales/reports/import",
        headers=_headers(rbac_tokens["sales"]),
        data={"file": (io.BytesIO(output.getvalue().encode()), "reports.csv")},
        content_type="multipart/form-data",
    )
    assert response.status_code == 422
    assert response.get_json()["data"]["created"] == 0
