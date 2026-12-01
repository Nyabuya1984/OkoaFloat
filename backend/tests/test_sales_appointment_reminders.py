from datetime import datetime, time, timedelta, timezone
from types import SimpleNamespace
from zoneinfo import ZoneInfo

from app.extensions import db
from app.models import (
    SalesAppointment,
    SalesDailyReport,
    SalesAppointmentReminderDelivery,
    SalesAppointmentReminderSetting,
    User,
    sales_appointment_reminder_due_at,
)
from app.celery_app import celery_app
import app.tasks_sales_appointments as appointment_tasks


def test_appointment_reminder_outbox_retries_failed_recipients_without_duplicate_sends(
    app, rbac_tokens, monkeypatch
):
    with app.app_context():
        employee = User.query.filter_by(email="rbac.sales@example.test").one()
        report = SalesDailyReport(
            employee_id=employee.id,
            created_by_id=employee.id,
            department=employee.department,
            agent_name="Reminder Shop",
            business_owner_name="Reminder Owner",
            contact_phone="0712345678",
            business_location="Nairobi",
            date_visited=datetime.utcnow().date(),
            customer_type="agent",
            outcome="appointment",
            visit_mode="field_visit",
            documents={},
            report_data={"appointment_date": "2026-11-25", "appointment_time": "12:00"},
        )
        db.session.add(report)
        db.session.flush()
        start_at_utc = datetime.now(timezone.utc).replace(tzinfo=None) + timedelta(hours=23)
        appointment = SalesAppointment(
            report_id=report.id,
            employee_id=employee.id,
            client_name="Reminder Owner",
            business_name="Reminder Shop",
            client_phone="0712345678",
            representative_name=employee.full_name,
            representative_phone="0712345679",
            start_at_utc=start_at_utc,
            end_at_utc=start_at_utc + timedelta(minutes=30),
            timezone_name="Africa/Nairobi",
            channel="in_person",
            location="Nairobi",
            status="scheduled",
            custom_reminder_at_utc=datetime.utcnow() - timedelta(minutes=1),
            reminder_status="pending",
        )
        db.session.add(appointment)
        db.session.commit()
        appointment_id = appointment.id

    queued_ids = []
    monkeypatch.setattr(appointment_tasks, "_flask_app", lambda: app)
    monkeypatch.setattr(
        appointment_tasks.deliver_sales_appointment_reminder,
        "apply_async",
        lambda args, **kwargs: queued_ids.append(args[0]),
    )
    scan_result = appointment_tasks.scan_due_sales_appointments.run()
    assert scan_result["deliveries_queued"] == 2
    assert len(queued_ids) == 2

    with app.app_context():
        client_delivery = SalesAppointmentReminderDelivery.query.filter_by(
            appointment_id=appointment_id,
            recipient_role="client",
        ).one()
        representative_delivery = SalesAppointmentReminderDelivery.query.filter_by(
            appointment_id=appointment_id,
            recipient_role="representative",
        ).one()
        client_delivery_id = client_delivery.id
        representative_delivery_id = representative_delivery.id
        assert "RBAC sales" in client_delivery.message
        assert "Reminder Owner" in representative_delivery.message
        assert "Nairobi" in representative_delivery.message

    monkeypatch.setattr(
        appointment_tasks,
        "send_sms",
        lambda *_args, **_kwargs: (False, "Temporary SMS failure"),
    )
    assert appointment_tasks.deliver_sales_appointment_reminder.run(
        client_delivery_id
    ) == {"status": "failed"}

    queued_ids.clear()
    retry_result = appointment_tasks.scan_due_sales_appointments.run()
    assert retry_result["deliveries_queued"] == 1
    assert queued_ids == [client_delivery_id]

    monkeypatch.setattr(
        appointment_tasks,
        "send_sms",
        lambda *_args, **_kwargs: (True, None),
    )
    assert appointment_tasks.deliver_sales_appointment_reminder.run(
        client_delivery_id
    ) == {"status": "sent"}
    assert appointment_tasks.deliver_sales_appointment_reminder.run(
        representative_delivery_id
    ) == {"status": "sent"}
    assert appointment_tasks.deliver_sales_appointment_reminder.run(
        client_delivery_id
    ) == {"status": "ignored"}

    with app.app_context():
        appointment = db.session.get(SalesAppointment, appointment_id)
        client_delivery = SalesAppointmentReminderDelivery.query.filter_by(
            appointment_id=appointment_id,
            recipient_role="client",
        ).one()
        assert appointment.reminder_status == "sent"
        assert client_delivery.attempts == 2
        assert client_delivery.sent_at is not None


def test_default_appointment_reminder_uses_evening_before_in_appointment_timezone():
    local_timezone = ZoneInfo("Africa/Nairobi")
    local_start = datetime(2026, 11, 25, 14, 30, tzinfo=local_timezone)
    appointment = SimpleNamespace(
        start_at_utc=local_start.astimezone(timezone.utc).replace(tzinfo=None),
        timezone_name="Africa/Nairobi",
        custom_reminder_at_utc=None,
    )

    due_at = sales_appointment_reminder_due_at(appointment, time(19, 15))

    assert due_at == datetime(2026, 11, 24, 16, 15)
    custom_reminder = datetime(2026, 11, 23, 8, 0)
    appointment.custom_reminder_at_utc = custom_reminder
    assert sales_appointment_reminder_due_at(appointment, time(19, 15)) == custom_reminder


def test_only_system_administrator_can_change_default_appointment_reminder_time(
    client,
    rbac_tokens,
    admin_token,
):
    endpoint = "/api/sales/appointments/reminder-settings"
    default_response = client.get(endpoint, headers={"Authorization": f"Bearer {rbac_tokens['sales']}"})
    assert default_response.status_code == 200
    assert default_response.get_json()["data"]["default_send_time"] == "18:00"
    assert default_response.get_json()["data"]["allow_representative_custom_reminders"] is True
    assert default_response.get_json()["data"]["notifications_enabled"] is True

    forbidden = client.patch(
        endpoint,
        headers={"Authorization": f"Bearer {rbac_tokens['sales']}"},
        json={"default_send_time": "19:30"},
    )
    assert forbidden.status_code == 403

    saved = client.patch(
        endpoint,
        headers={"Authorization": f"Bearer {admin_token}"},
        json={"default_send_time": "19:30"},
    )
    assert saved.status_code == 200, saved.get_json()
    assert saved.get_json()["data"]["default_send_time"] == "19:30"

    disabled = client.patch(
        endpoint,
        headers={"Authorization": f"Bearer {admin_token}"},
        json={
            "allow_representative_custom_reminders": False,
            "notifications_enabled": False,
        },
    )
    assert disabled.status_code == 200, disabled.get_json()
    assert disabled.get_json()["data"]["allow_representative_custom_reminders"] is False
    assert disabled.get_json()["data"]["notifications_enabled"] is False

    refreshed = client.get(
        endpoint,
        headers={"Authorization": f"Bearer {rbac_tokens['sales']}"},
    )
    assert refreshed.get_json()["data"]["default_send_time"] == "19:30"
    assert refreshed.get_json()["data"]["allow_representative_custom_reminders"] is False
    assert refreshed.get_json()["data"]["notifications_enabled"] is False


def test_representative_cannot_set_custom_appointment_reminder_when_disabled(
    app,
    client,
    rbac_tokens,
):
    with app.app_context():
        employee = User.query.filter_by(email="rbac.sales@example.test").one()
        settings = db.session.get(SalesAppointmentReminderSetting, 1)
        if not settings:
            settings = SalesAppointmentReminderSetting(id=1)
            db.session.add(settings)
        settings.allow_representative_custom_reminders = False
        settings.notifications_enabled = True
        report = SalesDailyReport(
            employee_id=employee.id,
            created_by_id=employee.id,
            department=employee.department,
            agent_name="Reminder Policy Shop",
            business_owner_name="Reminder Policy Owner",
            contact_phone="0712345678",
            business_location="Nairobi",
            date_visited=datetime.utcnow().date(),
            customer_type="agent",
            outcome="appointment",
            visit_mode="field_visit",
            documents={},
            report_data={"appointment_date": "2099-11-25", "appointment_time": "12:00"},
        )
        db.session.add(report)
        db.session.commit()
        report_id = report.id

    response = client.patch(
        f"/api/sales/reports/{report_id}/appointment",
        headers={"Authorization": f"Bearer {rbac_tokens['sales']}"},
        json={
            "status": "scheduled",
            "custom_reminder_at": "2099-11-24T18:00",
        },
    )
    assert response.status_code == 403
    assert "cannot change reminder times" in response.get_json()["error"]["message"]


def test_scheduler_and_queued_delivery_respect_disabled_notifications(
    app,
    rbac_tokens,
    monkeypatch,
):
    with app.app_context():
        employee = User.query.filter_by(email="rbac.sales@example.test").one()
        report = SalesDailyReport(
            employee_id=employee.id,
            created_by_id=employee.id,
            department=employee.department,
            agent_name="Disabled Reminder Shop",
            business_owner_name="Disabled Reminder Owner",
            contact_phone="0712345678",
            business_location="Nairobi",
            date_visited=datetime.utcnow().date(),
            customer_type="agent",
            outcome="appointment",
            visit_mode="field_visit",
            documents={},
            report_data={"appointment_date": "2099-11-25", "appointment_time": "12:00"},
        )
        db.session.add(report)
        db.session.flush()
        start_at_utc = datetime.utcnow() - timedelta(minutes=1)
        appointment = SalesAppointment(
            report_id=report.id,
            employee_id=employee.id,
            client_name="Disabled Reminder Owner",
            business_name="Disabled Reminder Shop",
            client_phone="0712345678",
            representative_name=employee.full_name,
            representative_phone=employee.phone_number or employee.contact_phone,
            start_at_utc=start_at_utc,
            end_at_utc=start_at_utc + timedelta(minutes=30),
            timezone_name="Africa/Nairobi",
            channel="in_person",
            location="Nairobi",
            status="scheduled",
            custom_reminder_at_utc=datetime.utcnow() - timedelta(minutes=1),
            reminder_status="queued",
        )
        db.session.add(appointment)
        settings = db.session.get(SalesAppointmentReminderSetting, 1)
        if not settings:
            settings = SalesAppointmentReminderSetting(id=1)
            db.session.add(settings)
        settings.notifications_enabled = False
        db.session.flush()
        delivery = SalesAppointmentReminderDelivery(
            appointment_id=appointment.id,
            scheduled_start_at_utc=appointment.start_at_utc,
            scheduled_reminder_at_utc=appointment.custom_reminder_at_utc,
            recipient_role="client",
            recipient_name=appointment.client_name,
            phone_number=appointment.client_phone,
            channel="sms",
            message="Appointment reminder",
            status="processing",
            attempts=1,
        )
        db.session.add(delivery)
        db.session.commit()
        delivery_id = delivery.id

    def unexpected_sms(*_args, **_kwargs):
        raise AssertionError("SMS must not be sent while notifications are disabled")

    monkeypatch.setattr(appointment_tasks, "_flask_app", lambda: app)
    monkeypatch.setattr(appointment_tasks, "send_sms", unexpected_sms)
    assert appointment_tasks.scan_due_sales_appointments.run() == {
        "appointments_scanned": 0,
        "deliveries_queued": 0,
        "appointments_auto_approved": 1,
    }
    assert appointment_tasks.deliver_sales_appointment_reminder.run(delivery_id) == {
        "status": "cancelled",
    }

    with app.app_context():
        delivery = db.session.get(SalesAppointmentReminderDelivery, delivery_id)
        appointment = db.session.get(SalesAppointment, delivery.appointment_id)
        assert delivery.status == "cancelled"
        assert delivery.last_error == "Appointment notifications are disabled"
        assert appointment.reminder_status == "cancelled"
        assert appointment.approval_status == "approved"
        assert appointment.approval_decided_by_id is None


def test_appointment_reminder_scanner_runs_every_five_seconds():
    assert celery_app.conf.beat_schedule[
        "scan-sales-appointment-reminders"
    ]["schedule"] == 5.0
