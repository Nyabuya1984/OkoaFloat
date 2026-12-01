from datetime import datetime, timezone

from sqlalchemy import or_

from app import create_app
from app.celery_app import celery_app
from app.extensions import db
from app.models import SalesLead, SalesLeadSmsCampaign, SalesLeadSmsDelivery
from app.services.sms import send_sms


def _flask_app():
    import os
    return create_app(os.getenv("FLASK_ENV", "development"))


@celery_app.task(name="app.tasks_sales_lead_sms.scan_due_sales_lead_sms_campaigns")
def scan_due_sales_lead_sms_campaigns():
    app = _flask_app()
    with app.app_context():
        now = datetime.now(timezone.utc).replace(tzinfo=None)
        campaigns = SalesLeadSmsCampaign.query.filter(
            SalesLeadSmsCampaign.status.in_({"QUEUED", "SCHEDULED"}),
        ).filter(
            or_(
                SalesLeadSmsCampaign.status == "QUEUED",
                SalesLeadSmsCampaign.scheduled_at <= now,
            )
        ).with_for_update(skip_locked=True).all()

        deliveries_to_send = []
        for campaign in campaigns:
            campaign.status = "PROCESSING"
            campaign.started_at = campaign.started_at or datetime.utcnow()
            deliveries = SalesLeadSmsDelivery.query.filter_by(
                campaign_id=campaign.id,
                status="PENDING",
            ).all()
            for delivery in deliveries:
                delivery.status = "QUEUED"
                deliveries_to_send.append(delivery.id)
        db.session.commit()

        for delivery_id in deliveries_to_send:
            send_sales_lead_sms_delivery.apply_async(
                args=[delivery_id],
                countdown=0,
            )
        return {
            "campaigns_scanned": len(campaigns),
            "deliveries_queued": len(deliveries_to_send),
        }


@celery_app.task(
    name="app.tasks_sales_lead_sms.send_sales_lead_sms_delivery",
    bind=True,
    autoretry_for=(Exception,),
    retry_backoff=True,
    retry_jitter=True,
    max_retries=3,
)
def send_sales_lead_sms_delivery(self, delivery_id):
    app = _flask_app()
    with app.app_context():
        delivery = (
            SalesLeadSmsDelivery.query
            .filter_by(id=delivery_id)
            .with_for_update()
            .first()
        )
        if not delivery or delivery.status not in {"QUEUED", "PROCESSING"}:
            return {"status": "ignored"}
        campaign = db.session.get(SalesLeadSmsCampaign, delivery.campaign_id)
        lead = db.session.get(SalesLead, delivery.lead_id) if delivery.lead_id else None
        delivery.status = "PROCESSING"
        delivery.attempts += 1
        db.session.commit()

        if (
            not campaign
            or not lead
            or lead.assigned_to_id != campaign.representative_id
            or lead.is_archived
            or lead.is_do_not_contact
            or lead.approval_status != "APPROVED"
            or lead.operational_status != "OPERATIONAL"
            or lead.registration_status == "REGISTERED"
        ):
            sent, detail = False, "Lead is no longer eligible for marketing SMS."
        else:
            sent, detail = send_sms(delivery.phone_number, delivery.message)

        if sent:
            delivery.status = "SENT"
            delivery.provider_reference = detail
            delivery.error_message = None
            delivery.sent_at = datetime.utcnow()
        else:
            delivery.status = "FAILED"
            delivery.error_message = (detail or "SMS delivery failed")[:1000]
        delivery.completed_at = datetime.utcnow()

        if campaign:
            deliveries = SalesLeadSmsDelivery.query.filter_by(
                campaign_id=campaign.id
            ).all()
            if deliveries and all(
                row.status in {"SENT", "FAILED", "CANCELLED"} for row in deliveries
            ):
                campaign.sent_count = sum(row.status == "SENT" for row in deliveries)
                campaign.failed_count = sum(row.status == "FAILED" for row in deliveries)
                if campaign.failed_count == 0:
                    campaign.status = "COMPLETED"
                elif campaign.sent_count == 0:
                    campaign.status = "FAILED"
                else:
                    campaign.status = "PARTIALLY_COMPLETED"
                campaign.completed_at = datetime.utcnow()
        db.session.commit()
        return {"status": delivery.status}
