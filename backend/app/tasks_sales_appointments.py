from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

from app import create_app
from app.celery_app import celery_app
from app.extensions import db
from sqlalchemy import and_, or_
from app.models import (
    AuditLog,
    Notification,
    SalesAppointment,
    SalesAppointmentReminderDelivery,
    SalesAppointmentReminderSetting,
    DEFAULT_SALES_APPOINTMENT_REMINDER_TIME,
    auto_approve_sales_appointment_if_due,
    sales_appointment_reminder_due_at,
)
from app.services.sms import send_sms


def _flask_app():
    import os

    return create_app(os.getenv("FLASK_ENV", "development"))


def _appointment_reminder_message(appointment, recipient_role):
    start = appointment.start_at_utc.replace(tzinfo=timezone.utc).astimezone(
        timezone.utc
    )
    local_start = start.astimezone(ZoneInfo(appointment.timezone_name))
    meeting_place = (
        f"Meeting link: {appointment.meeting_link}"
        if appointment.channel == "virtual"
        else f"Outlet: {appointment.location or 'location not recorded'}"
    )
    if recipient_role == "client":
        participants = f"with {appointment.representative_name}"
        representative_contact = (
            appointment.representative_phone
            or "Okoa Float Customer Care at +254 703 777 555"
        )
        instructions = (
            f"To reschedule or cancel, contact {representative_contact}."
        )
    else:
        participants = f"with {appointment.client_name} ({appointment.business_name})"
        instructions = "Contact the client directly to reschedule or cancel."
    return (
        f"Reminder: your appointment {participants} is on "
        f"{local_start.strftime('%d %b %Y at %H:%M %Z')}. "
        f"{meeting_place}. {instructions}"
    )


def _create_reminder_delivery(
    appointment,
    reminder_at_utc,
    role,
    recipient_name,
    phone_number,
    channel,
):
    return SalesAppointmentReminderDelivery(
        appointment_id=appointment.id,
        scheduled_start_at_utc=appointment.start_at_utc,
        scheduled_reminder_at_utc=reminder_at_utc,
        recipient_role=role,
        recipient_name=recipient_name,
        phone_number=phone_number,
        channel=channel,
        message=_appointment_reminder_message(appointment, role),
        status="queued" if phone_number or channel == "in_app" else "failed",
        last_error=(
            None
            if phone_number or channel == "in_app"
            else "Recipient has no phone number for SMS reminder"
        ),
    )


@celery_app.task(name="app.tasks_sales_appointments.scan_due_sales_appointments")
def scan_due_sales_appointments():
    app = _flask_app()
    with app.app_context():
        now = datetime.utcnow()
        reclaim_before = now - timedelta(minutes=30)
        settings = db.session.get(SalesAppointmentReminderSetting, 1)
        due_approvals = SalesAppointment.query.filter(
            SalesAppointment.approval_status == "pending",
            SalesAppointment.status.in_({"scheduled", "rescheduled"}),
            SalesAppointment.start_at_utc <= now,
            SalesAppointment.archived_at.is_(None),
        ).with_for_update(skip_locked=True).all()
        auto_approved_count = 0
        for appointment in due_approvals:
            if auto_approve_sales_appointment_if_due(appointment, now):
                db.session.add(
                    AuditLog(
                        actor_id=None,
                        action="sales_appointment_auto_approved",
                        entity="SalesAppointment",
                        entity_id=str(appointment.id),
                        channel="SYSTEM",
                        event_metadata={"start_at_utc": appointment.start_at_utc.isoformat()},
                    )
                )
                auto_approved_count += 1
        if settings and not settings.notifications_enabled:
            db.session.commit()
            return {
                "appointments_scanned": 0,
                "deliveries_queued": 0,
                "appointments_auto_approved": auto_approved_count,
            }
        default_send_time = (
            settings.default_send_time
            if settings
            else DEFAULT_SALES_APPOINTMENT_REMINDER_TIME
        )
        due_appointments = SalesAppointment.query.filter(
            SalesAppointment.status.in_({"scheduled", "rescheduled"}),
            SalesAppointment.start_at_utc > now,
            or_(
                and_(
                    SalesAppointment.custom_reminder_at_utc.isnot(None),
                    SalesAppointment.custom_reminder_at_utc <= now,
                ),
                and_(
                    SalesAppointment.custom_reminder_at_utc.is_(None),
                    SalesAppointment.start_at_utc <= now + timedelta(days=2),
                ),
            ),
            SalesAppointment.reminder_status.in_(
                {"pending", "queued", "failed", "cancelled"}
            ),
            SalesAppointment.archived_at.is_(None),
        ).with_for_update(skip_locked=True).all()

        queued_delivery_ids = []
        for appointment in due_appointments:
            reminder_at_utc = sales_appointment_reminder_due_at(
                appointment,
                default_send_time,
            )
            if reminder_at_utc > now:
                continue
            initial_delivery_count = len(queued_delivery_ids)
            deliveries = SalesAppointmentReminderDelivery.query.filter_by(
                appointment_id=appointment.id,
                scheduled_start_at_utc=appointment.start_at_utc,
            ).all()
            if not deliveries:
                employee = appointment.employee
                deliveries = [
                    _create_reminder_delivery(
                        appointment,
                        reminder_at_utc,
                        "client",
                        appointment.client_name,
                        appointment.client_phone,
                        "sms",
                    ),
                    _create_reminder_delivery(
                        appointment,
                        reminder_at_utc,
                        "representative",
                        appointment.representative_name,
                        appointment.representative_phone,
                        "sms" if appointment.representative_phone else "in_app",
                    ),
                ]
                if not employee:
                    deliveries[1].status = "failed"
                    deliveries[1].last_error = "Assigned representative no longer exists"
                    deliveries[1].channel = "unavailable"
                db.session.add_all(deliveries)
                db.session.flush()

            for delivery in deliveries:
                if delivery.status == "sent":
                    continue
                if delivery.status == "failed" and delivery.channel == "unavailable":
                    continue
                if delivery.scheduled_reminder_at_utc != reminder_at_utc:
                    delivery.scheduled_reminder_at_utc = reminder_at_utc
                    delivery.last_error = None
                if delivery.status == "cancelled":
                    delivery.status = "queued"
                    delivery.last_error = None
                if delivery.status not in {"queued", "failed"} and not (
                    delivery.status == "processing"
                    and delivery.claimed_at
                    and delivery.claimed_at <= reclaim_before
                ):
                    continue
                if delivery.channel == "sms" and not delivery.phone_number:
                    delivery.status = "failed"
                    delivery.last_error = "Recipient has no phone number for SMS reminder"
                    continue
                delivery.status = "processing"
                delivery.claimed_at = now
                delivery.attempts += 1
                queued_delivery_ids.append(delivery.id)
            newly_queued = len(queued_delivery_ids) > initial_delivery_count
            appointment.reminder_status = "queued" if newly_queued else "failed"
            appointment.reminder_claimed_at = now if newly_queued else None
            appointment.reminder_attempts += 1 if newly_queued else 0
        db.session.commit()

        for delivery_id in queued_delivery_ids:
            deliver_sales_appointment_reminder.apply_async(
                args=[delivery_id],
                countdown=0,
            )
        db.session.commit()
        return {
            "appointments_scanned": len(due_appointments),
            "deliveries_queued": len(queued_delivery_ids),
            "appointments_auto_approved": auto_approved_count,
        }


@celery_app.task(name="app.tasks_sales_appointments.deliver_sales_appointment_reminder")
def deliver_sales_appointment_reminder(delivery_id):
    app = _flask_app()
    with app.app_context():
        delivery = (
            SalesAppointmentReminderDelivery.query
            .filter_by(id=delivery_id)
            .with_for_update()
            .first()
        )
        if not delivery or delivery.status != "processing":
            return {"status": "ignored"}
        appointment = db.session.get(SalesAppointment, delivery.appointment_id)
        if (
            not appointment
            or appointment.status not in {"scheduled", "rescheduled"}
            or appointment.start_at_utc != delivery.scheduled_start_at_utc
        ):
            delivery.status = "cancelled"
            delivery.last_error = "Appointment was cancelled or rescheduled"
            db.session.commit()
            return {"status": "cancelled"}
        settings = db.session.get(SalesAppointmentReminderSetting, 1)
        if settings and not settings.notifications_enabled:
            delivery.status = "cancelled"
            delivery.last_error = "Appointment notifications are disabled"
            appointment.reminder_status = "cancelled"
            appointment.reminder_claimed_at = None
            db.session.commit()
            return {"status": "cancelled"}
        default_send_time = (
            settings.default_send_time
            if settings
            else DEFAULT_SALES_APPOINTMENT_REMINDER_TIME
        )
        if delivery.scheduled_reminder_at_utc != sales_appointment_reminder_due_at(
            appointment,
            default_send_time,
        ):
            delivery.status = "cancelled"
            delivery.last_error = "Appointment reminder time was changed"
            db.session.commit()
            return {"status": "cancelled"}

        if delivery.channel == "in_app":
            db.session.add(Notification(
                user_id=appointment.employee_id,
                title="Appointment reminder",
                body=delivery.message,
            ))
            success, detail = True, None
        elif delivery.channel == "sms":
            success, detail = send_sms(delivery.phone_number or "", delivery.message)
        else:
            success, detail = False, "Unsupported reminder delivery channel"

        if success:
            delivery.status = "sent"
            delivery.sent_at = datetime.utcnow()
            delivery.provider_reference = detail
            delivery.last_error = None
        else:
            delivery.status = "failed"
            delivery.last_error = (detail or "Reminder delivery failed")[:1000]
            appointment.reminder_last_error = delivery.last_error

        current_deliveries = SalesAppointmentReminderDelivery.query.filter_by(
            appointment_id=appointment.id,
            scheduled_start_at_utc=appointment.start_at_utc,
        ).all()
        if all(item.status == "sent" for item in current_deliveries):
            appointment.reminder_status = "sent"
            appointment.reminder_sent_at = datetime.utcnow()
            appointment.reminder_claimed_at = None
            appointment.reminder_last_error = None
        elif any(item.status == "failed" for item in current_deliveries):
            appointment.reminder_status = "failed"
            appointment.reminder_claimed_at = None
        else:
            appointment.reminder_status = "queued"
        db.session.commit()
        return {"status": delivery.status}
