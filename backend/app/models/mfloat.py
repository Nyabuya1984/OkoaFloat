from datetime import date, datetime
from decimal import Decimal

from app.extensions import db


class MFloatAgent(db.Model):
    __tablename__ = "mfloat_agents"
    __table_args__ = (
        db.UniqueConstraint(
            "agent_number_key",
            "store_number_key",
            name="uq_mfloat_agent_identity",
        ),
        db.Index("ix_mfloat_agent_outreach", "outreach_status", "updated_at"),
        db.Index("ix_mfloat_agent_okoa", "okoa_status"),
        db.Index("ix_mfloat_agent_pipeline", "pipeline_stage", "contact_policy"),
    )

    id = db.Column(db.Integer, primary_key=True)
    agent_number = db.Column(db.String(80), nullable=False)
    store_number = db.Column(db.String(80), nullable=False)
    agent_number_key = db.Column(db.String(80), nullable=False)
    store_number_key = db.Column(db.String(80), nullable=False)
    operator_name = db.Column(db.String(160), nullable=True)
    operator_phone = db.Column(db.String(40), nullable=True)
    alternative_phone = db.Column(db.String(40), nullable=True)
    email = db.Column(db.String(255), nullable=True)
    customer_category = db.Column(db.String(80), nullable=True)
    customer_status = db.Column(db.String(30), nullable=False, default="Active")
    messaging_consent = db.Column(db.Boolean, nullable=False, default=True)
    communication_preferences = db.Column(db.JSON, nullable=True)
    customer_tags = db.Column(db.JSON, nullable=True)
    last_communication_at = db.Column(db.DateTime, nullable=True)
    is_deleted = db.Column(db.Boolean, nullable=False, default=False, index=True)
    business_name = db.Column(db.String(160), nullable=True)
    business_location = db.Column(db.String(255), nullable=True)
    owner_name = db.Column(db.String(160), nullable=True)
    owner_phone = db.Column(db.String(40), nullable=True)
    customer_type = db.Column(db.String(40), nullable=True)
    okoa_status = db.Column(
        db.Enum("Registered", "Not registered", "Unknown", name="mfloat_okoa_status"),
        nullable=False,
        default="Unknown",
    )
    outreach_status = db.Column(
        db.Enum(
            "New Lead",
            "Contacted",
            "Visit Scheduled",
            "Pledged to Buy",
            "Active Buyer",
            "Do Not Contact",
            name="mfloat_outreach_status",
        ),
        nullable=False,
        default="New Lead",
    )
    pipeline_stage = db.Column(
        db.Enum(
            "Uncontacted",
            "In Engagement",
            "Interested",
            "Active",
            "Inactive",
            name="mfloat_pipeline_stage",
        ),
        nullable=False,
        default="Uncontacted",
    )
    contact_policy = db.Column(
        db.Enum("Allowed", "Do Not Contact", name="mfloat_contact_policy"),
        nullable=False,
        default="Allowed",
    )
    contact_policy_reason = db.Column(db.String(500), nullable=True)
    contact_policy_updated_by_id = db.Column(
        db.Integer, db.ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    contact_policy_updated_at = db.Column(db.DateTime, nullable=True)
    core_subject_ref = db.Column(db.String(160), nullable=True)
    updated_by_id = db.Column(db.Integer, db.ForeignKey("users.id"), nullable=True)
    created_at = db.Column(db.DateTime, nullable=False, default=datetime.utcnow)
    updated_at = db.Column(
        db.DateTime, nullable=False, default=datetime.utcnow, onupdate=datetime.utcnow
    )

    updated_by = db.relationship("User", foreign_keys=[updated_by_id])
    contact_policy_updated_by = db.relationship(
        "User", foreign_keys=[contact_policy_updated_by_id]
    )
    assignments = db.relationship(
        "MFloatAgentAssignment",
        back_populates="agent",
        cascade="all, delete-orphan",
    )
    interactions = db.relationship(
        "MFloatInteraction",
        back_populates="agent",
        cascade="all, delete-orphan",
        order_by="MFloatInteraction.created_at.desc()",
    )
    field_visits = db.relationship(
        "MFloatFieldVisit",
        back_populates="agent",
        cascade="all, delete-orphan",
        order_by="MFloatFieldVisit.visited_at.desc()",
    )


class MFloatUserRole(db.Model):
    __tablename__ = "mfloat_user_roles"
    __table_args__ = (
        db.UniqueConstraint("user_id", "role", name="uq_mfloat_user_role"),
        db.Index("ix_mfloat_user_role_active", "role", "is_active"),
    )

    id = db.Column(db.Integer, primary_key=True)
    user_id = db.Column(db.Integer, db.ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    role = db.Column(
        db.Enum("desk_agent", "field_agent", "supervisor", name="mfloat_role"),
        nullable=False,
    )
    is_active = db.Column(db.Boolean, nullable=False, default=True)
    assigned_by_id = db.Column(
        db.Integer, db.ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at = db.Column(db.DateTime, nullable=False, default=datetime.utcnow)

    user = db.relationship("User", foreign_keys=[user_id])
    assigned_by = db.relationship("User", foreign_keys=[assigned_by_id])


class MFloatAgentAssignment(db.Model):
    __tablename__ = "mfloat_agent_assignments"
    __table_args__ = (
        db.UniqueConstraint("agent_id", "assigned_to_id", name="uq_mfloat_agent_assignee"),
        db.Index("ix_mfloat_assignment_assignee_active", "assigned_to_id", "is_active"),
        db.Index("ix_mfloat_assignment_supervisor_active", "team_supervisor_id", "is_active"),
    )

    id = db.Column(db.Integer, primary_key=True)
    agent_id = db.Column(
        db.Integer, db.ForeignKey("mfloat_agents.id", ondelete="CASCADE"), nullable=False
    )
    assigned_to_id = db.Column(
        db.Integer, db.ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    assigned_by_id = db.Column(
        db.Integer, db.ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    team_supervisor_id = db.Column(
        db.Integer, db.ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    is_active = db.Column(db.Boolean, nullable=False, default=True)
    assigned_at = db.Column(db.DateTime, nullable=False, default=datetime.utcnow)
    ended_at = db.Column(db.DateTime, nullable=True)

    agent = db.relationship("MFloatAgent", back_populates="assignments")
    assigned_to = db.relationship("User", foreign_keys=[assigned_to_id])
    assigned_by = db.relationship("User", foreign_keys=[assigned_by_id])
    team_supervisor = db.relationship("User", foreign_keys=[team_supervisor_id])


class MFloatInboundEvent(db.Model):
    __tablename__ = "mfloat_inbound_events"

    event_id = db.Column(db.String(128), primary_key=True)
    event_type = db.Column(db.String(80), nullable=False)
    payload = db.Column(db.JSON, nullable=False)
    received_at = db.Column(db.DateTime, nullable=False, default=datetime.utcnow)
    processed_at = db.Column(db.DateTime, nullable=False, default=datetime.utcnow)


class MFloatOutboxEvent(db.Model):
    __tablename__ = "mfloat_outbox_events"
    __table_args__ = (
        db.UniqueConstraint("event_id", name="uq_mfloat_outbox_event_id"),
        db.Index("ix_mfloat_outbox_pending", "published_at", "created_at"),
    )

    id = db.Column(db.Integer, primary_key=True)
    event_id = db.Column(db.String(128), nullable=False)
    event_type = db.Column(db.String(80), nullable=False)
    payload = db.Column(db.JSON, nullable=False)
    occurred_at = db.Column(db.DateTime, nullable=False, default=datetime.utcnow)
    created_at = db.Column(db.DateTime, nullable=False, default=datetime.utcnow)
    published_at = db.Column(db.DateTime, nullable=True)


class MFloatInteraction(db.Model):
    __tablename__ = "mfloat_interactions"
    __table_args__ = (
        db.Index("ix_mfloat_interaction_agent_created", "agent_id", "created_at"),
        db.Index("ix_mfloat_interaction_staff_created", "staff_user_id", "created_at"),
        db.Index("ix_mfloat_interaction_follow_up", "next_follow_up_at"),
    )

    id = db.Column(db.Integer, primary_key=True)
    agent_id = db.Column(db.Integer, db.ForeignKey("mfloat_agents.id", ondelete="CASCADE"), nullable=False)
    staff_user_id = db.Column(db.Integer, db.ForeignKey("users.id"), nullable=False)
    interaction_type = db.Column(
        db.Enum("inbound", "outbound", "field_visit", name="mfloat_interaction_type"),
        nullable=False,
    )
    channel = db.Column(
        db.Enum("Phone", "WhatsApp", "In-Person Visit", name="mfloat_interaction_channel"),
        nullable=False,
    )
    inquiry = db.Column(db.Text, nullable=True)
    objection = db.Column(db.Text, nullable=True)
    resolution = db.Column(db.Text, nullable=True)
    outreach_response = db.Column(db.String(40), nullable=True)
    customer_care_category = db.Column(db.String(40), nullable=True)
    promised_date = db.Column(db.Date, nullable=True)
    promised_time = db.Column(db.String(20), nullable=True)
    promised_amount = db.Column(db.Numeric(14, 2), nullable=True)
    callback_date = db.Column(db.Date, nullable=True)
    callback_time = db.Column(db.String(20), nullable=True)
    next_follow_up_at = db.Column(db.DateTime, nullable=True)
    created_at = db.Column(db.DateTime, nullable=False, default=datetime.utcnow)

    agent = db.relationship("MFloatAgent", back_populates="interactions")
    staff_user = db.relationship("User", foreign_keys=[staff_user_id])
    field_visit = db.relationship(
        "MFloatFieldVisit", back_populates="interaction", uselist=False
    )


class MFloatFieldVisit(db.Model):
    __tablename__ = "mfloat_field_visits"
    __table_args__ = (
        db.UniqueConstraint("interaction_id", name="uq_mfloat_field_visit_interaction"),
        db.Index("ix_mfloat_field_visit_staff_date", "field_agent_id", "visited_at"),
        db.Index("ix_mfloat_field_visit_pledge", "pledge_status", "visited_at"),
    )

    id = db.Column(db.Integer, primary_key=True)
    agent_id = db.Column(db.Integer, db.ForeignKey("mfloat_agents.id", ondelete="CASCADE"), nullable=False)
    interaction_id = db.Column(
        db.Integer,
        db.ForeignKey("mfloat_interactions.id", ondelete="CASCADE"),
        nullable=False,
    )
    field_agent_id = db.Column(db.Integer, db.ForeignKey("users.id"), nullable=False)
    visited_at = db.Column(db.DateTime, nullable=False, default=datetime.utcnow)
    location = db.Column(db.String(255), nullable=True)
    notes = db.Column(db.Text, nullable=True)
    pledge_status = db.Column(
        db.Enum("none", "pledged", "pledged_later", "declined", "self_reported_converted", name="mfloat_pledge_status"),
        nullable=False,
        default="none",
    )
    estimated_amount = db.Column(db.Numeric(14, 2), nullable=True)
    target_outlet = db.Column(db.String(180), nullable=True)
    follow_up_status = db.Column(
        db.Enum("not_required", "pending", "scheduled", "completed", name="mfloat_visit_follow_up_status"),
        nullable=False,
        default="pending",
    )
    created_at = db.Column(db.DateTime, nullable=False, default=datetime.utcnow)

    agent = db.relationship("MFloatAgent", back_populates="field_visits")
    interaction = db.relationship("MFloatInteraction", back_populates="field_visit")
    field_agent = db.relationship("User", foreign_keys=[field_agent_id])


class MFloatFollowUpSchedule(db.Model):
    __tablename__ = "mfloat_follow_up_schedules"
    __table_args__ = (
        db.Index("ix_mfloat_follow_up_agent_due", "agent_id", "due_at", "status"),
        db.Index("ix_mfloat_follow_up_owner_due", "representative_id", "due_at", "status"),
    )

    id = db.Column(db.Integer, primary_key=True)
    agent_id = db.Column(db.Integer, db.ForeignKey("mfloat_agents.id", ondelete="CASCADE"), nullable=False)
    representative_id = db.Column(db.Integer, db.ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    interaction_id = db.Column(db.Integer, db.ForeignKey("mfloat_interactions.id", ondelete="SET NULL"), nullable=True)
    follow_up_type = db.Column(db.String(40), nullable=False, default="Callback")
    due_at = db.Column(db.DateTime, nullable=False)
    status = db.Column(db.String(30), nullable=False, default="Pending")
    created_at = db.Column(db.DateTime, nullable=False, default=datetime.utcnow)

    agent = db.relationship("MFloatAgent")
    representative = db.relationship("User", foreign_keys=[representative_id])
    source_interaction = db.relationship("MFloatInteraction", foreign_keys=[interaction_id])


class MFloatCustomerSegment(db.Model):
    __tablename__ = "mfloat_customer_segments"
    __table_args__ = (
        db.Index("ix_mfloat_segment_owner_updated", "created_by_id", "updated_at"),
    )

    id = db.Column(db.Integer, primary_key=True)
    name = db.Column(db.String(160), nullable=False)
    description = db.Column(db.String(500), nullable=True)
    rules = db.Column(db.JSON, nullable=False, default=dict)
    created_by_id = db.Column(db.Integer, db.ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at = db.Column(db.DateTime, nullable=False, default=datetime.utcnow)
    updated_at = db.Column(db.DateTime, nullable=False, default=datetime.utcnow, onupdate=datetime.utcnow)

    creator = db.relationship("User", foreign_keys=[created_by_id])


class MFloatMessageTemplate(db.Model):
    __tablename__ = "mfloat_message_templates"
    __table_args__ = (
        db.Index("ix_mfloat_template_owner_updated", "created_by_id", "updated_at"),
    )

    id = db.Column(db.Integer, primary_key=True)
    name = db.Column(db.String(160), nullable=False)
    channel = db.Column(db.String(20), nullable=False, default="SMS")
    body = db.Column(db.Text, nullable=False)
    created_by_id = db.Column(db.Integer, db.ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at = db.Column(db.DateTime, nullable=False, default=datetime.utcnow)
    updated_at = db.Column(db.DateTime, nullable=False, default=datetime.utcnow, onupdate=datetime.utcnow)

    creator = db.relationship("User", foreign_keys=[created_by_id])


class MFloatCampaign(db.Model):
    __tablename__ = "mfloat_campaigns"
    __table_args__ = (
        db.Index("ix_mfloat_campaign_status_scheduled", "status", "scheduled_at"),
        db.Index("ix_mfloat_campaign_owner_created", "created_by_id", "created_at"),
    )

    id = db.Column(db.Integer, primary_key=True)
    name = db.Column(db.String(160), nullable=False)
    channel = db.Column(db.String(20), nullable=False, default="SMS")
    message_template = db.Column(db.Text, nullable=False)
    status = db.Column(db.String(30), nullable=False, default="DRAFT")
    scheduled_at = db.Column(db.DateTime, nullable=True)
    timezone_name = db.Column(db.String(64), nullable=False, default="Africa/Nairobi")
    segment_id = db.Column(db.Integer, db.ForeignKey("mfloat_customer_segments.id", ondelete="SET NULL"), nullable=True)
    recipient_count = db.Column(db.Integer, nullable=False, default=0)
    sent_count = db.Column(db.Integer, nullable=False, default=0)
    failed_count = db.Column(db.Integer, nullable=False, default=0)
    started_at = db.Column(db.DateTime, nullable=True)
    completed_at = db.Column(db.DateTime, nullable=True)
    claimed_at = db.Column(db.DateTime, nullable=True)
    claimed_by = db.Column(db.String(128), nullable=True)
    cancel_reason = db.Column(db.String(500), nullable=True)
    created_by_id = db.Column(db.Integer, db.ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at = db.Column(db.DateTime, nullable=False, default=datetime.utcnow)
    updated_at = db.Column(db.DateTime, nullable=False, default=datetime.utcnow, onupdate=datetime.utcnow)

    segment = db.relationship("MFloatCustomerSegment", foreign_keys=[segment_id])
    creator = db.relationship("User", foreign_keys=[created_by_id])
    recipients = db.relationship("MFloatCampaignRecipient", back_populates="campaign", cascade="all, delete-orphan")
    deliveries = db.relationship("MFloatCampaignDelivery", back_populates="campaign", cascade="all, delete-orphan")


class MFloatCampaignRecipient(db.Model):
    __tablename__ = "mfloat_campaign_recipients"
    __table_args__ = (
        db.UniqueConstraint("campaign_id", "agent_id", name="uq_mfloat_campaign_recipient"),
        db.Index("ix_mfloat_campaign_recipient_campaign_status", "campaign_id", "status"),
    )

    id = db.Column(db.Integer, primary_key=True)
    campaign_id = db.Column(db.Integer, db.ForeignKey("mfloat_campaigns.id", ondelete="CASCADE"), nullable=False)
    agent_id = db.Column(db.Integer, db.ForeignKey("mfloat_agents.id", ondelete="CASCADE"), nullable=False)
    snapshot_name = db.Column(db.String(160), nullable=True)
    snapshot_phone = db.Column(db.String(40), nullable=True)
    snapshot_customer_id = db.Column(db.String(80), nullable=True)
    personalized_message = db.Column(db.Text, nullable=False)
    status = db.Column(db.String(30), nullable=False, default="PENDING")
    delivery_attempts = db.Column(db.Integer, nullable=False, default=0)
    last_error = db.Column(db.String(500), nullable=True)
    created_at = db.Column(db.DateTime, nullable=False, default=datetime.utcnow)

    campaign = db.relationship("MFloatCampaign", back_populates="recipients")
    agent = db.relationship("MFloatAgent")


class MFloatCampaignDelivery(db.Model):
    __tablename__ = "mfloat_campaign_deliveries"
    __table_args__ = (
        db.UniqueConstraint("recipient_id", name="uq_mfloat_campaign_delivery_recipient"),
        db.Index("ix_mfloat_campaign_delivery_campaign_status", "campaign_id", "status"),
    )

    id = db.Column(db.Integer, primary_key=True)
    campaign_id = db.Column(db.Integer, db.ForeignKey("mfloat_campaigns.id", ondelete="CASCADE"), nullable=False)
    recipient_id = db.Column(db.Integer, db.ForeignKey("mfloat_campaign_recipients.id", ondelete="CASCADE"), nullable=False)
    channel = db.Column(db.String(20), nullable=False, default="SMS")
    phone_number = db.Column(db.String(40), nullable=False)
    message = db.Column(db.Text, nullable=False)
    status = db.Column(db.String(30), nullable=False, default="QUEUED")
    provider_reference = db.Column(db.String(160), nullable=True)
    error_message = db.Column(db.String(500), nullable=True)
    attempts = db.Column(db.Integer, nullable=False, default=0)
    queued_at = db.Column(db.DateTime, nullable=False, default=datetime.utcnow)
    sent_at = db.Column(db.DateTime, nullable=True)
    completed_at = db.Column(db.DateTime, nullable=True)

    campaign = db.relationship("MFloatCampaign", back_populates="deliveries")