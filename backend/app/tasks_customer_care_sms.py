import logging
import os
from datetime import datetime
from sqlalchemy import or_

from app import create_app
from app.celery_app import celery_app
from app.extensions import db
from app.models import (
    Customer,
    CustomerCareSmsCampaign,
    CustomerCareSmsRecipient,
)
from app.services.sms import format_onfon_phone, send_sms


logger = logging.getLogger(__name__)


def _update_campaign(campaign):
    recipients = campaign.recipients
    campaign.sent_count = sum(item.status == "SENT" for item in recipients)
    campaign.failed_count = sum(item.status in {"FAILED", "SKIPPED"} for item in recipients)
    if recipients and all(item.status in {"SENT", "FAILED", "SKIPPED"} for item in recipients):
        campaign.status = (
            "COMPLETED" if campaign.failed_count == 0
            else "FAILED" if campaign.sent_count == 0
            else "PARTIALLY_COMPLETED"
        )
        campaign.completed_at = datetime.utcnow()
    elif campaign.status != "CANCELLED":
        campaign.status = "PROCESSING"


@celery_app.task(name="app.tasks_customer_care_sms.scan_due_customer_care_campaigns")
def scan_due_customer_care_campaigns():
    app = create_app(os.getenv("FLASK_ENV", "development"))
    with app.app_context():
        now = datetime.utcnow()
        campaigns = CustomerCareSmsCampaign.query.filter(
            CustomerCareSmsCampaign.status.in_(["QUEUED", "SCHEDULED"]),
        ).filter(
            or_(
                CustomerCareSmsCampaign.status == "QUEUED",
                CustomerCareSmsCampaign.scheduled_at <= now,
            )
        ).with_for_update(skip_locked=True).all()

        queued = []
        for campaign in campaigns:
            campaign.status = "PROCESSING"
            campaign.started_at = campaign.started_at or now
            recipients = CustomerCareSmsRecipient.query.filter_by(
                campaign_id=campaign.id,
                status="PENDING",
            ).all()
            for recipient in recipients:
                recipient.status = "QUEUED"
                queued.append(recipient.id)
        db.session.commit()

        queued_count = 0
        for recipient_id in queued:
            try:
                send_customer_care_sms_delivery.apply_async(args=[recipient_id])
                queued_count += 1
            except Exception as error:
                logger.exception(
                    "Unable to queue Customer Care SMS recipient %s",
                    recipient_id,
                )
                recipient = db.session.get(CustomerCareSmsRecipient, recipient_id)
                if recipient and recipient.status == "QUEUED":
                    recipient.status = "FAILED"
                    recipient.last_error = f"Unable to queue SMS delivery: {error}"[:1000]
                    _update_campaign(recipient.campaign)
                    db.session.commit()
        return {"campaigns_scanned": len(campaigns), "deliveries_queued": queued_count}


@celery_app.task(name="app.tasks_customer_care_sms.send_customer_care_sms_delivery")
def send_customer_care_sms_delivery(recipient_id):
    app = create_app(os.getenv("FLASK_ENV", "development"))
    with app.app_context():
        recipient = db.session.get(CustomerCareSmsRecipient, recipient_id)
        if not recipient or recipient.status not in {"PENDING", "QUEUED"}:
            return {"status": "ignored"}

        campaign = recipient.campaign
        if campaign.status == "CANCELLED":
            recipient.status = "CANCELLED"
            db.session.commit()
            return {"status": "CANCELLED"}
        if campaign.status == "PAUSED":
            return {"status": "PAUSED"}
        recipient.status = "SENDING"
        recipient.attempts += 1
        db.session.commit()

        customer = (
            db.session.get(Customer, recipient.customer_id)
            if recipient.customer_id is not None
            else None
        )
        current_phone = format_onfon_phone(customer.phone_number) if customer else None
        if (
            not customer
            or customer.is_deleted
            or not customer.messaging_consent
            or customer.contact_policy != "Allowed"
            or customer.customer_status != "Active"
        ):
            sent, detail = False, "Customer is no longer eligible for SMS"
            recipient.status = "SKIPPED"
        elif not current_phone:
            sent, detail = False, "Customer no longer has a valid SMS phone number"
            recipient.status = "SKIPPED"
        elif current_phone != recipient.snapshot_phone:
            sent, detail = False, "Customer phone changed after campaign confirmation"
            recipient.status = "SKIPPED"
        else:
            try:
                sent, detail = send_sms(
                    current_phone,
                    recipient.personalized_message,
                )
            except Exception as error:
                logger.exception(
                    "SMS service raised for Customer Care recipient %s",
                    recipient.id,
                )
                sent, detail = False, str(error)

        if recipient.status != "SKIPPED":
            recipient.status = "SENT" if sent else "FAILED"
        recipient.provider_reference = detail if sent else None
        recipient.last_error = None if sent else (detail or "SMS delivery failed")
        recipient.sent_at = datetime.utcnow() if sent else None
        _update_campaign(campaign)
        db.session.commit()
        return {"status": recipient.status}
