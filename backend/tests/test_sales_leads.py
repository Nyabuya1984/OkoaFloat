from datetime import datetime, timedelta
from io import BytesIO

from openpyxl import Workbook, load_workbook

from app.extensions import db
from app.models import (
    AuditLog,
    DepartmentAssignmentHistory,
    Role,
    SalesCallLog,
    SalesFollowUp,
    SalesLead,
    SalesLeadSmsCampaign,
    SalesLeadSmsDelivery,
    SalesRegistration,
    User,
)


def _headers(token):
    return {"Authorization": f"Bearer {token}"}


def _prepare_sales_scope(app):
    with app.app_context():
        sales_role = Role.query.filter_by(name="sales").one()
        manager = User.query.filter_by(email="leave.manager3@example.test").one()
        employee = User.query.filter_by(email="rbac.sales@example.test").one()
        from app.utils.rbac import assign_user_role
        for user in (manager, employee):
            assign_user_role(user, "sales")
            assignment = DepartmentAssignmentHistory.query.filter_by(
                user_id=user.id, ended_at=None
            ).order_by(
                DepartmentAssignmentHistory.started_at.desc(),
                DepartmentAssignmentHistory.id.desc(),
            ).first()
            assert assignment is not None
            assignment.role_id = sales_role.id
            assignment.role_name = sales_role.name
        db.session.commit()
        return manager.id, employee.id


def test_lead_upload_allocation_and_conditional_telesales_fields(
    app, client, rbac_tokens
):
    manager_id, employee_id = _prepare_sales_scope(app)
    upload = client.post(
        "/api/sales/leads/import",
        headers=_headers(rbac_tokens["team_leader"]),
        data={"file": (BytesIO(
            b"lead_name,phone_number,business_name,location,source\n"
            b"Jane Owner,+254700000077,Jane Shop,Nairobi,Campaign\n"
        ), "leads.csv")},
        content_type="multipart/form-data",
    )
    assert upload.status_code == 201, upload.get_json()
    assert upload.get_json()["data"]["created"] == 1
    manager_leads = client.get(
        "/api/sales/leads", headers=_headers(rbac_tokens["team_leader"])
    )
    lead_id = manager_leads.get_json()["data"][0]["id"]
    assigned = client.patch(
        f"/api/sales/leads/{lead_id}/allocation",
        headers=_headers(rbac_tokens["team_leader"]),
        json={"employee_id": employee_id},
    )
    assert assigned.status_code == 200, assigned.get_json()
    assert assigned.get_json()["data"]["assigned_to_id"] == employee_id
    filtered_leads = client.get(
        f"/api/sales/leads?from=2026-01-01&to=2027-01-01&employee_id={employee_id}",
        headers=_headers(rbac_tokens["team_leader"]),
    )
    assert filtered_leads.status_code == 200
    assert [row["id"] for row in filtered_leads.get_json()["data"]] == [lead_id]
    invalid_filter = client.get(
        "/api/sales/leads/analytics?from=not-a-date",
        headers=_headers(rbac_tokens["team_leader"]),
    )
    assert invalid_filter.status_code == 422

    lead_rows = client.get(
        "/api/sales/leads", headers=_headers(rbac_tokens["sales"])
    )
    assert lead_rows.status_code == 200
    assert lead_rows.get_json()["data"][0]["lead_name"] == "Jane Owner"
    missing_callback = client.patch(
        f"/api/sales/leads/{lead_id}",
        headers=_headers(rbac_tokens["sales"]),
        json={"status": "callback_requested"},
    )
    assert missing_callback.status_code == 422

    callback_date = (datetime.utcnow() + timedelta(days=2)).date().isoformat()
    callback = client.patch(
        f"/api/sales/leads/{lead_id}",
        headers=_headers(rbac_tokens["sales"]),
        json={
            "status": "callback_requested",
            "callback_date": callback_date,
            "callback_time": "10:30",
            "notes": "Call back about new outlet",
        },
    )
    assert callback.status_code == 201, callback.get_json()
    assert callback.get_json()["data"]["lead"]["callback_time"] == "10:30"

    missing_reason = client.patch(
        f"/api/sales/leads/{lead_id}",
        headers=_headers(rbac_tokens["sales"]),
        json={"status": "not_interested"},
    )
    assert missing_reason.status_code == 422
    rejected = client.patch(
        f"/api/sales/leads/{lead_id}",
        headers=_headers(rbac_tokens["sales"]),
        json={
            "status": "not_interested",
            "outcome_reason": "No current need",
            "notes": "Client declined for now",
        },
    )
    assert rejected.status_code == 201
    employee_analytics = client.get(
        "/api/sales/leads/analytics?from=2026-01-01&to=2027-01-01",
        headers=_headers(rbac_tokens["sales"]),
    )
    assert employee_analytics.status_code == 200, employee_analytics.get_json()
    assert employee_analytics.get_json()["data"]["call_attempts"] == 2
    forbidden_employee_analytics = client.get(
        f"/api/sales/leads/analytics?employee_id={manager_id}",
        headers=_headers(rbac_tokens["sales"]),
    )
    assert forbidden_employee_analytics.status_code == 403
    history = client.get(
        "/api/sales/leads/call-history/export.csv?from=2026-01-01"
        f"&to=2027-01-01&employee_id={employee_id}",
        headers=_headers(rbac_tokens["team_leader"]),
    )
    assert history.status_code == 200
    assert "text/csv" in history.content_type
    assert "sales-call-history.csv" in history.headers["Content-Disposition"]
    assert "Jane Owner" in history.get_data(as_text=True)
    assert "Call back about new outlet" in history.get_data(as_text=True)
    assert "No current need" in history.get_data(as_text=True)
    lead_sheet = client.get(
        "/api/sales/leads/export.csv",
        headers=_headers(rbac_tokens["team_leader"]),
    )
    assert lead_sheet.status_code == 200
    assert lead_sheet.get_data(as_text=True).splitlines()[0].startswith(
        "Business Name,Head Office Location,Director's Name,Phone Number,"
        "M-Pesa Agent Name,M-Pesa Agent Number,M-Pesa Store Number"
    )
    excel_sheet = client.get(
        "/api/sales/leads/export.xlsx",
        headers=_headers(rbac_tokens["team_leader"]),
    )
    assert excel_sheet.status_code == 200
    workbook = load_workbook(BytesIO(excel_sheet.data), read_only=True)
    assert next(workbook.active.iter_rows(values_only=True))[:7] == (
        "Business Name",
        "Head Office Location",
        "Director's Name",
        "Phone Number",
        "M-Pesa Agent Name",
        "M-Pesa Agent Number",
        "M-Pesa Store Number",
    )
    own_call_history = client.get(
        "/api/sales/leads/call-history/export.csv",
        headers=_headers(rbac_tokens["sales"]),
    )
    assert own_call_history.status_code == 200
    assert "Jane Owner" in own_call_history.get_data(as_text=True)
    own_call_history_xlsx = client.get(
        "/api/sales/leads/call-history/export.csv?format=xlsx",
        headers=_headers(rbac_tokens["sales"]),
    )
    assert own_call_history_xlsx.status_code == 200
    assert "spreadsheetml" in own_call_history_xlsx.content_type
    own_call_history_pdf = client.get(
        "/api/sales/leads/call-history/export.csv?format=pdf",
        headers=_headers(rbac_tokens["sales"]),
    )
    assert own_call_history_pdf.status_code == 200
    assert own_call_history_pdf.content_type == "application/pdf"
    assert own_call_history_pdf.data.startswith(b"%PDF")
    manager_lead_pdf = client.get(
        "/api/sales/leads/export.pdf",
        headers=_headers(rbac_tokens["team_leader"]),
    )
    assert manager_lead_pdf.status_code == 200
    assert manager_lead_pdf.data.startswith(b"%PDF")
    with app.app_context():
        lead = db.session.get(SalesLead, lead_id)
        assert lead.updated_by_id == employee_id
        assert lead.allocated_by_id == manager_id
        assert AuditLog.query.filter_by(entity="SalesLead", entity_id=str(lead_id)).count() == 4


def test_lead_allocation_and_upload_are_rejected_outside_manager_scope(
    app, client, rbac_tokens
):
    _prepare_sales_scope(app)
    forbidden_upload = client.post(
        "/api/sales/leads/import",
        headers=_headers(rbac_tokens["sales"]),
        data={"file": (BytesIO(b"lead_name,phone_number\nA,+254700000001\n"), "leads.csv")},
        content_type="multipart/form-data",
    )
    assert forbidden_upload.status_code == 403
    assert client.get(
        "/api/sales/leads/assignees",
        headers=_headers(rbac_tokens["sales"]),
    ).status_code == 403


def test_distribution_lists_sales_reps_from_active_department_assignments(
    app, client, rbac_tokens
):
    manager_id, employee_id = _prepare_sales_scope(app)
    with app.app_context():
        existing_rep = db.session.get(User, employee_id)
        department_manager = User.query.filter_by(
            email="leave.manager2@example.test"
        ).one()
        sales_role = Role.query.filter_by(name="sales").one()
        department_id = existing_rep.department_id
        additional_rep = User(
            employee_id="SALES-ASSIGNMENT-ONLY",
            full_name="Additional Sales Representative",
            email="assignment-only-sales@example.test",
            phone_number="07000000991",
            department="Sales & Marketing",
            department_id=department_id,
            manager_id=department_manager.id,
            role="EMPLOYEE",
            is_active=True,
            account_status="approved",
        )
        additional_rep.set_password("Sales-Assignment-Test!")
        db.session.add(additional_rep)
        db.session.flush()
        db.session.add(DepartmentAssignmentHistory(
            user_id=additional_rep.id,
            department_id=department_id,
            department_name="Sales & Marketing",
            role_id=sales_role.id,
            role_name="sales",
            organizational_role="field_agent",
            assigned_by_id=department_manager.id,
        ))
        db.session.commit()
        additional_rep_id = additional_rep.id

    assignees = client.get(
        "/api/sales/leads/assignees",
        headers=_headers(rbac_tokens["team_leader"]),
    )
    assert assignees.status_code == 200, assignees.get_json()
    assert {row["id"] for row in assignees.get_json()["data"]} == {
        employee_id,
        additional_rep_id,
    }

    upload = client.post(
        "/api/sales/leads/import",
        headers=_headers(rbac_tokens["team_leader"]),
        data={
            "file": (
                BytesIO(b"Business Name,Phone Number\nDistribution Shop,+254700000098\n"),
                "distribution.csv",
            )
        },
        content_type="multipart/form-data",
    )
    assert upload.status_code == 201, upload.get_json()
    lead_list = client.get(
        "/api/sales/leads",
        headers=_headers(rbac_tokens["team_leader"]),
    )
    lead_id = next(
        row["id"]
        for row in lead_list.get_json()["data"]
        if row["company_name"] == "Distribution Shop"
    )
    assigned = client.post(
        "/api/sales/leads/assignments/bulk",
        headers=_headers(rbac_tokens["team_leader"]),
        json={"lead_ids": [lead_id], "employee_id": additional_rep_id},
    )
    assert assigned.status_code == 201, assigned.get_json()


def test_manager_can_edit_and_archive_lead_without_removing_call_history(
    app, client, rbac_tokens
):
    _, employee_id = _prepare_sales_scope(app)
    upload = client.post(
        "/api/sales/leads/import",
        headers=_headers(rbac_tokens["team_leader"]),
        data={"file": (BytesIO(
            b"Business Name,Head Office Location,Director's Name,Phone Number,"
            b"M-Pesa Agent Name,M-Pesa Agent Number,M-Pesa Store Number\n"
            b"Editable Shop,Nairobi,A Owner,+254700000084,A Agent,AGT0084,STR0084\n"
        ), "leads.csv")},
        content_type="multipart/form-data",
    )
    assert upload.status_code == 201, upload.get_json()
    lead_id = client.get(
        "/api/sales/leads",
        headers=_headers(rbac_tokens["team_leader"]),
    ).get_json()["data"][0]["id"]
    assert client.patch(
        f"/api/sales/leads/{lead_id}/allocation",
        headers=_headers(rbac_tokens["team_leader"]),
        json={"employee_id": employee_id},
    ).status_code == 200
    call = client.post(
        f"/api/sales/leads/{lead_id}/calls",
        headers=_headers(rbac_tokens["sales"]),
        json={"response": "interested", "notes": "Asked for details"},
    )
    assert call.status_code == 201, call.get_json()

    denied_edit = client.patch(
        f"/api/sales/leads/{lead_id}/details",
        headers=_headers(rbac_tokens["sales"]),
        json={"business_name": "Unauthorized Edit"},
    )
    assert denied_edit.status_code == 403
    edited = client.patch(
        f"/api/sales/leads/{lead_id}/details",
        headers=_headers(rbac_tokens["team_leader"]),
        json={
            "business_name": "Updated Shop",
            "business_location": "Westlands",
            "phone_number": "+254700000085",
        },
    )
    assert edited.status_code == 200, edited.get_json()
    assert edited.get_json()["data"]["company_name"] == "Updated Shop"
    assert edited.get_json()["data"]["business_location"] == "Westlands"

    archived = client.delete(
        f"/api/sales/leads/{lead_id}",
        headers=_headers(rbac_tokens["team_leader"]),
    )
    assert archived.status_code == 200, archived.get_json()
    assert archived.get_json()["data"]["is_archived"] is True
    assert client.get(
        "/api/sales/leads",
        headers=_headers(rbac_tokens["team_leader"]),
    ).get_json()["data"] == []
    archived_list = client.get(
        "/api/sales/leads?include_archived=true",
        headers=_headers(rbac_tokens["team_leader"]),
    )
    assert archived_list.status_code == 200
    assert archived_list.get_json()["data"][0]["call_logs"][0]["notes"] == "Asked for details"
    with app.app_context():
        assert SalesCallLog.query.filter_by(lead_id=lead_id).count() == 1
        assert AuditLog.query.filter_by(
            entity="SalesLead",
            entity_id=str(lead_id),
            action="sales_lead_updated",
        ).count() == 1
        assert AuditLog.query.filter_by(
            entity="SalesLead",
            entity_id=str(lead_id),
            action="sales_lead_archived",
        ).count() == 1


def test_rep_daily_report_creates_pending_telesales_agent(app, client, rbac_tokens):
    report = {
        "agent_name": "Daily Report Agent",
        "agent_number": "DAILY-AGENT-001",
        "store_number": "DAILY-STORE-001",
        "business_location": "Nairobi",
        "contact_phone": "+254700009991",
        "date_visited": "2026-03-23",
        "customer_type": "agent",
        "outcome": "interested",
        "new_client": "true",
        "notes": "Interested in onboarding details",
    }
    response = client.post(
        "/api/sales/reports",
        headers=_headers(rbac_tokens["sales"]),
        data=report,
    )

    assert response.status_code == 201, response.get_json()
    payload = response.get_json()["data"]
    assert payload["telesales_agent_ingestion"] == "created"
    assert payload["telesales_agent_id"] is not None
    with app.app_context():
        lead = db.session.get(SalesLead, payload["telesales_agent_id"])
        assert lead.approval_status == "PENDING_APPROVAL"
        assert lead.source == "DAILY_REPORT_AUTO"
    duplicate = client.post(
        "/api/sales/reports",
        headers=_headers(rbac_tokens["sales"]),
        data=report,
    )
    assert duplicate.status_code == 201, duplicate.get_json()
    assert duplicate.get_json()["data"]["telesales_agent_ingestion"] == "duplicate"
    assert duplicate.get_json()["data"]["telesales_agent_id"] is None


def test_pending_agent_approval_and_dependent_operational_status(
    app, client, rbac_tokens
):
    created = client.post(
        "/api/sales/leads",
        headers=_headers(rbac_tokens["sales"]),
        json={
            "business_name": "Pending Shop",
            "agent_name": "Pending Agent",
            "agent_number": "PENDING-AGENT-001",
            "store_number": "PENDING-STORE-001",
            "head_office_location": "Nairobi",
            "directors_name": "Pending Owner",
            "phone_number": "+254700009992",
        },
    )
    assert created.status_code == 201, created.get_json()
    lead_id = created.get_json()["data"]["id"]
    assert created.get_json()["data"]["approval_status"] == "PENDING_APPROVAL"
    assert client.get(
        "/api/sales/leads",
        headers=_headers(rbac_tokens["sales"]),
    ).get_json()["data"] == []

    queue = client.get(
        "/api/sales/leads/approval-queue",
        headers=_headers(rbac_tokens["team_leader"]),
    )
    assert queue.status_code == 200, queue.get_json()
    assert [row["id"] for row in queue.get_json()["data"]] == [lead_id]
    approved = client.patch(
        f"/api/sales/leads/{lead_id}/approval",
        headers=_headers(rbac_tokens["team_leader"]),
        json={"decision": "approve"},
    )
    assert approved.status_code == 200, approved.get_json()
    assert approved.get_json()["data"]["approval_status"] == "APPROVED"
    rep_leads = client.get(
        "/api/sales/leads",
        headers=_headers(rbac_tokens["sales"]),
    )
    assert [row["id"] for row in rep_leads.get_json()["data"]] == [lead_id]

    invalid_status = client.patch(
        f"/api/sales/leads/{lead_id}/details",
        headers=_headers(rbac_tokens["team_leader"]),
        json={
            "operational_status": "OUT_OF_BUSINESS",
            "registration_status": "REGISTERED",
        },
    )
    assert invalid_status.status_code == 422
    out_of_business = client.patch(
        f"/api/sales/leads/{lead_id}/details",
        headers=_headers(rbac_tokens["team_leader"]),
        json={"operational_status": "OUT_OF_BUSINESS"},
    )
    assert out_of_business.status_code == 200, out_of_business.get_json()
    assert out_of_business.get_json()["data"]["registration_status"] is None
    with app.app_context():
        employee_id = User.query.filter_by(
            email="rbac.sales@example.test"
        ).one().id
    reshuffle = client.post(
        "/api/sales/leads/distribute",
        headers=_headers(rbac_tokens["team_leader"]),
        json={"lead_ids": [lead_id], "employee_ids": [employee_id]},
    )
    assert reshuffle.status_code == 422, reshuffle.get_json()

    invalid_registration = client.patch(
        f"/api/sales/leads/{lead_id}/details",
        headers=_headers(rbac_tokens["team_leader"]),
        json={"registration_status": "NOT_REGISTERED"},
    )
    assert invalid_registration.status_code == 422


def test_general_manager_can_permanently_delete_sales_lead_and_preserve_call_history(
    app, client, rbac_tokens
):
    with app.app_context():
        employee_id = User.query.filter_by(
            email="rbac.sales@example.test"
        ).one().id
    created = client.post(
        "/api/sales/leads",
        headers=_headers(rbac_tokens["team_leader"]),
        json={
            "business_name": "History Shop",
            "agent_name": "History Agent",
            "agent_number": "HISTORY-AGENT-001",
            "store_number": "HISTORY-STORE-001",
            "head_office_location": "Nairobi",
            "directors_name": "History Owner",
            "phone_number": "+254700009993",
        },
    )
    assert created.status_code == 201, created.get_json()
    lead_id = created.get_json()["data"]["id"]
    assigned = client.patch(
        f"/api/sales/leads/{lead_id}/allocation",
        headers=_headers(rbac_tokens["team_leader"]),
        json={"employee_id": employee_id},
    )
    assert assigned.status_code == 200, assigned.get_json()
    call = client.post(
        f"/api/sales/leads/{lead_id}/calls",
        headers=_headers(rbac_tokens["sales"]),
        json={
            "outcome_detail": "requested_whatsapp_brochures",
            "notes": "Requested product information by WhatsApp",
        },
    )
    assert call.status_code == 201, call.get_json()
    call_id = call.get_json()["data"]["call"]["id"]

    deleted = client.delete(
        f"/api/sales/leads/{lead_id}/permanent",
        headers=_headers(rbac_tokens["general_manager"]),
    )
    assert deleted.status_code == 200, deleted.get_json()
    assert deleted.get_json()["data"]["interaction_history_preserved"] is True
    with app.app_context():
        call_log = db.session.get(SalesCallLog, call_id)
        assert call_log is not None
        assert call_log.lead_id is None
        assert db.session.get(SalesLead, lead_id) is None
        assert call_log.outcome_detail == "requested_whatsapp_brochures"


def test_manager_bulk_archive_and_general_manager_bulk_permanent_delete(
    app, client, rbac_tokens
):
    _, employee_id = _prepare_sales_scope(app)
    upload = client.post(
        "/api/sales/leads/import",
        headers=_headers(rbac_tokens["team_leader"]),
        data={"file": (BytesIO(
            b"Business Name,Phone Number\n"
            b"Bulk Archive Shop,+254700000061\n"
            b"Bulk Delete Shop,+254700000062\n"
        ), "bulk-leads.csv")},
        content_type="multipart/form-data",
    )
    assert upload.status_code == 201, upload.get_json()
    leads = {
        row["company_name"]: row["id"]
        for row in client.get(
            "/api/sales/leads",
            headers=_headers(rbac_tokens["team_leader"]),
        ).get_json()["data"]
        if row["company_name"] in {"Bulk Archive Shop", "Bulk Delete Shop"}
    }

    for role, expected in (
        ("team_leader", (True, False)),
        ("department_manager", (True, False)),
        ("general_manager", (True, True)),
        ("sales", (False, False)),
    ):
        capabilities = client.get(
            "/api/sales/leads/capabilities",
            headers=_headers(rbac_tokens[role]),
        )
        assert capabilities.status_code == 200
        assert (
            capabilities.get_json()["data"]["can_archive"],
            capabilities.get_json()["data"]["can_permanently_delete"],
        ) == expected

    archived = client.post(
        "/api/sales/leads/archive/bulk",
        headers=_headers(rbac_tokens["team_leader"]),
        json={"lead_ids": [leads["Bulk Archive Shop"]]},
    )
    assert archived.status_code == 200, archived.get_json()
    assert archived.get_json()["data"]["archived"] == 1

    denied = client.delete(
        "/api/sales/leads/permanent/bulk",
        headers=_headers(rbac_tokens["team_leader"]),
        json={"lead_ids": [leads["Bulk Delete Shop"]]},
    )
    assert denied.status_code == 403

    assigned = client.patch(
        f"/api/sales/leads/{leads['Bulk Delete Shop']}/allocation",
        headers=_headers(rbac_tokens["team_leader"]),
        json={"employee_id": employee_id},
    )
    assert assigned.status_code == 200, assigned.get_json()
    call = client.post(
        f"/api/sales/leads/{leads['Bulk Delete Shop']}/calls",
        headers=_headers(rbac_tokens["sales"]),
        json={"response": "interested"},
    )
    assert call.status_code == 201, call.get_json()
    call_id = call.get_json()["data"]["call"]["id"]

    deleted = client.delete(
        "/api/sales/leads/permanent/bulk",
        headers=_headers(rbac_tokens["general_manager"]),
        json={"lead_ids": [leads["Bulk Delete Shop"]]},
    )
    assert deleted.status_code == 200, deleted.get_json()
    assert deleted.get_json()["data"]["interaction_history_preserved"] is True
    with app.app_context():
        assert db.session.get(SalesLead, leads["Bulk Delete Shop"]) is None
        preserved_call = db.session.get(SalesCallLog, call_id)
        assert preserved_call is not None
        assert preserved_call.lead_id is None


def test_excel_lead_upload_distributes_rows_across_sales_representatives(
    app, client, rbac_tokens
):
    _, employee_id = _prepare_sales_scope(app)
    workbook = Workbook()
    sheet = workbook.active
    sheet.append([
        "Business Name", "Head Office Location", "Director's Name", "Phone Number",
        "M-Pesa Agent Name", "M-Pesa Agent Number", "M-Pesa Store Number",
    ])
    sheet.append([
        "Excel Sample Shop", "Nairobi", "Amina Owner", "+254700000092",
        "Amina Agent", "AGT0092", "STR0092",
    ])
    content = BytesIO()
    workbook.save(content)
    content.seek(0)
    upload = client.post(
        "/api/sales/leads/import",
        headers=_headers(rbac_tokens["team_leader"]),
        data={
            "file": (content, "leads.xlsx"),
            "distribute_evenly": "true",
        },
        content_type="multipart/form-data",
    )
    assert upload.status_code == 201, upload.get_json()
    assert upload.get_json()["data"]["created"] == 1
    assert upload.get_json()["data"]["assigned"] == 1
    with app.app_context():
        lead = SalesLead.query.filter_by(phone_number="+254700000092").one()
        assert lead.company_name == "Excel Sample Shop"
        assert lead.director_name == "Amina Owner"
        assert lead.assigned_to_id == employee_id


def test_lead_upload_accepts_5000_rows(app, client, rbac_tokens):
    _prepare_sales_scope(app)
    rows = ["Business Name,Phone Number\n"]
    rows.extend(
        f"Shop {index},+254700{index:06d}\n"
        for index in range(1, 5001)
    )
    upload = client.post(
        "/api/sales/leads/import",
        headers=_headers(rbac_tokens["team_leader"]),
        data={"file": (BytesIO("".join(rows).encode()), "large-leads.csv")},
        content_type="multipart/form-data",
    )

    assert upload.status_code == 201, upload.get_json()
    assert upload.get_json()["data"]["created"] == 5000


def test_excel_lead_upload_restores_zero_to_numeric_kenyan_mobile(app, client, rbac_tokens):
    _prepare_sales_scope(app)
    workbook = Workbook()
    sheet = workbook.active
    sheet.append(["Business Name", "Phone Number"])
    sheet.append(["Kosha Hardware", 720111010])
    file_data = BytesIO()
    workbook.save(file_data)

    upload = client.post(
        "/api/sales/leads/import",
        headers=_headers(rbac_tokens["team_leader"]),
        data={
            "file": (
                BytesIO(file_data.getvalue()),
                "mobile-numbers.xlsx",
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            )
        },
        content_type="multipart/form-data",
    )

    assert upload.status_code == 201, upload.get_json()
    with app.app_context():
        lead = SalesLead.query.filter_by(company_name="Kosha Hardware").one()
        assert lead.phone_number == "0720111010"


def test_sales_rep_sms_campaign_personalizes_and_tracks_delivery_results(
    app, client, rbac_tokens, monkeypatch
):
    from app.tasks_sales_lead_sms import (
        scan_due_sales_lead_sms_campaigns,
        send_sales_lead_sms_delivery,
    )
    import app.tasks_sales_lead_sms as sms_tasks

    _, employee_id = _prepare_sales_scope(app)
    with app.app_context():
        employee = db.session.get(User, employee_id)
        employee.phone_number = "07000000001"
        db.session.commit()

    upload = client.post(
        "/api/sales/leads/import",
        headers=_headers(rbac_tokens["team_leader"]),
        data={
            "file": (
                BytesIO(
                    b"Business Name,Phone Number\n"
                    b"Jane Shop,+254700000091\n"
                    b"John Store,+254700000092\n"
                ),
                "sms-leads.csv",
            )
        },
        content_type="multipart/form-data",
    )
    assert upload.status_code == 201, upload.get_json()
    assert upload.get_json()["data"]["created"] == 2
    lead_list = client.get(
        "/api/sales/leads",
        headers=_headers(rbac_tokens["team_leader"]),
    )
    lead_ids = [
        row["id"]
        for row in lead_list.get_json()["data"]
        if row["company_name"] in {"Jane Shop", "John Store"}
    ]
    assert len(lead_ids) == 2
    for lead_id in lead_ids:
        assignment = client.patch(
            f"/api/sales/leads/{lead_id}/allocation",
            headers=_headers(rbac_tokens["team_leader"]),
            json={"employee_id": employee_id},
        )
        assert assignment.status_code == 200, assignment.get_json()

    representative_leads = client.get(
        "/api/sales/leads",
        headers=_headers(rbac_tokens["sales"]),
    )
    assert representative_leads.status_code == 200, representative_leads.get_json()
    sms_eligible_leads = [
        row for row in representative_leads.get_json()["data"]
        if row["id"] in lead_ids
    ]
    assert len(sms_eligible_leads) == len(lead_ids)
    assert all(row["can_send_sms"] for row in sms_eligible_leads)

    template = (
        "Hello {{business_name}}. Contact {{representative_name}} "
        "at {{representative_phone}}."
    )
    campaign_response = client.post(
        "/api/sales/leads/sms/campaigns",
        headers=_headers(rbac_tokens["sales"]),
        json={"lead_ids": lead_ids, "message_template": template},
    )
    assert campaign_response.status_code == 202, campaign_response.get_json()
    campaign = campaign_response.get_json()["data"]
    assert campaign["status"] == "QUEUED"
    campaign_history = client.get(
        "/api/sales/leads/sms/campaigns",
        headers=_headers(rbac_tokens["sales"]),
    )
    assert campaign_history.status_code == 200, campaign_history.get_json()
    assert campaign_history.get_json()["data"][0]["id"] == campaign["id"]

    manager_response = client.post(
        "/api/sales/leads/sms/campaigns",
        headers=_headers(rbac_tokens["team_leader"]),
        json={"lead_ids": lead_ids, "message_template": template},
    )
    assert manager_response.status_code == 403

    with app.app_context():
        deliveries = SalesLeadSmsDelivery.query.filter_by(
            campaign_id=campaign["id"]
        ).order_by(SalesLeadSmsDelivery.id.asc()).all()
        assert len(deliveries) == 2
        delivery_ids = [delivery.id for delivery in deliveries]
        assert "Hello Jane Shop. Contact" in deliveries[0].message
        assert "at 07000000001." in deliveries[0].message

    monkeypatch.setattr(sms_tasks, "_flask_app", lambda: app)
    monkeypatch.setattr(
        sms_tasks.send_sales_lead_sms_delivery,
        "apply_async",
        lambda *args, **kwargs: None,
    )
    scan_result = scan_due_sales_lead_sms_campaigns.run()
    assert scan_result["deliveries_queued"] == 2
    monkeypatch.setattr(
        sms_tasks,
        "send_sms",
        lambda _phone, _message: (True, "provider-accepted"),
    )
    assert send_sales_lead_sms_delivery.run(delivery_ids[0])["status"] == "SENT"
    monkeypatch.setattr(
        sms_tasks,
        "send_sms",
        lambda _phone, _message: (False, "provider rejected"),
    )
    assert send_sales_lead_sms_delivery.run(delivery_ids[1])["status"] == "FAILED"

    with app.app_context():
        campaign_row = db.session.get(SalesLeadSmsCampaign, campaign["id"])
        assert campaign_row.status == "PARTIALLY_COMPLETED"
        assert campaign_row.sent_count == 1
        assert campaign_row.failed_count == 1
        assert SalesLeadSmsDelivery.query.filter_by(
            id=delivery_ids[1]
        ).one().error_message == "provider rejected"

    scheduled_response = client.post(
        "/api/sales/leads/sms/campaigns",
        headers=_headers(rbac_tokens["sales"]),
        json={
            "lead_ids": [lead_ids[0]],
            "message_template": template,
            "scheduled_at": "2099-01-03T11:00",
        },
    )
    assert scheduled_response.status_code == 202, scheduled_response.get_json()
    scheduled_campaign = scheduled_response.get_json()["data"]
    assert scheduled_campaign["status"] == "SCHEDULED"
    assert scheduled_campaign["timezone_name"] == "Africa/Nairobi"
    assert scheduled_campaign["scheduled_at"] == "2099-01-03T08:00:00"


def test_bulk_lead_sharing_and_even_distribution_allow_optional_reassignment_reason(
    app, client, rbac_tokens
):
    _, employee_id = _prepare_sales_scope(app)
    upload = client.post(
        "/api/sales/leads/import",
        headers=_headers(rbac_tokens["team_leader"]),
        data={"file": (BytesIO(
            b"Business Name,Head Office Location,Director's Name,Phone Number,"
            b"M-Pesa Agent Name,M-Pesa Agent Number,M-Pesa Store Number\n"
            b"First Shop,Nairobi,A Owner,+254700000081,A Agent,AGT0081,STR0081\n"
            b"Second Shop,Nairobi,B Owner,+254700000082,B Agent,AGT0082,STR0082\n"
        ), "leads.csv")},
        content_type="multipart/form-data",
    )
    assert upload.status_code == 201, upload.get_json()
    lead_ids = [
        lead["id"]
        for lead in client.get(
            "/api/sales/leads",
            headers=_headers(rbac_tokens["team_leader"]),
        ).get_json()["data"]
    ]

    assigned = client.post(
        "/api/sales/leads/assignments/bulk",
        headers=_headers(rbac_tokens["team_leader"]),
        json={"lead_ids": lead_ids, "employee_id": employee_id},
    )
    assert assigned.status_code == 201, assigned.get_json()
    assert assigned.get_json()["data"]["assigned"] == 2

    reassigned_without_reason = client.post(
        "/api/sales/leads/assignments/bulk",
        headers=_headers(rbac_tokens["team_leader"]),
        json={"lead_ids": lead_ids, "employee_id": employee_id},
    )
    assert reassigned_without_reason.status_code == 201, reassigned_without_reason.get_json()
    reassigned = client.post(
        "/api/sales/leads/assignments/bulk",
        headers=_headers(rbac_tokens["team_leader"]),
        json={
            "lead_ids": lead_ids,
            "employee_id": employee_id,
            "reason": "Balancing the calling workload",
        },
    )
    assert reassigned.status_code == 201, reassigned.get_json()

    split_without_reason = client.post(
        "/api/sales/leads/distribute",
        headers=_headers(rbac_tokens["team_leader"]),
        json={"lead_ids": lead_ids},
    )
    assert split_without_reason.status_code == 200, split_without_reason.get_json()
    split = client.post(
        "/api/sales/leads/distribute",
        headers=_headers(rbac_tokens["team_leader"]),
        json={"lead_ids": lead_ids, "reason": "Share the refreshed list"},
    )
    assert split.status_code == 200, split.get_json()
    assert split.get_json()["data"]["assigned"] == 2

    with app.app_context():
        assert all(
            lead.assigned_to_id == employee_id
            for lead in SalesLead.query.filter(SalesLead.id.in_(lead_ids)).all()
        )


def test_telesales_call_audit_registration_and_retry_workflow(app, client, rbac_tokens):
    manager_id, employee_id = _prepare_sales_scope(app)
    upload = client.post(
        "/api/sales/leads/import",
        headers=_headers(rbac_tokens["team_leader"]),
        data={"file": (BytesIO(
            b"Company_Name,Director_Name,Phone_Number,Head_Office_Location,"
            b"Business_Location,M_Pesa_Agent_Name,M_Pesa_Agent_Number,M_Pesa_Store_Number\n"
            b"Sample Shop,Jane Owner,+254700000091,Nairobi CBD,Westlands,Jane Agent,12345,STORE-12\n"
        ), "leads.csv")},
        content_type="multipart/form-data",
    )
    assert upload.status_code == 201, upload.get_json()
    lead = client.get(
        "/api/sales/leads", headers=_headers(rbac_tokens["team_leader"])
    ).get_json()["data"][0]
    assert lead["company_name"] == "Sample Shop"
    assert lead["director_name"] == "Jane Owner"
    lead_id = lead["id"]
    assert client.patch(
        f"/api/sales/leads/{lead_id}/allocation",
        headers=_headers(rbac_tokens["team_leader"]),
        json={"employee_id": employee_id},
    ).status_code == 200
    new_response = client.post(
        f"/api/sales/leads/{lead_id}/calls",
        headers=_headers(rbac_tokens["sales"]),
        json={"response": "New"},
    )
    assert new_response.status_code == 201, new_response.get_json()
    new_call = new_response.get_json()["data"]["call"]
    assert new_call["response"] == "new"
    assert new_call["contacted_by_user_id"] == employee_id
    assert new_call["contact_date"] and new_call["contact_day"]
    assert len(new_call["contact_time"]) == 8

    incomplete = client.post(
        f"/api/sales/leads/{lead_id}/calls",
        headers=_headers(rbac_tokens["sales"]),
        json={
            "response": "registered",
            "registration_documents": {
                "director_id": True,
                "business_permit": False,
                "tax_certificate": True,
                "till_store_number": True,
            },
            "reason_for_incompleteness": "Awaiting permit image on WhatsApp",
        },
    )
    assert incomplete.status_code == 201, incomplete.get_json()
    assert incomplete.get_json()["data"]["registration"]["status"] == "INCOMPLETE"
    assert incomplete.get_json()["data"]["follow_up"]["task_type"] == "registration_documents"

    missing_decline_reason = client.post(
        f"/api/sales/leads/{lead_id}/calls",
        headers=_headers(rbac_tokens["sales"]),
        json={"response": "not_interested"},
    )
    assert missing_decline_reason.status_code == 422
    missing_appointment = client.post(
        f"/api/sales/leads/{lead_id}/calls",
        headers=_headers(rbac_tokens["sales"]),
        json={"response": "appointment"},
    )
    assert missing_appointment.status_code == 422
    future_appointment = (datetime.utcnow() + timedelta(days=2)).replace(microsecond=0).isoformat()
    appointment = client.post(
        f"/api/sales/leads/{lead_id}/calls",
        headers=_headers(rbac_tokens["sales"]),
        json={"response": "appointment", "appointment_datetime": future_appointment},
    )
    assert appointment.status_code == 201, appointment.get_json()
    assert appointment.get_json()["data"]["follow_up"]["task_type"] == "appointment"
    wrong_number = client.post(
        f"/api/sales/leads/{lead_id}/calls",
        headers=_headers(rbac_tokens["sales"]),
        json={"response": "wrong_number"},
    )
    assert wrong_number.status_code == 201, wrong_number.get_json()
    wrong_call = wrong_number.get_json()["data"]["call"]
    assert wrong_call["contacted_by_user_id"] == employee_id
    assert wrong_call["contact_date"]
    assert wrong_call["contact_day"]
    assert len(wrong_call["contact_time"]) == 8
    assert wrong_call["reached"] is False
    assert client.get(
        "/api/sales/leads", headers=_headers(rbac_tokens["sales"])
    ).get_json()["data"] == []

    manager_analytics = client.get(
        "/api/sales/leads/analytics",
        headers=_headers(rbac_tokens["team_leader"]),
    )
    assert manager_analytics.status_code == 200, manager_analytics.get_json()
    analytics = manager_analytics.get_json()["data"]
    assert analytics["call_attempts"] == 4
    assert analytics["reached_calls"] == 3
    assert analytics["funnel"]["registered"] == 1
    assert analytics["incomplete_bottlenecks"][0]["reason"] == "Awaiting permit image on WhatsApp"

    with app.app_context():
        assert SalesCallLog.query.filter_by(lead_id=lead_id).count() == 4
        assert SalesRegistration.query.filter_by(lead_id=lead_id).one().status == "INCOMPLETE"
        assert SalesFollowUp.query.filter_by(lead_id=lead_id, is_completed=False).count() == 2
