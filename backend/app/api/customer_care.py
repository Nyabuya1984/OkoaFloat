from datetime import date, datetime, timezone
import json
import re
from zoneinfo import ZoneInfo

from flask import Blueprint, current_app, jsonify, request
from flask_jwt_extended import get_jwt_identity, jwt_required, verify_jwt_in_request
from sqlalchemy import func, or_
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.orm import joinedload

from app.extensions import db
from app.models import (
    CallFollowUp,
    CallLog,
    Customer,
    CustomerCareCustomerSegment,
    CustomerCareMessageTemplate,
    CustomerCareSmsCampaign,
    CustomerCareSmsRecipient,
    LoanSnapshot,
    MFloatUserRole,
    User,
)
from app.models import Escalation
from app.utils.okia_business import (
    INBOUND_CONCERNS,
    OUTBOUND_REASONS,
    compute_shift,
    generate_reference_number,
    should_escalate,
    validate_caller_fields,
)
from app.utils.rbac import enforce_permission
from app.utils.organization import get_active_assignment
from app.utils.rbac import is_system_admin
from app.services.sms import format_onfon_phone


customer_care_bp = Blueprint(
    "customer_care",
    __name__,
    url_prefix="/api/customer-care",
)

CALL_TYPES = {"Incoming", "Outgoing"}
PRIORITIES = {"Low", "Normal", "Urgent"}
STATUSES = {"Resolved", "Pending Follow-up", "Escalated"}
MAX_PAGE_SIZE = 100
CALLER_TYPES = {"agent", "sub_agent", "sales_rep", "potential_client"}
MAX_SMS_CAMPAIGN_RECIPIENTS = 500
CUSTOMER_CAMPAIGN_STATUSES = {
    "DRAFT", "SCHEDULED", "QUEUED", "PROCESSING", "PAUSED",
    "COMPLETED", "FAILED", "PARTIALLY_COMPLETED", "CANCELLED",
}
SMS_TEMPLATE_FIELDS = {"customer_name", "customer_id", "customer_phone"}
CUSTOMER_STATUSES = {"Active", "Inactive"}
CUSTOMER_SORT_FIELDS = {
    "id": Customer.id,
    "name": Customer.name,
    "phone": Customer.phone_number,
    "phone_number": Customer.phone_number,
    "created_at": Customer.created_at,
    "customer_category": Customer.customer_category,
    "category": Customer.customer_category,
    "customer_status": Customer.customer_status,
    "status": Customer.customer_status,
    "location": Customer.location,
}


def _parse_call_started_at(value):
    if value is None:
        parsed = datetime.now(timezone.utc)
    elif isinstance(value, str):
        try:
            parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
        except ValueError as exc:
            raise ValueError("call_started_at must be an ISO-8601 datetime") from exc
    else:
        raise ValueError("call_started_at must be an ISO-8601 datetime")
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc).replace(tzinfo=None)


def _utc_iso(value):
    if value is None:
        return None
    return value.replace(tzinfo=timezone.utc).isoformat().replace("+00:00", "Z")


def _record_okoa_escalation(call_log, department, reason):
    call_log.requires_escalation = True
    call_log.escalated_to = department
    call_log.escalation_reason = reason
    call_log.escalated_at = datetime.now(timezone.utc).replace(tzinfo=None)
    call_log.escalation_resolved = False
    call_log.status = "Escalated"
    db.session.add(Escalation(
        call_id=call_log.id,
        to_dept=department,
        reason=reason,
    ))


@customer_care_bp.before_request
def enforce_customer_care_access():
    permission_error = enforce_permission("customer_care.*")
    if not permission_error:
        return None
    if request.method == "GET":
        verify_jwt_in_request()
        staff = _current_staff()
        assignment = get_active_assignment(staff.id) if staff else None
        if assignment and assignment.organizational_role == "general_manager":
            return None
    return permission_error


def _current_staff():
    try:
        staff_id = int(get_jwt_identity())
    except (TypeError, ValueError):
        return None
    staff = db.session.get(User, staff_id)
    if not staff or not staff.is_currently_active() or staff.account_status != "approved":
        return None
    return staff


def _error(message, status=400):
    return jsonify({"data": None, "error": {"message": message}}), status


def _payload():
    value = request.get_json(silent=True)
    return value if isinstance(value, dict) else None


def _page_values():
    try:
        page = int(request.args.get("page", "1"))
        per_page = int(request.args.get("per_page", "25"))
    except (TypeError, ValueError):
        raise ValueError("page and per_page must be whole numbers")
    if page < 1 or not 1 <= per_page <= MAX_PAGE_SIZE:
        raise ValueError(f"page must be positive and per_page must be between 1 and {MAX_PAGE_SIZE}")
    return page, per_page


def _customer_dict(customer, interaction_count=None):
    result = {
        "id": customer.id,
        "name": customer.name,
        "phone_number": customer.phone_number,
        "email": customer.email,
        "company": customer.company,
        "caller_type": customer.caller_type,
        "customer_category": customer.customer_category,
        "category": customer.customer_category,
        "customer_status": customer.customer_status,
        "status": customer.customer_status,
        "location": customer.location,
        "alternative_phone": customer.alternative_phone,
        "tags": customer.customer_tags or [],
        "communication_preferences": customer.communication_preferences or {},
        "is_deleted": bool(customer.is_deleted),
        "agent_name": customer.agent_name,
        "agent_number": customer.agent_number,
        "store_number": customer.store_number,
        "messaging_consent": bool(customer.messaging_consent),
        "contact_policy": customer.contact_policy,
        "contact_policy_reason": customer.contact_policy_reason,
        "contact_policy_updated_by_id": customer.contact_policy_updated_by_id,
        "contact_policy_updated_by_name": (
            customer.contact_policy_updated_by.full_name
            if customer.contact_policy_updated_by else None
        ),
        "contact_policy_updated_at": (
            customer.contact_policy_updated_at.isoformat()
            if customer.contact_policy_updated_at else None
        ),
        "created_at": customer.created_at.isoformat(),
    }
    if interaction_count is not None:
        result["interaction_count"] = interaction_count
    return result


def _is_customer_care_supervisor(staff):
    if is_system_admin(staff):
        return True
    if MFloatUserRole.query.filter_by(
        user_id=staff.id, role="supervisor", is_active=True
    ).first():
        return True
    assignment = get_active_assignment(staff.id)
    return bool(assignment and assignment.organizational_role in {
        "team_leader", "department_manager", "general_manager",
    })


def _apply_customer_consent(customer, staff, payload):
    consent = payload.get("messaging_consent")
    if type(consent) is not bool:
        raise ValueError("messaging_consent must be true or false")
    reason = str(payload.get("reason") or "").strip()
    restoring = consent and (
        not customer.messaging_consent or customer.contact_policy == "Do Not Contact"
    )
    if not consent or restoring:
        if not reason:
            raise ValueError("A reason is required to change contact policy")
        if len(reason) > 500:
            raise ValueError("reason must not exceed 500 characters")
    if restoring and (
        not _is_customer_care_supervisor(staff)
        or payload.get("renewed_consent") is not True
    ):
        raise PermissionError(
            "A supervisor must record explicit renewed consent to resume contact"
        )
    if consent and consent == customer.messaging_consent and not restoring:
        return
    customer.messaging_consent = consent
    preferences = dict(customer.communication_preferences or {})
    preferences["sms"] = consent
    customer.communication_preferences = preferences
    customer.contact_policy = "Allowed" if consent else "Do Not Contact"
    customer.contact_policy_reason = reason[:500] or None
    customer.contact_policy_updated_by_id = staff.id
    customer.contact_policy_updated_at = datetime.now(timezone.utc).replace(tzinfo=None)


def _follow_up_dict(follow_up):
    return {
        "id": follow_up.id,
        "call_log_id": follow_up.call_log_id,
        "assigned_to": follow_up.assigned_to,
        "assigned_to_name": follow_up.assignee.full_name,
        "due_date": follow_up.due_date.isoformat(),
        "notes": follow_up.notes,
        "is_completed": follow_up.is_completed,
        "created_at": follow_up.created_at.isoformat(),
    }


def _call_log_dict(call_log, include_follow_ups=False):
    result = {
        "id": call_log.id,
        "customer_id": call_log.customer_id,
        "customer": _customer_dict(call_log.customer),
        "staff_id": call_log.staff_id,
        "staff_name": call_log.staff.full_name,
        "call_type": call_log.call_type,
        "category": call_log.category,
        "priority": call_log.priority,
        "summary": call_log.summary,
        "status": call_log.status,
        "concern_category": call_log.concern_category,
        "outbound_reason": call_log.outbound_reason,
        "call_started_at": _utc_iso(call_log.call_started_at),
        "shift_code": call_log.shift_code,
        "reference_number": call_log.reference_number,
        "requires_escalation": bool(call_log.requires_escalation),
        "escalated_to": call_log.escalated_to,
        "escalation_reason": call_log.escalation_reason,
        "escalated_at": _utc_iso(call_log.escalated_at),
        "escalation_resolved": bool(call_log.escalation_resolved),
        "escalation_id": call_log.escalations[0].id if call_log.escalations else None,
        "created_at": call_log.created_at.isoformat(),
    }
    if include_follow_ups:
        result["follow_ups"] = [_follow_up_dict(item) for item in call_log.follow_ups]
    return result


def _customer_sms_message(template, customer):
    replacements = {
        "customer_name": customer.name or "",
        "customer_id": str(customer.id),
        "customer_phone": customer.phone_number or "",
    }
    return re.sub(
        r"{{([^{}]+)}}",
        lambda match: replacements[match.group(1).strip()],
        template,
    )


def _parse_customer_sms_ids(payload):
    values = payload.get("customer_ids")
    if not isinstance(values, list) or not values or len(values) > MAX_SMS_CAMPAIGN_RECIPIENTS:
        raise ValueError(f"Select between 1 and {MAX_SMS_CAMPAIGN_RECIPIENTS} customers")
    customer_ids = []
    for value in values:
        if isinstance(value, bool):
            raise ValueError("customer_ids must contain valid customer identifiers")
        if isinstance(value, int):
            customer_id = value
        elif isinstance(value, str) and value.isascii() and value.isdecimal():
            customer_id = int(value)
        else:
            raise ValueError("customer_ids must contain valid customer identifiers")
        if customer_id <= 0:
            raise ValueError("customer_ids must contain valid customer identifiers")
        customer_ids.append(customer_id)
    return list(dict.fromkeys(customer_ids))


def _validate_customer_sms_template(value):
    template = str(value or "").strip()
    if not template:
        raise ValueError("Enter an SMS message.")
    if len(template) > 1000:
        raise ValueError("SMS messages must be 1,000 characters or fewer.")
    unknown = sorted(
        set(re.findall(r"{{([^{}]+)}}", template)) - SMS_TEMPLATE_FIELDS
    )
    if unknown:
        raise ValueError("Unsupported placeholders: " + ", ".join(unknown))
    return template


def _customer_sms_eligibility(customer):
    if customer.is_deleted:
        return None, "Customer profile has been deleted"
    if customer.customer_status != "Active":
        return None, "Customer status is not Active"
    if customer.contact_policy != "Allowed":
        return None, "Customer is marked Do Not Contact"
    if not customer.messaging_consent:
        return None, "Messaging consent has not been recorded"
    phone = format_onfon_phone(customer.phone_number)
    if not phone:
        return None, "Customer has no valid SMS phone number"
    return phone, None


def _customer_sms_campaign_dict(campaign, include_recipients=False):
    result = {
        "id": campaign.id,
        "name": campaign.name,
        "message_template": campaign.message_template,
        "status": campaign.status,
        "scheduled_at": campaign.scheduled_at.isoformat() if campaign.scheduled_at else None,
        "timezone_name": campaign.timezone_name,
        "segment_id": campaign.segment_id,
        "recipient_count": campaign.recipient_count,
        "sent_count": campaign.sent_count,
        "failed_count": campaign.failed_count,
        "started_at": campaign.started_at.isoformat() if campaign.started_at else None,
        "created_at": campaign.created_at.isoformat(),
        "updated_at": campaign.updated_at.isoformat(),
        "completed_at": campaign.completed_at.isoformat() if campaign.completed_at else None,
        "cancel_reason": campaign.cancel_reason,
    }
    if include_recipients:
        result["recipients"] = [{
            "id": recipient.id,
            "customer_id": recipient.customer_id,
            "name": recipient.snapshot_name,
            "phone": recipient.snapshot_phone,
            "phone_number": recipient.snapshot_phone,
            "message": recipient.personalized_message,
            "status": recipient.status,
            "attempts": recipient.attempts,
            "last_error": recipient.last_error,
            "error_message": recipient.last_error,
            "provider_reference": recipient.provider_reference,
            "sent_at": recipient.sent_at.isoformat() if recipient.sent_at else None,
        } for recipient in campaign.recipients]
    return result


def _customer_care_template_dict(template):
    return {
        "id": template.id,
        "name": template.name,
        "channel": template.channel,
        "body": template.body,
        "created_at": template.created_at.isoformat(),
        "updated_at": template.updated_at.isoformat(),
    }


def _parse_campaign_customer_ids(payload):
    values = payload.get("recipient_ids")
    if values in (None, []):
        return []
    return _parse_customer_sms_ids({"customer_ids": values})


def _campaign_customer_candidates(campaign, payload):
    customer_ids = _parse_campaign_customer_ids(payload)
    if customer_ids:
        customers = Customer.query.filter(Customer.id.in_(customer_ids)).all()
        by_id = {customer.id: customer for customer in customers}
        if set(by_id) != set(customer_ids):
            raise LookupError("One or more selected customers were not found")
        return [by_id[customer_id] for customer_id in customer_ids]
    if campaign.segment_id:
        return _segment_customers(campaign.segment.rules or {}) if campaign.segment else []
    return []


def _customer_campaign_eligibility(customer):
    return _customer_sms_eligibility(customer)


def _sms_message_segment_count(message):
    length = len(message)
    if length <= 160:
        return 1
    return (length + 152) // 153


def _parse_customer_campaign_datetime(value):
    if value in (None, ""):
        return None
    if not isinstance(value, str):
        raise ValueError("scheduled_at must be an ISO-8601 datetime")
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError as exc:
        raise ValueError("scheduled_at must be an ISO-8601 datetime") from exc
    local_zone = ZoneInfo("Africa/Nairobi")
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=local_zone)
    return parsed.astimezone(timezone.utc).replace(tzinfo=None)


def _commit_or_error():
    try:
        db.session.commit()
        return None
    except IntegrityError:
        db.session.rollback()
        return _error("This record changed while you were saving. Refresh and try again.", 409)
    except SQLAlchemyError:
        db.session.rollback()
        current_app.logger.exception("Customer care database operation failed")
        return _error("Unable to save the customer care record right now.", 500)


def _loaded_call_log_query(include_follow_ups=False):
    query = CallLog.query.options(
        joinedload(CallLog.customer),
        joinedload(CallLog.staff),
    )
    if include_follow_ups:
        query = query.options(
            joinedload(CallLog.follow_ups).joinedload(CallFollowUp.assignee),
        )
    return query


@customer_care_bp.get("/logs")
@jwt_required()
def list_call_logs():
    if not _current_staff():
        return _error("Active staff account not found", 403)
    try:
        page, per_page = _page_values()
    except ValueError as exc:
        return _error(str(exc))

    query = CallLog.query.join(Customer).join(User, CallLog.staff_id == User.id)
    search = request.args.get("q", "").strip()
    if search:
        pattern = f"%{search}%"
        query = query.filter(or_(Customer.name.ilike(pattern), Customer.phone_number.ilike(pattern)))
    status = request.args.get("status", "").strip()
    category = request.args.get("category", "").strip()
    concern = request.args.get("concern", "").strip()
    shift = request.args.get("shift", "").strip()
    escalated = request.args.get("escalated")
    if status:
        query = query.filter(CallLog.status == status)
    if category:
        query = query.filter(CallLog.category == category)
    if concern:
        query = query.filter(CallLog.concern_category == concern)
    if shift:
        if shift not in {"A", "B", "C"}:
            return _error("shift must be A, B, or C")
        query = query.filter(CallLog.shift_code == shift)
    if escalated is not None:
        if escalated.lower() not in {"true", "false"}:
            return _error("escalated must be true or false")
        query = query.filter(CallLog.requires_escalation.is_(escalated.lower() == "true"))

    pagination = query.order_by(CallLog.created_at.desc(), CallLog.id.desc()).paginate(
        page=page,
        per_page=per_page,
        error_out=False,
    )
    logs = _loaded_call_log_query().filter(
        CallLog.id.in_([item.id for item in pagination.items])
    ).order_by(CallLog.created_at.desc(), CallLog.id.desc()).all()
    return jsonify({
        "data": [_call_log_dict(item) for item in logs],
        "pagination": {
            "page": pagination.page,
            "per_page": pagination.per_page,
            "total": pagination.total,
            "pages": pagination.pages,
        },
    })


@customer_care_bp.post("/logs")
@jwt_required()
def create_call_log():
    staff = _current_staff()
    if not staff:
        return _error("Active staff account not found", 403)
    payload = _payload()
    if payload is None:
        return _error("A JSON request body is required")

    name = payload.get("customer_name")
    phone_number = payload.get("phone_number")
    call_type = payload.get("call_type")
    concern_category = payload.get("concern_category")
    outbound_reason = payload.get("outbound_reason")
    caller_type = payload.get("caller_type")
    category = payload.get("category") or concern_category or outbound_reason
    # The original customer-care form only submitted `category`. Recognize
    # Okoa enum values there too, while leaving legacy free-text categories intact.
    if call_type == "Incoming" and concern_category is None and isinstance(category, str) and category in INBOUND_CONCERNS:
        concern_category = category
    elif call_type == "Outgoing" and outbound_reason is None and isinstance(category, str) and category in OUTBOUND_REASONS:
        outbound_reason = category
    priority = payload.get("priority", "Normal")
    summary = payload.get("summary")
    status = payload.get("status", "Pending Follow-up")
    if not all(isinstance(value, str) for value in (name, phone_number, call_type, category, summary, status, priority)):
        return _error("Customer name, phone number, call details, priority, and status are required")

    name = name.strip()
    phone_number = phone_number.strip()
    category = category.strip()
    summary = summary.strip()
    if not name or len(name) > 160 or not phone_number or len(phone_number) > 40:
        return _error("Enter a customer name (up to 160 characters) and phone number (up to 40 characters)")
    if not category or len(category) > 80:
        return _error("Category must contain 1 to 80 characters")
    if not summary or len(summary) > 10000:
        return _error("Call summary must contain 1 to 10000 characters")
    if call_type not in CALL_TYPES:
        return _error("Call type must be Incoming or Outgoing")
    if caller_type is not None:
        try:
            validate_caller_fields(caller_type, payload)
        except ValueError as exc:
            return _error(str(exc))
    if concern_category is not None and (
        not isinstance(concern_category, str) or concern_category not in INBOUND_CONCERNS
    ):
        return _error("concern_category must be a valid inbound concern category")
    if outbound_reason is not None and (
        not isinstance(outbound_reason, str) or outbound_reason not in OUTBOUND_REASONS
    ):
        return _error("outbound_reason must be a valid outbound reason")
    if concern_category and call_type != "Incoming":
        return _error("concern_category is only valid for Incoming calls")
    if outbound_reason and call_type != "Outgoing":
        return _error("outbound_reason is only valid for Outgoing calls")
    if caller_type and call_type == "Incoming" and not concern_category:
        return _error("concern_category is required for Okoa inbound calls")
    if caller_type and call_type == "Outgoing" and not outbound_reason:
        return _error("outbound_reason is required for Okoa outbound calls")
    if priority not in PRIORITIES:
        return _error("Priority must be Low, Normal, or Urgent")
    if status not in STATUSES:
        return _error("Status must be Resolved, Pending Follow-up, or Escalated")

    follow_up_date = payload.get("follow_up_date")
    follow_up_notes = payload.get("follow_up_notes", "")
    if follow_up_notes is not None and not isinstance(follow_up_notes, str):
        return _error("Follow-up notes must be text")
    if follow_up_notes and len(follow_up_notes) > 5000:
        return _error("Follow-up notes must not exceed 5000 characters")
    email = payload.get("email")
    company = payload.get("company")
    if email is not None and not isinstance(email, str):
        return _error("Customer email must be text")
    if company is not None and not isinstance(company, str):
        return _error("Customer company must be text")
    if (email and len(email) > 255) or (company and len(company) > 160):
        return _error("Customer email or company exceeds the supported length")
    due_date = None
    if follow_up_date:
        try:
            due_date = date.fromisoformat(follow_up_date)
        except (TypeError, ValueError):
            return _error("Follow-up date must be a valid ISO date")
    try:
        call_started_at = _parse_call_started_at(payload.get("call_started_at"))
    except ValueError as exc:
        return _error(str(exc))

    try:
        customer = Customer.query.filter_by(phone_number=phone_number).first()
        if customer is None:
            customer = Customer(
                name=name,
                phone_number=phone_number,
                email=email.strip() if email else None,
                company=company.strip() if company else None,
                caller_type=caller_type,
                location=payload.get("location"),
                agent_name=payload.get("agent_name"),
                agent_number=payload.get("agent_number"),
                store_number=payload.get("store_number"),
            )
            db.session.add(customer)
            db.session.flush()
        else:
            if customer.is_deleted:
                customer.is_deleted = False
                if customer.customer_status not in CUSTOMER_STATUSES:
                    customer.customer_status = "Active"
            customer_fields = {
                "caller_type": caller_type,
                "location": payload.get("location"),
                "agent_name": payload.get("agent_name"),
                "agent_number": payload.get("agent_number"),
                "store_number": payload.get("store_number"),
            }
            for field, value in customer_fields.items():
                if value is not None:
                    setattr(customer, field, value)

        call_log = CallLog(
            customer_id=customer.id,
            staff_id=staff.id,
            call_type=call_type,
            category=category,
            priority=priority,
            summary=summary,
            status=status,
            concern_category=concern_category,
            outbound_reason=outbound_reason,
            call_started_at=call_started_at,
            shift_code=compute_shift(call_started_at.replace(tzinfo=timezone.utc)),
        )
        db.session.add(call_log)
        db.session.flush()
        call_log.reference_number = generate_reference_number(call_log.id)
        # Preserve legacy call behavior unless the caller submits Okoa category
        # metadata; new Okoa calls are automatically escalated per business rules.
        if concern_category or outbound_reason:
            escalate, department = should_escalate(
                concern_category or outbound_reason, priority, payload.get("outcome") or summary
            )
            if escalate:
                _record_okoa_escalation(call_log, department, summary)
        if due_date:
            db.session.add(CallFollowUp(
                call_log_id=call_log.id,
                assigned_to=staff.id,
                due_date=due_date,
                notes=follow_up_notes.strip() or None if follow_up_notes else summary,
            ))
        db.session.commit()
        return jsonify({"data": _call_log_dict(call_log, include_follow_ups=True)}), 201
    except IntegrityError:
        db.session.rollback()
        return _error("Unable to create the call log because the customer record changed. Please retry.", 409)
    except SQLAlchemyError:
        db.session.rollback()
        current_app.logger.exception("Customer care call log creation failed")
        return _error("Unable to create the call log right now.", 500)


@customer_care_bp.get("/logs/<int:log_id>")
@jwt_required()
def get_call_log(log_id):
    if not _current_staff():
        return _error("Active staff account not found", 403)
    call_log = _loaded_call_log_query(include_follow_ups=True).filter_by(id=log_id).first()
    if not call_log:
        return _error("Call log not found", 404)
    return jsonify({"data": _call_log_dict(call_log, include_follow_ups=True)})


@customer_care_bp.patch("/logs/<int:log_id>")
@jwt_required()
def update_call_log(log_id):
    staff = _current_staff()
    if not staff:
        return _error("Active staff account not found", 403)
    payload = _payload()
    if payload is None:
        return _error("A JSON request body is required")
    allowed_fields = {"summary", "category", "status"}
    if not payload or set(payload) - allowed_fields:
        return _error("Only summary, category, and status can be updated")
    call_log = _loaded_call_log_query(include_follow_ups=True).filter_by(id=log_id).first()
    if not call_log:
        return _error("Call log not found", 404)
    for field in allowed_fields.intersection(payload):
        value = payload[field]
        if not isinstance(value, str) or not value.strip():
            return _error(f"{field.replace('_', ' ').capitalize()} must be non-empty text")
        value = value.strip()
        if field == "status" and value not in STATUSES:
            return _error("Status must be Resolved, Pending Follow-up, or Escalated")
        if field == "category" and len(value) > 80:
            return _error("Category must not exceed 80 characters")
        if field == "summary" and len(value) > 10000:
            return _error("Summary must not exceed 10000 characters")
        setattr(call_log, field, value)
    if call_log.status == "Resolved" and call_log.requires_escalation:
        now = datetime.now(timezone.utc).replace(tzinfo=None)
        for escalation in Escalation.query.filter_by(call_id=call_log.id, status="open").all():
            escalation.status = "resolved"
            escalation.resolved_at = now
            escalation.resolved_by = staff.id
        call_log.escalation_resolved = True
    error_response = _commit_or_error()
    if error_response:
        return error_response
    return jsonify({"data": _call_log_dict(call_log, include_follow_ups=True)})


@customer_care_bp.get("/customers")
@jwt_required()
def list_customers():
    if not _current_staff():
        return _error("Active staff account not found", 403)
    try:
        page, per_page = _page_values()
    except ValueError as exc:
        return _error(str(exc))

    try:
        query = _filtered_customers(Customer.query, request.args)
    except ValueError as exc:
        return _error(str(exc), 422)
    sort_key = request.args.get("sort_by", request.args.get("sort", "name")).strip()
    sort_field = CUSTOMER_SORT_FIELDS.get(sort_key)
    sort_order = request.args.get(
        "sort_order", request.args.get("direction", "asc")
    ).strip().lower()
    if not sort_field or sort_order not in {"asc", "desc"}:
        return _error("sort_by or sort_order is invalid", 422)
    sort_field = sort_field.desc() if sort_order == "desc" else sort_field.asc()
    all_customers = query.order_by(sort_field, Customer.id.asc()).all()
    all_customers = _filter_tag_matches(all_customers, request.args.get("tag"))
    total = len(all_customers)
    start = (page - 1) * per_page
    customers = all_customers[start:start + per_page]
    counts = dict(
        db.session.query(CallLog.customer_id, func.count(CallLog.id))
        .filter(CallLog.customer_id.in_([customer.id for customer in customers]))
        .group_by(CallLog.customer_id)
        .all()
    ) if customers else {}
    return jsonify({
        "data": [_customer_dict(customer, counts.get(customer.id, 0)) for customer in customers],
        "pagination": {
            "page": page,
            "per_page": per_page,
            "total": total,
            "pages": (total + per_page - 1) // per_page,
        },
    })


def _filtered_customers(query, params, include_deleted=False):
    archived = params.get("archived", "").strip().lower()
    if archived and archived not in {"true", "false"}:
        raise ValueError("archived must be true or false")
    if archived:
        query = query.filter(Customer.is_deleted.is_(archived == "true"))
    elif not include_deleted:
        query = query.filter(Customer.is_deleted.is_(False))
    for key, column in (
        ("caller_type", Customer.caller_type),
        ("store_number", Customer.store_number),
    ):
        value = params.get(key, "").strip()
        if value:
            if key == "caller_type" and value not in CALLER_TYPES:
                raise ValueError("caller_type must be agent, sub_agent, sales_rep, or potential_client")
            query = query.filter(column == value)
    for key, column in (
        ("customer_category", Customer.customer_category),
        ("category", Customer.customer_category),
        ("customer_status", Customer.customer_status),
        ("status", Customer.customer_status),
    ):
        value = params.get(key, "").strip()
        if value:
            query = query.filter(column == value)
    location = params.get("location", "").strip()
    if location:
        query = query.filter(Customer.location.ilike(f"%{location}%"))
    consent = params.get("messaging_consent", "").strip().lower()
    if consent:
        if consent not in {"true", "false"}:
            raise ValueError("messaging_consent must be true or false")
        query = query.filter(Customer.messaging_consent.is_(consent == "true"))
    search = params.get("q", "").strip()
    if search:
        pattern = f"%{search}%"
        query = query.filter(or_(
            Customer.name.ilike(pattern),
            Customer.phone_number.ilike(pattern),
            Customer.alternative_phone.ilike(pattern),
            Customer.email.ilike(pattern),
            Customer.company.ilike(pattern),
            Customer.location.ilike(pattern),
        ))
    return query


def _filter_tag_matches(customers, tag):
    if not tag:
        return customers
    expected = tag.strip().casefold()
    return [
        customer for customer in customers
        if expected in {str(value).strip().casefold() for value in (customer.customer_tags or [])}
    ]


def _clean_customer_tags(value):
    if value is None:
        return []
    if not isinstance(value, list):
        raise ValueError("tags must be a list")
    tags = []
    for tag in value:
        if not isinstance(tag, str) or not tag.strip():
            raise ValueError("tags must contain non-empty text values")
        cleaned = tag.strip()
        if len(cleaned) > 80:
            raise ValueError("tags must not exceed 80 characters")
        if cleaned.casefold() not in {item.casefold() for item in tags}:
            tags.append(cleaned)
    return tags


def _apply_customer_profile(customer, payload, creating=False, allow_consent=True):
    aliases = {
        "category": "customer_category",
        "status": "customer_status",
        "tags": "customer_tags",
    }
    allowed = {
        "name", "phone_number", "email", "company", "caller_type",
        "customer_category", "customer_status", "location", "alternative_phone",
        "customer_tags", "tags", "communication_preferences", "messaging_consent",
        "agent_name", "agent_number", "store_number",
    }
    unknown = set(payload) - allowed - {"category", "status"}
    if unknown:
        raise ValueError("Unsupported customer fields: " + ", ".join(sorted(unknown)))
    if "messaging_consent" in payload and not allow_consent:
        raise ValueError("Use the SMS consent endpoint to change messaging_consent")
    normalized = {aliases.get(key, key): value for key, value in payload.items()}
    if creating and not str(normalized.get("name") or "").strip():
        raise ValueError("Customer name is required")
    if creating and not str(normalized.get("phone_number") or "").strip():
        raise ValueError("Phone number is required")
    lengths = {
        "name": 160, "phone_number": 40, "email": 255, "company": 160,
        "caller_type": 40, "customer_category": 80, "customer_status": 30,
        "location": 255, "alternative_phone": 40, "agent_name": 160,
        "agent_number": 80, "store_number": 80,
    }
    for field, max_length in lengths.items():
        if field not in normalized:
            continue
        value = normalized[field]
        if value is None and field not in {"email", "company", "caller_type", "customer_category",
                                            "location", "alternative_phone", "agent_name",
                                            "agent_number", "store_number"}:
            raise ValueError(f"{field} is required")
        value = str(value).strip() if value is not None else None
        if field in {"name", "phone_number", "customer_status"} and not value:
            raise ValueError(f"{field} is required")
        if value and len(value) > max_length:
            raise ValueError(f"{field} must not exceed {max_length} characters")
        if field == "caller_type" and value and value not in CALLER_TYPES:
            raise ValueError("caller_type must be agent, sub_agent, sales_rep, or potential_client")
        if field == "customer_status" and value not in CUSTOMER_STATUSES:
            raise ValueError("customer_status must be Active or Inactive")
        setattr(customer, field, value)
    if "customer_tags" in normalized:
        customer.customer_tags = _clean_customer_tags(normalized["customer_tags"])
    if "communication_preferences" in normalized:
        preferences = normalized["communication_preferences"]
        if not isinstance(preferences, dict):
            raise ValueError("communication_preferences must be an object")
        preferences = dict(preferences)
        preferences["sms"] = bool(customer.messaging_consent)
        customer.communication_preferences = preferences
    if "messaging_consent" in normalized:
        if type(normalized["messaging_consent"]) is not bool:
            raise ValueError("messaging_consent must be true or false")
        customer.messaging_consent = normalized["messaging_consent"]
        preferences = dict(customer.communication_preferences or {})
        preferences["sms"] = customer.messaging_consent
        customer.communication_preferences = preferences
    elif creating:
        # Consent is never inferred from profile creation or an import row.
        customer.messaging_consent = False
        customer.communication_preferences = dict(customer.communication_preferences or {})
        customer.communication_preferences["sms"] = False


@customer_care_bp.get("/customers/ids")
@jwt_required()
def list_customer_ids():
    if not _current_staff():
        return _error("Active staff account not found", 403)
    try:
        customers = _filtered_customers(Customer.query, request.args).all()
    except ValueError as exc:
        return _error(str(exc), 422)
    customers = _filter_tag_matches(customers, request.args.get("tag"))
    ids = sorted(customer.id for customer in customers)
    return jsonify({"data": ids, "total": len(ids)})


@customer_care_bp.post("/customers")
@jwt_required()
def create_customer():
    if not _current_staff():
        return _error("Active staff account not found", 403)
    payload = _payload()
    if payload is None:
        return _error("A JSON request body is required", 422)
    customer = Customer()
    try:
        _apply_customer_profile(customer, payload, creating=True)
    except ValueError as exc:
        return _error(str(exc), 422)
    db.session.add(customer)
    error_response = _commit_or_error()
    if error_response:
        return error_response
    return jsonify({"data": _customer_dict(customer)}), 201


@customer_care_bp.patch("/customers/<int:customer_id>")
@jwt_required()
def update_customer(customer_id):
    if not _current_staff():
        return _error("Active staff account not found", 403)
    customer = db.session.get(Customer, customer_id)
    if not customer or customer.is_deleted:
        return _error("Customer not found", 404)
    payload = _payload()
    if payload is None:
        return _error("A JSON request body is required", 422)
    try:
        _apply_customer_profile(customer, payload, allow_consent=False)
    except ValueError as exc:
        return _error(str(exc), 422)
    error_response = _commit_or_error()
    if error_response:
        return error_response
    return jsonify({"data": _customer_dict(customer)})


@customer_care_bp.delete("/customers/<int:customer_id>")
@jwt_required()
def delete_customer(customer_id):
    if not _current_staff():
        return _error("Active staff account not found", 403)
    customer = db.session.get(Customer, customer_id)
    if not customer:
        return _error("Customer not found", 404)
    customer.is_deleted = True
    error_response = _commit_or_error()
    if error_response:
        return error_response
    return jsonify({"data": {"deleted": True, "id": customer.id}})


@customer_care_bp.post("/customers/bulk")
@jwt_required()
def bulk_update_customers():
    if not _current_staff():
        return _error("Active staff account not found", 403)
    payload = _payload()
    if payload is None:
        return _error("A JSON request body is required", 422)
    customer_ids = payload.get("customer_ids")
    action = payload.get("action")
    if not isinstance(customer_ids, list) or not customer_ids or len(customer_ids) > 1000:
        return _error("customer_ids must contain between 1 and 1000 customer identifiers", 422)
    if any(isinstance(value, bool) or not str(value).isascii() or not str(value).isdecimal()
           or int(value) <= 0 for value in customer_ids):
        return _error("customer_ids must contain valid customer identifiers", 422)
    customer_ids = list(dict.fromkeys(int(value) for value in customer_ids))
    customers = Customer.query.filter(Customer.id.in_(customer_ids)).all()
    if len(customers) != len(customer_ids):
        return _error("One or more selected customers were not found", 404)
    if action in {"activate", "deactivate"}:
        for customer in customers:
            customer.customer_status = "Active" if action == "activate" else "Inactive"
    elif action in {"add_tags", "remove_tags"}:
        try:
            incoming = _clean_customer_tags(payload.get("tags"))
        except ValueError as exc:
            return _error(str(exc), 422)
        incoming_keys = {tag.casefold() for tag in incoming}
        for customer in customers:
            current = customer.customer_tags or []
            if action == "add_tags":
                merged = {str(tag).casefold(): str(tag) for tag in current}
                merged.update({tag.casefold(): tag for tag in incoming})
                customer.customer_tags = list(merged.values())
            else:
                customer.customer_tags = [
                    str(tag) for tag in current if str(tag).casefold() not in incoming_keys
                ]
    elif action in {"archive", "delete", "restore"}:
        for customer in customers:
            customer.is_deleted = action in {"archive", "delete"}
    elif action == "permanent_delete":
        for customer in customers:
            CustomerCareSmsRecipient.query.filter_by(customer_id=customer.id).update(
                {"customer_id": None}, synchronize_session=False
            )
            LoanSnapshot.query.filter_by(customer_id=customer.id).delete(
                synchronize_session=False
            )
            for call_log in CallLog.query.filter_by(customer_id=customer.id).all():
                db.session.delete(call_log)
            db.session.delete(customer)
    else:
        return _error("Unsupported bulk action", 422)
    error_response = _commit_or_error()
    if error_response:
        return error_response
    return jsonify({"data": {"updated": len(customers)}})


@customer_care_bp.post("/customers/import")
@jwt_required()
def import_customers():
    if not _current_staff():
        return _error("Active staff account not found", 403)
    payload = _payload()
    rows = payload.get("rows") if payload else None
    if not isinstance(rows, list) or not rows or len(rows) > 1000:
        return _error("rows must contain between 1 and 1000 customers", 422)
    known_phones = {
        phone for (phone,) in db.session.query(Customer.phone_number).all()
    }
    imported = []
    errors = []
    skipped = 0
    for row_number, row in enumerate(rows, start=2):
        if not isinstance(row, dict):
            errors.append({"row": row_number, "message": "Row must contain column values"})
            continue
        row_data = dict(row)
        if "name" not in row_data and "full_name" in row_data:
            row_data["name"] = row_data.pop("full_name")
        if "phone_number" not in row_data and "phone" in row_data:
            row_data["phone_number"] = row_data.pop("phone")
        if "category" not in row_data and "customer_category" in row_data:
            row_data["category"] = row_data.pop("customer_category")
        if "status" not in row_data and "customer_status" in row_data:
            row_data["status"] = row_data.pop("customer_status")
        raw_tags = row_data.get("tags", row_data.get("customer_tags", []))
        if isinstance(raw_tags, str):
            row_data["tags"] = [tag.strip() for tag in re.split(r"[,;]", raw_tags) if tag.strip()]
            row_data.pop("customer_tags", None)
        phone = str(row_data.get("phone_number") or "").strip()
        if phone in known_phones:
            skipped += 1
            errors.append({"row": row_number, "message": "Phone number already exists"})
            continue
        if "messaging_consent" in row_data and type(row_data["messaging_consent"]) is not bool:
            normalized = str(row_data["messaging_consent"]).strip().lower()
            consent_values = {
                "true": True, "yes": True, "1": True, "consented": True,
                "false": False, "no": False, "0": False, "no consent": False,
            }
            if normalized not in consent_values:
                errors.append({"row": row_number, "message": "messaging_consent must be true/false or yes/no"})
                continue
            row_data["messaging_consent"] = consent_values[normalized]
        if isinstance(row_data.get("communication_preferences"), str):
            try:
                row_data["communication_preferences"] = json.loads(
                    row_data["communication_preferences"]
                )
            except json.JSONDecodeError:
                errors.append({"row": row_number, "message": "communication_preferences must contain valid JSON"})
                continue
        customer = Customer()
        try:
            _apply_customer_profile(customer, row_data, creating=True)
        except ValueError as exc:
            errors.append({"row": row_number, "message": str(exc)})
            continue
        imported.append(customer)
        known_phones.add(customer.phone_number)
    try:
        db.session.add_all(imported)
        db.session.commit()
    except SQLAlchemyError:
        db.session.rollback()
        current_app.logger.exception("Unable to import Customer Care customers")
        return _error("Unable to import customers. No records were imported.", 500)
    return jsonify({"data": {
        "imported": len(imported),
        "skipped": skipped,
        "errors": errors,
    }})


def _validate_segment_rules(rules):
    if not isinstance(rules, dict):
        raise ValueError("Segment rules must be an object")
    aliases = {
        "category": "customer_category",
        "status": "customer_status",
        "recipient_ids": "customer_ids",
    }
    normalized = {aliases.get(key, key): value for key, value in rules.items()}
    allowed = {
        "customer_category", "customer_status", "caller_type", "location",
        "store_number", "tags", "messaging_consent", "customer_ids",
    }
    unknown = set(normalized) - allowed
    if unknown:
        raise ValueError("Unsupported segment rules: " + ", ".join(sorted(unknown)))
    for key in ("customer_category", "customer_status", "caller_type", "location", "store_number"):
        value = normalized.get(key)
        if value is not None and (not isinstance(value, str) or not value.strip()):
            raise ValueError(f"{key} must be non-empty text")
    if normalized.get("customer_status") and normalized["customer_status"] not in CUSTOMER_STATUSES:
        raise ValueError("customer_status must be Active or Inactive")
    if normalized.get("caller_type") and normalized["caller_type"] not in CALLER_TYPES:
        raise ValueError("caller_type is invalid")
    if "messaging_consent" in normalized and type(normalized["messaging_consent"]) is not bool:
        raise ValueError("messaging_consent must be true or false")
    if "tags" in normalized:
        normalized["tags"] = _clean_customer_tags(normalized["tags"])
    if "customer_ids" in normalized:
        ids = normalized["customer_ids"]
        if not isinstance(ids, list) or any(
            isinstance(value, bool) or not str(value).isascii()
            or not str(value).isdecimal() or int(value) <= 0 for value in ids
        ):
            raise ValueError("customer_ids must be a list of valid customer identifiers")
        normalized["customer_ids"] = list(dict.fromkeys(int(value) for value in ids))
    return normalized


def _segment_customers(rules):
    normalized = _validate_segment_rules(rules or {})
    query = Customer.query.filter(Customer.is_deleted.is_(False))
    for key, column in (
        ("customer_category", Customer.customer_category),
        ("customer_status", Customer.customer_status),
        ("caller_type", Customer.caller_type),
        ("store_number", Customer.store_number),
    ):
        if normalized.get(key):
            query = query.filter(column == normalized[key])
    if normalized.get("location"):
        query = query.filter(Customer.location.ilike(f"%{normalized['location']}%"))
    if "messaging_consent" in normalized:
        query = query.filter(Customer.messaging_consent.is_(normalized["messaging_consent"]))
    if normalized.get("customer_ids"):
        query = query.filter(Customer.id.in_(normalized["customer_ids"]))
    customers = query.order_by(Customer.id.asc()).all()
    required_tags = {tag.casefold() for tag in normalized.get("tags", [])}
    if required_tags:
        customers = [
            customer for customer in customers
            if required_tags.issubset({
                str(tag).strip().casefold() for tag in (customer.customer_tags or [])
            })
        ]
    return customers


def _customer_segment_dict(segment):
    return {
        "id": segment.id,
        "name": segment.name,
        "description": segment.description,
        "rules": segment.rules or {},
        "recipient_count": len(_segment_customers(segment.rules or {})),
        "created_at": segment.created_at.isoformat(),
        "updated_at": segment.updated_at.isoformat(),
    }


@customer_care_bp.route("/segments", methods=["GET", "POST"])
@jwt_required()
def customer_segments():
    staff = _current_staff()
    if not staff:
        return _error("Active staff account not found", 403)
    if request.method == "GET":
        segments = CustomerCareCustomerSegment.query.order_by(
            CustomerCareCustomerSegment.updated_at.desc(),
            CustomerCareCustomerSegment.id.desc(),
        ).all()
        return jsonify({"data": [_customer_segment_dict(segment) for segment in segments]})
    payload = _payload()
    if payload is None:
        return _error("A JSON request body is required", 422)
    name = str(payload.get("name") or "").strip()
    description = str(payload.get("description") or "").strip() or None
    if not name or len(name) > 160:
        return _error("Segment name is required and must not exceed 160 characters", 422)
    if description and len(description) > 500:
        return _error("description must not exceed 500 characters", 422)
    try:
        rules = _validate_segment_rules(payload.get("rules"))
    except ValueError as exc:
        return _error(str(exc), 422)
    segment = CustomerCareCustomerSegment(
        name=name,
        description=description,
        rules=rules,
        created_by_id=staff.id,
    )
    db.session.add(segment)
    error_response = _commit_or_error()
    if error_response:
        return error_response
    return jsonify({"data": _customer_segment_dict(segment)}), 201


@customer_care_bp.post("/segments/import")
@jwt_required()
def import_customer_segments():
    staff = _current_staff()
    if not staff:
        return _error("Active staff account not found", 403)
    payload = _payload()
    rows = payload.get("rows") if payload else None
    if not isinstance(rows, list) or not rows or len(rows) > 1000:
        return _error("rows must contain between 1 and 1000 segments", 422)
    segments = []
    errors = []
    for row_number, row in enumerate(rows, start=2):
        if not isinstance(row, dict):
            errors.append({"row": row_number, "message": "Row must contain column values"})
            continue
        name = str(row.get("name") or "").strip()
        description = str(row.get("description") or "").strip() or None
        if not name or len(name) > 160:
            errors.append({"row": row_number, "message": "name is required and must not exceed 160 characters"})
            continue
        if description and len(description) > 500:
            errors.append({"row": row_number, "message": "description must not exceed 500 characters"})
            continue
        raw_rules = row.get("rules")
        if isinstance(raw_rules, str) and raw_rules.strip():
            try:
                raw_rules = json.loads(raw_rules)
            except json.JSONDecodeError:
                errors.append({"row": row_number, "message": "rules must contain valid JSON"})
                continue
        if raw_rules in (None, ""):
            raw_rules = {}
            for key in (
                "customer_status", "status", "customer_category", "category",
                "caller_type", "location", "store_number",
            ):
                if row.get(key) not in (None, ""):
                    raw_rules[key] = row[key]
            consent = row.get("messaging_consent")
            if consent not in (None, ""):
                if isinstance(consent, bool):
                    raw_rules["messaging_consent"] = consent
                else:
                    normalized_consent = str(consent).strip().lower()
                    consent_values = {
                        "true": True, "yes": True, "1": True,
                        "false": False, "no": False, "0": False,
                    }
                    if normalized_consent not in consent_values:
                        errors.append({"row": row_number, "message": "messaging_consent must be true/false or yes/no"})
                        continue
                    raw_rules["messaging_consent"] = consent_values[normalized_consent]
            tags = row.get("tags")
            if isinstance(tags, str):
                raw_rules["tags"] = [tag.strip() for tag in re.split(r"[,;]", tags) if tag.strip()]
            elif isinstance(tags, list):
                raw_rules["tags"] = tags
            elif tags not in (None, ""):
                errors.append({"row": row_number, "message": "tags must be comma-separated text"})
                continue
            ids = row.get("customer_ids", row.get("recipient_ids"))
            if ids not in (None, ""):
                if isinstance(ids, str):
                    try:
                        ids = json.loads(ids)
                    except json.JSONDecodeError:
                        ids = [item.strip() for item in ids.split(",") if item.strip()]
                raw_rules["customer_ids"] = ids
        try:
            rules = _validate_segment_rules(raw_rules)
        except ValueError as exc:
            errors.append({"row": row_number, "message": str(exc)})
            continue
        segments.append(CustomerCareCustomerSegment(
            name=name,
            description=description,
            rules=rules,
            created_by_id=staff.id,
        ))
    try:
        db.session.add_all(segments)
        db.session.commit()
    except SQLAlchemyError:
        db.session.rollback()
        current_app.logger.exception("Unable to import Customer Care segments")
        return _error("Unable to import segments. No records were imported.", 500)
    return jsonify({"data": {"imported": len(segments), "skipped": 0, "errors": errors}})


@customer_care_bp.route("/segments/<int:segment_id>", methods=["PATCH", "DELETE"])
@jwt_required()
def customer_segment_detail(segment_id):
    if not _current_staff():
        return _error("Active staff account not found", 403)
    segment = db.session.get(CustomerCareCustomerSegment, segment_id)
    if not segment:
        return _error("Segment not found", 404)
    if request.method == "DELETE":
        db.session.delete(segment)
        error_response = _commit_or_error()
        if error_response:
            return error_response
        return jsonify({"data": {"deleted": True}})
    payload = _payload()
    if payload is None:
        return _error("A JSON request body is required", 422)
    if "name" in payload:
        name = str(payload["name"] or "").strip()
        if not name or len(name) > 160:
            return _error("Segment name is required and must not exceed 160 characters", 422)
        segment.name = name
    if "description" in payload:
        description = str(payload["description"] or "").strip() or None
        if description and len(description) > 500:
            return _error("description must not exceed 500 characters", 422)
        segment.description = description
    if "rules" in payload:
        try:
            segment.rules = _validate_segment_rules(payload["rules"])
        except ValueError as exc:
            return _error(str(exc), 422)
    error_response = _commit_or_error()
    if error_response:
        return error_response
    return jsonify({"data": _customer_segment_dict(segment)})


@customer_care_bp.get("/segments/<int:segment_id>/recipients")
@jwt_required()
def customer_segment_recipients(segment_id):
    if not _current_staff():
        return _error("Active staff account not found", 403)
    segment = db.session.get(CustomerCareCustomerSegment, segment_id)
    if not segment:
        return _error("Segment not found", 404)
    recipients = _segment_customers(segment.rules or {})
    return jsonify({
        "data": [_customer_dict(customer) for customer in recipients],
        "total": len(recipients),
    })


@customer_care_bp.get("/customers/<int:customer_id>")
@jwt_required()
def get_customer(customer_id):
    if not _current_staff():
        return _error("Active staff account not found", 403)
    customer = Customer.query.filter_by(id=customer_id).first()
    if not customer or customer.is_deleted:
        return _error("Customer not found", 404)
    call_logs = _loaded_call_log_query(include_follow_ups=True).filter_by(customer_id=customer.id).order_by(
        CallLog.created_at.desc(), CallLog.id.desc()
    ).all()
    return jsonify({
        "data": {
            **_customer_dict(customer, len(call_logs)),
            "call_logs": [_call_log_dict(item, include_follow_ups=True) for item in call_logs],
        }
    })


@customer_care_bp.patch("/customers/<int:customer_id>/sms-consent")
@jwt_required()
def update_customer_sms_consent(customer_id):
    staff = _current_staff()
    if not staff:
        return _error("Active staff account not found", 403)
    customer = db.session.get(Customer, customer_id)
    if not customer or customer.is_deleted:
        return _error("Customer not found", 404)
    payload = _payload()
    if payload is None:
        return _error("A JSON request body is required", 422)
    try:
        _apply_customer_consent(customer, staff, payload)
    except PermissionError as error:
        return _error(str(error), 403)
    except ValueError as error:
        return _error(str(error), 422)
    error_response = _commit_or_error()
    if error_response:
        return error_response
    return jsonify({"data": _customer_dict(customer)})


@customer_care_bp.post("/customers/sms-preview")
@jwt_required()
def preview_customer_sms_campaign():
    if not _current_staff():
        return _error("Active staff account not found", 403)
    payload = _payload()
    if payload is None:
        return _error("A JSON request body is required", 422)
    try:
        customer_ids = _parse_customer_sms_ids(payload)
        message_template = _validate_customer_sms_template(
            payload.get("message_template")
        )
    except ValueError as error:
        return _error(str(error), 422)

    customers = Customer.query.filter(Customer.id.in_(customer_ids)).all()
    by_id = {customer.id: customer for customer in customers}
    if set(by_id) != set(customer_ids):
        return _error("One or more selected customers were not found", 404)

    previews = []
    skipped = []
    for customer_id in customer_ids:
        customer = by_id[customer_id]
        phone, reason = _customer_sms_eligibility(customer)
        if reason:
            skipped.append({
                "customer_id": customer.id,
                "name": customer.name,
                "reason": reason,
            })
            continue
        previews.append({
            "customer_id": customer.id,
            "name": customer.name,
            "phone": phone,
            "message": _customer_sms_message(message_template, customer),
        })
    return jsonify({"data": {
        "recipient_count": len(previews),
        "skipped_count": len(skipped),
        "previews": previews[:20],
        "skipped": skipped,
    }})


@customer_care_bp.post("/customers/sms-campaigns")
@jwt_required()
def create_customer_sms_campaign():
    staff = _current_staff()
    if not staff:
        return _error("Active staff account not found", 403)
    payload = _payload()
    if payload is None:
        return _error("A JSON request body is required", 422)
    try:
        customer_ids = _parse_customer_sms_ids(payload)
        message_template = _validate_customer_sms_template(
            payload.get("message_template")
        )
    except ValueError as error:
        return _error(str(error), 422)

    customers = Customer.query.filter(Customer.id.in_(customer_ids)).all()
    by_id = {customer.id: customer for customer in customers}
    if set(by_id) != set(customer_ids):
        return _error("One or more selected customers were not found", 404)

    eligible = []
    for customer_id in customer_ids:
        customer = by_id[customer_id]
        phone, reason = _customer_sms_eligibility(customer)
        if not reason:
            eligible.append((customer, phone))
    if not eligible:
        return _error("No selected customers have recorded SMS consent and a valid phone number", 422)

    campaign = CustomerCareSmsCampaign(
        name=(str(payload.get("name") or "").strip()[:160]
              or f"Customer Care SMS {datetime.now(timezone.utc).strftime('%Y-%m-%d %H:%M')} UTC"),
        message_template=message_template,
        status="QUEUED",
        recipient_count=len(eligible),
        created_by_id=staff.id,
    )
    db.session.add(campaign)
    db.session.flush()
    for customer, phone in eligible:
        db.session.add(CustomerCareSmsRecipient(
            campaign_id=campaign.id,
            customer_id=customer.id,
            snapshot_name=customer.name,
            snapshot_phone=phone,
            personalized_message=_customer_sms_message(message_template, customer),
            status="PENDING",
        ))
    db.session.commit()

    from app.tasks_customer_care_sms import send_customer_care_sms_delivery

    recipients = campaign.recipients
    for recipient in recipients:
        recipient.status = "QUEUED"
        db.session.commit()
        try:
            send_customer_care_sms_delivery.apply_async(args=[recipient.id])
        except Exception as error:
            current_app.logger.exception(
                "Unable to queue Customer Care SMS recipient %s",
                recipient.id,
            )
            recipient.status = "FAILED"
            recipient.last_error = f"Unable to queue SMS delivery: {error}"[:1000]
            db.session.commit()

    campaign = db.session.get(CustomerCareSmsCampaign, campaign.id)
    campaign.recipients
    return jsonify({
        "data": _customer_sms_campaign_dict(campaign, include_recipients=True),
    }), 202


@customer_care_bp.get("/customers/sms-campaigns/<int:campaign_id>")
@jwt_required()
def get_customer_sms_campaign(campaign_id):
    staff = _current_staff()
    if not staff:
        return _error("Active staff account not found", 403)
    campaign = CustomerCareSmsCampaign.query.filter_by(
        id=campaign_id,
        created_by_id=staff.id,
    ).first()
    if not campaign:
        return _error("SMS campaign not found", 404)
    return jsonify({
        "data": _customer_sms_campaign_dict(campaign, include_recipients=True),
    })


@customer_care_bp.route("/templates", methods=["GET", "POST"])
@jwt_required()
def customer_care_templates():
    staff = _current_staff()
    if not staff:
        return _error("Active staff account not found", 403)
    if request.method == "GET":
        templates = CustomerCareMessageTemplate.query.order_by(
            CustomerCareMessageTemplate.updated_at.desc(),
            CustomerCareMessageTemplate.id.desc(),
        ).all()
        return jsonify({"data": [_customer_care_template_dict(item) for item in templates]})

    payload = _payload()
    if payload is None:
        return _error("A JSON request body is required", 422)
    name = str(payload.get("name") or "").strip()
    channel = str(payload.get("channel") or "SMS").strip().upper()
    try:
        body = _validate_customer_sms_template(payload.get("body") or payload.get("message"))
    except ValueError as exc:
        return _error(str(exc), 422)
    if not name or len(name) > 160:
        return _error("Template name is required and must not exceed 160 characters", 422)
    if channel != "SMS":
        return _error("Only SMS templates are currently supported", 422)
    template = CustomerCareMessageTemplate(
        name=name,
        channel=channel,
        body=body,
        created_by_id=staff.id,
    )
    db.session.add(template)
    error_response = _commit_or_error()
    if error_response:
        return error_response
    return jsonify({"data": _customer_care_template_dict(template)}), 201


@customer_care_bp.post("/templates/import")
@jwt_required()
def import_customer_care_templates():
    staff = _current_staff()
    if not staff:
        return _error("Active staff account not found", 403)
    payload = _payload()
    rows = payload.get("rows") if payload else None
    if not isinstance(rows, list) or not rows or len(rows) > 1000:
        return _error("rows must contain between 1 and 1000 templates", 422)
    templates = []
    errors = []
    for row_number, row in enumerate(rows, start=2):
        if not isinstance(row, dict):
            errors.append({"row": row_number, "message": "Row must contain column values"})
            continue
        name = str(row.get("name") or "").strip()
        channel = str(row.get("channel") or "SMS").strip().upper()
        if not name or len(name) > 160:
            errors.append({"row": row_number, "message": "name is required and must not exceed 160 characters"})
            continue
        if channel != "SMS":
            errors.append({"row": row_number, "message": "Only SMS templates are currently supported"})
            continue
        try:
            body = _validate_customer_sms_template(row.get("body") or row.get("message"))
        except ValueError as exc:
            errors.append({"row": row_number, "message": str(exc)})
            continue
        templates.append(CustomerCareMessageTemplate(
            name=name,
            channel=channel,
            body=body,
            created_by_id=staff.id,
        ))
    try:
        db.session.add_all(templates)
        db.session.commit()
    except SQLAlchemyError:
        db.session.rollback()
        current_app.logger.exception("Unable to import Customer Care SMS templates")
        return _error("Unable to import templates. No records were imported.", 500)
    return jsonify({"data": {"imported": len(templates), "skipped": 0, "errors": errors}})


@customer_care_bp.route("/templates/<int:template_id>", methods=["PATCH", "DELETE"])
@jwt_required()
def customer_care_template_detail(template_id):
    if not _current_staff():
        return _error("Active staff account not found", 403)
    template = db.session.get(CustomerCareMessageTemplate, template_id)
    if not template:
        return _error("Template not found", 404)
    if request.method == "DELETE":
        db.session.delete(template)
        error_response = _commit_or_error()
        if error_response:
            return error_response
        return jsonify({"data": {"deleted": True}})
    payload = _payload()
    if payload is None:
        return _error("A JSON request body is required", 422)
    if set(payload) - {"name", "body", "channel"}:
        return _error("Only name, body, and channel can be updated", 422)
    if "name" in payload:
        name = str(payload["name"] or "").strip()
        if not name or len(name) > 160:
            return _error("Template name is required and must not exceed 160 characters", 422)
        template.name = name
    if "body" in payload:
        try:
            template.body = _validate_customer_sms_template(payload["body"])
        except ValueError as exc:
            return _error(str(exc), 422)
    if "channel" in payload:
        channel = str(payload["channel"] or "").strip().upper()
        if channel != "SMS":
            return _error("Only SMS templates are currently supported", 422)
        template.channel = channel
    error_response = _commit_or_error()
    if error_response:
        return error_response
    return jsonify({"data": _customer_care_template_dict(template)})


@customer_care_bp.route("/campaigns", methods=["GET", "POST"])
@jwt_required()
def customer_care_campaigns():
    staff = _current_staff()
    if not staff:
        return _error("Active staff account not found", 403)
    if request.method == "GET":
        campaigns = CustomerCareSmsCampaign.query.order_by(
            CustomerCareSmsCampaign.updated_at.desc(),
            CustomerCareSmsCampaign.id.desc(),
        ).all()
        return jsonify({"data": [
            _customer_sms_campaign_dict(campaign) for campaign in campaigns
        ]})

    payload = _payload()
    if payload is None:
        return _error("A JSON request body is required", 422)
    name = str(payload.get("name") or "").strip()
    if not name or len(name) > 160:
        return _error("Campaign name is required and must not exceed 160 characters", 422)
    try:
        message_template = _validate_customer_sms_template(payload.get("message_template"))
        recipient_ids = _parse_campaign_customer_ids(payload)
    except ValueError as exc:
        return _error(str(exc), 422)
    raw_segment_id = payload.get("segment_id")
    segment_id = None
    if raw_segment_id not in (None, ""):
        if isinstance(raw_segment_id, bool):
            return _error("segment_id must be a saved segment ID", 422)
        try:
            segment_id = int(raw_segment_id)
        except (TypeError, ValueError):
            return _error("segment_id must be a saved segment ID", 422)
        if segment_id <= 0:
            return _error("segment_id must be a saved segment ID", 422)
        if not db.session.get(CustomerCareCustomerSegment, segment_id):
            return _error("Segment not found", 404)

    campaign = CustomerCareSmsCampaign(
        name=name,
        message_template=message_template,
        status="DRAFT",
        segment_id=segment_id,
        timezone_name="Africa/Nairobi",
        created_by_id=staff.id,
    )
    db.session.add(campaign)
    try:
        db.session.flush()
        candidates = _campaign_customer_candidates(campaign, {"recipient_ids": recipient_ids})
        if len(candidates) > MAX_SMS_CAMPAIGN_RECIPIENTS:
            db.session.rollback()
            return _error(
                f"Campaigns support at most {MAX_SMS_CAMPAIGN_RECIPIENTS} selected customers",
                422,
            )
        campaign.recipient_count = len(candidates)
        db.session.commit()
    except LookupError as exc:
        db.session.rollback()
        return _error(str(exc), 404)
    except SQLAlchemyError:
        db.session.rollback()
        current_app.logger.exception("Unable to create Customer Care SMS campaign draft")
        return _error("Unable to save the campaign right now.", 500)
    return jsonify({"data": _customer_sms_campaign_dict(campaign)}), 201


@customer_care_bp.post("/campaigns/import")
@jwt_required()
def import_customer_care_campaigns():
    staff = _current_staff()
    if not staff:
        return _error("Active staff account not found", 403)
    payload = _payload()
    rows = payload.get("rows") if payload else None
    if not isinstance(rows, list) or not rows or len(rows) > 1000:
        return _error("rows must contain between 1 and 1000 campaigns", 422)
    campaigns = []
    errors = []
    for row_number, row in enumerate(rows, start=2):
        if not isinstance(row, dict):
            errors.append({"row": row_number, "message": "Row must contain column values"})
            continue
        name = str(row.get("name") or "").strip()
        if not name or len(name) > 160:
            errors.append({"row": row_number, "message": "name is required and must not exceed 160 characters"})
            continue
        channel = str(row.get("channel") or "SMS").strip().upper()
        if channel != "SMS":
            errors.append({"row": row_number, "message": "Only SMS campaigns are currently supported"})
            continue
        try:
            message_template = _validate_customer_sms_template(
                row.get("message_template") or row.get("message")
            )
        except ValueError as exc:
            errors.append({"row": row_number, "message": str(exc)})
            continue
        raw_segment_id = row.get("segment_id")
        segment_id = None
        if raw_segment_id not in (None, ""):
            if isinstance(raw_segment_id, bool):
                errors.append({"row": row_number, "message": "segment_id must be a saved segment ID"})
                continue
            try:
                segment_id = int(raw_segment_id)
            except (TypeError, ValueError):
                errors.append({"row": row_number, "message": "segment_id must be a saved segment ID"})
                continue
            if segment_id <= 0 or not db.session.get(CustomerCareCustomerSegment, segment_id):
                errors.append({"row": row_number, "message": "Saved segment was not found"})
                continue
        campaigns.append(CustomerCareSmsCampaign(
            name=name,
            message_template=message_template,
            status="DRAFT",
            segment_id=segment_id,
            timezone_name="Africa/Nairobi",
            created_by_id=staff.id,
        ))
    try:
        db.session.add_all(campaigns)
        db.session.commit()
    except SQLAlchemyError:
        db.session.rollback()
        current_app.logger.exception("Unable to import Customer Care campaign drafts")
        return _error("Unable to import campaigns. No records were imported.", 500)
    return jsonify({"data": {
        "imported": len(campaigns),
        "skipped": 0,
        "errors": errors,
        "note": "Imported campaigns are drafts and will not send until reviewed and confirmed.",
    }})


@customer_care_bp.post("/campaigns/<int:campaign_id>/preview")
@jwt_required()
def preview_customer_care_campaign(campaign_id):
    if not _current_staff():
        return _error("Active staff account not found", 403)
    campaign = db.session.get(CustomerCareSmsCampaign, campaign_id)
    if not campaign:
        return _error("Campaign not found", 404)
    if campaign.status != "DRAFT":
        return _error("Only draft campaigns can be previewed", 409)
    payload = _payload() or {}
    try:
        candidates = _campaign_customer_candidates(campaign, payload)
    except ValueError as exc:
        return _error(str(exc), 422)
    except LookupError as exc:
        return _error(str(exc), 404)
    if len(candidates) > MAX_SMS_CAMPAIGN_RECIPIENTS:
        return _error(
            f"Campaigns support at most {MAX_SMS_CAMPAIGN_RECIPIENTS} selected customers",
            422,
        )
    eligible = []
    skipped = []
    for customer in candidates:
        phone, reason = _customer_campaign_eligibility(customer)
        if reason:
            skipped.append({
                "customer_id": customer.id,
                "name": customer.name,
                "reason": reason,
            })
            continue
        eligible.append({
            "customer_id": customer.id,
            "name": customer.name,
            "phone": phone,
            "message": _customer_sms_message(campaign.message_template, customer),
        })
    return jsonify({"data": {
        "recipient_count": len(eligible),
        "skipped_count": len(skipped),
        "previews": eligible[:20],
        "skipped": skipped,
        "estimated_sms_segments": sum(
            _sms_message_segment_count(item["message"]) for item in eligible
        ),
    }})


@customer_care_bp.post("/campaigns/<int:campaign_id>/confirm")
@jwt_required()
def confirm_customer_care_campaign(campaign_id):
    staff = _current_staff()
    if not staff:
        return _error("Active staff account not found", 403)
    campaign = db.session.get(CustomerCareSmsCampaign, campaign_id)
    if not campaign:
        return _error("Campaign not found", 404)
    if campaign.status != "DRAFT":
        return _error("Only draft campaigns can be confirmed", 409)
    payload = _payload() or {}
    try:
        candidates = _campaign_customer_candidates(campaign, payload)
    except ValueError as exc:
        return _error(str(exc), 422)
    except LookupError as exc:
        return _error(str(exc), 404)
    if len(candidates) > MAX_SMS_CAMPAIGN_RECIPIENTS:
        return _error(
            f"Campaigns support at most {MAX_SMS_CAMPAIGN_RECIPIENTS} selected customers",
            422,
        )
    scheduled_value = payload.get("scheduled_at")
    try:
        scheduled_at = _parse_customer_campaign_datetime(scheduled_value)
    except ValueError as exc:
        return _error(str(exc), 422)
    if scheduled_at and scheduled_at <= datetime.utcnow():
        return _error("scheduled_at must be in the future", 422)

    eligible = []
    for customer in candidates:
        phone, reason = _customer_campaign_eligibility(customer)
        if not reason:
            eligible.append((customer, phone))
    if not eligible:
        return _error("No eligible recipients with recorded SMS consent were found", 422)
    campaign.recipient_count = len(eligible)
    campaign.scheduled_at = scheduled_at
    campaign.timezone_name = "Africa/Nairobi"
    campaign.status = "SCHEDULED" if scheduled_at else "QUEUED"
    for customer, phone in eligible:
        db.session.add(CustomerCareSmsRecipient(
            campaign_id=campaign.id,
            customer_id=customer.id,
            snapshot_name=customer.name,
            snapshot_phone=phone,
            personalized_message=_customer_sms_message(
                campaign.message_template, customer
            ),
            status="PENDING",
        ))
    error_response = _commit_or_error()
    if error_response:
        return error_response
    return jsonify({"data": _customer_sms_campaign_dict(campaign)}), 202


@customer_care_bp.post("/campaigns/<int:campaign_id>/pause")
@jwt_required()
def pause_customer_care_campaign(campaign_id):
    if not _current_staff():
        return _error("Active staff account not found", 403)
    campaign = db.session.get(CustomerCareSmsCampaign, campaign_id)
    if not campaign:
        return _error("Campaign not found", 404)
    if campaign.status not in {"SCHEDULED", "QUEUED", "PROCESSING"}:
        return _error("Only scheduled or active campaigns can be paused", 409)
    campaign.status = "PAUSED"
    error_response = _commit_or_error()
    if error_response:
        return error_response
    return jsonify({"data": _customer_sms_campaign_dict(campaign)})


@customer_care_bp.post("/campaigns/<int:campaign_id>/cancel")
@jwt_required()
def cancel_customer_care_campaign(campaign_id):
    if not _current_staff():
        return _error("Active staff account not found", 403)
    campaign = db.session.get(CustomerCareSmsCampaign, campaign_id)
    if not campaign:
        return _error("Campaign not found", 404)
    if campaign.status in {"COMPLETED", "FAILED", "PARTIALLY_COMPLETED"}:
        return _error("Terminal campaigns cannot be cancelled", 409)
    payload = _payload() or {}
    reason = str(payload.get("reason") or "").strip()
    if len(reason) > 500:
        return _error("reason must not exceed 500 characters", 422)
    campaign.status = "CANCELLED"
    campaign.cancel_reason = reason or None
    CustomerCareSmsRecipient.query.filter_by(campaign_id=campaign.id).filter(
        CustomerCareSmsRecipient.status.in_(["PENDING", "QUEUED"])
    ).update({"status": "CANCELLED"}, synchronize_session=False)
    error_response = _commit_or_error()
    if error_response:
        return error_response
    return jsonify({"data": _customer_sms_campaign_dict(campaign)})


@customer_care_bp.get("/campaigns/<int:campaign_id>/deliveries")
@jwt_required()
def customer_care_campaign_deliveries(campaign_id):
    if not _current_staff():
        return _error("Active staff account not found", 403)
    campaign = db.session.get(CustomerCareSmsCampaign, campaign_id)
    if not campaign:
        return _error("Campaign not found", 404)
    recipients = CustomerCareSmsRecipient.query.filter_by(
        campaign_id=campaign.id
    ).order_by(CustomerCareSmsRecipient.id.asc()).all()
    return jsonify({"data": [{
        "id": item.id,
        "customer_id": item.customer_id,
        "name": item.snapshot_name,
        "snapshot_name": item.snapshot_name,
        "phone": item.snapshot_phone,
        "phone_number": item.snapshot_phone,
        "snapshot_phone": item.snapshot_phone,
        "status": item.status,
        "attempts": item.attempts,
        "last_error": item.last_error,
        "error_message": item.last_error,
        "provider_reference": item.provider_reference,
        "sent_at": item.sent_at.isoformat() if item.sent_at else None,
    } for item in recipients]})


@customer_care_bp.get("/follow-ups")
@jwt_required()
def list_follow_ups():
    staff = _current_staff()
    if not staff:
        return _error("Active staff account not found", 403)
    follow_ups = CallFollowUp.query.join(CallLog).options(
        joinedload(CallFollowUp.call_log).joinedload(CallLog.customer),
        joinedload(CallFollowUp.call_log).joinedload(CallLog.staff),
        joinedload(CallFollowUp.assignee),
    ).filter(
        CallFollowUp.assigned_to == staff.id,
        CallFollowUp.is_completed.is_(False),
    ).order_by(CallFollowUp.due_date.asc(), CallFollowUp.id.asc()).all()
    return jsonify({
        "data": [
            {
                **_follow_up_dict(item),
                "call_log": _call_log_dict(item.call_log),
            }
            for item in follow_ups
        ]
    })


@customer_care_bp.patch("/follow-ups/<int:follow_up_id>")
@jwt_required()
def complete_follow_up(follow_up_id):
    staff = _current_staff()
    if not staff:
        return _error("Active staff account not found", 403)
    payload = _payload()
    if payload is None or payload != {"is_completed": True}:
        return _error("Set is_completed to true to complete this follow-up")
    follow_up = CallFollowUp.query.filter_by(
        id=follow_up_id,
        assigned_to=staff.id,
    ).first()
    if not follow_up:
        return _error("Follow-up not found", 404)
    follow_up.is_completed = True
    error_response = _commit_or_error()
    if error_response:
        return error_response
    return jsonify({"data": _follow_up_dict(follow_up)})
