from app.extensions import db
from app.models import (
    MFloatAgent,
    MFloatAgentAssignment,
    MFloatInboundEvent,
    MFloatOutboxEvent,
    MFloatFollowUpSchedule,
    MFloatUserRole,
    User,
)
from flask_jwt_extended import create_access_token


def _create_agent(session, suffix):
    agent = MFloatAgent(
        agent_number=f"MF-{suffix}",
        store_number=f"ST-{suffix}",
        agent_number_key=f"mf-{suffix}".casefold(),
        store_number_key=f"st-{suffix}".casefold(),
    )
    session.add(agent)
    session.flush()
    return agent


def _assign_role(session, user_id, role):
    session.add(MFloatUserRole(user_id=user_id, role=role))
    session.flush()


def _assign_agent(session, agent_id, user_id, supervisor_id=None):
    session.add(MFloatAgentAssignment(
        agent_id=agent_id,
        assigned_to_id=user_id,
        team_supervisor_id=supervisor_id,
    ))
    session.flush()


def test_representative_cannot_read_an_unassigned_agent(client, rbac_tokens, session):
    user = User.query.filter_by(email="rbac.customer_care@example.test").one()
    _assign_role(session, user.id, "desk_agent")
    agent = _create_agent(session, "UNASSIGNED")
    session.commit()
    headers = {"Authorization": f"Bearer {rbac_tokens['customer_care']}"}

    response = client.get(
        f"/api/mfloat/agents/{agent.id}",
        headers=headers,
    )

    assert response.status_code == 404


def test_interaction_advances_lifecycle_and_dnc_blocks_outbound(
    client, rbac_tokens, session
):
    user = User.query.filter_by(email="rbac.customer_care@example.test").one()
    _assign_role(session, user.id, "desk_agent")
    agent = _create_agent(session, "CALL")
    _assign_agent(session, agent.id, user.id)
    session.commit()
    headers = {"Authorization": f"Bearer {rbac_tokens['customer_care']}"}

    interaction = client.post(
        "/api/mfloat/interactions",
        headers=headers,
        json={
            "agent_id": agent.id,
            "interaction_type": "outbound",
            "channel": "Phone",
            "inquiry": "How do I buy float?",
        },
    )
    assert interaction.status_code == 201
    session.refresh(agent)
    assert agent.pipeline_stage == "In Engagement"
    assert {event.event_type for event in MFloatOutboxEvent.query.all()} >= {
        "MFloatInteractionRecorded",
        "MFloatPipelineStageChanged",
    }

    policy = client.post(
        f"/api/mfloat/agents/{agent.id}/contact-policy",
        headers=headers,
        json={"contact_policy": "Do Not Contact", "reason": "Requested no calls"},
    )
    assert policy.status_code == 200
    blocked = client.post(
        "/api/mfloat/interactions",
        headers=headers,
        json={
            "agent_id": agent.id,
            "interaction_type": "outbound",
            "channel": "Phone",
        },
    )
    assert blocked.status_code == 409


def test_pledge_is_interested_not_active(client, rbac_tokens, session):
    user = User.query.filter_by(email="rbac.sales@example.test").one()
    _assign_role(session, user.id, "field_agent")
    agent = _create_agent(session, "PLEDGE")
    _assign_agent(session, agent.id, user.id)
    session.commit()
    headers = {"Authorization": f"Bearer {rbac_tokens['sales']}"}

    response = client.post(
        "/api/mfloat/field-visits",
        headers=headers,
        json={
            "agent_id": agent.id,
            "pledge_status": "pledged",
            "estimated_amount": "2500",
            "location": "Central",
        },
    )

    assert response.status_code == 201
    session.refresh(agent)
    assert agent.pipeline_stage == "Interested"
    assert agent.outreach_status == "Pledged to Buy"


def test_core_registration_event_is_idempotent_and_activates_agent(
    client, admin_token, session
):
    headers = {"Authorization": f"Bearer {admin_token}"}
    event = {
        "event_id": "core-agent-registration-test-1",
        "event_type": "CoreAgentRegistered",
        "payload": {
            "agent_number": "CORE-100",
            "store_number": "CORE-200",
            "core_subject_ref": "agent-profile-100",
        },
    }

    first = client.post("/api/mfloat/integrations/core-events", headers=headers, json=event)
    duplicate = client.post("/api/mfloat/integrations/core-events", headers=headers, json=event)

    assert first.status_code == 202
    assert first.get_json()["data"]["pipeline_stage"] == "Active"
    assert duplicate.status_code == 200
    assert duplicate.get_json()["data"]["duplicate"] is True
    assert MFloatInboundEvent.query.filter_by(event_id=event["event_id"]).count() == 1


def test_field_agent_can_add_new_or_existing_mfloat_prospect(client, rbac_tokens, session):
    user = User.query.filter_by(email="rbac.sales@example.test").one()
    _assign_role(session, user.id, "field_agent")
    session.commit()
    headers = {"Authorization": f"Bearer {rbac_tokens['sales']}"}

    response = client.post("/api/mfloat/prospects", headers=headers, json={
        "agent_number": "MF-FIELD-100",
        "store_number": "STORE-100",
        "customer_type": "M-Pesa Agent",
        "business_name": "Test Float Shop",
        "business_location": "Nairobi",
        "owner_name": "Owner One",
        "owner_phone": "+254700000001",
        "operator_name": "Operator One",
        "operator_phone": "+254700000002",
    })

    assert response.status_code == 201
    agent = MFloatAgent.query.filter_by(agent_number="MF-FIELD-100").one()
    assert agent.customer_type == "M-Pesa Agent"
    assert agent.business_name == "Test Float Shop"

    repeat = client.post("/api/mfloat/prospects", headers=headers, json={
        "agent_number": "MF-FIELD-100",
        "store_number": "STORE-100",
        "customer_type": "M-Pesa Sub-Agent",
        "business_location": "Kisumu",
    })
    assert repeat.status_code == 200
    assert repeat.get_json()["data"]["existing"] is True


def test_field_agent_can_import_mfloat_agent_spreadsheet_rows(
    client, rbac_tokens, session
):
    user = User.query.filter_by(email="rbac.sales@example.test").one()
    _assign_role(session, user.id, "field_agent")
    session.commit()
    headers = {"Authorization": f"Bearer {rbac_tokens['sales']}"}

    response = client.post("/api/mfloat/agents/import", headers=headers, json={
        "rows": [{
            "agent_number": "MF-IMPORT-100",
            "store_number": "STORE-IMPORT-100",
            "customer_type": "M-Pesa Agent",
            "business_name": "Imported Float Shop",
            "business_location": "Nairobi",
            "owner_name": "Imported Owner",
            "owner_phone": "+254700000100",
            "operator_name": "Imported Operator",
            "operator_phone": "+254700000101",
        }],
    })

    assert response.status_code == 200
    assert response.get_json()["data"]["imported"] == 1
    assert MFloatAgent.query.filter_by(agent_number="MF-IMPORT-100").one()


def test_desk_agent_can_import_mfloat_customer_spreadsheet_rows(
    client, rbac_tokens, session
):
    user = User.query.filter_by(email="rbac.customer_care@example.test").one()
    _assign_role(session, user.id, "desk_agent")
    session.commit()
    headers = {"Authorization": f"Bearer {rbac_tokens['customer_care']}"}

    response = client.post("/api/mfloat/crm/customers/import", headers=headers, json={
        "rows": [{
            "full_name": "Imported Customer",
            "phone_number": "+254700000200",
            "customer_status": "Active",
            "messaging_consent": "true",
            "customer_category": "Retail",
            "business_location": "Mombasa",
            "tags": "vip, coastal",
        }],
    })

    assert response.status_code == 200
    assert response.get_json()["data"]["imported"] == 1
    assert MFloatAgent.query.filter_by(operator_phone="+254700000200").one()


def test_mfloat_care_category_and_will_buy_later_outcomes(client, rbac_tokens, session):
    user = User.query.filter_by(email="rbac.customer_care@example.test").one()
    _assign_role(session, user.id, "desk_agent")
    agent = _create_agent(session, "CARE")
    _assign_agent(session, agent.id, user.id)
    session.commit()
    headers = {"Authorization": f"Bearer {rbac_tokens['customer_care']}"}

    interaction = client.post("/api/mfloat/interactions", headers=headers, json={
        "agent_id": agent.id,
        "interaction_type": "inbound",
        "channel": "Phone",
        "customer_care_category": "how_to_purchase_mfloat",
        "outreach_response": "promised",
        "promised_date": "2026-12-02",
        "promised_time": "11:00",
        "promised_amount": "3000",
        "inquiry": "How do I deposit for float?",
    })
    assert interaction.status_code == 201
    assert interaction.get_json()["data"]["customer_care_category"] == "how_to_purchase_mfloat"
    assert interaction.get_json()["data"]["outreach_response"] == "promised"


def test_promise_creates_mfloat_follow_up_and_call_history(client, rbac_tokens, session):
    user = User.query.filter_by(email="rbac.customer_care@example.test").one()
    _assign_role(session, user.id, "desk_agent")
    agent = _create_agent(session, "PROMISE")
    _assign_agent(session, agent.id, user.id)
    session.commit()
    headers = {"Authorization": f"Bearer {rbac_tokens['customer_care']}"}

    response = client.post("/api/mfloat/interactions", headers=headers, json={
        "agent_id": agent.id,
        "interaction_type": "outbound",
        "channel": "Phone",
        "outreach_response": "promised",
        "promised_date": "2026-12-01",
        "promised_time": "10:30",
        "promised_amount": "5000",
        "inquiry": "Wants to buy float",
    })

    assert response.status_code == 201
    assert response.get_json()["data"]["promised_amount"] == "5000.00"
    schedule = MFloatFollowUpSchedule.query.filter_by(agent_id=agent.id).one()
    assert schedule.follow_up_type == "Purchase Promise"
    assert schedule.status == "Pending"

    follow_ups = client.get("/api/mfloat/follow-ups", headers=headers)
    assert follow_ups.status_code == 200
    assert len(follow_ups.get_json()["data"]) >= 1

    completed = client.patch(f"/api/mfloat/follow-ups/{schedule.id}", headers=headers, json={"status": "Completed"})
    assert completed.status_code == 200
    session.refresh(schedule)
    assert schedule.status == "Completed"


def test_field_buy_later_pledge_is_interested(client, rbac_tokens, session):
    user = User.query.filter_by(email="rbac.sales@example.test").one()
    _assign_role(session, user.id, "field_agent")
    agent = _create_agent(session, "LATER")
    _assign_agent(session, agent.id, user.id)
    session.commit()
    headers = {"Authorization": f"Bearer {rbac_tokens['sales']}"}

    response = client.post("/api/mfloat/field-visits", headers=headers, json={
        "agent_id": agent.id,
        "pledge_status": "pledged_later",
        "location": "Western",
    })

    assert response.status_code == 201
    session.refresh(agent)
    assert agent.pipeline_stage == "Interested"
