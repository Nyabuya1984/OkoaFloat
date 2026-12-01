import logging
import os
from datetime import datetime

from sqlalchemy import or_

from app import create_app
from app.celery_app import celery_app
from app.extensions import db
from app.models import (
    DebtCollectionLoan,
    DebtCollectionReminderCampaign,
    DebtCollectionReminderRecipient,
)
from app.services.debt_collection_reminders import (
    debt_reminder_recipient_phone,
    personalize_debt_reminder,
)
from app.services.sms import send_sms


logger = logging.getLogger(__name__)


def _flask_app():
    return create_app(os.getenv("FLASK_ENV", "development"))


def _update_campaign_counts(campaign):
    recipients = campaign.recipients.all()
    campaign.sent_count = sum(recipient.status == "SENT" for recipient in recipients)
    campaign.failed_count = sum(recipient.status == "FAILED" for recipient in recipients)
    campaign.skipped_count = campaign.excluded_count + sum(
        recipient.status == "SKIPPED" for recipient in recipients
    )
    if recipients and all(
        recipient.status in {"SENT", "FAILED", "SKIPPED"}
        for recipient in recipients
    ):
        campaign.status = "COMPLETED"
        campaign.completed_at = datetime.utcnow()
    elif campaign.status != "CANCELLED":
        campaign.status = "PROCESSING"


@celery_app.task(name="app.tasks_debt_collection_reminders.scan_due_debt_reminders")
def scan_due_debt_reminders():
    app = _flask_app()
    queued_recipient_ids = []
    with app.app_context():
        now = datetime.utcnow()
        campaigns = DebtCollectionReminderCampaign.query.filter(
            or_(
                DebtCollectionReminderCampaign.status == "QUEUED",
                (
                    (DebtCollectionReminderCampaign.status == "SCHEDULED")
                    & (DebtCollectionReminderCampaign.scheduled_at <= now)
                ),
            )
        ).with_for_update(skip_locked=True).all()

        for campaign in campaigns:
            campaign.status = "PROCESSING"
            campaign.started_at = campaign.started_at or now
            recipients = campaign.recipients.filter(
                DebtCollectionReminderRecipient.status == "PENDING"
            ).all()
            for recipient in recipients:
                recipient.status = "QUEUED"
                queued_recipient_ids.append(recipient.id)
        db.session.commit()

        for recipient_id in queued_recipient_ids:
            try:
                send_debt_reminder_delivery.apply_async(args=[recipient_id])
            except Exception as error:
                logger.exception(
                    "Unable to enqueue debt reminder recipient %s", recipient_id
                )
                recipient = db.session.get(
                    DebtCollectionReminderRecipient, recipient_id
                )
                if recipient and recipient.status == "QUEUED":
                    recipient.status = "FAILED"
                    recipient.last_error = f"Unable to queue SMS delivery: {error}"
                    _update_campaign_counts(recipient.campaign)
                    db.session.commit()
        return {
            "campaigns_started": len(campaigns),
            "deliveries_queued": len(queued_recipient_ids),
        }


@celery_app.task(
    name="app.tasks_debt_collection_reminders.send_debt_reminder_delivery"
)
def send_debt_reminder_delivery(recipient_id):
    app = _flask_app()
    with app.app_context():
        recipient = db.session.get(DebtCollectionReminderRecipient, recipient_id)
        if not recipient or recipient.status != "QUEUED":
            return {"status": "ignored"}
        campaign = recipient.campaign
        recipient.status = "SENDING"
        recipient.attempts += 1
        db.session.commit()

        loan = (
            db.session.get(DebtCollectionLoan, recipient.loan_id)
            if recipient.loan_id is not None
            else None
        )
        if (
            not loan
            or loan.is_deleted
            or loan.is_archived
            or loan.portfolio_status != "ACTIVE"
            or loan.outstanding_amount <= 0
        ):
            recipient.status = "SKIPPED"
            recipient.last_error = "No active outstanding balance at dispatch time"
            _update_campaign_counts(campaign)
            db.session.commit()
            return {"status": recipient.status}

        phone, phone_error = debt_reminder_recipient_phone(
            loan, campaign.phone_field
        )
        if phone_error:
            recipient.status = "SKIPPED"
            recipient.last_error = phone_error
            _update_campaign_counts(campaign)
            db.session.commit()
            return {"status": recipient.status}

        message = personalize_debt_reminder(campaign.message_template, loan)
        recipient.snapshot_name = " ".join(
            part for part in (loan.debtor.first_name, loan.debtor.other_names) if part
        ).strip()
        recipient.snapshot_phone = phone
        recipient.snapshot_balance = loan.outstanding_amount
        recipient.personalized_message = message
        db.session.commit()

        try:
            success, detail = send_sms(phone, message)
        except Exception as error:
            logger.exception(
                "SMS service raised while sending debt reminder recipient %s",
                recipient.id,
            )
            success, detail = False, str(error)

        recipient.status = "SENT" if success else "FAILED"
        recipient.last_error = None if success else detail or "SMS delivery failed"
        recipient.sent_at = datetime.utcnow() if success else None
        _update_campaign_counts(campaign)
        db.session.commit()
        return {"status": recipient.status}
