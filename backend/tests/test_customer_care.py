from datetime import date, timedelta

from app.models import (
    CallFollowUp,
    CallLog,
    Customer,
    CustomerCareMessageTemplate,
    CustomerCareSmsCampaign,
    CustomerCareSmsRecipient,
    MFloatUserRole,
    User,
)


def _headers(token):
    return {"Authorization": f"Bearer {token}"}


def _call_payload(**updates):
    payload = {
        "customer_name": "Amina Wanjiku",
        "phone_number": "+254711223344",
        "email": "amina@example.com",
        "company": "Amina Foods",
        "call_type": "Incoming",
        "category": "Billing",
        "priority": "Urgent",
        "summary": "Customer asked about an unexpected service charge.",
        "status": "Pending Follow-up",
        "follow_up_date": (date.today() + timedelta(days=1)).isoformat(),
        "follow_up_notes": "Call back after checking the invoice.",
    }
    payload.update(updates)
    return payload


def test_create_call_creates_customer_and_follow_up(client, rbac_tokens):
    response = client.post(
        "/api/customer-care/logs",
        headers=_headers(rbac_tokens["customer_care"]),
        json=_call_payload(),
    )

    assert response.status_code == 201, response.get_json()
    call = response.get_json()["data"]
    assert call["customer"]["name"] == "Amina Wanjiku"
    assert call["staff_name"] == "RBAC customer_care"
    assert len(call["follow_ups"]) == 1
    assert call["follow_ups"][0]["notes"] == "Call back after checking the invoice."
    assert Customer.query.filter_by(phone_number="+254711223344").count() == 1
    assert CallLog.query.count() == 1
    assert CallFollowUp.query.count() == 1


def test_call_log_search_filters_customers_and_paginates(client, rbac_tokens):
    created = client.post(
        "/api/customer-care/logs",
        headers=_headers(rbac_tokens["customer_care"]),
        json=_call_payload(follow_up_date=""),
    )
    assert created.status_code == 201

    response = client.get(
        "/api/customer-care/logs?q=711223344&category=Billing&page=1&per_page=1",
        headers=_headers(rbac_tokens["customer_care"]),
    )

    assert response.status_code == 200
    assert response.get_json()["pagination"] == {
        "page": 1,
        "per_page": 1,
        "total": 1,
        "pages": 1,
    }
    assert response.get_json()["data"][0]["customer"]["phone_number"] == "+254711223344"


def test_existing_customer_profile_and_call_updates(client, rbac_tokens):
    first = client.post(
        "/api/customer-care/logs",
        headers=_headers(rbac_tokens["customer_care"]),
        json=_call_payload(follow_up_date=""),
    )
    second = client.post(
        "/api/customer-care/logs",
        headers=_headers(rbac_tokens["customer_care"]),
        json=_call_payload(
            customer_name="Ignored replacement name",
            category="Technical",
            call_type="Outgoing",
            follow_up_date="",
        ),
    )
    assert first.status_code == second.status_code == 201
    assert Customer.query.count() == 1

    call_id = second.get_json()["data"]["id"]
    updated = client.patch(
        f"/api/customer-care/logs/{call_id}",
        headers=_headers(rbac_tokens["customer_care"]),
        json={"summary": "Revised note.", "status": "Resolved", "category": "General Inquiry"},
    )
    assert updated.status_code == 200
    assert updated.get_json()["data"]["summary"] == "Revised note."
    assert updated.get_json()["data"]["status"] == "Resolved"

    directory = client.get(
        "/api/customer-care/customers",
        headers=_headers(rbac_tokens["customer_care"]),
    )
    customer = directory.get_json()["data"][0]
    assert customer["interaction_count"] == 2

    profile = client.get(
        f"/api/customer-care/customers/{customer['id']}",
        headers=_headers(rbac_tokens["customer_care"]),
    )
    assert profile.status_code == 200
    assert len(profile.get_json()["data"]["call_logs"]) == 2

    detail = client.get(
        f"/api/customer-care/logs/{call_id}",
        headers=_headers(rbac_tokens["customer_care"]),
    )
    assert detail.status_code == 200
    assert detail.get_json()["data"]["customer"]["phone_number"] == "+254711223344"


def test_follow_up_can_be_completed_and_disappears_from_pending_list(
    client, rbac_tokens
):
    created = client.post(
        "/api/customer-care/logs",
        headers=_headers(rbac_tokens["customer_care"]),
        json=_call_payload(),
    )
    follow_up_id = created.get_json()["data"]["follow_ups"][0]["id"]

    pending = client.get(
        "/api/customer-care/follow-ups",
        headers=_headers(rbac_tokens["customer_care"]),
    )
    assert pending.status_code == 200
    assert len(pending.get_json()["data"]) == 1

    completed = client.patch(
        f"/api/customer-care/follow-ups/{follow_up_id}",
        headers=_headers(rbac_tokens["customer_care"]),
        json={"is_completed": True},
    )
    assert completed.status_code == 200
    assert completed.get_json()["data"]["is_completed"] is True
    assert client.get(
        "/api/customer-care/follow-ups",
        headers=_headers(rbac_tokens["customer_care"]),
    ).get_json()["data"] == []


def test_invalid_call_values_are_rejected_without_creating_records(
    client, rbac_tokens
):
    response = client.post(
        "/api/customer-care/logs",
        headers=_headers(rbac_tokens["customer_care"]),
        json=_call_payload(call_type="Text message", follow_up_date=""),
    )

    assert response.status_code == 400
    assert "Incoming or Outgoing" in response.get_json()["error"]["message"]
    assert Customer.query.count() == 0
    assert CallLog.query.count() == 0


def test_customer_sms_preview_personalizes_messages_and_skips_opted_out_clients(
    client, rbac_tokens
):
    opted_in = Customer(
        name="Amina Wanjiku",
        phone_number="+254711223344",
        messaging_consent=True,
    )
    opted_out = Customer(
        name="Brian Otieno",
        phone_number="+254722334455",
        messaging_consent=False,
    )
    from app.extensions import db

    db.session.add_all([opted_in, opted_out])
    db.session.commit()

    response = client.post(
        "/api/customer-care/customers/sms-preview",
        headers=_headers(rbac_tokens["customer_care"]),
        json={
            "customer_ids": [opted_in.id, opted_out.id],
            "message_template": "Hello {{customer_name}} ({{customer_id}}) at {{customer_phone}}.",
        },
    )

    assert response.status_code == 200, response.get_json()
    result = response.get_json()["data"]
    assert result["recipient_count"] == 1
    assert result["previews"] == [{
        "customer_id": opted_in.id,
        "name": "Amina Wanjiku",
        "phone": "254711223344",
        "message": f"Hello Amina Wanjiku ({opted_in.id}) at +254711223344.",
    }]
    assert result["skipped"] == [{
        "customer_id": opted_out.id,
        "name": "Brian Otieno",
        "reason": "Messaging consent has not been recorded",
    }]


def test_customer_sms_campaign_queues_only_opted_in_recipients(
    client, rbac_tokens, monkeypatch
):
    from app.extensions import db
    from app import tasks_customer_care_sms

    opted_in = Customer(
        name="Amina Wanjiku",
        phone_number="+254711223344",
        messaging_consent=True,
    )
    opted_out = Customer(
        name="Brian Otieno",
        phone_number="+254722334455",
        messaging_consent=False,
    )
    db.session.add_all([opted_in, opted_out])
    db.session.commit()
    queued = []
    monkeypatch.setattr(
        tasks_customer_care_sms.send_customer_care_sms_delivery,
        "apply_async",
        lambda args: queued.append(args[0]),
    )

    response = client.post(
        "/api/customer-care/customers/sms-campaigns",
        headers=_headers(rbac_tokens["customer_care"]),
        json={
            "customer_ids": [opted_in.id, opted_out.id],
            "message_template": "Hello {{customer_name}}, we are here to help.",
        },
    )

    assert response.status_code == 202, response.get_json()
    campaign_data = response.get_json()["data"]
    assert campaign_data["recipient_count"] == 1
    assert campaign_data["recipients"][0]["status"] == "QUEUED"
    assert campaign_data["recipients"][0]["message"] == (
        "Hello Amina Wanjiku, we are here to help."
    )
    assert queued == [campaign_data["recipients"][0]["id"]]
    campaign = db.session.get(CustomerCareSmsCampaign, campaign_data["id"])
    assert len(campaign.recipients) == 1
    assert campaign.recipients[0].customer_id == opted_in.id

    updated = client.patch(
        f"/api/customer-care/customers/{opted_in.id}/sms-consent",
        headers=_headers(rbac_tokens["customer_care"]),
        json={"messaging_consent": False, "reason": "Customer requested no SMS"},
    )
    assert updated.status_code == 200
    assert updated.get_json()["data"]["messaging_consent"] is False


def test_customer_care_delivery_skips_a_phone_changed_after_confirmation(
    app, session, monkeypatch
):
    from app import tasks_customer_care_sms

    customer = Customer(
        name="Amina Wanjiku",
        phone_number="+254733445566",
        messaging_consent=True,
    )
    campaign = CustomerCareSmsCampaign(
        name="Scheduled follow-up",
        message_template="Hello {{customer_name}}",
        status="PROCESSING",
        recipient_count=1,
        created_by_id=User.query.first().id,
    )
    session.add_all([customer, campaign])
    session.flush()
    recipient = CustomerCareSmsRecipient(
        campaign_id=campaign.id,
        customer_id=customer.id,
        snapshot_name=customer.name,
        snapshot_phone="254711223344",
        personalized_message="Hello Amina Wanjiku",
        status="QUEUED",
    )
    session.add(recipient)
    session.commit()
    recipient_id = recipient.id
    send_attempts = []
    monkeypatch.setattr(tasks_customer_care_sms, "create_app", lambda *_args: app)
    monkeypatch.setattr(
        tasks_customer_care_sms,
        "send_sms",
        lambda phone, message: send_attempts.append((phone, message)),
    )

    result = tasks_customer_care_sms.send_customer_care_sms_delivery.run(recipient_id)

    session.remove()
    saved_recipient = session.get(CustomerCareSmsRecipient, recipient_id)
    assert result["status"] == "SKIPPED"
    assert send_attempts == []
    assert saved_recipient.last_error == "Customer phone changed after campaign confirmation"


def test_customer_sms_campaign_rejects_unsupported_template_fields(client, rbac_tokens):
    customer = Customer(
        name="Amina Wanjiku",
        phone_number="+254711223344",
        messaging_consent=True,
    )
    from app.extensions import db

    db.session.add(customer)
    db.session.commit()
    response = client.post(
        "/api/customer-care/customers/sms-preview",
        headers=_headers(rbac_tokens["customer_care"]),
        json={
            "customer_ids": [customer.id],
            "message_template": "Hello {{unknown_field}}",
        },
    )
    assert response.status_code == 422


def test_customer_directory_crud_bulk_soft_delete_and_ids(client, rbac_tokens):
    headers = _headers(rbac_tokens["customer_care"])
    created = client.post(
        "/api/customer-care/customers",
        headers=headers,
        json={
            "name": "Njeri Retail",
            "phone_number": "+254733445566",
            "category": "Retail",
            "location": "Nairobi",
            "tags": ["priority", "vip"],
        },
    )
    assert created.status_code == 201, created.get_json()
    customer = created.get_json()["data"]
    assert customer["messaging_consent"] is False
    assert customer["customer_category"] == "Retail"

    updated = client.patch(
        f"/api/customer-care/customers/{customer['id']}",
        headers=headers,
        json={"alternative_phone": "+254700000001", "status": "Inactive"},
    )
    assert updated.status_code == 200
    assert updated.get_json()["data"]["customer_status"] == "Inactive"

    ids = client.get(
        "/api/customer-care/customers/ids?category=Retail&tag=vip",
        headers=headers,
    )
    assert ids.status_code == 200
    assert ids.get_json()["data"] == [customer["id"]]

    bulk = client.post(
        "/api/customer-care/customers/bulk",
        headers=headers,
        json={"customer_ids": [customer["id"]], "action": "add_tags", "tags": ["follow-up"]},
    )
    assert bulk.status_code == 200
    deleted = client.delete(f"/api/customer-care/customers/{customer['id']}", headers=headers)
    assert deleted.status_code == 200
    assert client.get("/api/customer-care/customers/ids", headers=headers).get_json()["data"] == []
    call = client.post(
        "/api/customer-care/logs",
        headers=headers,
        json=_call_payload(phone_number="+254733445566", follow_up_date=""),
    )
    assert call.status_code == 201
    assert Customer.query.filter_by(id=customer["id"]).one().is_deleted is False


def test_bulk_archive_is_recoverable_and_permanent_delete_removes_history(client, rbac_tokens):
    headers = _headers(rbac_tokens["customer_care"])
    created = client.post(
        "/api/customer-care/logs",
        headers=headers,
        json=_call_payload(follow_up_date=(date.today() + timedelta(days=1)).isoformat()),
    )
    assert created.status_code == 201
    customer_id = created.get_json()["data"]["customer"]["id"]
    call_id = created.get_json()["data"]["id"]

    archived = client.post(
        "/api/customer-care/customers/bulk",
        headers=headers,
        json={"customer_ids": [customer_id], "action": "archive"},
    )
    assert archived.status_code == 200
    assert Customer.query.filter_by(id=customer_id).one().is_deleted is True
    assert CallLog.query.filter_by(id=call_id).count() == 1
    archived_directory = client.get(
        "/api/customer-care/customers?archived=true",
        headers=headers,
    )
    assert [item["id"] for item in archived_directory.get_json()["data"]] == [customer_id]
    current_directory = client.get(
        "/api/customer-care/customers?archived=false",
        headers=headers,
    )
    assert customer_id not in [item["id"] for item in current_directory.get_json()["data"]]

    restored = client.post(
        "/api/customer-care/customers/bulk",
        headers=headers,
        json={"customer_ids": [customer_id], "action": "restore"},
    )
    assert restored.status_code == 200
    assert Customer.query.filter_by(id=customer_id).one().is_deleted is False

    deleted = client.post(
        "/api/customer-care/customers/bulk",
        headers=headers,
        json={"customer_ids": [customer_id], "action": "permanent_delete"},
    )
    assert deleted.status_code == 200, deleted.get_json()
    assert Customer.query.filter_by(id=customer_id).count() == 0
    assert CallLog.query.filter_by(id=call_id).count() == 0
    assert CallFollowUp.query.filter_by(call_log_id=call_id).count() == 0


def test_customer_import_reports_row_errors_and_keeps_sms_opt_in_explicit(client, rbac_tokens):
    response = client.post(
        "/api/customer-care/customers/import",
        headers=_headers(rbac_tokens["customer_care"]),
        json={"rows": [
            {"name": "Imported Customer", "phone_number": "+254744556677", "tags": "vip, retail"},
            {"name": "Missing phone"},
            {"name": "Duplicate", "phone_number": "+254744556677"},
        ]},
    )
    assert response.status_code == 200, response.get_json()
    result = response.get_json()["data"]
    assert result["imported"] == 1
    assert result["skipped"] == 1
    assert len(result["errors"]) == 2
    imported = Customer.query.filter_by(phone_number="+254744556677").one()
    assert imported.messaging_consent is False
    assert imported.customer_tags == ["vip", "retail"]


def test_customer_segments_crud_import_and_recipient_resolution(client, rbac_tokens):
    from app.extensions import db

    headers = _headers(rbac_tokens["customer_care"])
    customer = Customer(
        name="Asha Retail",
        phone_number="+254755667788",
        customer_category="Retail",
        customer_tags=["vip"],
    )
    db.session.add(customer)
    db.session.commit()
    created = client.post(
        "/api/customer-care/segments",
        headers=headers,
        json={
            "name": "VIP retail",
            "rules": {"category": "Retail", "tags": ["vip"]},
        },
    )
    assert created.status_code == 201, created.get_json()
    segment_id = created.get_json()["data"]["id"]
    assert created.get_json()["data"]["recipient_count"] == 1

    recipients = client.get(
        f"/api/customer-care/segments/{segment_id}/recipients",
        headers=headers,
    )
    assert recipients.status_code == 200
    assert recipients.get_json()["data"][0]["id"] == customer.id
    assert recipients.get_json()["total"] == 1

    imported = client.post(
        "/api/customer-care/segments/import",
        headers=headers,
        json={"rows": [
            {"name": "Imported segment", "customer_status": "Active", "tags": "vip"},
            {"name": "Bad rules", "rules": "{not-json"},
        ]},
    )
    assert imported.status_code == 200
    assert imported.get_json()["data"]["imported"] == 1
    assert imported.get_json()["data"]["errors"] == [
        {"row": 3, "message": "rules must contain valid JSON"}
    ]

    updated = client.patch(
        f"/api/customer-care/segments/{segment_id}",
        headers=headers,
        json={"description": "Imported from CRM parity test"},
    )
    assert updated.status_code == 200
    deleted = client.delete(f"/api/customer-care/segments/{segment_id}", headers=headers)
    assert deleted.get_json()["data"] == {"deleted": True}


def test_sms_consent_policy_requires_reason_and_supervisor_for_renewal(
    client, rbac_tokens, app
):
    from app.extensions import db

    customer = Customer(
        name="Consent Customer",
        phone_number="+254766778899",
        messaging_consent=True,
    )
    db.session.add(customer)
    db.session.commit()
    endpoint = f"/api/customer-care/customers/{customer.id}/sms-consent"
    headers = _headers(rbac_tokens["customer_care"])

    no_reason = client.patch(endpoint, headers=headers, json={"messaging_consent": False})
    assert no_reason.status_code == 422
    opted_out = client.patch(
        endpoint,
        headers=headers,
        json={"messaging_consent": False, "reason": "Customer opted out"},
    )
    assert opted_out.status_code == 200
    assert opted_out.get_json()["data"]["contact_policy"] == "Do Not Contact"
    assert opted_out.get_json()["data"]["contact_policy_reason"] == "Customer opted out"
    assert opted_out.get_json()["data"]["contact_policy_updated_by_id"] is not None
    assert opted_out.get_json()["data"]["contact_policy_updated_at"] is not None

    denied_restore = client.patch(
        endpoint,
        headers=headers,
        json={
            "messaging_consent": True,
            "reason": "Customer renewed permission",
            "renewed_consent": True,
        },
    )
    assert denied_restore.status_code == 403

    with app.app_context():
        supervisor = User.query.filter_by(email="rbac.customer_care@example.test").one()
        db.session.add(MFloatUserRole(user_id=supervisor.id, role="supervisor"))
        db.session.commit()
    restored = client.patch(
        endpoint,
        headers=headers,
        json={
            "messaging_consent": True,
            "reason": "Customer renewed permission",
            "renewed_consent": True,
        },
    )
    assert restored.status_code == 200
    assert restored.get_json()["data"]["messaging_consent"] is True
    assert restored.get_json()["data"]["contact_policy"] == "Allowed"


def test_customer_care_template_crud_and_import(client, rbac_tokens):
    headers = _headers(rbac_tokens["customer_care"])
    created = client.post(
        "/api/customer-care/templates",
        headers=headers,
        json={
            "name": "Follow-up",
            "channel": "SMS",
            "body": "Hello {{customer_name}}, we received your request.",
        },
    )
    assert created.status_code == 201, created.get_json()
    template = created.get_json()["data"]
    assert template["channel"] == "SMS"
    assert "updated_at" in template

    updated = client.patch(
        f"/api/customer-care/templates/{template['id']}",
        headers=headers,
        json={"body": "Hello {{customer_name}}, we are following up."},
    )
    assert updated.status_code == 200
    assert updated.get_json()["data"]["body"].endswith("following up.")

    imported = client.post(
        "/api/customer-care/templates/import",
        headers=headers,
        json={"rows": [
            {"name": "Imported", "channel": "SMS", "body": "Hi {{customer_name}}"},
            {"name": "Invalid", "channel": "WhatsApp", "body": "Not SMS"},
        ]},
    )
    assert imported.status_code == 200
    assert imported.get_json()["data"]["imported"] == 1
    assert imported.get_json()["data"]["errors"][0]["row"] == 3

    listing = client.get("/api/customer-care/templates", headers=headers)
    assert listing.status_code == 200
    assert len(listing.get_json()["data"]) == 2
    deleted = client.delete(
        f"/api/customer-care/templates/{template['id']}",
        headers=headers,
    )
    assert deleted.get_json()["data"] == {"deleted": True}
    assert CustomerCareMessageTemplate.query.count() == 1


def test_customer_care_campaign_draft_preview_schedule_pause_cancel_and_deliveries(
    client, rbac_tokens
):
    from datetime import datetime, timedelta, timezone
    from app.extensions import db

    headers = _headers(rbac_tokens["customer_care"])
    opted_in = Customer(
        name="Eligible Amina",
        phone_number="+254711223344",
        messaging_consent=True,
    )
    opted_out = Customer(
        name="Opted Out Brian",
        phone_number="+254722334455",
        messaging_consent=False,
        contact_policy="Do Not Contact",
    )
    db.session.add_all([opted_in, opted_out])
    db.session.commit()

    draft_response = client.post(
        "/api/customer-care/campaigns",
        headers=headers,
        json={
            "name": "Support follow-up",
            "message_template": "Hello {{customer_name}} ({{customer_id}})",
            "recipient_ids": [opted_in.id, opted_out.id],
        },
    )
    assert draft_response.status_code == 201, draft_response.get_json()
    draft = draft_response.get_json()["data"]
    assert draft["status"] == "DRAFT"

    preview = client.post(
        f"/api/customer-care/campaigns/{draft['id']}/preview",
        headers=headers,
        json={"recipient_ids": [opted_in.id, opted_out.id]},
    )
    assert preview.status_code == 200
    assert preview.get_json()["data"]["recipient_count"] == 1
    assert preview.get_json()["data"]["skipped_count"] == 1
    assert preview.get_json()["data"]["previews"][0]["message"] == (
        f"Hello Eligible Amina ({opted_in.id})"
    )

    scheduled_at = (datetime.now(timezone.utc) + timedelta(days=1)).isoformat()
    confirmed = client.post(
        f"/api/customer-care/campaigns/{draft['id']}/confirm",
        headers=headers,
        json={
            "recipient_ids": [opted_in.id, opted_out.id],
            "scheduled_at": scheduled_at,
        },
    )
    assert confirmed.status_code == 202, confirmed.get_json()
    assert confirmed.get_json()["data"]["status"] == "SCHEDULED"
    assert confirmed.get_json()["data"]["recipient_count"] == 1

    deliveries = client.get(
        f"/api/customer-care/campaigns/{draft['id']}/deliveries",
        headers=headers,
    )
    assert deliveries.status_code == 200
    assert deliveries.get_json()["data"][0]["status"] == "PENDING"
    assert deliveries.get_json()["data"][0]["name"] == "Eligible Amina"

    paused = client.post(
        f"/api/customer-care/campaigns/{draft['id']}/pause",
        headers=headers,
    )
    assert paused.status_code == 200
    assert paused.get_json()["data"]["status"] == "PAUSED"
    cancelled = client.post(
        f"/api/customer-care/campaigns/{draft['id']}/cancel",
        headers=headers,
        json={"reason": "No longer needed"},
    )
    assert cancelled.status_code == 200
    assert cancelled.get_json()["data"]["status"] == "CANCELLED"
    assert client.get(
        f"/api/customer-care/campaigns/{draft['id']}/deliveries",
        headers=headers,
    ).get_json()["data"][0]["status"] == "CANCELLED"


def test_customer_care_campaign_import_creates_drafts_only(client, rbac_tokens):
    headers = _headers(rbac_tokens["customer_care"])
    response = client.post(
        "/api/customer-care/campaigns/import",
        headers=headers,
        json={"rows": [
            {
                "name": "Imported draft",
                "message_template": "Hello {{customer_name}}",
            },
            {
                "name": "Bad placeholder",
                "message_template": "Hello {{unknown}}",
            },
        ]},
    )
    assert response.status_code == 200
    assert response.get_json()["data"]["imported"] == 1
    assert "drafts" in response.get_json()["data"]["note"]
    campaign = CustomerCareSmsCampaign.query.one()
    assert campaign.status == "DRAFT"
    assert campaign.recipients == []


def test_sms_template_and_campaign_routes_keep_customer_care_permission_boundary(
    client, rbac_tokens
):
    headers = _headers(rbac_tokens["sales"])
    assert client.get("/api/customer-care/templates", headers=headers).status_code == 403
    assert client.get("/api/customer-care/campaigns", headers=headers).status_code == 403
