from datetime import datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

from app.extensions import db

SALES_APPOINTMENT_TIMEZONE = ZoneInfo("Africa/Nairobi")
DEFAULT_SALES_APPOINTMENT_REMINDER_TIME = time(18, 0)


def _utc_iso(value):
    if not value:
        return None
    return value.replace(tzinfo=timezone.utc).isoformat().replace("+00:00", "Z")


def sales_appointment_reminder_due_at(appointment, default_send_time):
    if appointment.custom_reminder_at_utc:
        return appointment.custom_reminder_at_utc
    timezone_name = appointment.timezone_name or "Africa/Nairobi"
    local_timezone = ZoneInfo(timezone_name)
    local_start = appointment.start_at_utc.replace(tzinfo=timezone.utc).astimezone(
        local_timezone
    )
    local_reminder = datetime.combine(
        local_start.date() - timedelta(days=1),
        default_send_time or DEFAULT_SALES_APPOINTMENT_REMINDER_TIME,
        tzinfo=local_timezone,
    )
    return local_reminder.astimezone(timezone.utc).replace(tzinfo=None)


def auto_approve_sales_appointment_if_due(appointment, now=None):
    now = now or datetime.utcnow()
    if (
        appointment.approval_status != "pending"
        or appointment.status not in {"scheduled", "rescheduled"}
        or appointment.archived_at is not None
        or appointment.start_at_utc > now
    ):
        return False
    appointment.approval_status = "approved"
    appointment.approval_decided_by_id = None
    appointment.approval_decided_at = appointment.start_at_utc
    appointment.approval_rejection_reason = None
    return True


class SalesDailyReport(db.Model):
    __tablename__ = "sales_daily_reports"

    id = db.Column(db.Integer, primary_key=True)
    employee_id = db.Column(db.Integer, db.ForeignKey("users.id"), nullable=False, index=True)
    created_by_id = db.Column(db.Integer, db.ForeignKey("users.id"), nullable=True)
    updated_by_id = db.Column(db.Integer, db.ForeignKey("users.id"), nullable=True)
    department = db.Column(db.String(120), nullable=False, default="Sales and Marketing")
    agent_name = db.Column(db.String(160), nullable=False)
    agent_number = db.Column(db.String(80), nullable=True)
    store_number = db.Column(db.String(80), nullable=True)
    business_owner_name = db.Column(db.String(160), nullable=True)
    contact_phone = db.Column(db.String(40), nullable=True)
    id_number = db.Column(db.String(80), nullable=True)
    business_location = db.Column(db.String(240), nullable=True)
    date_visited = db.Column(db.Date, nullable=False)
    registration_date = db.Column(db.Date, nullable=True)
    completion_date = db.Column(db.Date, nullable=True)
    admin_name = db.Column(db.String(160), nullable=True)
    witness_name = db.Column(db.String(160), nullable=True)
    witness_id_number = db.Column(db.String(80), nullable=True)
    witness_phone = db.Column(db.String(40), nullable=True)
    customer_type = db.Column(db.String(40), nullable=False)
    outcome = db.Column(db.String(40), nullable=False)
    visit_mode = db.Column(db.String(30), nullable=False, default="field_visit")
    notes = db.Column(db.Text, nullable=True)
    documents = db.Column(db.JSON, nullable=False, default=dict)
    uploaded_files = db.Column(db.JSON, nullable=False, default=list)
    report_data = db.Column(db.JSON, nullable=True, default=dict)
    archived_at = db.Column(db.DateTime, nullable=True, index=True)
    archived_by_id = db.Column(db.Integer, db.ForeignKey("users.id"), nullable=True)
    created_at = db.Column(db.DateTime, nullable=False, default=datetime.utcnow)
    updated_at = db.Column(db.DateTime, nullable=False, default=datetime.utcnow, onupdate=datetime.utcnow)

    employee = db.relationship(
        "User",
        foreign_keys=[employee_id],
        backref=db.backref("sales_daily_reports", lazy=True),
    )
    created_by = db.relationship("User", foreign_keys=[created_by_id])
    updated_by = db.relationship("User", foreign_keys=[updated_by_id])
    archived_by = db.relationship("User", foreign_keys=[archived_by_id])
    appointment = db.relationship(
        "SalesAppointment",
        back_populates="report",
        uselist=False,
        cascade="all, delete-orphan",
        passive_deletes=True,
    )

    def to_dict(self):
        appointment = self.appointment.to_dict() if self.appointment else None
        appointment_fields = {}
        if appointment:
            appointment_fields = {
                "appointment_date": appointment["local_start"].split("T", 1)[0],
                "appointment_time": appointment["local_start"].split("T", 1)[1][:5],
                "appointment_status": appointment["status"],
                "appointment_channel": appointment["channel"],
                "appointment_meeting_link": appointment["meeting_link"],
                "appointment_start_at_utc": appointment["start_at_utc"],
                "appointment_end_at_utc": appointment["end_at_utc"],
                "appointment_reminder_status": appointment["reminder_status"],
                "appointment_reminder_sent_at": appointment["reminder_sent_at"],
                "appointment_approval_status": appointment["approval_status"],
                "appointment_rejection_reason": appointment["approval_rejection_reason"],
            }
        return {
            "id": self.id,
            "employee_id": self.employee_id,
            "employee_name": self.employee.full_name if self.employee else None,
            "created_by_id": self.created_by_id,
            "updated_by_id": self.updated_by_id,
            "department": self.department,
            "agent_name": self.agent_name,
            "agent_number": self.agent_number,
            "store_number": self.store_number,
            "business_owner_name": self.business_owner_name,
            "contact_phone": self.contact_phone,
            "id_number": self.id_number,
            "business_location": self.business_location,
            "date_visited": self.date_visited.isoformat() if self.date_visited else None,
            "registration_date": self.registration_date.isoformat() if self.registration_date else None,
            "admin_name": self.admin_name,
            "witness_name": self.witness_name,
            "witness_id_number": self.witness_id_number,
            "witness_phone": self.witness_phone,
            "customer_type": self.customer_type,
            "outcome": self.outcome,
            "visit_mode": self.visit_mode,
            "notes": self.notes,
            "documents": self.documents or {},
            "uploaded_files": self.uploaded_files or [],
            **(self.report_data or {}),
            **appointment_fields,
            "appointment": appointment,
            "completion_date": self.completion_date.isoformat() if self.completion_date else None,
            "archived_at": self.archived_at.isoformat() if self.archived_at else None,
            "archived_by_id": self.archived_by_id,
            "created_at": self.created_at.isoformat() if self.created_at else None,
            "updated_at": self.updated_at.isoformat() if self.updated_at else None,
        }


class SalesAppointment(db.Model):
    __tablename__ = "sales_appointments"
    __table_args__ = (
        db.UniqueConstraint("report_id", name="uq_sales_appointment_report"),
        db.Index(
            "ix_sales_appointment_employee_schedule",
            "employee_id",
            "status",
            "start_at_utc",
        ),
        db.Index(
            "ix_sales_appointment_approval_due",
            "approval_status",
            "start_at_utc",
        ),
    )

    id = db.Column(db.Integer, primary_key=True)
    report_id = db.Column(
        db.Integer,
        db.ForeignKey("sales_daily_reports.id", ondelete="CASCADE"),
        nullable=False,
    )
    employee_id = db.Column(
        db.Integer,
        db.ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    client_name = db.Column(db.String(160), nullable=False)
    business_name = db.Column(db.String(160), nullable=False)
    client_phone = db.Column(db.String(40), nullable=False)
    representative_name = db.Column(db.String(160), nullable=False)
    representative_phone = db.Column(db.String(40), nullable=True)
    start_at_utc = db.Column(db.DateTime, nullable=False, index=True)
    end_at_utc = db.Column(db.DateTime, nullable=False)
    timezone_name = db.Column(db.String(64), nullable=False, default="Africa/Nairobi")
    channel = db.Column(db.String(24), nullable=False, default="in_person")
    location = db.Column(db.String(240), nullable=True)
    meeting_link = db.Column(db.String(1000), nullable=True)
    status = db.Column(db.String(24), nullable=False, default="scheduled", index=True)
    approval_status = db.Column(
        db.String(24),
        nullable=False,
        default="pending",
    )
    approval_decided_by_id = db.Column(
        db.Integer,
        db.ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )
    approval_decided_at = db.Column(db.DateTime, nullable=True)
    approval_rejection_reason = db.Column(db.Text, nullable=True)
    custom_reminder_at_utc = db.Column(db.DateTime, nullable=True)
    reminder_schedule_override_by = db.Column(db.String(24), nullable=True)
    reminder_status = db.Column(db.String(24), nullable=False, default="pending", index=True)
    reminder_claimed_at = db.Column(db.DateTime, nullable=True)
    reminder_sent_at = db.Column(db.DateTime, nullable=True)
    reminder_attempts = db.Column(db.Integer, nullable=False, default=0)
    reminder_last_error = db.Column(db.String(1000), nullable=True)
    archived_at = db.Column(db.DateTime, nullable=True, index=True)
    created_at = db.Column(db.DateTime, nullable=False, default=datetime.utcnow)
    updated_at = db.Column(
        db.DateTime,
        nullable=False,
        default=datetime.utcnow,
        onupdate=datetime.utcnow,
    )

    report = db.relationship("SalesDailyReport", back_populates="appointment")
    employee = db.relationship("User", foreign_keys=[employee_id])
    approval_decided_by = db.relationship("User", foreign_keys=[approval_decided_by_id])
    reminder_deliveries = db.relationship(
        "SalesAppointmentReminderDelivery",
        back_populates="appointment",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )

    def to_dict(self):
        approval_status = self.approval_status
        approval_decided_at = self.approval_decided_at
        approver = self.approval_decided_by
        approver_designation = None
        if approver:
            from app.utils.organization import get_active_assignment

            assignment = get_active_assignment(approver.id)
            designation_labels = {
                "general_manager": "General Manager",
                "department_manager": "Department Manager",
                "team_leader": "Team Leader",
                "field_agent": "Sales Representative",
            }
            approver_designation = (
                designation_labels.get(assignment.organizational_role)
                if assignment
                else None
            ) or approver.job_position_title
        if (
            approval_status == "pending"
            and self.status in {"scheduled", "rescheduled"}
            and self.archived_at is None
            and self.start_at_utc <= datetime.utcnow()
        ):
            approval_status = "approved"
            approval_decided_at = self.start_at_utc
        local_start = self.start_at_utc.replace(tzinfo=timezone.utc).astimezone(
            SALES_APPOINTMENT_TIMEZONE
        )
        local_end = self.end_at_utc.replace(tzinfo=timezone.utc).astimezone(
            SALES_APPOINTMENT_TIMEZONE
        )
        custom_reminder_at = (
            self.custom_reminder_at_utc.replace(tzinfo=timezone.utc)
            .astimezone(ZoneInfo(self.timezone_name or "Africa/Nairobi"))
            .isoformat()
            if self.custom_reminder_at_utc
            else None
        )
        return {
            "id": self.id,
            "report_id": self.report_id,
            "employee_id": self.employee_id,
            "client_name": self.client_name,
            "business_name": self.business_name,
            "client_phone": self.client_phone,
            "representative_name": self.representative_name,
            "representative_phone": self.representative_phone,
            "start_at_utc": _utc_iso(self.start_at_utc),
            "end_at_utc": _utc_iso(self.end_at_utc),
            "local_start": local_start.isoformat(),
            "local_end": local_end.isoformat(),
            "timezone_name": self.timezone_name,
            "channel": self.channel,
            "location": self.location,
            "meeting_link": self.meeting_link,
            "status": self.status,
            "approval_status": approval_status,
            "approval_decided_by_id": self.approval_decided_by_id,
            "approval_decided_by_name": approver.full_name if approver else None,
            "approval_decided_by_designation": approver_designation,
            "approval_decided_at": _utc_iso(approval_decided_at),
            "approval_rejection_reason": self.approval_rejection_reason,
            "custom_reminder_at": custom_reminder_at,
            "reminder_schedule_override_by": self.reminder_schedule_override_by,
            "reminder_status": self.reminder_status,
            "reminder_claimed_at": _utc_iso(self.reminder_claimed_at),
            "reminder_sent_at": _utc_iso(self.reminder_sent_at),
            "reminder_attempts": self.reminder_attempts,
            "reminder_last_error": self.reminder_last_error,
            "archived_at": _utc_iso(self.archived_at),
            "reminders": [
                delivery.to_dict()
                for delivery in sorted(
                    self.reminder_deliveries,
                    key=lambda item: item.recipient_role,
                )
                if delivery.scheduled_start_at_utc == self.start_at_utc
            ],
        }


class SalesAppointmentReminderDelivery(db.Model):
    __tablename__ = "sales_appointment_reminder_deliveries"
    __table_args__ = (
        db.UniqueConstraint(
            "appointment_id",
            "scheduled_start_at_utc",
            "recipient_role",
            name="uq_sales_appointment_reminder_recipient",
        ),
        db.Index(
            "ix_sales_appointment_reminder_dispatch",
            "status",
            "claimed_at",
        ),
    )

    id = db.Column(db.Integer, primary_key=True)
    appointment_id = db.Column(
        db.Integer,
        db.ForeignKey("sales_appointments.id", ondelete="CASCADE"),
        nullable=False,
    )
    scheduled_start_at_utc = db.Column(db.DateTime, nullable=False)
    scheduled_reminder_at_utc = db.Column(db.DateTime, nullable=True)
    recipient_role = db.Column(db.String(24), nullable=False)
    recipient_name = db.Column(db.String(160), nullable=False)
    phone_number = db.Column(db.String(40), nullable=True)
    channel = db.Column(db.String(16), nullable=False)
    message = db.Column(db.Text, nullable=False)
    status = db.Column(db.String(24), nullable=False, default="queued")
    attempts = db.Column(db.Integer, nullable=False, default=0)
    claimed_at = db.Column(db.DateTime, nullable=True)
    sent_at = db.Column(db.DateTime, nullable=True)
    provider_reference = db.Column(db.String(160), nullable=True)
    last_error = db.Column(db.String(1000), nullable=True)
    created_at = db.Column(db.DateTime, nullable=False, default=datetime.utcnow)
    updated_at = db.Column(
        db.DateTime,
        nullable=False,
        default=datetime.utcnow,
        onupdate=datetime.utcnow,
    )

    appointment = db.relationship(
        "SalesAppointment",
        back_populates="reminder_deliveries",
    )

    def to_dict(self):
        return {
            "recipient_role": self.recipient_role,
            "recipient_name": self.recipient_name,
            "channel": self.channel,
            "status": self.status,
            "attempts": self.attempts,
            "scheduled_reminder_at": _utc_iso(self.scheduled_reminder_at_utc),
            "sent_at": _utc_iso(self.sent_at),
            "last_error": self.last_error,
        }


class SalesAppointmentReminderSetting(db.Model):
    __tablename__ = "sales_appointment_reminder_settings"

    id = db.Column(db.Integer, primary_key=True)
    allow_representative_custom_reminders = db.Column(
        db.Boolean,
        nullable=False,
        default=True,
    )
    notifications_enabled = db.Column(
        db.Boolean,
        nullable=False,
        default=True,
    )
    default_send_time = db.Column(
        db.Time,
        nullable=False,
        default=DEFAULT_SALES_APPOINTMENT_REMINDER_TIME,
    )
    updated_by_id = db.Column(db.Integer, db.ForeignKey("users.id"), nullable=True)
    updated_at = db.Column(
        db.DateTime,
        nullable=False,
        default=datetime.utcnow,
        onupdate=datetime.utcnow,
    )


class SalesLead(db.Model):
    """A Sales & Marketing prospect and its allocation/contact audit trail."""

    __tablename__ = "sales_leads"

    id = db.Column(db.Integer, primary_key=True)
    lead_name = db.Column(db.String(160), nullable=False)
    business_name = db.Column(db.String(160), nullable=True)
    company_name = db.Column(db.String(160), nullable=True)
    director_name = db.Column(db.String(160), nullable=True)
    phone_number = db.Column(db.String(40), nullable=False, index=True)
    email = db.Column(db.String(160), nullable=True)
    location = db.Column(db.String(240), nullable=True)
    head_office_location = db.Column(db.String(240), nullable=True)
    business_location = db.Column(db.String(240), nullable=True)
    mpesa_agent_name = db.Column(db.String(160), nullable=True)
    mpesa_agent_number = db.Column(db.String(80), nullable=True)
    mpesa_store_number = db.Column(db.String(80), nullable=True)
    source = db.Column(db.String(120), nullable=True)
    department_id = db.Column(db.Integer, db.ForeignKey("departments.id"), nullable=True, index=True)
    status = db.Column(db.String(32), nullable=False, default="new", index=True)
    approval_status = db.Column(db.String(24), nullable=False, default="APPROVED", index=True)
    approval_reviewer_id = db.Column(db.Integer, db.ForeignKey("users.id"), nullable=True)
    approval_reviewed_at = db.Column(db.DateTime, nullable=True)
    operational_status = db.Column(db.String(24), nullable=False, default="OPERATIONAL", index=True)
    registration_status = db.Column(db.String(24), nullable=True, default="NOT_REGISTERED", index=True)
    is_do_not_contact = db.Column(db.Boolean, nullable=False, default=False, index=True)
    outcome_reason = db.Column(db.String(240), nullable=True)
    notes = db.Column(db.Text, nullable=True)
    callback_date = db.Column(db.Date, nullable=True)
    callback_time = db.Column(db.String(20), nullable=True)
    assigned_to_id = db.Column(db.Integer, db.ForeignKey("users.id"), nullable=True, index=True)
    allocated_by_id = db.Column(db.Integer, db.ForeignKey("users.id"), nullable=True)
    created_by_id = db.Column(db.Integer, db.ForeignKey("users.id"), nullable=False)
    updated_by_id = db.Column(db.Integer, db.ForeignKey("users.id"), nullable=True)
    allocated_at = db.Column(db.DateTime, nullable=True)
    is_archived = db.Column(db.Boolean, nullable=False, default=False, index=True)
    archived_at = db.Column(db.DateTime, nullable=True)
    created_at = db.Column(db.DateTime, nullable=False, default=datetime.utcnow)
    updated_at = db.Column(db.DateTime, nullable=False, default=datetime.utcnow, onupdate=datetime.utcnow)

    assignee = db.relationship("User", foreign_keys=[assigned_to_id])
    allocator = db.relationship("User", foreign_keys=[allocated_by_id])
    creator = db.relationship("User", foreign_keys=[created_by_id])
    updater = db.relationship("User", foreign_keys=[updated_by_id])
    approval_reviewer = db.relationship("User", foreign_keys=[approval_reviewer_id])
    department = db.relationship("Department")
    call_logs = db.relationship(
        "SalesCallLog",
        back_populates="lead",
        passive_deletes=True,
        order_by="SalesCallLog.contact_datetime.desc()",
    )
    registration = db.relationship(
        "SalesRegistration",
        back_populates="lead",
        uselist=False,
        cascade="all, delete-orphan",
    )
    follow_ups = db.relationship(
        "SalesFollowUp",
        back_populates="lead",
        cascade="all, delete-orphan",
    )

    def to_dict(self):
        return {
            "id": self.id,
            "lead_name": self.lead_name,
            "business_name": self.business_name,
            "company_name": self.company_name,
            "director_name": self.director_name,
            "phone_number": self.phone_number,
            "email": self.email,
            "location": self.location,
            "head_office_location": self.head_office_location,
            "business_location": self.business_location,
            "mpesa_agent_name": self.mpesa_agent_name,
            "mpesa_agent_number": self.mpesa_agent_number,
            "mpesa_store_number": self.mpesa_store_number,
            "source": self.source,
            "department_id": self.department_id,
            "status": self.status,
            "approval_status": self.approval_status,
            "approval_reviewer_id": self.approval_reviewer_id,
            "approval_reviewed_at": self.approval_reviewed_at.isoformat() if self.approval_reviewed_at else None,
            "operational_status": self.operational_status,
            "registration_status": self.registration_status,
            "is_do_not_contact": bool(self.is_do_not_contact),
            "outcome_reason": self.outcome_reason,
            "notes": self.notes,
            "callback_date": self.callback_date.isoformat() if self.callback_date else None,
            "callback_time": self.callback_time,
            "assigned_to_id": self.assigned_to_id,
            "assignee_name": self.assignee.full_name if self.assignee else None,
            "allocated_by_id": self.allocated_by_id,
            "allocated_at": self.allocated_at.isoformat() if self.allocated_at else None,
            "is_archived": bool(self.is_archived),
            "archived_at": self.archived_at.isoformat() if self.archived_at else None,
            "created_by_id": self.created_by_id,
            "creator_name": self.creator.full_name if self.creator else None,
            "updated_by_id": self.updated_by_id,
            "created_at": self.created_at.isoformat() if self.created_at else None,
            "updated_at": self.updated_at.isoformat() if self.updated_at else None,
            "registration": self.registration.to_dict() if self.registration else None,
            "call_logs": [log.to_dict() for log in self.call_logs],
            "open_follow_up_count": sum(not task.is_completed for task in self.follow_ups),
            "open_escalation_count": sum(
                not task.is_completed and task.task_type == "manager_escalation"
                for task in self.follow_ups
            ),
        }


class SalesLeadSmsCampaign(db.Model):
    __tablename__ = "sales_lead_sms_campaigns"
    __table_args__ = (
        db.Index("ix_sales_lead_sms_status_schedule", "status", "scheduled_at"),
        db.Index("ix_sales_lead_sms_owner_created", "created_by_id", "created_at"),
    )

    id = db.Column(db.Integer, primary_key=True)
    name = db.Column(db.String(160), nullable=False)
    message_template = db.Column(db.Text, nullable=False)
    status = db.Column(db.String(30), nullable=False, default="QUEUED")
    scheduled_at = db.Column(db.DateTime, nullable=True)
    timezone_name = db.Column(db.String(64), nullable=False, default="Africa/Nairobi")
    representative_id = db.Column(
        db.Integer,
        db.ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )
    representative_name = db.Column(db.String(160), nullable=False)
    representative_phone = db.Column(db.String(40), nullable=False)
    recipient_count = db.Column(db.Integer, nullable=False, default=0)
    sent_count = db.Column(db.Integer, nullable=False, default=0)
    failed_count = db.Column(db.Integer, nullable=False, default=0)
    started_at = db.Column(db.DateTime, nullable=True)
    completed_at = db.Column(db.DateTime, nullable=True)
    created_by_id = db.Column(
        db.Integer,
        db.ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )
    created_at = db.Column(db.DateTime, nullable=False, default=datetime.utcnow)
    updated_at = db.Column(
        db.DateTime,
        nullable=False,
        default=datetime.utcnow,
        onupdate=datetime.utcnow,
    )

    representative = db.relationship("User", foreign_keys=[representative_id])
    creator = db.relationship("User", foreign_keys=[created_by_id])
    deliveries = db.relationship(
        "SalesLeadSmsDelivery",
        back_populates="campaign",
        cascade="all, delete-orphan",
    )


class SalesLeadSmsDelivery(db.Model):
    __tablename__ = "sales_lead_sms_deliveries"
    __table_args__ = (
        db.UniqueConstraint(
            "campaign_id",
            "lead_id",
            name="uq_sales_lead_sms_campaign_lead",
        ),
        db.Index("ix_sales_lead_sms_delivery_status", "campaign_id", "status"),
    )

    id = db.Column(db.Integer, primary_key=True)
    campaign_id = db.Column(
        db.Integer,
        db.ForeignKey("sales_lead_sms_campaigns.id", ondelete="CASCADE"),
        nullable=False,
    )
    lead_id = db.Column(
        db.Integer,
        db.ForeignKey("sales_leads.id", ondelete="SET NULL"),
        nullable=True,
    )
    recipient_name = db.Column(db.String(160), nullable=False)
    business_name = db.Column(db.String(160), nullable=False)
    phone_number = db.Column(db.String(40), nullable=False)
    message = db.Column(db.Text, nullable=False)
    status = db.Column(db.String(30), nullable=False, default="PENDING")
    provider_reference = db.Column(db.String(160), nullable=True)
    error_message = db.Column(db.String(1000), nullable=True)
    attempts = db.Column(db.Integer, nullable=False, default=0)
    queued_at = db.Column(db.DateTime, nullable=False, default=datetime.utcnow)
    sent_at = db.Column(db.DateTime, nullable=True)
    completed_at = db.Column(db.DateTime, nullable=True)

    campaign = db.relationship("SalesLeadSmsCampaign", back_populates="deliveries")
    lead = db.relationship("SalesLead")


class SalesCallLog(db.Model):
    """Immutable attempt record for an outbound telesales call."""

    __tablename__ = "telesales_call_logs"
    __table_args__ = (
        db.Index("ix_sales_call_contact_actor", "contact_datetime", "contacted_by_user_id"),
        db.Index("ix_sales_call_response", "response", "contact_datetime"),
    )

    id = db.Column(db.Integer, primary_key=True)
    lead_id = db.Column(
        db.Integer,
        db.ForeignKey("sales_leads.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    mpesa_agent_id = db.Column(db.Integer, nullable=False, index=True)
    contacted_by_user_id = db.Column(db.Integer, db.ForeignKey("users.id"), nullable=False, index=True)
    contact_datetime = db.Column(db.DateTime, nullable=False, default=datetime.utcnow, index=True)
    contact_date = db.Column(db.Date, nullable=False, index=True)
    contact_day = db.Column(db.String(12), nullable=False)
    contact_time = db.Column(db.String(8), nullable=False)
    response = db.Column(db.String(32), nullable=False, index=True)
    outcome_category = db.Column(db.String(48), nullable=True, index=True)
    outcome_detail = db.Column(db.String(100), nullable=True)
    reason_for_decline = db.Column(db.String(500), nullable=True)
    appointment_datetime = db.Column(db.DateTime, nullable=True)
    next_followup_at = db.Column(db.DateTime, nullable=True)
    notes = db.Column(db.Text, nullable=True)
    reached = db.Column(db.Boolean, nullable=False, default=True, index=True)
    created_at = db.Column(db.DateTime, nullable=False, default=datetime.utcnow)

    lead = db.relationship("SalesLead", back_populates="call_logs")
    contacted_by = db.relationship("User", foreign_keys=[contacted_by_user_id])
    follow_ups = db.relationship("SalesFollowUp", back_populates="call_log")

    def to_dict(self):
        return {
            "id": self.id,
            "lead_id": self.lead_id,
            "mpesa_agent_id": self.mpesa_agent_id,
            "contacted_by_user_id": self.contacted_by_user_id,
            "contacted_by_name": self.contacted_by.full_name if self.contacted_by else None,
            "contact_date": self.contact_date.isoformat() if self.contact_date else None,
            "contact_day": self.contact_day,
            "contact_time": self.contact_time,
            "contact_datetime": self.contact_datetime.isoformat() if self.contact_datetime else None,
            "response": self.response,
            "outcome_category": self.outcome_category,
            "outcome_detail": self.outcome_detail,
            "reason_for_decline": self.reason_for_decline,
            "appointment_datetime": self.appointment_datetime.isoformat() if self.appointment_datetime else None,
            "next_followup_at": self.next_followup_at.isoformat() if self.next_followup_at else None,
            "notes": self.notes,
            "reached": bool(self.reached),
            "created_at": self.created_at.isoformat() if self.created_at else None,
        }


class SalesRegistration(db.Model):
    __tablename__ = "sales_registrations"

    id = db.Column(db.Integer, primary_key=True)
    lead_id = db.Column(db.Integer, db.ForeignKey("sales_leads.id"), nullable=False, unique=True)
    registered_by_user_id = db.Column(db.Integer, db.ForeignKey("users.id"), nullable=False, index=True)
    status = db.Column(db.String(16), nullable=False, index=True)
    documents = db.Column(db.JSON, nullable=False, default=dict)
    reason_for_incompleteness = db.Column(db.String(500), nullable=True)
    created_at = db.Column(db.DateTime, nullable=False, default=datetime.utcnow, index=True)
    updated_at = db.Column(db.DateTime, nullable=False, default=datetime.utcnow, onupdate=datetime.utcnow)

    lead = db.relationship("SalesLead", back_populates="registration")
    registered_by = db.relationship("User", foreign_keys=[registered_by_user_id])
    follow_ups = db.relationship("SalesFollowUp", back_populates="registration")

    def to_dict(self):
        return {
            "id": self.id,
            "lead_id": self.lead_id,
            "registered_by_user_id": self.registered_by_user_id,
            "registered_by_name": self.registered_by.full_name if self.registered_by else None,
            "status": self.status,
            "documents": self.documents or {},
            "reason_for_incompleteness": self.reason_for_incompleteness,
            "created_at": self.created_at.isoformat() if self.created_at else None,
            "updated_at": self.updated_at.isoformat() if self.updated_at else None,
        }


class SalesFollowUp(db.Model):
    __tablename__ = "sales_follow_ups"
    __table_args__ = (
        db.Index("ix_sales_follow_up_assignee_due_open", "assigned_to_user_id", "due_at", "is_completed"),
    )

    id = db.Column(db.Integer, primary_key=True)
    lead_id = db.Column(db.Integer, db.ForeignKey("sales_leads.id"), nullable=False, index=True)
    call_log_id = db.Column(db.Integer, db.ForeignKey("telesales_call_logs.id"), nullable=True, index=True)
    registration_id = db.Column(db.Integer, db.ForeignKey("sales_registrations.id"), nullable=True, index=True)
    assigned_to_user_id = db.Column(db.Integer, db.ForeignKey("users.id"), nullable=False, index=True)
    due_at = db.Column(db.DateTime, nullable=False, index=True)
    task_type = db.Column(db.String(32), nullable=False)
    notes = db.Column(db.String(1000), nullable=True)
    is_completed = db.Column(db.Boolean, nullable=False, default=False, index=True)
    created_at = db.Column(db.DateTime, nullable=False, default=datetime.utcnow)

    lead = db.relationship("SalesLead", back_populates="follow_ups")
    call_log = db.relationship("SalesCallLog", back_populates="follow_ups")
    registration = db.relationship("SalesRegistration", back_populates="follow_ups")
    assigned_to = db.relationship("User", foreign_keys=[assigned_to_user_id])

    def to_dict(self):
        return {
            "id": self.id,
            "lead_id": self.lead_id,
            "lead_name": self.lead.lead_name if self.lead else None,
            "phone_number": self.lead.phone_number if self.lead else None,
            "call_log_id": self.call_log_id,
            "registration_id": self.registration_id,
            "assigned_to_user_id": self.assigned_to_user_id,
            "assigned_to_name": self.assigned_to.full_name if self.assigned_to else None,
            "due_at": self.due_at.isoformat() if self.due_at else None,
            "task_type": self.task_type,
            "notes": self.notes,
            "is_completed": bool(self.is_completed),
            "created_at": self.created_at.isoformat() if self.created_at else None,
        }
