import io
import zipfile
from datetime import date, timedelta

from openpyxl import load_workbook

from app.extensions import db
from app.models import (
    AuditLog,
    DepartmentAssignmentHistory,
    MFloatMessageTemplate,
    SalesDailyReport,
    User,
)
from app.utils.rbac import assign_user_role


def _headers(token):
    return {"Authorization": f"Bearer {token}"}


def test_registration_analytics_permission_filters_and_record_pagination(
    client, app, rbac_tokens
):
    with app.app_context():
        employee = User.query.filter_by(email="rbac.sales@example.test").one()
        complete_documents = {
            "certificate_of_incorporation": True,
            "company_kra_pin": "yes",
            "six_months_commission": 1,
            "owners_directors_national_ids": "true",
            "cr12_directors": True,
        }
        db.session.add_all([
            SalesDailyReport(
                employee_id=employee.id,
                agent_name=f"Complete Shop {index}",
                business_location="Nairobi",
                date_visited=date(2026, 4, 3),
                registration_date=date(2026, 4, 3),
                completion_date=date(2026, 4, 4),
                customer_type="agent",
                outcome="ready_to_register",
                documents=complete_documents,
                witness_name="Witness",
                witness_id_number="SECRET-ID",
                witness_phone="SECRET-PHONE",
                report_data={"registration_status": "INCOMPLETE"},
            )
            for index in range(2)
        ])
        db.session.add(SalesDailyReport(
            employee_id=employee.id,
            agent_name="Existing Shop",
            business_location="Nairobi",
            date_visited=date(2026, 4, 3),
            customer_type="agent",
            outcome="existing",
            documents={},
            report_data={},
        ))
        db.session.commit()

    denied = client.get(
        "/api/sales/analytics/registrations",
        headers=_headers(rbac_tokens["customer_care"]),
    )
    assert denied.status_code == 403

    headers = _headers(rbac_tokens["sales"])
    analytics = client.get(
        "/api/sales/analytics/registrations?from=2026-04-01&to=2026-04-30"
        "&category=agent&year=2026&month=4",
        headers=headers,
    )
    assert analytics.status_code == 200, analytics.get_json()
    totals = analytics.get_json()["data"]["daily"]["totals"]
    assert totals["visited"] == 2
    assert totals["complete"] == 2
    assert totals["total_registrations"] == 2

    first_page = client.get(
        "/api/sales/analytics/registration-records?visit_date=2026-04-03"
        "&category=agent&status=complete&page=1&per_page=1",
        headers=headers,
    )
    payload = first_page.get_json()["data"]
    assert first_page.status_code == 200
    assert payload["total_rows"] == 2
    assert len(payload["rows"]) == 1
    assert "witness_id_number" in payload["rows"][0]
    assert payload["rows"][0]["completion_date"] == "2026-04-04"

    second_page = client.get(
        "/api/sales/analytics/registration-records?visit_date=2026-04-03"
        "&category=agent&status=complete&page=2&per_page=1",
        headers=headers,
    )
    assert second_page.get_json()["data"]["rows"][0]["id"] != payload["rows"][0]["id"]


def test_registration_analytics_rejects_invalid_filters(client, rbac_tokens):
    response = client.get(
        "/api/sales/analytics/registrations?month=13",
        headers=_headers(rbac_tokens["sales"]),
    )
    assert response.status_code == 422
    assert response.get_json()["error"]["message"]


def test_registration_records_include_legacy_report_data_details(
    client, app, rbac_tokens
):
    with app.app_context():
        employee = User.query.filter_by(email="rbac.sales@example.test").one()
        db.session.add(SalesDailyReport(
            employee_id=employee.id,
            agent_name="",
            business_location=None,
            date_visited=date(2026, 4, 8),
            registration_date=None,
            customer_type="agent",
            outcome="interested",
            documents={},
            report_data={
                "agent_name": "Kiambukuta Mamu",
                "business_location": "Nairobi",
                "registration_date": "2026-04-08",
                "documents": {"company_kra_pin": True},
                "witness_name": "Witness",
                "witness_id_number": "ID-1",
                "witness_phone": "0700000000",
            },
        ))
        db.session.commit()

    response = client.get(
        "/api/sales/analytics/registration-records?metric=incomplete"
        "&visit_date=2026-04-08",
        headers=_headers(rbac_tokens["sales"]),
    )
    assert response.status_code == 200, response.get_json()
    rows = response.get_json()["data"]["rows"]
    assert len(rows) == 1
    assert rows[0]["agent_name"] == "Kiambukuta Mamu"
    assert rows[0]["business_location"] == "Nairobi"
    assert rows[0]["registration_date"] == "2026-04-08"
    assert next(doc for doc in rows[0]["documents"] if doc["key"] == "company_kra_pin")["submitted"]


def test_manager_performance_and_reports_are_scoped_to_sales_hierarchy(
    client, app, rbac_tokens, admin_token
):
    with app.app_context():
        employee = User.query.filter_by(email="rbac.sales@example.test").one()
        department_manager = User.query.filter_by(
            email="leave.manager2@example.test"
        ).one()
        department_id = employee.department_id
        other_employee = User(
            employee_id="RBAC-SALES-OTHER",
            full_name="Other Sales Employee",
            email="rbac.sales.other@example.test",
            phone_number="+254700001099",
            role="employee",
            department="Sales & Marketing",
            department_id=department_id,
            manager_id=department_manager.id,
            is_active=True,
            account_status="approved",
        )
        other_employee.set_password("RBAC-Test-Password!")
        db.session.add(other_employee)
        db.session.flush()
        assign_user_role(other_employee, "sales")
        db.session.add(DepartmentAssignmentHistory(
            user_id=other_employee.id,
            department_id=department_id,
            department_name="Sales & Marketing",
            organizational_role="field_agent",
        ))
        db.session.add(SalesDailyReport(
            employee_id=employee.id,
            agent_name="Completed Shop",
            business_location="Nairobi",
            date_visited=date(2026, 4, 3),
            registration_date=date(2026, 4, 3),
            completion_date=date(2026, 4, 4),
            customer_type="agent",
            outcome="ready_to_register",
            documents={
                "certificate_of_incorporation": True,
                "company_kra_pin": True,
                "six_months_commission": True,
                "owners_directors_national_ids": True,
                "cr12_directors": True,
            },
            witness_name="Witness",
            witness_id_number="ID-1",
            witness_phone="0700000000",
            contact_phone="+254700001097",
            report_data={},
        ))
        db.session.add(SalesDailyReport(
            employee_id=other_employee.id,
            agent_name="Other Employee Shop",
            business_location="Nairobi",
            date_visited=date(2026, 4, 3),
            customer_type="agent",
            outcome="ready_to_register",
            documents={},
            contact_phone="+254700001098",
            report_data={},
        ))
        db.session.commit()
        employee_id = employee.id

    team_headers = _headers(rbac_tokens["team_leader"])
    employee_performance = client.get(
        "/api/sales/analytics/employee-performance",
        headers=_headers(rbac_tokens["sales"]),
    )
    assert employee_performance.status_code == 403

    performance = client.get(
        "/api/sales/analytics/employee-performance"
        "?from=2026-04-01&to=2026-04-07&category=agent",
        headers=team_headers,
    )
    assert performance.status_code == 200, performance.get_json()
    performance_data = performance.get_json()["data"]
    assert performance_data["date_basis"] == "completion_date"
    assert performance_data["total_complete"] == 1
    assert len(performance_data["rows"]) == 1
    assert performance_data["rows"][0]["employee_id"] == employee_id
    workbook_export = client.get(
        "/api/sales/analytics/employee-performance/export.xlsx"
        "?from=2026-04-01&to=2026-04-07&category=agent",
        headers=team_headers,
    )
    assert workbook_export.status_code == 200, workbook_export.get_json()
    with zipfile.ZipFile(io.BytesIO(workbook_export.data)) as workbook:
        assert any(
            name.startswith("xl/pivotTables/pivotTable") and name.endswith(".xml")
            for name in workbook.namelist()
        )
        workbook_xml = workbook.read("xl/workbook.xml").decode("utf-8")
        assert "Analysis &amp; Performance" in workbook_xml
        assert "Pivot Analysis" in workbook_xml
    individual_csv = client.get(
        "/api/sales/analytics/employee-performance/export.csv"
        f"?from=2026-04-01&to=2026-04-07&employee_id={employee_id}",
        headers=team_headers,
    )
    assert individual_csv.status_code == 200
    assert b"employee_id,employee_name" in individual_csv.data
    assert b"RBAC sales" in individual_csv.data
    assert b"Other Sales Employee" not in individual_csv.data
    individual_workbook_export = client.get(
        "/api/sales/analytics/employee-performance/export.xlsx"
        f"?from=2026-04-01&to=2026-04-07&employee_id={employee_id}",
        headers=team_headers,
    )
    assert individual_workbook_export.status_code == 200
    with zipfile.ZipFile(io.BytesIO(individual_workbook_export.data)) as workbook:
        assert any(
            name.startswith("xl/pivotTables/pivotTable") and name.endswith(".xml")
            for name in workbook.namelist()
        )
    individual_workbook = load_workbook(
        io.BytesIO(individual_workbook_export.data), data_only=True
    )
    assert individual_workbook.sheetnames[:2] == ["Registrations", "Pivot Analysis"]
    assert individual_workbook.active.title == "Registrations"
    assert individual_workbook["Registrations"]["F2"].value == "Completed Shop"
    assert individual_workbook["Pivot Analysis"].max_row >= 2
    registration_records = client.get(
        "/api/sales/analytics/registration-records?metric=complete",
        headers=team_headers,
    )
    assert registration_records.status_code == 200, registration_records.get_json()
    complete_record = registration_records.get_json()["data"]["rows"][0]
    assert complete_record["agent_name"] == "Completed Shop"
    assert complete_record["contact_phone"] == "+254700001097"
    team_reports = client.get("/api/sales/reports", headers=team_headers)
    assert team_reports.status_code == 200, team_reports.get_json()
    assert [row["agent_name"] for row in team_reports.get_json()["data"]] == [
        "Completed Shop"
    ]
    assert team_reports.get_json()["data"][0]["employee_name"] == "RBAC sales"
    team_name_filter = client.get(
        "/api/sales/reports?employee_name=rbac%20sales",
        headers=team_headers,
    )
    assert team_name_filter.status_code == 200
    assert [row["employee_name"] for row in team_name_filter.get_json()["data"]] == [
        "RBAC sales"
    ]
    team_v2_reports = client.get(
        "/api/sales/v2/reports?scope=team",
        headers=team_headers,
    )
    assert team_v2_reports.status_code == 200, team_v2_reports.get_json()
    assert [
        row["agent_name"] for row in team_v2_reports.get_json()["data"]["rows"]
    ] == ["Completed Shop"]
    assert team_v2_reports.get_json()["data"]["rows"][0]["employee_name"] == "RBAC sales"
    team_v2_name_filter = client.get(
        "/api/sales/v2/reports?scope=team&employee_name=rbac%20sales",
        headers=team_headers,
    )
    assert team_v2_name_filter.status_code == 200
    assert [
        row["employee_name"]
        for row in team_v2_name_filter.get_json()["data"]["rows"]
    ] == ["RBAC sales"]
    out_of_scope_name_filter = client.get(
        "/api/sales/v2/reports?scope=team&employee_name=Other",
        headers=team_headers,
    )
    assert out_of_scope_name_filter.status_code == 200
    assert out_of_scope_name_filter.get_json()["data"]["total_rows"] == 0
    team_v2_performance = client.get(
        "/api/sales/v2/performance/team?scope=team",
        headers=team_headers,
    )
    assert team_v2_performance.status_code == 200, team_v2_performance.get_json()
    assert [
        row["agent_id"]
        for row in team_v2_performance.get_json()["data"]["rows"]
    ] == [employee_id]

    employee_reports = client.get(
        "/api/sales/reports",
        headers=_headers(rbac_tokens["sales"]),
    )
    assert employee_reports.status_code == 200, employee_reports.get_json()
    assert [
        row["agent_name"] for row in employee_reports.get_json()["data"]
    ] == ["Completed Shop"]
    employee_team_scope = client.get(
        "/api/sales/v2/reports?scope=team",
        headers=_headers(rbac_tokens["sales"]),
    )
    assert employee_team_scope.status_code == 403

    department_performance = client.get(
        "/api/sales/analytics/employee-performance",
        headers=_headers(rbac_tokens["department_manager"]),
    )
    assert department_performance.status_code == 200, department_performance.get_json()
    department_rows = department_performance.get_json()["data"]["rows"]
    assert len(department_rows) == 2
    assert sum(row["complete"] == 0 for row in department_rows) == 1
    department_v2_reports = client.get(
        "/api/sales/v2/reports?scope=team",
        headers=_headers(rbac_tokens["department_manager"]),
    )
    assert department_v2_reports.status_code == 200, department_v2_reports.get_json()
    assert {
        row["agent_name"]
        for row in department_v2_reports.get_json()["data"]["rows"]
    } == {"Completed Shop", "Other Employee Shop"}
    assert {
        row["employee_name"]
        for row in department_v2_reports.get_json()["data"]["rows"]
    } == {"RBAC sales", "Other Sales Employee"}
    department_name_filter = client.get(
        "/api/sales/reports?employee_name=Other%20Sales",
        headers=_headers(rbac_tokens["department_manager"]),
    )
    assert department_name_filter.status_code == 200
    assert [
        row["employee_name"] for row in department_name_filter.get_json()["data"]
    ] == ["Other Sales Employee"]

    general_manager_org = client.get(
        "/api/sales/v2/registrations/org?scope=org",
        headers=_headers(rbac_tokens["general_manager"]),
    )
    assert general_manager_org.status_code == 200, general_manager_org.get_json()
    general_manager_performance = client.get(
        "/api/sales/analytics/employee-performance",
        headers=_headers(rbac_tokens["general_manager"]),
    )
    assert general_manager_performance.status_code == 200
    assert len(general_manager_performance.get_json()["data"]["rows"]) == 2
    general_manager_reports = client.get(
        "/api/sales/reports",
        headers=_headers(rbac_tokens["general_manager"]),
    )
    assert general_manager_reports.status_code == 200
    assert {
        row["employee_name"] for row in general_manager_reports.get_json()["data"]
    } == {"RBAC sales", "Other Sales Employee"}

    superadmin_performance = client.get(
        "/api/sales/analytics/employee-performance",
        headers=_headers(admin_token),
    )
    assert superadmin_performance.status_code == 200
    assert len(superadmin_performance.get_json()["data"]["rows"]) == 2

    drilldown = client.get(
        "/api/sales/analytics/registration-records"
        f"?metric=complete&employee_id={employee_id}"
        "&completion_from=2026-04-01&completion_to=2026-04-07",
        headers=team_headers,
    )
    assert drilldown.status_code == 200, drilldown.get_json()
    assert [row["agent_name"] for row in drilldown.get_json()["data"]["rows"]] == [
        "Completed Shop"
    ]


def test_employee_performance_excel_can_exclude_the_pivot_table(
    client, app, rbac_tokens, monkeypatch
):
    with app.app_context():
        employee = User.query.filter_by(email="rbac.sales@example.test").one()
        db.session.add(SalesDailyReport(
            employee_id=employee.id,
            agent_name="Pivot-free Shop",
            business_location="Nairobi",
            date_visited=date(2026, 4, 3),
            registration_date=date(2026, 4, 3),
            completion_date=date(2026, 4, 4),
            customer_type="agent",
            outcome="ready_to_register",
            documents={
                "certificate_of_incorporation": True,
                "company_kra_pin": True,
                "six_months_commission": True,
                "owners_directors_national_ids": True,
                "cr12_directors": True,
            },
            report_data={},
        ))
        db.session.commit()

    pivot_calls = []
    monkeypatch.setattr(
        "app.api.sales.add_native_registration_pivot",
        pivot_calls.append,
    )
    response = client.get(
        "/api/sales/analytics/employee-performance/export.xlsx"
        "?include_pivot_table=false",
        headers=_headers(rbac_tokens["team_leader"]),
    )
    assert response.status_code == 200, response.get_json()
    assert pivot_calls == []

    with zipfile.ZipFile(io.BytesIO(response.data)) as workbook:
        assert not any(name.startswith("xl/pivotTables/") for name in workbook.namelist())
    workbook = load_workbook(io.BytesIO(response.data), read_only=True, data_only=True)
    assert workbook.sheetnames == ["Registrations", "Analysis & Performance"]
    assert workbook.active.title == "Registrations"
    assert workbook["Registrations"]["F2"].value == "Pivot-free Shop"
    workbook.close()

    invalid_option = client.get(
        "/api/sales/analytics/employee-performance/export.xlsx"
        "?include_pivot_table=maybe",
        headers=_headers(rbac_tokens["team_leader"]),
    )
    assert invalid_option.status_code == 422


def test_manager_can_archive_and_restore_registration_reports(client, app, rbac_tokens):
    with app.app_context():
        employee = User.query.filter_by(email="rbac.sales@example.test").one()
        db.session.add_all([
            SalesDailyReport(
                employee_id=employee.id,
                agent_name="Archive Complete Shop",
                business_location="Nairobi",
                date_visited=date(2026, 4, 3),
                completion_date=date(2026, 4, 4),
                customer_type="agent",
                outcome="ready_to_register",
                documents={
                    "certificate_of_incorporation": True,
                    "company_kra_pin": True,
                    "six_months_commission": True,
                    "owners_directors_national_ids": True,
                    "cr12_directors": True,
                },
                witness_name="Witness",
                witness_id_number="ID-1",
                witness_phone="0700000000",
                report_data={},
            ),
            SalesDailyReport(
                employee_id=employee.id,
                agent_name="Archive Incomplete Shop",
                business_location="Nairobi",
                date_visited=date(2026, 4, 3),
                customer_type="sub_agent",
                outcome="ready_to_register",
                documents={},
                witness_name="",
                witness_id_number="",
                witness_phone="",
                report_data={},
            ),
        ])
        db.session.commit()
        employee_id = employee.id

    headers = _headers(rbac_tokens["team_leader"])
    archived = client.post(
        f"/api/sales/analytics/employee-performance/{employee_id}/archive"
        "?from=2026-04-01&to=2026-04-10",
        headers=headers,
    )
    assert archived.status_code == 200, archived.get_json()
    assert archived.get_json()["data"]["archived_count"] == 2

    active_performance = client.get(
        "/api/sales/analytics/employee-performance?from=2026-04-01&to=2026-04-10",
        headers=headers,
    )
    assert active_performance.status_code == 200, active_performance.get_json()
    active_row = next(
        row for row in active_performance.get_json()["data"]["rows"]
        if row["employee_id"] == employee_id
    )
    assert active_row["complete"] == 0
    assert active_row["incomplete"] == 0

    archive_view = client.get(
        "/api/sales/analytics/registration-records?metric=visited&archived=true"
        "&employee_id=" + str(employee_id),
        headers=headers,
    )
    assert archive_view.status_code == 200, archive_view.get_json()
    archived_rows = archive_view.get_json()["data"]["rows"]
    assert len(archived_rows) == 2
    assert all(row["is_archived"] for row in archived_rows)

    restored = client.post(
        f"/api/sales/analytics/registration-records/{archived_rows[0]['id']}/restore",
        headers=headers,
    )
    assert restored.status_code == 200, restored.get_json()
    assert restored.get_json()["data"]["is_archived"] is False

    remaining_archive = client.get(
        "/api/sales/analytics/registration-records?metric=visited&archived=true"
        "&employee_id=" + str(employee_id),
        headers=headers,
    )
    assert remaining_archive.get_json()["data"]["total_rows"] == 1


def test_record_detail_filters_weekday_outcome_and_unknown_document_state_is_pending(
    client, app, rbac_tokens
):
    with app.app_context():
        employee = User.query.filter_by(email="rbac.sales@example.test").one()
        db.session.add_all([
            SalesDailyReport(
                employee_id=employee.id,
                agent_name="Explicitly Pending",
                business_location="Nairobi",
                date_visited=date(2026, 4, 3),  # Friday; Monday=0.
                registration_date=date(2026, 4, 3),
                customer_type="agent",
                outcome="ready_to_register",
                documents={"company_kra_pin": False},
                report_data={},
            ),
            SalesDailyReport(
                employee_id=employee.id,
                agent_name="Unknown State",
                business_location="Nairobi",
                date_visited=date(2026, 4, 3),
                registration_date=date(2026, 4, 3),
                customer_type="agent",
                outcome="ready_to_register",
                documents={"company_kra_pin": "unknown"},
                report_data={},
            ),
            SalesDailyReport(
                employee_id=employee.id,
                agent_name="Different Outcome",
                business_location="Nairobi",
                date_visited=date(2026, 4, 3),
                customer_type="agent",
                outcome="appointment",
                documents={},
                report_data={},
            ),
        ])
        db.session.commit()

    headers = _headers(rbac_tokens["sales"])
    query = (
        "/api/sales/analytics/registration-records?day=4"
        "&outcome=ready_to_register&metric=document_pending"
        "&document=company_kra_pin"
    )
    pending = client.get(query, headers=headers)
    assert pending.status_code == 200, pending.get_json()
    rows = pending.get_json()["data"]["rows"]
    assert {row["agent_name"] for row in rows} == {"Explicitly Pending", "Unknown State"}

    submitted = client.get(
        query.replace("document_pending", "document_submitted"),
        headers=headers,
    )
    assert submitted.status_code == 200
    assert submitted.get_json()["data"]["total_rows"] == 0


def test_shared_appointment_filter_accepts_upcoming_and_past_and_outcome(
    client, app, rbac_tokens
):
    today = date.today()
    with app.app_context():
        employee = User.query.filter_by(email="rbac.sales@example.test").one()
        db.session.add_all([
            SalesDailyReport(
                employee_id=employee.id,
                agent_name="Future Appointment",
                business_location="Nairobi",
                date_visited=today,
                customer_type="agent",
                outcome="appointment",
                documents={},
                report_data={"appointment_date": (today + timedelta(days=1)).isoformat()},
            ),
            SalesDailyReport(
                employee_id=employee.id,
                agent_name="Past Appointment",
                business_location="Nairobi",
                date_visited=today,
                customer_type="agent",
                outcome="appointment",
                documents={},
                report_data={"appointment_date": (today - timedelta(days=1)).isoformat()},
            ),
            SalesDailyReport(
                employee_id=employee.id,
                agent_name="Other Outcome",
                business_location="Nairobi",
                date_visited=today,
                customer_type="agent",
                outcome="interested",
                documents={},
                report_data={"appointment_date": (today + timedelta(days=1)).isoformat()},
            ),
        ])
        db.session.commit()

    headers = _headers(rbac_tokens["sales"])
    upcoming_params = "?appointment=upcoming&outcome=appointment"
    analytics = client.get(
        f"/api/sales/analytics/registrations{upcoming_params}",
        headers=headers,
    )
    assert analytics.status_code == 200, analytics.get_json()
    assert analytics.get_json()["data"]["daily"]["totals"]["visited"] == 1

    upcoming_records = client.get(
        f"/api/sales/analytics/registration-records{upcoming_params}&metric=visited",
        headers=headers,
    )
    assert upcoming_records.status_code == 200, upcoming_records.get_json()
    assert [row["agent_name"] for row in upcoming_records.get_json()["data"]["rows"]] == [
        "Future Appointment"
    ]

    past_records = client.get(
        "/api/sales/analytics/registration-records"
        "?appointment=past&outcome=appointment&metric=visited",
        headers=headers,
    )
    assert past_records.status_code == 200, past_records.get_json()
    assert [row["agent_name"] for row in past_records.get_json()["data"]["rows"]] == [
        "Past Appointment"
    ]


def test_view_only_registration_record_does_not_expose_witness_id_or_phone(
    client, app, rbac_tokens, monkeypatch
):
    with app.app_context():
        employee = User.query.filter_by(email="rbac.sales@example.test").one()
        report = SalesDailyReport(
            employee_id=employee.id,
            agent_name="Protected Shop",
            business_location="Nairobi",
            date_visited=date(2026, 4, 4),
            customer_type="agent",
            outcome="ready_to_register",
            documents={},
            witness_name="Witness",
            witness_id_number="PRIVATE-ID",
            witness_phone="PRIVATE-PHONE",
            report_data={},
        )
        db.session.add(report)
        db.session.commit()

    import app.api.sales as sales_api

    monkeypatch.setattr(
        sales_api,
        "can",
        lambda _user, permission: permission == "sales_reports.view",
    )
    response = client.get(
        "/api/sales/analytics/registration-records?visit_date=2026-04-04",
        headers=_headers(rbac_tokens["sales"]),
    )
    assert response.status_code == 200, response.get_json()
    record = response.get_json()["data"]["rows"][0]
    assert record["witness_name"] == "Witness"
    assert "witness_id_number" not in record
    assert "witness_phone" not in record


def test_sales_registration_delete_requires_manager_and_writes_audit_log(
    client, app, rbac_tokens
):
    with app.app_context():
        employee = User.query.filter_by(email="rbac.sales@example.test").one()
        report = SalesDailyReport(
            employee_id=employee.id,
            agent_name="Registration to delete",
            business_location="Nairobi",
            date_visited=date(2026, 4, 5),
            customer_type="agent",
            outcome="ready_to_register",
            documents={},
            report_data={},
        )
        db.session.add(report)
        db.session.commit()
        report_id = report.id
        employee_id = employee.id

    denied = client.delete(
        f"/api/sales/reports/{report_id}",
        headers=_headers(rbac_tokens["sales"]),
    )
    assert denied.status_code == 403

    deleted = client.delete(
        f"/api/sales/reports/{report_id}",
        headers=_headers(rbac_tokens["team_leader"]),
    )
    assert deleted.status_code == 200, deleted.get_json()
    assert deleted.get_json()["data"]["id"] == report_id
    with app.app_context():
        assert db.session.get(SalesDailyReport, report_id) is None
        assert AuditLog.query.filter_by(
            action="sales_report_deleted",
            entity="SalesDailyReport",
            entity_id=str(report_id),
        ).one()
        second_report = SalesDailyReport(
            employee_id=employee_id,
            agent_name="General manager deletion",
            business_location="Nairobi",
            date_visited=date(2026, 4, 6),
            customer_type="agent",
            outcome="ready_to_register",
            documents={},
            report_data={},
        )
        db.session.add(second_report)
        db.session.commit()
        second_report_id = second_report.id

    general_manager_deleted = client.delete(
        f"/api/sales/reports/{second_report_id}",
        headers=_headers(rbac_tokens["general_manager"]),
    )
    assert general_manager_deleted.status_code == 200, general_manager_deleted.get_json()


def test_registration_reminder_always_includes_document_and_customer_support_details(
    client, app, rbac_tokens, monkeypatch
):
    with app.app_context():
        employee = User.query.filter_by(email="rbac.sales@example.test").one()
        report = SalesDailyReport(
            employee_id=employee.id,
            agent_name="Reminder Test Agent",
            business_owner_name="Agent Owner",
            contact_phone=None,
            business_location="Nairobi",
            date_visited=date(2026, 4, 7),
            customer_type="agent",
            outcome="ready_to_register",
            documents={},
            report_data={"contact_phone": "+254700001097"},
        )
        db.session.add(report)
        db.session.commit()
        report_id = report.id

    sent_messages = []
    import app.api.sales as sales_api

    monkeypatch.setattr(
        sales_api,
        "send_sms",
        lambda phone, message: sent_messages.append((phone, message)) or (True, None),
    )
    response = client.post(
        f"/api/sales/analytics/registration-records/{report_id}/reminder",
        headers=_headers(rbac_tokens["team_leader"]),
        json={},
    )
    assert response.status_code == 200, response.get_json()
    message = response.get_json()["data"]["message"]
    assert sent_messages[0][1] == message
    assert message.startswith("Hello Agent Owner, this is a reminder from Okoa Float.")
    assert all(
        document in message
        for document in response.get_json()["data"]["missing_documents"]
    )
    assert "infor@okoafloat.com" in message
    expected_footer = (
        "Send documents to infor@okoafloat.com. For more info,visit:www.okoafloat.com. "
        "Customer care: +254 703 777 555"
    )
    assert message.endswith(expected_footer)
    assert "More info: https://www.okoafloat.com/" not in message
    assert response.get_json()["data"]["missing_documents"]
    record_details = client.get(
        "/api/sales/analytics/registration-records?metric=incomplete"
        "&visit_date=2026-04-07",
        headers=_headers(rbac_tokens["team_leader"]),
    )
    assert record_details.status_code == 200, record_details.get_json()
    reminder_record = record_details.get_json()["data"]["rows"][0]
    assert reminder_record["follow_up_done"] is True
    assert reminder_record["follow_up_at"]


def test_registration_reminder_templates_are_saved_to_manager_account(
    client, app, rbac_tokens
):
    headers = _headers(rbac_tokens["team_leader"])
    endpoint = "/api/sales/analytics/registration-reminder-templates"
    legacy_footer = (
        "Send documents to infor@okoafloat.com. More info: https://www.okoafloat.com/. "
        "Customer care (24/7): +254 703 777 555 | info@okoafloat.com."
    )
    expected_footer = (
        "Send documents to infor@okoafloat.com. For more info,visit:www.okoafloat.com. "
        "Customer care: +254 703 777 555"
    )
    created = client.post(
        endpoint,
        headers=headers,
        json={
            "name": "Missing KRA PIN",
            "body": f"Hello {{agent_name}}. Please send {{missing_documents}}.\n\n{legacy_footer}",
        },
    )
    assert created.status_code == 201, created.get_json()
    template = created.get_json()["data"]
    assert template["body"].endswith(expected_footer)
    assert legacy_footer not in template["body"]

    with app.app_context():
        saved_template = db.session.get(MFloatMessageTemplate, int(template["id"]))
        saved_template.body = f"Hello {{agent_name}}. Please send {{missing_documents}}.\n\n{legacy_footer}"
        db.session.commit()

    listed = client.get(endpoint, headers=headers)
    assert listed.status_code == 200, listed.get_json()
    listed_template = listed.get_json()["data"][0]
    assert listed_template["id"] == template["id"]
    assert listed_template["body"].endswith(expected_footer)
    assert legacy_footer not in listed_template["body"]

    updated = client.patch(
        f"{endpoint}/{template['id']}",
        headers=headers,
        json={"name": "Updated reminder"},
    )
    assert updated.status_code == 200, updated.get_json()
    assert updated.get_json()["data"]["name"] == "Updated reminder"
    assert updated.get_json()["data"]["body"].endswith(expected_footer)

    other_manager_templates = client.get(
        endpoint,
        headers=_headers(rbac_tokens["department_manager"]),
    )
    assert other_manager_templates.status_code == 200
    assert other_manager_templates.get_json()["data"] == []

    deleted = client.delete(f"{endpoint}/{template['id']}", headers=headers)
    assert deleted.status_code == 200, deleted.get_json()
    assert client.get(endpoint, headers=headers).get_json()["data"] == []
