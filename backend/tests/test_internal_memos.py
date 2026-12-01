from app.extensions import db
from app.models import InternalMemo, InternalMemoRecipient, User


def _headers(token):
    return {"Authorization": f"Bearer {token}"}


def _user_id(app, email):
    with app.app_context():
        return User.query.filter_by(email=email).one().id


def test_general_manager_can_target_heads_and_departments_with_read_receipts(
    app, client, rbac_tokens
):
    department_head_id = _user_id(app, "leave.manager2@example.test")
    employee_id = _user_id(app, "rbac.sales@example.test")
    with app.app_context():
        department_id = User.query.filter_by(
            email="rbac.sales@example.test"
        ).one().department_id
    options = client.get(
        "/api/internal-memos/options",
        headers=_headers(rbac_tokens["general_manager"]),
    )
    assert options.status_code == 200
    employee_rows = options.get_json()["data"]["employees"]
    assert {row["id"] for row in employee_rows} >= {
        department_head_id,
        employee_id,
    }
    employee_row = next(row for row in employee_rows if row["id"] == employee_id)
    assert employee_row["status"] == "Active"
    assert employee_row["can_edit"] is True

    sent = client.post(
        "/api/internal-memos",
        headers=_headers(rbac_tokens["general_manager"]),
        json={
            "subject": "Quarterly update",
            "body": "Please review the new targets.",
            "audiences": [
                "selected_heads",
                "selected_departments",
                "selected_employees",
            ],
            "head_ids": [department_head_id],
            "department_ids": [department_id],
            "employee_ids": [employee_id],
        },
    )
    assert sent.status_code == 201, sent.get_json()
    memo_id = sent.get_json()["data"]["id"]
    assert sent.get_json()["data"]["recipient_count"] == 3

    with app.app_context():
        memo = db.session.get(InternalMemo, memo_id)
        recipient_ids = {recipient.user_id for recipient in memo.recipients}
        assert recipient_ids == {
            department_head_id,
            _user_id(app, "leave.manager3@example.test"),
            employee_id,
        }
        assert len(memo.recipients) == 3

    inbox = client.get(
        "/api/internal-memos",
        headers=_headers(rbac_tokens["department_manager"]),
    )
    assert inbox.status_code == 200
    assert inbox.get_json()["data"][0]["subject"] == "Quarterly update"
    assert inbox.get_json()["data"][0].get("read_at") is None

    marked_read = client.post(
        f"/api/internal-memos/{memo_id}/read",
        headers=_headers(rbac_tokens["department_manager"]),
    )
    assert marked_read.status_code == 200
    sent_list = client.get(
        "/api/internal-memos?box=sent",
        headers=_headers(rbac_tokens["general_manager"]),
    )
    assert sent_list.get_json()["data"][0]["read_count"] == 1


def test_team_leader_can_only_send_to_direct_reports(app, client, rbac_tokens):
    employee_id = _user_id(app, "rbac.sales@example.test")
    outside_scope_id = _user_id(app, "leave.manager1@example.test")
    options = client.get(
        "/api/internal-memos/options",
        headers=_headers(rbac_tokens["team_leader"]),
    )
    direct_report = next(
        row
        for row in options.get_json()["data"]["recipients"]
        if row["id"] == employee_id
    )
    assert direct_report["can_edit"] is True
    assert direct_report["status"] == "Active"

    payload = {
        "subject": "Team update",
        "body": "Please check today's assignments.",
        "audience": "selected_recipients",
        "recipient_ids": [employee_id],
    }
    sent = client.post(
        "/api/internal-memos",
        headers=_headers(rbac_tokens["team_leader"]),
        json=payload,
    )
    assert sent.status_code == 201
    assert sent.get_json()["data"]["recipient_count"] == 1

    denied = client.post(
        "/api/internal-memos",
        headers=_headers(rbac_tokens["team_leader"]),
        json={**payload, "recipient_ids": [outside_scope_id]},
    )
    assert denied.status_code == 400
    assert "outside your assigned scope" in denied.get_json()["error"]["message"]

    invalid_id = client.post(
        "/api/internal-memos",
        headers=_headers(rbac_tokens["department_manager"]),
        json={
            "subject": "Invalid recipient",
            "body": "Fractional ids must not match another user.",
            "audience": "selected_recipients",
            "recipient_ids": [outside_scope_id + 0.5],
        },
    )
    assert invalid_id.status_code == 400
    assert "Invalid recipients selection" in invalid_id.get_json()["error"]["message"]


def test_employees_can_receive_memos_but_cannot_send_them(client, rbac_tokens):
    response = client.post(
        "/api/internal-memos",
        headers=_headers(rbac_tokens["sales"]),
        json={
            "subject": "Unauthorized",
            "body": "Employees cannot send an internal memo.",
            "audiences": ["all_employees"],
        },
    )
    assert response.status_code == 403
    assert client.get(
        "/api/internal-memos",
        headers=_headers(rbac_tokens["sales"]),
    ).status_code == 200


def test_department_manager_cannot_select_recipients_outside_department(
    client, rbac_tokens, app
):
    outside_scope_id = _user_id(app, "leave.manager1@example.test")
    response = client.post(
        "/api/internal-memos",
        headers=_headers(rbac_tokens["department_manager"]),
        json={
            "subject": "Department memo",
            "body": "This must stay in the assigned department.",
            "audience": "selected_recipients",
            "recipient_ids": [outside_scope_id],
        },
    )
    assert response.status_code == 400
    assert "outside your assigned scope" in response.get_json()["error"]["message"]
