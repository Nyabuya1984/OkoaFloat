import os

from celery import Celery


broker_url = os.environ.get("MQ_URL", "amqp://guest:guest@rabbitmq:5672/%2f")

celery_app = Celery(
    "okoa_mfloat",
    broker=broker_url,
    include=[
        "app.tasks_mfloat",
        "app.tasks_sales_appointments",
        "app.tasks_sales_lead_sms",
        "app.tasks_debt_collection_reminders",
        "app.tasks_customer_care_sms",
    ],
)
celery_app.conf.update(
    timezone=os.environ.get("TIMEZONE", "Africa/Nairobi"),
    enable_utc=True,
    task_track_started=True,
    task_acks_late=True,
    task_reject_on_worker_lost=True,
    worker_prefetch_multiplier=1,
    beat_schedule={
        "scan-mfloat-campaigns": {
            "task": "app.tasks_mfloat.scan_due_mfloat_campaigns",
            "schedule": 10.0,
        },
        "scan-sales-appointment-reminders": {
            "task": "app.tasks_sales_appointments.scan_due_sales_appointments",
            "schedule": 5.0,
        },
        "scan-sales-lead-sms-campaigns": {
            "task": "app.tasks_sales_lead_sms.scan_due_sales_lead_sms_campaigns",
            "schedule": 10.0,
        },
        "scan-customer-care-sms-campaigns": {
            "task": "app.tasks_customer_care_sms.scan_due_customer_care_campaigns",
            "schedule": 10.0,
        },
        "scan-debt-collection-reminders": {
            "task": "app.tasks_debt_collection_reminders.scan_due_debt_reminders",
            "schedule": 10.0,
        },
    },
)
