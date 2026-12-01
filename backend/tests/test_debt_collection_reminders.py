from datetime import date, datetime, timedelta
from decimal import Decimal
from zoneinfo import ZoneInfo

import pytest

from app.extensions import db
from app.models import (
    DebtCollectionDebtor,
    DebtCollectionDutyAssignment,
    DebtCollectionLoan,
    DebtCollectionReminderCampaign,
    DebtCollectionReminderRecipient,
    User,
)


def _create_reminder_accounts(session):
    manager = User.query.filter_by(email="rbac.debt_collection@example.test").one()
    admin = User.query.filter_by(phone_number="+254721143189").one()
    session.add(DebtCollectionDutyAssignment(
        user_id=manager.id,
        duty="departmental_manager",
        assigned_by=admin.id,
    ))
    loans = []
    for index, (first_name, balance, phone) in enumerate((
        ("Amina", "20000.00", "254712345678"),
        ("Brian", "17000.00", "254700000002"),
    ), start=1):
        debtor = DebtCollectionDebtor(
            first_name=first_name,
            other_names="Customer",
            agent_msisdn=phone,
            agent_no=f"REMINDER-{index}",
            business_name=f"Shop {index}",
        )
        session.add(debtor)
        session.flush()
        loan = DebtCollectionLoan(
            debtor_id=debtor.id,
            loan_amount=Decimal(balance),
            amount_paid=Decimal("0.00"),
            loan_date=date.today(),
            status="overdue",
        )
        session.add(loan)
        loans.append(loan)
    session.commit()
    return loans


@pytest.mark.usefixtures("session")
def test_reminder_preview_personalizes_each_outstanding_balance_and_schedules(
    client, rbac_tokens
):
    loans = _create_reminder_accounts(db.session)
    headers = {"Authorization": f"Bearer {rbac_tokens['debt_collection']}"}
    message_template = (
        "Hello {{debtor_name}}, please repay Ksh {{outstanding_balance}} "
        "for {{business_name}}."
    )
    preview_response = client.post(
        "/api/debt-collection/reminder-preview",
        headers=headers,
        json={
            "loan_ids": [loan.id for loan in loans],
            "message_template": message_template,
        },
    )
    assert preview_response.status_code == 200, preview_response.get_json()
    previews = preview_response.get_json()["data"]["previews"]
    assert [item["message"] for item in previews] == [
        "Hello Amina Customer, please repay Ksh 20,000.00 for Shop 1.",
        "Hello Brian Customer, please repay Ksh 17,000.00 for Shop 2.",
    ]

    scheduled_at = (
        datetime.now(ZoneInfo("Africa/Nairobi")) + timedelta(hours=2)
    ).replace(microsecond=0).isoformat()
    campaign_response = client.post(
        "/api/debt-collection/reminder-campaigns",
        headers=headers,
        json={
            "name": "Overdue accounts",
            "loan_ids": [loan.id for loan in loans],
            "message_template": message_template,
            "scheduled_at": scheduled_at,
        },
    )
    assert campaign_response.status_code == 202, campaign_response.get_json()
    campaign_data = campaign_response.get_json()["data"]
    assert campaign_data["status"] == "SCHEDULED"
    assert campaign_data["recipient_count"] == 2
    campaign = db.session.get(DebtCollectionReminderCampaign, campaign_data["id"])
    assert [recipient.personalized_message for recipient in campaign.recipients.order_by(
        DebtCollectionReminderRecipient.id
    ).all()] == [item["message"] for item in previews]


@pytest.mark.usefixtures("session")
def test_immediate_reminders_are_queued_and_dispatch_with_latest_balance(
    client, rbac_tokens, monkeypatch
):
    from app import tasks_debt_collection_reminders as reminder_tasks

    loans = _create_reminder_accounts(db.session)
    headers = {"Authorization": f"Bearer {rbac_tokens['debt_collection']}"}
    response = client.post(
        "/api/debt-collection/reminder-campaigns",
        headers=headers,
        json={
            "loan_ids": [loans[0].id],
            "message_template": "Pay Ksh {{outstanding_balance}}.",
        },
    )
    assert response.status_code == 202, response.get_json()
    campaign_id = response.get_json()["data"]["id"]
    campaign = db.session.get(DebtCollectionReminderCampaign, campaign_id)
    recipient = campaign.recipients.first()

    sent = []
    queued = []
    monkeypatch.setattr(reminder_tasks, "_flask_app", lambda: client.application)
    monkeypatch.setattr(
        reminder_tasks.send_debt_reminder_delivery,
        "apply_async",
        lambda args: queued.append(args[0]),
    )
    monkeypatch.setattr(
        reminder_tasks,
        "send_sms",
        lambda phone, text: sent.append((phone, text)) or (True, "accepted"),
    )

    scan_result = reminder_tasks.scan_due_debt_reminders.run()
    assert scan_result["deliveries_queued"] == 1
    assert queued == [recipient.id]
    loan = db.session.get(DebtCollectionLoan, loans[0].id)
    loan.amount_paid = Decimal("5000.00")
    db.session.commit()

    result = reminder_tasks.send_debt_reminder_delivery.run(recipient.id)
    db.session.remove()
    campaign = db.session.get(DebtCollectionReminderCampaign, campaign_id)
    recipient = campaign.recipients.first()
    assert result["status"] == "SENT"
    assert sent == [("254712345678", "Pay Ksh 15,000.00.")]
    assert campaign.status == "COMPLETED", (
        campaign.sent_count,
        campaign.failed_count,
        recipient.status,
    )
    assert campaign.sent_count == 1


@pytest.mark.usefixtures("session")
def test_reminder_endpoints_reject_unknown_placeholders_and_past_schedule(
    client, rbac_tokens
):
    loans = _create_reminder_accounts(db.session)
    headers = {"Authorization": f"Bearer {rbac_tokens['debt_collection']}"}
    invalid_template = client.post(
        "/api/debt-collection/reminder-preview",
        headers=headers,
        json={
            "loan_ids": [loans[0].id],
            "message_template": "Pay {{unknown_balance}}.",
        },
    )
    assert invalid_template.status_code == 422
    past_schedule = client.post(
        "/api/debt-collection/reminder-campaigns",
        headers=headers,
        json={
            "loan_ids": [loans[0].id],
            "message_template": "Pay Ksh {{outstanding_balance}}.",
            "scheduled_at": "2020-01-01T10:00",
        },
    )
    assert past_schedule.status_code == 422

    denied = client.post(
        "/api/debt-collection/reminder-preview",
        headers={"Authorization": f"Bearer {rbac_tokens['sales']}"},
        json={
            "loan_ids": [loans[0].id],
            "message_template": "Pay Ksh {{outstanding_balance}}.",
        },
    )
    assert denied.status_code == 403


@pytest.mark.usefixtures("session")
def test_sms_provider_failure_is_recorded_on_the_campaign(
    client, rbac_tokens, monkeypatch
):
    from app import tasks_debt_collection_reminders as reminder_tasks

    loans = _create_reminder_accounts(db.session)
    headers = {"Authorization": f"Bearer {rbac_tokens['debt_collection']}"}
    response = client.post(
        "/api/debt-collection/reminder-campaigns",
        headers=headers,
        json={
            "loan_ids": [loans[0].id],
            "message_template": "Pay Ksh {{outstanding_balance}}.",
        },
    )
    assert response.status_code == 202, response.get_json()
    campaign_id = response.get_json()["data"]["id"]
    campaign = db.session.get(DebtCollectionReminderCampaign, campaign_id)
    recipient_id = campaign.recipients.first().id
    monkeypatch.setattr(reminder_tasks, "_flask_app", lambda: client.application)
    monkeypatch.setattr(
        reminder_tasks.send_debt_reminder_delivery,
        "apply_async",
        lambda args: None,
    )
    monkeypatch.setattr(
        reminder_tasks,
        "send_sms",
        lambda _phone, _text: (False, "Provider is temporarily unavailable"),
    )

    reminder_tasks.scan_due_debt_reminders.run()
    result = reminder_tasks.send_debt_reminder_delivery.run(recipient_id)
    db.session.remove()
    campaign = db.session.get(DebtCollectionReminderCampaign, campaign_id)
    recipient = campaign.recipients.first()
    assert result["status"] == "FAILED"
    assert campaign.status == "COMPLETED"
    assert campaign.failed_count == 1
    assert recipient.last_error == "Provider is temporarily unavailable"


@pytest.mark.usefixtures("session")
def test_loan_sms_delivery_history_includes_message_and_dispatch_status(
    client, rbac_tokens
):
    loans = _create_reminder_accounts(db.session)
    manager = User.query.filter_by(email="rbac.debt_collection@example.test").one()
    campaign = DebtCollectionReminderCampaign(
        name="Account repayment reminder",
        message_template="Pay your outstanding balance.",
        phone_field="agent",
        status="COMPLETED",
        recipient_count=1,
        sent_count=1,
        created_by_id=manager.id,
    )
    db.session.add(campaign)
    db.session.flush()
    recipient = DebtCollectionReminderRecipient(
        campaign_id=campaign.id,
        loan_id=loans[0].id,
        debtor_id=loans[0].debtor_id,
        snapshot_name="Amina Customer",
        snapshot_phone="254712345678",
        snapshot_balance=Decimal("20000.00"),
        personalized_message="Amina, please pay Ksh 20,000.00.",
        status="SENT",
        attempts=1,
        provider_reference="provider-123",
    )
    db.session.add(recipient)
    failed_campaign = DebtCollectionReminderCampaign(
        name="Failed repayment reminder",
        message_template="Please pay your balance.",
        phone_field="agent",
        status="COMPLETED",
        recipient_count=1,
        failed_count=1,
        created_by_id=manager.id,
    )
    db.session.add(failed_campaign)
    db.session.flush()
    failed_recipient = DebtCollectionReminderRecipient(
        campaign_id=failed_campaign.id,
        loan_id=loans[0].id,
        debtor_id=loans[0].debtor_id,
        snapshot_name="Amina Customer",
        snapshot_phone="254712345678",
        snapshot_balance=Decimal("20000.00"),
        personalized_message="Please pay your balance.",
        status="FAILED",
        attempts=2,
        last_error="Provider is temporarily unavailable",
    )
    db.session.add(failed_recipient)
    db.session.commit()

    headers = {"Authorization": f"Bearer {rbac_tokens['debt_collection']}"}
    response = client.get(
        f"/api/debt-collection/loans/{loans[0].id}/sms-deliveries",
        headers=headers,
    )
    assert response.status_code == 200, response.get_json()
    deliveries = response.get_json()["data"]
    sent_delivery = next(item for item in deliveries if item["status"] == "SENT")
    assert sent_delivery["campaign_name"] == "Account repayment reminder"
    assert sent_delivery["phone"] == "254712345678"
    assert sent_delivery["outstanding_balance"] == "20000.00"
    assert sent_delivery["message"] == "Amina, please pay Ksh 20,000.00."
    assert sent_delivery["attempts"] == 1
    assert sent_delivery["provider_reference"] == "provider-123"
    failed_delivery = next(item for item in deliveries if item["status"] == "FAILED")
    assert failed_delivery["campaign_name"] == "Failed repayment reminder"
    assert failed_delivery["last_error"] == "Provider is temporarily unavailable"

    denied = client.get(
        f"/api/debt-collection/loans/{loans[0].id}/sms-deliveries",
        headers={"Authorization": f"Bearer {rbac_tokens['sales']}"},
    )
    assert denied.status_code == 403
