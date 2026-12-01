from datetime import date, datetime, timedelta
import re
from unittest.mock import patch

from flask_jwt_extended import create_access_token

from app.models import (
    AuditLog,
    DepartmentAssignmentHistory,
    LeaveApprovalStep,
    LeaveRequest,
    User,
)


def _weekdays_starting_soon():
    start = date.today() + timedelta(days=35)
    while start.weekday() > 2:
        start += timedelta(days=1)
    return start


def _new_handover_person(session):
    person = User(
        employee_id="EMP-SMS-HANDOVER",
        full_name="SMS Handover Person",
        email="sms.handover@example.test",
        phone_number="+254700009555",
        role="employee",
        is_active=True,
        account_status="approved",
    )
    person.set_password("Leave-Test-Password!")
    session.add(person)
    session.commit()
    return person


def _stabilize_reporting_assignments(session):
    started_at = datetime.utcnow() - timedelta(minutes=5)
    for assignment in session.query(DepartmentAssignmentHistory).all():
        assignment.started_at = started_at
    session.commit()


def _submit_with_handover(client, token, handover_user_id):
    start = _weekdays_starting_soon()
    return client.post(
        "/api/leave/requests",
        headers={"Authorization": f"Bearer {token}"},
        json={
            "leave_type_id": 1,
            "start_date": start.isoformat(),
            "end_date": (start + timedelta(days=2)).isoformat(),
            "reason": "Annual leave",
            "contact_phone": "+254700001003",
            "contact_email": "sales.employee@example.test",
            "handover_user_id": handover_user_id,
        },
    )


def _submit_without_handover(client, token):
    start = _weekdays_starting_soon()
    return client.post(
        "/api/leave/requests",
        headers={"Authorization": f"Bearer {token}"},
        json={
            "leave_type_id": 1,
            "start_date": start.isoformat(),
            "end_date": (start + timedelta(days=1)).isoformat(),
            "reason": "Annual leave",
            "contact_phone": "+254700001003",
            "contact_email": "sales.employee@example.test",
        },
    )


def _reply(client, message, sender="+254700009555"):
    return client.post(
        "/api/leave/webhooks/sms",
        headers={"X-Webhook-Token": "leave-test-token"},
        json={"from": sender, "message": message},
    )


def _reply_using_sent_token(client, send_sms_mock, action, request_id, sender):
    pattern = re.compile(
        rf"\b{action}\s+{request_id}\s+([A-Za-z0-9_-]+)\b",
        re.IGNORECASE,
    )
    for call in reversed(send_sms_mock.call_args_list):
        if call.args[0] != sender:
            continue
        match = pattern.search(call.args[1])
        if match:
            return _reply(
                client,
                f"{action} {request_id} {match.group(1)}",
                sender=sender,
            )
    raise AssertionError(f"No {action} action token was sent to {sender}")


def _token_for_user(app, user):
    with app.app_context():
        return create_access_token(identity=str(user.id))


def test_request_without_handover_notifies_department_manager_immediately(
    app, client, session, rbac_tokens
):
    _stabilize_reporting_assignments(session)
    with patch("app.api.leave.send_sms", return_value=(True, None)) as send_sms_mock:
        submitted = _submit_without_handover(client, rbac_tokens["sales"])

    assert submitted.status_code == 201, submitted.get_json()
    data = submitted.get_json()["data"]
    assert data["workflow_state"] == "PENDING_DEPT_MANAGER"
    assert send_sms_mock.call_count == 1
    assert send_sms_mock.call_args.args[0] == "+254700009002"
    assert f"APPROVE {data['id']}" in send_sms_mock.call_args.args[1]

    department_queue = client.get(
        "/api/leave/requests/pending",
        headers={"Authorization": f"Bearer {rbac_tokens['department_manager']}"},
    )
    general_manager_queue = client.get(
        "/api/leave/requests/pending",
        headers={"Authorization": f"Bearer {rbac_tokens['general_manager']}"},
    )

    assert department_queue.status_code == 200, department_queue.get_json()
    assert [item["id"] for item in department_queue.get_json()["data"]] == [data["id"]]
    assert general_manager_queue.status_code == 200, general_manager_queue.get_json()
    assert general_manager_queue.get_json()["data"] == []


def test_portal_manager_decisions_follow_stages_and_record_portal_channel(
    app, client, session, rbac_tokens
):
    _stabilize_reporting_assignments(session)
    with patch("app.api.leave.send_sms", return_value=(True, None)) as send_sms_mock:
        submitted = _submit_without_handover(client, rbac_tokens["sales"])
        assert submitted.status_code == 201, submitted.get_json()
        request_id = submitted.get_json()["data"]["id"]
        assert submitted.get_json()["data"]["workflow_state"] == "PENDING_DEPT_MANAGER"

        gm_queue_before_dm_approval = client.get(
            "/api/leave/requests/pending",
            headers={"Authorization": f"Bearer {rbac_tokens['general_manager']}"},
        )
        assert gm_queue_before_dm_approval.status_code == 200
        assert request_id not in {
            item["id"] for item in gm_queue_before_dm_approval.get_json()["data"]
        }

        department_approval = client.post(
            f"/api/leave/requests/{request_id}/approve",
            headers={"Authorization": f"Bearer {rbac_tokens['department_manager']}"},
            json={},
        )
        assert department_approval.status_code == 200, department_approval.get_json()
        assert department_approval.get_json()["data"]["workflow_state"] == "PENDING_GENERAL_MANAGER"

        general_approval = client.post(
            f"/api/leave/requests/{request_id}/approve",
            headers={"Authorization": f"Bearer {rbac_tokens['general_manager']}"},
            json={},
        )
        assert general_approval.status_code == 200, general_approval.get_json()
        assert general_approval.get_json()["data"]["workflow_state"] == "APPROVED"
        assert [step["channel"] for step in general_approval.get_json()["data"]["approval_steps"]] == [
            "PORTAL",
            "PORTAL",
        ]
        assert send_sms_mock.call_args_list[1].args[0] == "+254700009001"
        assert send_sms_mock.call_args_list[2].args[0] == "+254700001003"

    approval_audits = (
        session.query(AuditLog)
        .filter_by(entity="LeaveRequest", entity_id=str(request_id), action="leave_request_approve")
        .all()
    )
    assert len(approval_audits) == 2
    assert {event.channel for event in approval_audits} == {"PORTAL"}


def test_leave_workflow_settings_are_persisted_and_general_manager_managed(
    client, admin_token, rbac_tokens
):
    headers = {"Authorization": f"Bearer {rbac_tokens['general_manager']}"}
    updated = client.patch(
        "/api/auth/admin/workflow-settings",
        headers=headers,
        json={
            "handover_threshold_days": 4,
            "handover_report_threshold_days": 5,
            "require_delegate_for_extended_leave": False,
        },
    )

    assert updated.status_code == 200, updated.get_json()
    assert updated.get_json()["data"] == {
        "handover_threshold_days": 4,
        "handover_report_threshold_days": 5,
        "require_delegate_for_extended_leave": False,
    }

    persisted = client.get(
        "/api/auth/admin/workflow-settings",
        headers={"Authorization": f"Bearer {admin_token}"},
    )
    assert persisted.status_code == 200
    assert persisted.get_json()["data"] == updated.get_json()["data"]

    employee_update = client.patch(
        "/api/auth/admin/workflow-settings",
        headers={"Authorization": f"Bearer {rbac_tokens['sales']}"},
        json={"handover_threshold_days": 2},
    )
    assert employee_update.status_code == 403


def test_sms_handover_unlocks_only_the_two_assigned_manager_stages(
    app, client, session, rbac_tokens
):
    app.config["LEAVE_SMS_WEBHOOK_TOKEN"] = "leave-test-token"
    handover_person = _new_handover_person(session)
    _stabilize_reporting_assignments(session)
    with patch("app.api.leave.send_sms", return_value=(True, None)) as send_sms_mock:
        submitted = _submit_with_handover(
            client, rbac_tokens["sales"], handover_person.id
        )
        assert submitted.status_code == 201, submitted.get_json()
        data = submitted.get_json()["data"]
        assert data["workflow_state"] == "PENDING_HANDOVER"
        assert data["handover_status"] == "pending"
        assert data["department_manager_id"]
        assert data["general_manager_id"]
        assert "ACCEPT" in send_sms_mock.call_args.args[1]
        assert f"REJECT {data['id']}" in send_sms_mock.call_args.args[1]

        handover_token = re.search(
            rf"ACCEPT {data['id']} ([A-Za-z0-9_-]+)",
            send_sms_mock.call_args.args[1],
        ).group(1)
        assert _reply(
            client,
            f"ACCEPT {data['id']} {handover_token}",
            sender="+254700000000",
        ).status_code == 403
        accepted = _reply_using_sent_token(
            client, send_sms_mock, "ACCEPT", data["id"], "+254700009555"
        )
        assert accepted.status_code == 200, accepted.get_json()
        assert accepted.get_json()["data"]["workflow_state"] == "PENDING_DEPT_MANAGER"
        assert send_sms_mock.call_args_list[1].args[0] == "+254700009002"
        assert f"APPROVE {data['id']}" in send_sms_mock.call_args_list[1].args[1]
        assert f"REJECT {data['id']}" in send_sms_mock.call_args_list[1].args[1]

        team_leader_decision = client.post(
            f"/api/leave/requests/{data['id']}/approve",
            headers={"Authorization": f"Bearer {rbac_tokens['team_leader']}"},
            json={},
        )
        assert team_leader_decision.status_code == 403

        out_of_order_decision = _reply(
            client, f"APPROVE {data['id']}", sender="+254700009001"
        )
        assert out_of_order_decision.status_code == 403

        department_decision = _reply_using_sent_token(
            client,
            send_sms_mock,
            "APPROVE",
            data["id"],
            "+254700009002",
        )
        assert department_decision.status_code == 200, department_decision.get_json()
        assert (
            department_decision.get_json()["data"]["workflow_state"]
            == "PENDING_GENERAL_MANAGER"
        )
        assert send_sms_mock.call_args_list[3].args[0] == "+254700009001"
        assert f"APPROVE {data['id']}" in send_sms_mock.call_args_list[3].args[1]

        general_decision = _reply_using_sent_token(
            client, send_sms_mock, "APPROVE", data["id"], "+254700009001"
        )
        assert general_decision.status_code == 200, general_decision.get_json()
        result = general_decision.get_json()["data"]
        assert result["workflow_state"] == "APPROVED"
        assert result["status"] == "approved"
        assert result["final_sms_sent_at"]
        assert send_sms_mock.call_args_list[5].args[0] == "+254700001003"
        manager_step = (
            session.query(LeaveApprovalStep)
            .filter_by(leave_request_id=data["id"], stage_role="department_manager")
            .one()
        )
        assert manager_step.channel == "SMS"


def test_portal_handover_acceptance_and_sms_replay_are_idempotent(
    app, client, session, rbac_tokens
):
    app.config["LEAVE_SMS_WEBHOOK_TOKEN"] = "leave-test-token"
    handover_person = _new_handover_person(session)
    _stabilize_reporting_assignments(session)
    with patch("app.api.leave.send_sms", return_value=(True, None)) as send_sms_mock:
        submitted = _submit_with_handover(
            client, rbac_tokens["sales"], handover_person.id
        )
        assert submitted.status_code == 201, submitted.get_json()
        request_id = submitted.get_json()["data"]["id"]
        invalid_token_reply = _reply(
            client,
            f"ACCEPT {request_id} invalid-token",
            sender=handover_person.phone_number,
        )
        assert invalid_token_reply.status_code == 403
        portal_response = client.post(
            f"/api/leave/requests/{request_id}/handover/accept",
            headers={"Authorization": f"Bearer {_token_for_user(app, handover_person)}"},
            json={},
        )
        assert portal_response.status_code == 200, portal_response.get_json()
        assert portal_response.get_json()["data"]["workflow_state"] == "PENDING_DEPT_MANAGER"

        replay = _reply_using_sent_token(
            client,
            send_sms_mock,
            "ACCEPT",
            request_id,
            handover_person.phone_number,
        )
        assert replay.status_code == 200, replay.get_json()
        assert replay.get_json()["message"] == "Handover acceptance was already processed"

        assert session.get(LeaveRequest, request_id).workflow_state == "PENDING_DEPT_MANAGER"
    handover_audits = (
        session.query(AuditLog)
        .filter_by(entity="LeaveRequest", entity_id=str(request_id), action="leave_handover_accepted")
        .all()
    )
    assert len(handover_audits) == 1
    assert handover_audits[0].channel == "PORTAL"
    assert sum(
        call.args[0] == "+254700009002"
        for call in send_sms_mock.call_args_list
    ) == 1


def test_portal_handover_rejection_allows_applicant_to_nominate_another_colleague(
    app, client, session, rbac_tokens
):
    handover_person = _new_handover_person(session)
    alternate = User(
        employee_id="EMP-SMS-HANDOVER-ALT",
        full_name="Alternate Handover Person",
        email="sms.handover.alt@example.test",
        phone_number="+254700009556",
        role="employee",
        is_active=True,
        account_status="approved",
    )
    alternate.set_password("Leave-Test-Password!")
    session.add(alternate)
    session.commit()
    _stabilize_reporting_assignments(session)

    with patch("app.api.leave.send_sms", return_value=(True, None)) as send_sms_mock:
        submitted = _submit_with_handover(
            client, rbac_tokens["sales"], handover_person.id
        )
        assert submitted.status_code == 201, submitted.get_json()
        request_id = submitted.get_json()["data"]["id"]
        declined = client.post(
            f"/api/leave/requests/{request_id}/handover/decline",
            headers={"Authorization": f"Bearer {_token_for_user(app, handover_person)}"},
            json={"reason": "Unavailable during these dates"},
        )
        assert declined.status_code == 200, declined.get_json()
        declined_request = session.get(LeaveRequest, request_id)
        assert declined_request.workflow_state == "HANDOVER_REJECTED"
        assert declined_request.status == "pending"
        assert declined_request.final_sms_sent_at is None

        manager_queue = client.get(
            "/api/leave/requests/pending",
            headers={"Authorization": f"Bearer {rbac_tokens['department_manager']}"},
        )
        assert manager_queue.status_code == 200, manager_queue.get_json()
        assert request_id not in {item["id"] for item in manager_queue.get_json()["data"]}

        nominated = client.post(
            f"/api/leave/requests/{request_id}/handover/renominate",
            headers={"Authorization": f"Bearer {rbac_tokens['sales']}"},
            json={"handover_user_id": alternate.id},
        )
        assert nominated.status_code == 200, nominated.get_json()
        assert nominated.get_json()["data"]["workflow_state"] == "PENDING_HANDOVER"
        assert nominated.get_json()["data"]["handover_user_id"] == alternate.id
        assert send_sms_mock.call_args_list[-1].args[0] == alternate.phone_number

        accepted = client.post(
            f"/api/leave/requests/{request_id}/handover/accept",
            headers={"Authorization": f"Bearer {_token_for_user(app, alternate)}"},
            json={},
        )
        assert accepted.status_code == 200, accepted.get_json()
        assert accepted.get_json()["data"]["workflow_state"] == "PENDING_DEPT_MANAGER"


def test_sms_handover_rejection_keeps_request_pending_and_notifies_applicant(
    app, client, session, rbac_tokens
):
    app.config["LEAVE_SMS_WEBHOOK_TOKEN"] = "leave-test-token"
    handover_person = _new_handover_person(session)
    _stabilize_reporting_assignments(session)
    with patch("app.api.leave.send_sms", return_value=(True, None)) as send_sms_mock:
        submitted = _submit_with_handover(
            client, rbac_tokens["sales"], handover_person.id
        )
        assert submitted.status_code == 201, submitted.get_json()
        request_id = submitted.get_json()["data"]["id"]

        rejected = _reply_using_sent_token(
            client, send_sms_mock, "REJECT", request_id, "+254700009555"
        )

        assert rejected.status_code == 200, rejected.get_json()
        leave_request = session.get(LeaveRequest, request_id)
        assert leave_request.workflow_state == "HANDOVER_REJECTED"
        assert leave_request.handover_status == "rejected"
        assert leave_request.status == "pending"
        assert leave_request.final_sms_sent_at is None
        assert send_sms_mock.call_args_list[1].args[0] == "+254700001003"
        assert _reply(client, f"REJECT {request_id}").status_code == 200


def test_department_manager_rejection_is_terminal_and_sends_applicant_sms(
    app, client, session, rbac_tokens
):
    app.config["LEAVE_SMS_WEBHOOK_TOKEN"] = "leave-test-token"
    handover_person = _new_handover_person(session)
    _stabilize_reporting_assignments(session)
    with patch("app.api.leave.send_sms", return_value=(True, None)) as send_sms_mock:
        submitted = _submit_with_handover(
            client, rbac_tokens["sales"], handover_person.id
        )
        assert submitted.status_code == 201, submitted.get_json()
        request_id = submitted.get_json()["data"]["id"]
        assert _reply_using_sent_token(
            client, send_sms_mock, "ACCEPT", request_id, "+254700009555"
        ).status_code == 200

        rejected = _reply_using_sent_token(
            client,
            send_sms_mock,
            "REJECT",
            request_id,
            sender="+254700009002",
        )

        assert rejected.status_code == 200, rejected.get_json()
        data = rejected.get_json()["data"]
        assert data["workflow_state"] == "REJECTED"
        assert data["status"] == "rejected"
        assert data["final_sms_sent_at"]
        assert send_sms_mock.call_args_list[3].args[0] == "+254700001003"
