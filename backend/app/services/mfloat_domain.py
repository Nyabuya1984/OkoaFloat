"""M-Float outreach lifecycle and integration event rules."""

from datetime import datetime
from uuid import uuid4

from app.extensions import db
from app.models import MFloatOutboxEvent


PIPELINE_STAGES = {
    "Uncontacted",
    "In Engagement",
    "Interested",
    "Active",
    "Inactive",
}
CONTACT_POLICIES = {"Allowed", "Do Not Contact"}

_ALLOWED_TRANSITIONS = {
    "Uncontacted": {"In Engagement", "Inactive"},
    "In Engagement": {"Interested", "Inactive"},
    "Interested": {"In Engagement", "Inactive"},
    "Active": {"Inactive"},
    "Inactive": {"In Engagement"},
}


def record_outbox_event(event_type, payload):
    event = MFloatOutboxEvent(
        event_id=str(uuid4()),
        event_type=event_type,
        payload=payload,
        occurred_at=datetime.utcnow(),
    )
    db.session.add(event)
    return event


def transition_agent(agent, target_stage, *, actor_id=None, trigger, reason=None):
    if target_stage not in PIPELINE_STAGES:
        raise ValueError("pipeline_stage is invalid")
    current_stage = agent.pipeline_stage
    if current_stage == target_stage:
        return False
    is_core_activation = target_stage == "Active" and trigger == "core_agent_registered"
    if target_stage == "Active" and not is_core_activation:
        raise ValueError("Only an authoritative core registration event can activate an agent")
    if not is_core_activation and target_stage not in _ALLOWED_TRANSITIONS.get(current_stage, set()):
        raise ValueError(f"Transition from {current_stage} to {target_stage} is not allowed")
    if target_stage == "Inactive" and not (reason or "").strip():
        raise ValueError("A reason is required to mark an agent inactive")

    agent.pipeline_stage = target_stage
    if target_stage == "In Engagement":
        agent.outreach_status = "Contacted"
    elif target_stage == "Interested":
        agent.outreach_status = "Pledged to Buy"
    elif target_stage == "Active":
        agent.outreach_status = "Active Buyer"
    elif target_stage == "Inactive":
        agent.outreach_status = "New Lead"
    if actor_id is not None:
        agent.updated_by_id = actor_id

    base_payload = {
        "agent_id": agent.id,
        "agent_number": agent.agent_number,
        "store_number": agent.store_number,
        "previous_stage": current_stage,
        "pipeline_stage": target_stage,
        "trigger": trigger,
        "reason": (reason or "").strip() or None,
    }
    record_outbox_event("MFloatPipelineStageChanged", base_payload)
    if target_stage == "Interested":
        record_outbox_event("MFloatProspectQualified", base_payload)
    return True


def set_contact_policy(agent, policy, *, actor_id, reason):
    if policy not in CONTACT_POLICIES:
        raise ValueError("contact_policy is invalid")
    reason = (reason or "").strip()
    if not reason:
        raise ValueError("A reason is required to change contact policy")
    if agent.contact_policy == policy:
        return False

    previous_policy = agent.contact_policy
    agent.contact_policy = policy
    agent.contact_policy_reason = reason[:500]
    agent.contact_policy_updated_by_id = actor_id
    agent.contact_policy_updated_at = datetime.utcnow()
    agent.updated_by_id = actor_id
    record_outbox_event(
        "MFloatContactPolicyChanged",
        {
            "agent_id": agent.id,
            "agent_number": agent.agent_number,
            "store_number": agent.store_number,
            "previous_policy": previous_policy,
            "contact_policy": policy,
            "actor_id": actor_id,
            "reason": reason[:500],
        },
    )
    return True