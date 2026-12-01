from datetime import datetime, timezone

from app import create_app
from app.celery_app import celery_app
from app.extensions import db
from app.models import (
    MFloatAgent,
    MFloatCampaign,
    MFloatCampaignDelivery,
    MFloatCampaignRecipient,
)
from app.services.sms import send_sms
from sqlalchemy import or_


def _flask_app():
    import os
    return create_app(os.getenv("FLASK_ENV", "development"))


@celery_app.task(name="app.tasks_mfloat.scan_due_mfloat_campaigns", bind=True)
def scan_due_mfloat_campaigns(self):
    app = _flask_app()
    with app.app_context():
        now = datetime.now(timezone.utc).replace(tzinfo=None)
        due_campaigns = MFloatCampaign.query.filter(
            MFloatCampaign.status.in_(["QUEUED", "SCHEDULED"]),
        ).filter(
            or_(
                MFloatCampaign.status == "QUEUED",
                MFloatCampaign.scheduled_at <= now,
            )
        ).with_for_update(skip_locked=True).all()

        for campaign in due_campaigns:
            if campaign.status == "CANCELLED" or campaign.status == "PAUSED":
                continue
            campaign.status = "PROCESSING"
            campaign.claimed_at = datetime.utcnow()
            campaign.claimed_by = str(self.request.id)
            campaign.started_at = campaign.started_at or datetime.utcnow()
            recipients = MFloatCampaignRecipient.query.filter_by(
                campaign_id=campaign.id,
                status="PENDING",
            ).all()
            for recipient in recipients:
                recipient.status = "QUEUED"
                db.session.flush()
                db.session.add(MFloatCampaignDelivery(
                    campaign_id=campaign.id,
                    recipient_id=recipient.id,
                    channel=campaign.channel,
                    phone_number=recipient.snapshot_phone or "",
                    message=recipient.personalized_message,
                    status="QUEUED",
                ))
            db.session.commit()
            for recipient in recipients:
                send_mfloat_campaign_delivery.apply_async(
                    args=[campaign.id, recipient.id],
                    task_id=f"mfloat-campaign-{campaign.id}-recipient-{recipient.id}",
                    countdown=0,
                )
        return {"scanned": len(due_campaigns)}


@celery_app.task(
    name="app.tasks_mfloat.send_mfloat_campaign_delivery",
    bind=True,
    autoretry_for=(Exception,),
    retry_backoff=True,
    retry_jitter=True,
    max_retries=3,
)
def send_mfloat_campaign_delivery(self, campaign_id, recipient_id):
    app = _flask_app()
    with app.app_context():
        campaign = db.session.get(MFloatCampaign, campaign_id)
        recipient = db.session.get(MFloatCampaignRecipient, recipient_id)
        if not campaign or not recipient:
            return {"status": "FAILED", "reason": "Campaign or recipient missing"}
        if campaign.status in {"CANCELLED", "PAUSED"}:
            recipient.status = "CANCELLED"
            db.session.commit()
            return {"status": "CANCELLED"}

        agent = db.session.get(MFloatAgent, recipient.agent_id)
        delivery = MFloatCampaignDelivery.query.filter_by(recipient_id=recipient.id).first()
        if not delivery:
            delivery = MFloatCampaignDelivery(
                campaign_id=campaign.id,
                recipient_id=recipient.id,
                channel=campaign.channel,
                phone_number=recipient.snapshot_phone or "",
                message=recipient.personalized_message,
                status="QUEUED",
            )
            db.session.add(delivery)

        recipient.delivery_attempts += 1
        delivery.attempts += 1
        if (
            not agent
            or getattr(agent, "is_deleted", False)
            or not agent.messaging_consent
            or agent.customer_status != "Active"
        ):
            reason = "Recipient no longer eligible"
            recipient.status = "SKIPPED"
            recipient.last_error = reason
            delivery.status = "SKIPPED"
            delivery.error_message = reason
            delivery.completed_at = datetime.utcnow()
        else:
            sent, detail = send_sms(recipient.snapshot_phone or "", recipient.personalized_message)
            if sent:
                recipient.status = "DELIVERED"
                recipient.last_error = None
                delivery.status = "SENT"
                delivery.provider_reference = detail
                delivery.sent_at = datetime.utcnow()
                delivery.completed_at = datetime.utcnow()
                agent.last_communication_at = datetime.utcnow()
            else:
                recipient.status = "FAILED"
                recipient.last_error = detail
                delivery.status = "FAILED"
                delivery.error_message = detail
                delivery.completed_at = datetime.utcnow()
        db.session.commit()

        recipients = MFloatCampaignRecipient.query.filter_by(campaign_id=campaign.id).all()
        if recipients and all(row.status in {"DELIVERED", "FAILED", "SKIPPED", "CANCELLED"} for row in recipients):
            delivered = sum(row.status == "DELIVERED" for row in recipients)
            failed = sum(row.status in {"FAILED", "SKIPPED"} for row in recipients)
            campaign.sent_count = delivered
            campaign.failed_count = failed
            if failed == 0:
                campaign.status = "COMPLETED"
            elif delivered == 0:
                campaign.status = "FAILED"
            else:
                campaign.status = "PARTIALLY_COMPLETED"
            campaign.completed_at = datetime.utcnow()
            db.session.commit()
        return {"status": delivery.status}
