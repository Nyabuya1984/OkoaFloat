"""Server-side leave workflow transitions and handover gates."""

from datetime import datetime

from app.extensions import db
from app.models import AuditLog, HandoverReport, LeaveWorkflowSetting

DEFAULT_LEAVE_WORKFLOW_SETTINGS = {
    "handover_threshold_days": 2,
    "handover_report_threshold_days": 3,
    "require_delegate_for_extended_leave": True,
}


def leave_workflow_settings():
    settings = db.session.get(LeaveWorkflowSetting, 1)
    if settings is None:
        return DEFAULT_LEAVE_WORKFLOW_SETTINGS.copy()
    return {
        "handover_threshold_days": settings.handover_threshold_days,
        "handover_report_threshold_days": settings.handover_report_threshold_days,
        "require_delegate_for_extended_leave": settings.require_delegate_for_extended_leave,
    }

WORKFLOW_STATES = {
    "draft",
    "submitted",
    "handover_pending",
    "team_leader_pending",
    "department_manager_pending",
    "general_manager_pending",
    "manager_verification",
    "deferred",
    "rejected",
    "completed",
}

TRANSITIONS = {
    "draft": {"submit": "submitted"},
    "submitted": {"require_handover": "handover_pending", "send_to_supervisor": "team_leader_pending", "defer": "deferred", "reject": "rejected"},
    "handover_pending": {"handover_complete": "team_leader_pending", "defer": "deferred", "reject": "rejected"},
    "team_leader_pending": {"approve": "department_manager_pending", "defer": "deferred", "reject": "rejected"},
    "department_manager_pending": {"approve": "general_manager_pending", "defer": "deferred", "reject": "rejected"},
    "general_manager_pending": {"approve": "manager_verification", "defer": "deferred", "reject": "rejected"},
    "manager_verification": {"verify": "completed", "defer": "deferred", "reject": "rejected"},
    "deferred": {},
    "rejected": {},
    "completed": {},
}


def handover_gate(request):
    days = float(request.days_requested or 0)
    report = HandoverReport.query.filter_by(leave_request_id=request.id).first()
    leave_code = (getattr(getattr(request, "leave_type", None), "code", "") or "").upper()
    settings = leave_workflow_settings()
    report_required = (
        days > settings["handover_report_threshold_days"]
        and leave_code not in {"SICK", "UNPAID"}
    )
    return {
        "required": (
            settings["require_delegate_for_extended_leave"]
            and days > settings["handover_threshold_days"]
        ),
        "assigned": bool(request.handover_user_id),
        "accepted": bool(request.handover_agreed_at and request.handover_statement and not request.handover_statement.startswith("DECLINED:")),
        "report_submitted": bool(report and report.submitted_at),
        "report_required": report_required,
    }


def require_handover_gate(request):
    gate = handover_gate(request)
    missing = []
    if gate["required"] and not gate["assigned"]:
        missing.append("handover person")
    if gate["required"] and not gate["accepted"]:
        missing.append("handover acceptance")
    if gate["report_required"] and not gate["report_submitted"]:
        missing.append("full handover report")
    return missing


def transition(request, action, actor, metadata=None):
    current = request.workflow_state or "submitted"
    next_state = TRANSITIONS.get(current, {}).get(action)
    if not next_state:
        raise ValueError(f"Invalid workflow transition: {current} -> {action}")
    if action == "approve":
        missing = require_handover_gate(request)
        if missing:
            raise ValueError(f"Handover incomplete: {', '.join(missing)}")
    before = current
    request.workflow_state = next_state
    db.session.add(AuditLog(
        actor_id=actor.id if actor else None,
        action=f"leave_workflow_{action}",
        entity="LeaveRequest",
        entity_id=str(request.id),
        event_metadata={"before": before, "after": next_state, **(metadata or {})},
    ))
    return next_state


def decision_metadata(actor, payload):
    return {
        "actor_name": actor.full_name,
        "signature": (payload.get("signature") or actor.full_name).strip(),
        "decision_date": datetime.utcnow().isoformat(),
        "reason": (payload.get("reason") or payload.get("decision_comment") or "").strip(),
    }