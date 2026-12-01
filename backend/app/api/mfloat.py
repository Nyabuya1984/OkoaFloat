from datetime import date, datetime, time, timedelta, timezone
from decimal import Decimal, InvalidOperation
import json
import re
from uuid import uuid4
from zoneinfo import ZoneInfo

from flask import Blueprint, current_app, jsonify, request
from flask_jwt_extended import get_jwt_identity, jwt_required
from sqlalchemy import or_, text
from sqlalchemy.exc import IntegrityError, SQLAlchemyError

from app.extensions import db
from app.models import (
    MFloatAgent,
    MFloatAgentAssignment,
    MFloatFieldVisit,
    MFloatInboundEvent,
    MFloatInteraction,
    MFloatOutboxEvent,
    MFloatFollowUpSchedule,
    MFloatUserRole,
    MFloatCustomerSegment,
    MFloatMessageTemplate,
    MFloatCampaign,
    MFloatCampaignRecipient,
    MFloatCampaignDelivery,
    User,
)
from app.services.mfloat_domain import (
    CONTACT_POLICIES,
    PIPELINE_STAGES,
    record_outbox_event,
    set_contact_policy,
    transition_agent,
)
from app.utils.rbac import is_system_admin


mfloat_bp = Blueprint("mfloat", __name__)
M_FLOAT_ROLES = {"desk_agent", "field_agent", "supervisor"}
AGENT_STATUSES = {"Registered", "Not registered", "Unknown"}
OUTREACH_STATUSES = {
    "New Lead",
    "Contacted",
    "Visit Scheduled",
    "Pledged to Buy",
    "Active Buyer",
    "Do Not Contact",
}
PAGE_SIZE_DEFAULT = 25
PAGE_SIZE_MAX = 100
DESK_OUTREACH_RESPONSES = {
    "new",
    "interested",
    "not_interested",
    "promised",
    "appointment",
    "unreachable",
    "wrong_number",
}
CUSTOMER_CARE_CATEGORIES = {
    "general_inquiries",
    "product_information",
    "how_to_purchase_mfloat",
}

_SYNC_AGENT_IDENTITIES = text("""
    INSERT IGNORE INTO mfloat_agents
        (agent_number, store_number, agent_number_key, store_number_key)
    SELECT MAX(source.agent_number), MAX(source.store_number),
           source.agent_number_key, source.store_number_key
      FROM (
          SELECT TRIM(agent_no) AS agent_number, TRIM(store_number) AS store_number,
                 LOWER(TRIM(agent_no)) AS agent_number_key,
                 LOWER(TRIM(store_number)) AS store_number_key
            FROM debt_collection_debtors
           WHERE 1 = 0
          UNION ALL
          SELECT TRIM(mpesa_agent_number), TRIM(mpesa_store_number),
                 LOWER(TRIM(mpesa_agent_number)), LOWER(TRIM(mpesa_store_number))
            FROM sales_leads
           WHERE mpesa_agent_number IS NOT NULL AND TRIM(mpesa_agent_number) <> ''
             AND mpesa_store_number IS NOT NULL AND TRIM(mpesa_store_number) <> ''
             AND is_archived = 0
          UNION ALL
          SELECT TRIM(agent_number), TRIM(store_number),
                 LOWER(TRIM(agent_number)), LOWER(TRIM(store_number))
            FROM sales_daily_reports
           WHERE agent_number IS NOT NULL AND TRIM(agent_number) <> ''
             AND store_number IS NOT NULL AND TRIM(store_number) <> ''
      ) AS source
     GROUP BY source.agent_number_key, source.store_number_key
""")


def _error(message, status=400):
    return jsonify({"success": False, "error": {"message": message}}), status


def _current_user():
    try:
        user_id = int(get_jwt_identity())
    except (TypeError, ValueError):
        return None
    user = db.session.get(User, user_id)
    if not user or not user.is_currently_active() or user.account_status != "approved":
        return None
    return user


def _role_assignments(user_id):
    return {
        assignment.role
        for assignment in MFloatUserRole.query.filter_by(
            user_id=user_id, is_active=True
        ).all()
    }


def _can_access(user, *roles):
    return bool(user and (is_system_admin(user) or _role_assignments(user.id).intersection(roles)))


def _is_supervisor(user):
    return bool(user and (is_system_admin(user) or "supervisor" in _role_assignments(user.id)))


def _assigned_agent_ids_query(user):
    assignments = MFloatAgentAssignment.query.filter_by(is_active=True)
    if _is_supervisor(user):
        return assignments.filter(
            or_(
                MFloatAgentAssignment.assigned_to_id == user.id,
                MFloatAgentAssignment.team_supervisor_id == user.id,
            )
        ).with_entities(MFloatAgentAssignment.agent_id)
    return assignments.filter_by(assigned_to_id=user.id).with_entities(
        MFloatAgentAssignment.agent_id
    )


def _has_agent_access(user, agent_id):
    if is_system_admin(user):
        return True
    assignment_query = MFloatAgentAssignment.query.filter_by(
        agent_id=agent_id, is_active=True
    )
    if _is_supervisor(user):
        assignment_query = assignment_query.filter(
            or_(
                MFloatAgentAssignment.assigned_to_id == user.id,
                MFloatAgentAssignment.team_supervisor_id == user.id,
            )
        )
    else:
        assignment_query = assignment_query.filter_by(assigned_to_id=user.id)
    return assignment_query.first() is not None


def _require_roles(*roles):
    user = _current_user()
    if not user:
        return None, _error("Active approved user account required", 401)
    if not _can_access(user, *roles):
        return None, _error("M-Float CRM access is not assigned to this account", 403)
    return user, None


def _normalize_identity(agent_number, store_number):
    if not isinstance(agent_number, str) or not isinstance(store_number, str):
        raise ValueError("agent_number and store_number are required")
    agent_number = " ".join(agent_number.strip().split())
    store_number = " ".join(store_number.strip().split())
    if not agent_number or not store_number:
        raise ValueError("agent_number and store_number are required")
    if len(agent_number) > 80 or len(store_number) > 80:
        raise ValueError("agent_number and store_number must not exceed 80 characters")
    return agent_number, store_number, agent_number.casefold(), store_number.casefold()


def _sync_agent_registry():
    db.session.execute(_SYNC_AGENT_IDENTITIES)


def _parse_datetime(value, field_name):
    if value in (None, ""):
        return None
    if not isinstance(value, str):
        raise ValueError(f"{field_name} must be an ISO date or datetime")
    try:
        if len(value) == 10:
            return datetime.combine(date.fromisoformat(value), time.min)
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
        return parsed.replace(tzinfo=None)
    except ValueError as error:
        raise ValueError(f"{field_name} must be an ISO date or datetime") from error


def _page_args():
    try:
        page = int(request.args.get("page", "1"))
        per_page = int(request.args.get("per_page", str(PAGE_SIZE_DEFAULT)))
    except (TypeError, ValueError) as error:
        raise ValueError("page and per_page must be whole numbers") from error
    if page < 1 or not 1 <= per_page <= PAGE_SIZE_MAX:
        raise ValueError(f"page must be positive and per_page must be between 1 and {PAGE_SIZE_MAX}")
    return page, per_page


def _as_dict(row):
    return dict(row._mapping)


def _interaction_data(interaction):
    return {
        "id": interaction.id,
        "agent_id": interaction.agent_id,
        "agent_number": interaction.agent.agent_number,
        "store_number": interaction.agent.store_number,
        "staff_user_id": interaction.staff_user_id,
        "staff_name": interaction.staff_user.full_name,
        "interaction_type": interaction.interaction_type,
        "channel": interaction.channel,
        "inquiry": interaction.inquiry,
        "objection": interaction.objection,
        "resolution": interaction.resolution,
        "outreach_response": getattr(interaction, "outreach_response", None),
        "promised_date": interaction.promised_date.isoformat() if getattr(interaction, "promised_date", None) else None,
        "promised_time": getattr(interaction, "promised_time", None),
        "promised_amount": str(interaction.promised_amount) if getattr(interaction, "promised_amount", None) is not None else None,
        "callback_date": interaction.callback_date.isoformat() if getattr(interaction, "callback_date", None) else None,
        "callback_time": getattr(interaction, "callback_time", None),
        "customer_care_category": getattr(interaction, "customer_care_category", None),
        "next_follow_up_at": interaction.next_follow_up_at.isoformat() if interaction.next_follow_up_at else None,
        "created_at": interaction.created_at.isoformat() if interaction.created_at else None,
    }


def _visit_data(visit):
    return {
        "id": visit.id,
        "agent_id": visit.agent_id,
        "agent_number": visit.agent.agent_number,
        "store_number": visit.agent.store_number,
        "interaction": _interaction_data(visit.interaction),
        "field_agent_id": visit.field_agent_id,
        "field_agent_name": visit.field_agent.full_name,
        "visited_at": visit.visited_at.isoformat() if visit.visited_at else None,
        "location": visit.location,
        "notes": visit.notes,
        "pledge_status": visit.pledge_status,
        "estimated_amount": str(visit.estimated_amount) if visit.estimated_amount is not None else None,
        "target_outlet": visit.target_outlet,
        "follow_up_status": visit.follow_up_status,
        "created_at": visit.created_at.isoformat() if visit.created_at else None,
    }


@mfloat_bp.get("/me")
@jwt_required()
def current_mfloat_user():
    user = _current_user()
    if not user:
        return _error("Active approved user account required", 401)
    return jsonify({
        "data": {
            "user_id": user.id,
            "is_admin": is_system_admin(user),
            "roles": sorted(_role_assignments(user.id)),
        }
    })


@mfloat_bp.get("/payment-instructions")
@jwt_required()
def payment_instructions():
    user, error = _require_roles("desk_agent", "field_agent", "supervisor")
    if error:
        return error
    return jsonify({
        "data": {
            "outlet_network": "Co-Op Kwa Jirani Outlet",
            "account_name": "Onfon Media Limited",
            "account_number": "01191696035800",
            "audience_question": "Are you an M-Pesa Agent or M-Pesa Sub-Agent?",
            "purchase_instruction": "Deposit an amount equivalent to the float you want to purchase at any Co-Op Kwa Jirani Outlet.",
            "narration_1": "Agent Number",
            "narration_2": "Store Number",
            "narration_template": "Agent Number [Space] Store Number",
            "benefits": [
                "Fast and convenient float access",
                "Reliable support for your business",
                "Available at your nearest Co-Op Kwa Jirani Outlet",
            ],
            "tagline": "M-Float: Your best solution",
            "contact_phone": "0726468468",
            "contact_email": "info@m-float.com",
            "notice": "Payment processing and confirmation are handled by the external system.",
        }
    })


@mfloat_bp.get("/agents")
@jwt_required()
def list_agents():
    user, error = _require_roles("desk_agent", "field_agent", "supervisor")
    if error:
        return error
    try:
        page, per_page = _page_args()
        last_contacted_from = _parse_datetime(request.args.get("last_contacted_from"), "last_contacted_from")
        last_contacted_to = _parse_datetime(request.args.get("last_contacted_to"), "last_contacted_to")
    except ValueError as parse_error:
        return _error(str(parse_error), 422)

    okoa_status = request.args.get("okoa_status", "").strip()
    outreach_status = request.args.get("outreach_status", "").strip()
    pipeline_stage = request.args.get("pipeline_stage", "").strip()
    contact_policy = request.args.get("contact_policy", "").strip()
    if okoa_status and okoa_status not in AGENT_STATUSES:
        return _error("okoa_status is invalid", 422)
    if outreach_status and outreach_status not in OUTREACH_STATUSES:
        return _error("outreach_status is invalid", 422)
    if pipeline_stage and pipeline_stage not in PIPELINE_STAGES:
        return _error("pipeline_stage is invalid", 422)
    if contact_policy and contact_policy not in CONTACT_POLICIES:
        return _error("contact_policy is invalid", 422)

    try:
        _sync_agent_registry()
        db.session.flush()
        conditions = ["1 = 1"]
        params = {}
        if not is_system_admin(user):
            assignment_scope = "assigned_to_id = :scope_user_id"
            if _is_supervisor(user):
                assignment_scope = (
                    "(assigned_to_id = :scope_user_id OR team_supervisor_id = :scope_user_id)"
                )
            conditions.append(
                "id IN (SELECT agent_id FROM mfloat_agent_assignments "
                f"WHERE is_active = 1 AND {assignment_scope})"
            )
            params["scope_user_id"] = user.id
        for name, column in (
            ("agent_number", "agent_number"),
            ("store_number", "store_number"),
            ("location", "business_location"),
        ):
            value = request.args.get(name, "").strip()
            if value:
                conditions.append(f"COALESCE({column}, '') LIKE :{name}")
                params[name] = f"%{value}%"
        query_text = request.args.get("q", "").strip()
        if query_text:
            conditions.append("(" + " OR ".join(
                f"COALESCE({column}, '') LIKE :q" for column in (
                    "agent_number", "store_number", "business_name", "business_location",
                    "owner_name", "owner_phone", "operator_name", "operator_phone",
                )
            ) + ")")
            params["q"] = f"%{query_text}%"
        if okoa_status:
            conditions.append("okoa_status = :okoa_status")
            params["okoa_status"] = okoa_status
        if outreach_status:
            conditions.append("outreach_status = :outreach_status")
            params["outreach_status"] = outreach_status
        if pipeline_stage:
            conditions.append("pipeline_stage = :pipeline_stage")
            params["pipeline_stage"] = pipeline_stage
        if contact_policy:
            conditions.append("contact_policy = :contact_policy")
            params["contact_policy"] = contact_policy
        if last_contacted_from:
            conditions.append("last_contacted_at >= :last_contacted_from")
            params["last_contacted_from"] = last_contacted_from
        if last_contacted_to:
            conditions.append("last_contacted_at < :last_contacted_to")
            params["last_contacted_to"] = (
                last_contacted_to + timedelta(days=1)
                if last_contacted_to.time() == time.min
                else last_contacted_to
            )
        where_sql = " AND ".join(conditions)
        total = db.session.execute(
            text(f"SELECT COUNT(*) FROM vw_mfloat_agents_master WHERE {where_sql}"),
            params,
        ).scalar_one()
        rows = db.session.execute(
            text(
                f"SELECT * FROM vw_mfloat_agents_master WHERE {where_sql} "
                "ORDER BY last_contacted_at IS NOT NULL, last_contacted_at DESC, agent_number, store_number "
                "LIMIT :limit OFFSET :offset"
            ),
            {**params, "limit": per_page, "offset": (page - 1) * per_page},
        ).all()
        db.session.commit()
    except SQLAlchemyError:
        db.session.rollback()
        current_app.logger.exception("Unable to load M-Float agent directory")
        return _error("Unable to load the agent directory", 500)

    return jsonify({
        "data": [_as_dict(row) for row in rows],
        "pagination": {
            "page": page,
            "per_page": per_page,
            "total": total,
            "pages": (total + per_page - 1) // per_page,
        },
    })


@mfloat_bp.get("/agents/<int:agent_id>")
@jwt_required()
def get_agent(agent_id):
    user, error = _require_roles("desk_agent", "field_agent", "supervisor")
    if error:
        return error
    if not _has_agent_access(user, agent_id):
        return _error("Agent not found", 404)
    row = db.session.execute(
        text("SELECT * FROM vw_mfloat_agents_master WHERE id = :agent_id"),
        {"agent_id": agent_id},
    ).first()
    if not row:
        return _error("Agent not found", 404)
    return jsonify({"data": _as_dict(row)})


@mfloat_bp.patch("/agents/<int:agent_id>")
@jwt_required()
def update_agent(agent_id):
    user, error = _require_roles("desk_agent", "field_agent", "supervisor")
    if error:
        return error
    payload = request.get_json(silent=True) or {}
    if not _has_agent_access(user, agent_id):
        return _error("Agent not found", 404)
    allowed_fields = {
        "operator_name", "operator_phone", "business_name", "business_location",
        "owner_name", "owner_phone", "customer_type", "email", "alternative_phone",
    }
    unknown = set(payload) - allowed_fields
    if unknown:
        return _error(f"Unsupported fields: {', '.join(sorted(unknown))}", 422)
    if not payload:
        return _error("At least one field is required", 422)

    agent = db.session.get(MFloatAgent, agent_id)
    if not agent:
        return _error("Agent not found", 404)
    roles = _role_assignments(user.id)
    is_supervisor = is_system_admin(user) or "supervisor" in roles
    is_field_agent = "field_agent" in roles

    for field in allowed_fields:
        if field not in payload:
            continue
        if not (is_supervisor or is_field_agent):
            return _error("Only field agents and supervisors can update M-Float agent details", 403)
        value = payload[field]
        if value is not None and not isinstance(value, str):
            return _error(f"{field} must be text", 422)
        value = value.strip() if isinstance(value, str) else None
        max_lengths = {
            "operator_name": 160,
            "owner_name": 160,
            "business_name": 160,
            "business_location": 255,
            "email": 255,
            "operator_phone": 40,
            "owner_phone": 40,
            "alternative_phone": 40,
            "customer_type": 40,
        }
        if value and len(value) > max_lengths.get(field, 255):
            return _error(f"{field} is too long", 422)
        if field == "customer_type" and value not in {None, "M-Pesa Agent", "M-Pesa Sub-Agent"}:
            return _error("customer_type must be M-Pesa Agent or M-Pesa Sub-Agent", 422)
        setattr(agent, field, value or None)

    agent.updated_by_id = user.id
    db.session.commit()
    return jsonify({"data": {"id": agent.id, "operator_name": agent.operator_name, "operator_phone": agent.operator_phone, "okoa_status": agent.okoa_status, "outreach_status": agent.outreach_status, "pipeline_stage": agent.pipeline_stage, "contact_policy": agent.contact_policy}})


@mfloat_bp.delete("/agents/<int:agent_id>")
@jwt_required()
def delete_agent(agent_id):
    user, error = _require_roles("desk_agent", "field_agent", "supervisor")
    if error:
        return error
    if not _has_agent_access(user, agent_id):
        return _error("Agent not found", 404)
    agent = db.session.get(MFloatAgent, agent_id)
    if not agent or agent.is_deleted:
        return _error("Agent not found", 404)
    agent.is_deleted = True
    agent.contact_policy = "Do Not Contact"
    agent.updated_by_id = user.id
    record_outbox_event("MFloatAgentDeleted", {
        "agent_id": agent.id,
        "agent_number": agent.agent_number,
        "store_number": agent.store_number,
    })
    db.session.commit()
    return jsonify({"data": {"id": agent.id, "deleted": True}})


@mfloat_bp.post("/agents/bulk-delete")
@jwt_required()
def bulk_delete_agents():
    user, error = _require_roles("desk_agent", "field_agent", "supervisor")
    if error:
        return error
    payload = request.get_json(silent=True) or {}
    agent_ids = payload.get("agent_ids") or []
    if not isinstance(agent_ids, list) or not agent_ids:
        return _error("agent_ids must contain at least one agent", 422)
    deleted = 0
    for agent_id in agent_ids:
        agent = db.session.get(MFloatAgent, int(agent_id))
        if agent and not agent.is_deleted and _has_agent_access(user, agent.id):
            agent.is_deleted = True
            agent.contact_policy = "Do Not Contact"
            agent.updated_by_id = user.id
            deleted += 1
    db.session.commit()
    return jsonify({"data": {"deleted": deleted}})


@mfloat_bp.post("/prospects")
@jwt_required()
def create_prospect():
    user, error = _require_roles("field_agent", "supervisor")
    if error:
        return error
    payload = request.get_json(silent=True) or {}
    try:
        agent_number, store_number, agent_key, store_key = _normalize_identity(
            payload.get("agent_number"), payload.get("store_number")
        )
    except ValueError as identity_error:
        return _error(str(identity_error), 422)

    agent = MFloatAgent.query.filter_by(
        agent_number_key=agent_key, store_number_key=store_key
    ).first()
    if agent:
        if not _has_agent_access(user, agent.id):
            existing_assignment = MFloatAgentAssignment(
                agent_id=agent.id,
                assigned_to_id=user.id,
                assigned_by_id=user.id,
                team_supervisor_id=user.id if _is_supervisor(user) else None,
            )
            db.session.add(existing_assignment)
        customer_type = (payload.get("customer_type") or "").strip()
        if customer_type not in {"M-Pesa Agent", "M-Pesa Sub-Agent"}:
            return _error("customer_type must be M-Pesa Agent or M-Pesa Sub-Agent", 422)
        agent.customer_type = customer_type
        agent.business_name = (payload.get("business_name") or "").strip() or agent.business_name
        agent.business_location = (payload.get("business_location") or "").strip() or agent.business_location
        agent.owner_name = (payload.get("owner_name") or "").strip() or agent.owner_name
        agent.owner_phone = (payload.get("owner_phone") or "").strip() or agent.owner_phone
        agent.operator_name = (payload.get("operator_name") or "").strip() or agent.operator_name
        agent.operator_phone = (payload.get("operator_phone") or "").strip() or agent.operator_phone
        agent.updated_by_id = user.id
        db.session.commit()
        return jsonify({"data": {"id": agent.id, "existing": True, "agent_number": agent.agent_number, "store_number": agent.store_number}}), 200

    customer_type = (payload.get("customer_type") or "").strip()
    if customer_type not in {"M-Pesa Agent", "M-Pesa Sub-Agent"}:
        return _error("customer_type must be M-Pesa Agent or M-Pesa Sub-Agent", 422)
    agent = MFloatAgent(
        agent_number=agent_number,
        store_number=store_number,
        agent_number_key=agent_key,
        store_number_key=store_key,
        customer_type=customer_type,
        business_name=(payload.get("business_name") or "").strip() or None,
        business_location=(payload.get("business_location") or "").strip() or None,
        owner_name=(payload.get("owner_name") or "").strip() or None,
        owner_phone=(payload.get("owner_phone") or "").strip() or None,
        operator_name=(payload.get("operator_name") or "").strip() or None,
        operator_phone=(payload.get("operator_phone") or "").strip() or None,
        okoa_status="Unknown",
        updated_by_id=user.id,
    )
    db.session.add(agent)
    db.session.flush()
    db.session.add(MFloatAgentAssignment(
        agent_id=agent.id,
        assigned_to_id=user.id,
        assigned_by_id=user.id,
        team_supervisor_id=user.id if _is_supervisor(user) else None,
    ))
    record_outbox_event("MFloatProspectCreated", {
        "agent_id": agent.id,
        "agent_number": agent.agent_number,
        "store_number": agent.store_number,
        "customer_type": agent.customer_type,
        "created_by_id": user.id,
    })
    db.session.commit()
    return jsonify({"data": {"id": agent.id, "existing": False, "agent_number": agent.agent_number, "store_number": agent.store_number}}), 201


@mfloat_bp.post("/agents/import")
@jwt_required()
def import_mfloat_agents():
    user, error = _require_roles("field_agent", "supervisor")
    if error:
        return error
    payload = request.get_json(silent=True) or {}
    rows = payload.get("rows")
    if not isinstance(rows, list) or not rows:
        return _error("rows must contain at least one agent", 422)
    identities = {
        (agent_number_key, store_number_key)
        for agent_number_key, store_number_key in db.session.query(
            MFloatAgent.agent_number_key, MFloatAgent.store_number_key
        ).all()
    }
    valid_agents = []
    errors = []
    skipped = 0
    for row_number, row in enumerate(rows, start=2):
        if not isinstance(row, dict):
            errors.append({"row": row_number, "message": "Row must contain column values"})
            continue
        try:
            agent_number, store_number, agent_key, store_key = _normalize_identity(
                row.get("agent_number"), row.get("store_number")
            )
        except ValueError as validation_error:
            errors.append({"row": row_number, "message": str(validation_error)})
            continue
        identity = (agent_key, store_key)
        if identity in identities:
            skipped += 1
            errors.append({"row": row_number, "message": "Agent/store already exists"})
            continue
        customer_type = str(row.get("customer_type") or "M-Pesa Agent").strip()
        if customer_type not in {"M-Pesa Agent", "M-Pesa Sub-Agent"}:
            errors.append({"row": row_number, "message": "customer_type must be M-Pesa Agent or M-Pesa Sub-Agent"})
            continue
        fields = {
            "business_name": 160,
            "business_location": 255,
            "owner_name": 160,
            "owner_phone": 40,
            "operator_name": 160,
            "operator_phone": 40,
        }
        values = {}
        invalid_field = None
        for field, max_length in fields.items():
            value = row.get(field)
            if value in (None, ""):
                values[field] = None
            elif not isinstance(value, (str, int, float)):
                invalid_field = field
                break
            else:
                value = str(value).strip()
                if len(value) > max_length:
                    invalid_field = field
                    break
                values[field] = value or None
        if invalid_field:
            errors.append({"row": row_number, "message": f"{invalid_field} is invalid or too long"})
            continue
        valid_agents.append(MFloatAgent(
            agent_number=agent_number,
            store_number=store_number,
            agent_number_key=agent_key,
            store_number_key=store_key,
            customer_type=customer_type,
            okoa_status="Unknown",
            updated_by_id=user.id,
            **values,
        ))
        identities.add(identity)

    try:
        db.session.add_all(valid_agents)
        db.session.flush()
        for agent in valid_agents:
            db.session.add(MFloatAgentAssignment(
                agent_id=agent.id,
                assigned_to_id=user.id,
                assigned_by_id=user.id,
                team_supervisor_id=user.id if _is_supervisor(user) else None,
            ))
            record_outbox_event("MFloatProspectCreated", {
                "agent_id": agent.id,
                "agent_number": agent.agent_number,
                "store_number": agent.store_number,
                "customer_type": agent.customer_type,
                "created_by_id": user.id,
                "source": "spreadsheet_import",
            })
        db.session.commit()
    except SQLAlchemyError:
        db.session.rollback()
        current_app.logger.exception("Unable to import M-Float agents")
        return _error("Unable to import agents. No records were imported.", 500)

    return jsonify({"data": {
        "imported": len(valid_agents),
        "skipped": skipped,
        "errors": errors,
    }})


@mfloat_bp.get("/interactions")
@jwt_required()
def list_interactions():
    user, error = _require_roles("desk_agent", "field_agent", "supervisor")
    if error:
        return error
    try:
        page, per_page = _page_args()
    except ValueError as parse_error:
        return _error(str(parse_error), 422)
    query = MFloatInteraction.query.join(MFloatInteraction.agent)
    if not is_system_admin(user):
        query = query.filter(MFloatInteraction.agent_id.in_(_assigned_agent_ids_query(user)))
        if not _is_supervisor(user):
            query = query.filter(MFloatInteraction.staff_user_id == user.id)
    agent_id = request.args.get("agent_id", type=int)
    if agent_id:
        query = query.filter(MFloatInteraction.agent_id == agent_id)
    channel = request.args.get("channel", "").strip()
    if channel:
        if channel not in {"Phone", "WhatsApp", "In-Person Visit"}:
            return _error("channel is invalid", 422)
        query = query.filter(MFloatInteraction.channel == channel)
    total = query.count()
    rows = query.order_by(MFloatInteraction.created_at.desc()).offset((page - 1) * per_page).limit(per_page).all()
    return jsonify({"data": [_interaction_data(row) for row in rows], "pagination": {"page": page, "per_page": per_page, "total": total}})


@mfloat_bp.post("/interactions")
@jwt_required()
def create_interaction():
    user, error = _require_roles("desk_agent", "supervisor")
    if error:
        return error
    payload = request.get_json(silent=True) or {}
    try:
        agent_id = int(payload.get("agent_id"))
    except (TypeError, ValueError):
        return _error("agent_id is required", 422)
    if payload.get("interaction_type") not in {"inbound", "outbound"}:
        return _error("interaction_type must be inbound or outbound", 422)
    if payload.get("channel") not in {"Phone", "WhatsApp"}:
        return _error("channel must be Phone or WhatsApp for call/support interactions", 422)
    agent = db.session.get(MFloatAgent, agent_id)
    if not agent:
        return _error("Agent not found", 404)
    if not _has_agent_access(user, agent.id):
        return _error("Agent not found", 404)
    if payload["interaction_type"] == "outbound" and agent.contact_policy == "Do Not Contact":
        return _error("This agent has requested no further contact", 409)
    try:
        follow_up = _parse_datetime(payload.get("next_follow_up_at"), "next_follow_up_at")
    except ValueError as parse_error:
        return _error(str(parse_error), 422)

    promised_date = None
    promised_time = (payload.get("promised_time") or "").strip() or None
    if payload.get("promised_date"):
        try:
            promised_date = date.fromisoformat(str(payload["promised_date"]))
        except ValueError:
            return _error("promised_date must be a valid date", 422)
    callback_date = None
    callback_time = (payload.get("callback_time") or "").strip() or None
    if payload.get("callback_date"):
        try:
            callback_date = date.fromisoformat(str(payload["callback_date"]))
        except ValueError:
            return _error("callback_date must be a valid date", 422)
    if promised_time:
        try:
            time.fromisoformat(promised_time)
        except ValueError:
            return _error("promised_time must be a valid time", 422)
    if callback_time:
        try:
            time.fromisoformat(callback_time)
        except ValueError:
            return _error("callback_time must be a valid time", 422)
    promised_amount = None
    if payload.get("promised_amount") not in (None, ""):
        try:
            promised_amount = Decimal(str(payload["promised_amount"]))
            if not promised_amount.is_finite() or promised_amount < 0:
                raise InvalidOperation
        except (InvalidOperation, TypeError, ValueError):
            return _error("promised_amount must be a non-negative amount", 422)

    outreach_response = (payload.get("outreach_response") or "").strip()
    customer_care_category = (payload.get("customer_care_category") or "").strip()
    if outreach_response and outreach_response not in DESK_OUTREACH_RESPONSES:
        return _error("outreach_response is invalid", 422)
    if customer_care_category and customer_care_category not in CUSTOMER_CARE_CATEGORIES:
        return _error("customer_care_category is invalid", 422)
    if outreach_response == "promised" and (not promised_date or not promised_time):
        return _error("A purchase promise requires promised_date and promised_time", 422)
    if outreach_response == "appointment" and (not callback_date or not callback_time):
        return _error("An appointment requires callback_date and callback_time", 422)

    interaction = MFloatInteraction(
        agent_id=agent.id,
        staff_user_id=user.id,
        interaction_type=payload["interaction_type"],
        channel=payload["channel"],
        inquiry=(payload.get("inquiry") or "").strip() or None,
        objection=(payload.get("objection") or "").strip() or None,
        resolution=(payload.get("resolution") or "").strip() or None,
        outreach_response=outreach_response or None,
        customer_care_category=customer_care_category or None,
        promised_date=promised_date,
        promised_time=promised_time,
        promised_amount=promised_amount,
        callback_date=callback_date,
        callback_time=callback_time,
        next_follow_up_at=follow_up,
    )
    db.session.add(interaction)
    try:
        if agent.pipeline_stage in {"Uncontacted", "Inactive"}:
            transition_agent(
                agent,
                "In Engagement",
                actor_id=user.id,
                trigger="interaction_recorded",
            )
    except ValueError as transition_error:
        db.session.rollback()
        return _error(str(transition_error), 409)
    db.session.flush()
    scheduled_due = None
    follow_up_type = None
    if promised_date and promised_time:
        scheduled_due = datetime.combine(promised_date, time.fromisoformat(promised_time))
        follow_up_type = "Purchase Promise"
    elif callback_date and callback_time:
        scheduled_due = datetime.combine(callback_date, time.fromisoformat(callback_time))
        follow_up_type = "Callback"
    if scheduled_due:
        db.session.add(MFloatFollowUpSchedule(
            agent_id=agent.id,
            representative_id=user.id,
            interaction_id=interaction.id,
            follow_up_type=follow_up_type,
            due_at=scheduled_due,
        ))
    record_outbox_event(
        "MFloatInteractionRecorded",
        {
            "interaction_id": interaction.id,
            "agent_id": agent.id,
            "agent_number": agent.agent_number,
            "store_number": agent.store_number,
            "interaction_type": interaction.interaction_type,
            "channel": interaction.channel,
        },
    )
    db.session.commit()
    return jsonify({"data": _interaction_data(interaction)}), 201


@mfloat_bp.get("/follow-ups")
@jwt_required()
def list_follow_ups():
    user, error = _require_roles("desk_agent", "field_agent", "supervisor")
    if error:
        return error
    query = MFloatFollowUpSchedule.query
    if not is_system_admin(user):
        if _is_supervisor(user):
            query = query.filter(
                or_(
                    MFloatFollowUpSchedule.representative_id == user.id,
                    MFloatFollowUpSchedule.agent_id.in_(
                        db.session.query(MFloatAgentAssignment.agent_id).filter(
                            MFloatAgentAssignment.team_supervisor_id == user.id,
                            MFloatAgentAssignment.is_active.is_(True),
                        )
                    ),
                )
            )
        else:
            query = query.filter_by(representative_id=user.id)
    status = request.args.get("status", "Pending").strip()
    if status:
        query = query.filter(MFloatFollowUpSchedule.status.ilike(status))
    rows = query.order_by(MFloatFollowUpSchedule.due_at.asc()).all()
    return jsonify({"data": [{
        "id": row.id,
        "agent_id": row.agent_id,
        "agent_number": row.agent.agent_number,
        "store_number": row.agent.store_number,
        "representative_id": row.representative_id,
        "representative_name": row.representative.full_name,
        "follow_up_type": row.follow_up_type,
        "due_at": row.due_at.isoformat(),
        "status": row.status,
    } for row in rows]})


@mfloat_bp.patch("/follow-ups/<int:follow_up_id>")
@jwt_required()
def update_follow_up(follow_up_id):
    user, error = _require_roles("desk_agent", "field_agent", "supervisor")
    if error:
        return error
    row = db.session.get(MFloatFollowUpSchedule, follow_up_id)
    if not row:
        return _error("Follow-up not found", 404)
    if not is_system_admin(user) and row.representative_id != user.id and not _is_supervisor(user):
        return _error("Follow-up not found", 404)
    payload = request.get_json(silent=True) or {}
    status = payload.get("status")
    if status not in {"Pending", "Completed", "Cancelled"}:
        return _error("status must be Pending, Completed, or Cancelled", 422)
    row.status = status
    db.session.commit()
    return jsonify({"data": {"id": row.id, "status": row.status}})


@mfloat_bp.get("/field-visits")
@jwt_required()
def list_field_visits():
    user, error = _require_roles("field_agent", "supervisor")
    if error:
        return error
    try:
        page, per_page = _page_args()
    except ValueError as parse_error:
        return _error(str(parse_error), 422)
    query = MFloatFieldVisit.query.join(MFloatFieldVisit.agent)
    if not is_system_admin(user):
        query = query.filter(MFloatFieldVisit.agent_id.in_(_assigned_agent_ids_query(user)))
    agent_id = request.args.get("agent_id", type=int)
    if agent_id:
        query = query.filter(MFloatFieldVisit.agent_id == agent_id)
    total = query.count()
    visits = query.order_by(MFloatFieldVisit.visited_at.desc()).offset((page - 1) * per_page).limit(per_page).all()
    return jsonify({"data": [_visit_data(visit) for visit in visits], "pagination": {"page": page, "per_page": per_page, "total": total}})


@mfloat_bp.post("/field-visits")
@jwt_required()
def create_field_visit():
    user, error = _require_roles("field_agent", "supervisor")
    if error:
        return error
    payload = request.get_json(silent=True) or {}
    try:
        agent_id = int(payload.get("agent_id"))
    except (TypeError, ValueError):
        return _error("agent_id is required", 422)
    agent = db.session.get(MFloatAgent, agent_id)
    if not agent:
        return _error("Agent not found", 404)
    if not _has_agent_access(user, agent.id):
        return _error("Agent not found", 404)
    if agent.contact_policy == "Do Not Contact":
        return _error("This agent has requested no further contact", 409)

    visit_at = datetime.utcnow()
    if payload.get("visited_at"):
        try:
            visit_at = _parse_datetime(payload["visited_at"], "visited_at")
        except ValueError as parse_error:
            return _error(str(parse_error), 422)
    pledge_status = payload.get("pledge_status", "none")
    if pledge_status not in {"none", "pledged", "pledged_later", "declined", "self_reported_converted"}:
        return _error("pledge_status is invalid", 422)
    is_supervisor = is_system_admin(user) or "supervisor" in _role_assignments(user.id)
    if pledge_status == "self_reported_converted" and not is_supervisor:
        return _error("Only supervisors can record a self-reported conversion", 403)
    amount = payload.get("estimated_amount")
    if amount not in (None, ""):
        try:
            amount = Decimal(str(amount))
            if not amount.is_finite() or amount < 0:
                raise InvalidOperation
        except (InvalidOperation, TypeError, ValueError):
            return _error("estimated_amount must be a non-negative amount", 422)
    else:
        amount = None
    try:
        follow_up = _parse_datetime(payload.get("next_follow_up_at"), "next_follow_up_at")
    except ValueError as parse_error:
        return _error(str(parse_error), 422)

    interaction = MFloatInteraction(
        agent_id=agent.id,
        staff_user_id=user.id,
        interaction_type="field_visit",
        channel="In-Person Visit",
        inquiry=(payload.get("inquiry") or "").strip() or None,
        objection=(payload.get("objection") or "").strip() or None,
        resolution=(payload.get("resolution") or "").strip() or None,
        next_follow_up_at=follow_up,
    )
    visit = MFloatFieldVisit(
        agent_id=agent.id,
        field_agent_id=user.id,
        visited_at=visit_at,
        location=(payload.get("location") or "").strip() or None,
        notes=(payload.get("notes") or "").strip() or None,
        pledge_status=pledge_status,
        estimated_amount=amount,
        target_outlet=(payload.get("target_outlet") or "").strip() or None,
        follow_up_status=payload.get("follow_up_status", "pending"),
    )
    if visit.follow_up_status not in {"not_required", "pending", "scheduled", "completed"}:
        return _error("follow_up_status is invalid", 422)
    db.session.add(interaction)
    db.session.flush()
    visit.interaction_id = interaction.id
    db.session.add(visit)
    db.session.flush()
    try:
        if agent.pipeline_stage in {"Uncontacted", "Inactive"}:
            transition_agent(
                agent,
                "In Engagement",
                actor_id=user.id,
                trigger="field_visit_recorded",
            )
        if pledge_status in {"pledged", "pledged_later", "self_reported_converted"}:
            if agent.pipeline_stage == "In Engagement":
                transition_agent(
                    agent,
                    "Interested",
                    actor_id=user.id,
                    trigger="purchase_pledge" if pledge_status == "pledged" else "self_reported_conversion",
                )
            if pledge_status == "self_reported_converted":
                record_outbox_event(
                    "MFloatConversionReported",
                    {
                        "visit_id": visit.id,
                        "agent_id": agent.id,
                        "agent_number": agent.agent_number,
                        "store_number": agent.store_number,
                    },
                )
    except ValueError as transition_error:
        db.session.rollback()
        return _error(str(transition_error), 409)
    record_outbox_event(
        "MFloatFieldVisitRecorded",
        {
            "visit_id": visit.id,
            "interaction_id": interaction.id,
            "agent_id": agent.id,
            "agent_number": agent.agent_number,
            "store_number": agent.store_number,
            "pledge_status": pledge_status,
        },
    )
    db.session.commit()
    return jsonify({"data": _visit_data(visit)}), 201


@mfloat_bp.get("/supervisor/metrics")
@jwt_required()
def supervisor_metrics():
    user, error = _require_roles("supervisor")
    if error:
        return error
    try:
        start = _parse_datetime(request.args.get("from"), "from")
        end = _parse_datetime(request.args.get("to"), "to")
    except ValueError as parse_error:
        return _error(str(parse_error), 422)
    interaction_query = MFloatInteraction.query
    visit_query = MFloatFieldVisit.query
    agent_query = MFloatAgent.query
    if not is_system_admin(user):
        scoped_agents = _assigned_agent_ids_query(user)
        interaction_query = interaction_query.filter(MFloatInteraction.agent_id.in_(scoped_agents))
        visit_query = visit_query.filter(MFloatFieldVisit.agent_id.in_(scoped_agents))
        agent_query = agent_query.filter(MFloatAgent.id.in_(scoped_agents))
    if start:
        interaction_query = interaction_query.filter(MFloatInteraction.created_at >= start)
        visit_query = visit_query.filter(MFloatFieldVisit.visited_at >= start)
    if end:
        interaction_query = interaction_query.filter(MFloatInteraction.created_at < end + (timedelta(days=1) if end.time() == time.min else timedelta()))
        visit_query = visit_query.filter(MFloatFieldVisit.visited_at < end + (timedelta(days=1) if end.time() == time.min else timedelta()))
    statuses = {
        status: agent_query.filter_by(outreach_status=status).count()
        for status in sorted(OUTREACH_STATUSES)
    }
    pipeline_counts = {
        stage: agent_query.filter_by(pipeline_stage=stage).count()
        for stage in sorted(PIPELINE_STAGES)
    }
    return jsonify({
        "data": {
            "interactions": interaction_query.count(),
            "field_visits": visit_query.count(),
            "pledges": visit_query.filter(MFloatFieldVisit.pledge_status == "pledged").count(),
            "self_reported_conversions": visit_query.filter(MFloatFieldVisit.pledge_status == "self_reported_converted").count(),
            "outreach_status_counts": statuses,
            "pipeline_stage_counts": pipeline_counts,
        }
    })


@mfloat_bp.post("/agents/<int:agent_id>/stage")
@jwt_required()
def update_pipeline_stage(agent_id):
    user, error = _require_roles("supervisor")
    if error:
        return error
    if not _has_agent_access(user, agent_id):
        return _error("Agent not found", 404)
    agent = db.session.get(MFloatAgent, agent_id)
    payload = request.get_json(silent=True) or {}
    try:
        transition_agent(
            agent,
            payload.get("pipeline_stage"),
            actor_id=user.id,
            trigger="supervisor_decision",
            reason=payload.get("reason"),
        )
    except ValueError as transition_error:
        db.session.rollback()
        return _error(str(transition_error), 422)
    db.session.commit()
    return jsonify({"data": {"agent_id": agent.id, "pipeline_stage": agent.pipeline_stage}})


@mfloat_bp.post("/agents/<int:agent_id>/contact-policy")
@jwt_required()
def update_contact_policy(agent_id):
    user, error = _require_roles("desk_agent", "field_agent", "supervisor")
    if error:
        return error
    if not _has_agent_access(user, agent_id):
        return _error("Agent not found", 404)
    agent = db.session.get(MFloatAgent, agent_id)
    payload = request.get_json(silent=True) or {}
    policy = payload.get("contact_policy")
    if policy == "Allowed":
        if not _is_supervisor(user) or payload.get("renewed_consent") is not True:
            return _error("A supervisor must record explicit renewed consent to resume outreach", 403)
    try:
        set_contact_policy(
            agent,
            policy,
            actor_id=user.id,
            reason=payload.get("reason"),
        )
    except ValueError as policy_error:
        db.session.rollback()
        return _error(str(policy_error), 422)
    db.session.commit()
    return jsonify({"data": {"agent_id": agent.id, "contact_policy": agent.contact_policy}})


@mfloat_bp.get("/supervisor/assignees")
@jwt_required()
def list_mfloat_assignees():
    user, error = _require_roles("supervisor")
    if error:
        return error
    query = User.query.join(MFloatUserRole).filter(
        User.is_active.is_(True),
        User.account_status == "approved",
        MFloatUserRole.is_active.is_(True),
        MFloatUserRole.role.in_({"desk_agent", "field_agent"}),
    )
    if not is_system_admin(user):
        if not user.department_id:
            return _error("A department assignment is required to manage a team queue", 403)
        query = query.filter(User.department_id == user.department_id)
    rows = query.order_by(User.full_name.asc()).distinct().all()
    return jsonify({"data": [{"id": row.id, "name": row.full_name} for row in rows]})


@mfloat_bp.get("/agents/<int:agent_id>/assignments")
@jwt_required()
def list_agent_assignments(agent_id):
    user, error = _require_roles("supervisor")
    if error:
        return error
    if not _has_agent_access(user, agent_id):
        return _error("Agent not found", 404)
    query = MFloatAgentAssignment.query.filter_by(agent_id=agent_id, is_active=True)
    if not is_system_admin(user):
        query = query.filter_by(team_supervisor_id=user.id)
    rows = query.order_by(MFloatAgentAssignment.assigned_at.desc()).all()
    return jsonify({
        "data": [{"id": row.id, "user_id": row.assigned_to_id, "name": row.assigned_to.full_name} for row in rows]
    })


@mfloat_bp.post("/agents/<int:agent_id>/assignments")
@jwt_required()
def assign_agent(agent_id):
    user, error = _require_roles("supervisor")
    if error:
        return error
    agent = db.session.get(MFloatAgent, agent_id)
    if not agent:
        return _error("Agent not found", 404)
    payload = request.get_json(silent=True) or {}
    try:
        assignee_id = int(payload.get("user_id"))
    except (TypeError, ValueError):
        return _error("user_id is required", 422)
    assignee = db.session.get(User, assignee_id)
    if not assignee or not assignee.is_currently_active() or assignee.account_status != "approved":
        return _error("Active approved M-Float representative not found", 404)
    if not _role_assignments(assignee.id).intersection({"desk_agent", "field_agent"}):
        return _error("The representative needs an active desk or field role", 422)
    if not is_system_admin(user):
        if not user.department_id or assignee.department_id != user.department_id:
            return _error("Supervisors can only assign representatives in their department", 403)
        existing_team = MFloatAgentAssignment.query.filter_by(
            agent_id=agent.id, is_active=True
        ).first()
        if existing_team and existing_team.team_supervisor_id != user.id:
            return _error("This agent is assigned to another supervisor's queue", 403)
        team_supervisor_id = user.id
    else:
        team_supervisor_id = payload.get("team_supervisor_id")
        if team_supervisor_id is not None:
            try:
                team_supervisor_id = int(team_supervisor_id)
            except (TypeError, ValueError):
                return _error("team_supervisor_id must be a whole number", 422)
            supervisor = db.session.get(User, team_supervisor_id)
            if not supervisor or "supervisor" not in _role_assignments(supervisor.id):
                return _error("team_supervisor_id must identify an M-Float supervisor", 422)

    assignment = MFloatAgentAssignment.query.filter_by(
        agent_id=agent.id, assigned_to_id=assignee.id
    ).first()
    if assignment is None:
        assignment = MFloatAgentAssignment(
            agent_id=agent.id,
            assigned_to_id=assignee.id,
        )
        db.session.add(assignment)
    assignment.is_active = True
    assignment.assigned_by_id = user.id
    assignment.team_supervisor_id = team_supervisor_id
    assignment.ended_at = None
    record_outbox_event(
        "MFloatAgentAssignmentChanged",
        {
            "agent_id": agent.id,
            "agent_number": agent.agent_number,
            "store_number": agent.store_number,
            "assigned_to_id": assignee.id,
            "team_supervisor_id": team_supervisor_id,
        },
    )
    db.session.commit()
    return jsonify({"data": {"agent_id": agent.id, "user_id": assignee.id, "assignment_id": assignment.id}}), 201


@mfloat_bp.delete("/agents/<int:agent_id>/assignments/<int:assignment_id>")
@jwt_required()
def end_agent_assignment(agent_id, assignment_id):
    user, error = _require_roles("supervisor")
    if error:
        return error
    assignment = MFloatAgentAssignment.query.filter_by(
        id=assignment_id, agent_id=agent_id, is_active=True
    ).first()
    if not assignment:
        return _error("Assignment not found", 404)
    if not is_system_admin(user) and assignment.team_supervisor_id != user.id:
        return _error("Assignment is outside this supervisor's team", 403)
    assignment.is_active = False
    assignment.ended_at = datetime.utcnow()
    record_outbox_event(
        "MFloatAgentAssignmentChanged",
        {"agent_id": agent_id, "assignment_id": assignment.id, "is_active": False},
    )
    db.session.commit()
    return jsonify({"data": {"assignment_id": assignment.id, "is_active": False}})


@mfloat_bp.post("/integrations/core-events")
@jwt_required()
def receive_core_event():
    actor = _current_user()
    if not is_system_admin(actor):
        return _error("Only core administrators can submit registration events", 403)
    body = request.get_json(silent=True) or {}
    event_id = body.get("event_id")
    event_type = body.get("event_type")
    payload = body.get("payload")
    if not isinstance(event_id, str) or not event_id.strip() or len(event_id) > 128:
        return _error("event_id is required and must not exceed 128 characters", 422)
    if event_type not in {"CoreAgentRegistered", "CoreAgentStatusChanged"}:
        return _error("event_type is unsupported", 422)
    if not isinstance(payload, dict):
        return _error("payload must be an object", 422)
    if db.session.get(MFloatInboundEvent, event_id):
        return jsonify({"data": {"event_id": event_id, "duplicate": True}})
    try:
        agent_number, store_number, agent_key, store_key = _normalize_identity(
            payload.get("agent_number"), payload.get("store_number")
        )
    except ValueError as identity_error:
        return _error(str(identity_error), 422)

    source_status = "Registered" if event_type == "CoreAgentRegistered" else payload.get("status")
    normalized_status = str(source_status or "").strip().casefold()
    status_map = {
        "registered": "Registered",
        "not registered": "Not registered",
        "unknown": "Unknown",
        "inactive": "Not registered",
        "closed": "Not registered",
    }
    if normalized_status not in status_map:
        return _error("Core agent status is invalid", 422)
    agent = MFloatAgent.query.filter_by(
        agent_number_key=agent_key,
        store_number_key=store_key,
    ).first()
    if agent is None:
        agent = MFloatAgent(
            agent_number=agent_number,
            store_number=store_number,
            agent_number_key=agent_key,
            store_number_key=store_key,
        )
        db.session.add(agent)
        db.session.flush()
    agent.okoa_status = status_map[normalized_status]
    core_subject_ref = payload.get("core_subject_ref")
    if core_subject_ref is not None:
        if not isinstance(core_subject_ref, str) or len(core_subject_ref) > 160:
            db.session.rollback()
            return _error("core_subject_ref must be text of at most 160 characters", 422)
        agent.core_subject_ref = core_subject_ref.strip() or None
    agent.updated_by_id = actor.id
    try:
        if normalized_status == "registered":
            transition_agent(
                agent,
                "Active",
                actor_id=actor.id,
                trigger="core_agent_registered",
            )
        elif normalized_status in {"inactive", "closed"}:
            transition_agent(
                agent,
                "Inactive",
                actor_id=actor.id,
                trigger="core_agent_inactive",
                reason=f"Core agent status changed to {normalized_status}",
            )
    except ValueError as transition_error:
        db.session.rollback()
        return _error(str(transition_error), 409)

    db.session.add(MFloatInboundEvent(
        event_id=event_id.strip(),
        event_type=event_type,
        payload={
            "agent_number": agent_number,
            "store_number": store_number,
            "status": status_map[normalized_status],
            "core_subject_ref": agent.core_subject_ref,
        },
    ))
    try:
        db.session.commit()
    except IntegrityError:
        db.session.rollback()
        if db.session.get(MFloatInboundEvent, event_id.strip()):
            return jsonify({"data": {"event_id": event_id.strip(), "duplicate": True}})
        raise
    return jsonify({
        "data": {
            "event_id": event_id.strip(),
            "duplicate": False,
            "agent_id": agent.id,
            "pipeline_stage": agent.pipeline_stage,
            "okoa_status": agent.okoa_status,
        }
    }), 202


@mfloat_bp.get("/integrations/outbox")
@jwt_required()
def poll_outbox_events():
    actor = _current_user()
    if not is_system_admin(actor):
        return _error("Only core administrators can consume integration events", 403)
    try:
        limit = int(request.args.get("limit", "50"))
    except (TypeError, ValueError):
        return _error("limit must be a whole number", 422)
    if not 1 <= limit <= 100:
        return _error("limit must be between 1 and 100", 422)
    events = MFloatOutboxEvent.query.filter_by(published_at=None).order_by(
        MFloatOutboxEvent.created_at.asc(), MFloatOutboxEvent.id.asc()
    ).limit(limit).all()
    return jsonify({
        "data": [{
            "event_id": event.event_id,
            "event_type": event.event_type,
            "occurred_at": event.occurred_at.isoformat(),
            "payload": event.payload,
        } for event in events]
    })


@mfloat_bp.post("/integrations/outbox/<string:event_id>/ack")
@jwt_required()
def acknowledge_outbox_event(event_id):
    actor = _current_user()
    if not is_system_admin(actor):
        return _error("Only core administrators can acknowledge integration events", 403)
    event = MFloatOutboxEvent.query.filter_by(event_id=event_id).first()
    if not event:
        return _error("Integration event not found", 404)
    if event.published_at is None:
        event.published_at = datetime.utcnow()
        db.session.commit()
    return jsonify({"data": {"event_id": event.event_id, "acknowledged": True}})


@mfloat_bp.get("/admin/users")
@jwt_required()
def list_mfloat_role_users():
    user = _current_user()
    if not is_system_admin(user):
        return _error("Only system administrators can manage M-Float roles", 403)
    users = User.active_query().order_by(User.full_name.asc()).all()
    assignments = {}
    for role_assignment in MFloatUserRole.query.filter_by(is_active=True).all():
        assignments.setdefault(role_assignment.user_id, []).append(role_assignment.role)
    return jsonify({"data": [{"id": row.id, "name": row.full_name, "email": row.email, "roles": sorted(assignments.get(row.id, []))} for row in users]})


@mfloat_bp.put("/admin/users/<int:user_id>/roles")
@jwt_required()
def replace_mfloat_user_roles(user_id):
    actor = _current_user()
    if not is_system_admin(actor):
        return _error("Only system administrators can manage M-Float roles", 403)
    target = db.session.get(User, user_id)
    if not target or not target.is_currently_active() or target.account_status != "approved":
        return _error("Active approved user not found", 404)
    payload = request.get_json(silent=True) or {}
    roles = payload.get("roles")
    if not isinstance(roles, list) or not all(isinstance(role, str) for role in roles):
        return _error("roles must be a list of role names", 422)
    if len(roles) != len(set(roles)) or set(roles) - M_FLOAT_ROLES:
        return _error("roles contains an invalid or duplicate role", 422)
    MFloatUserRole.query.filter_by(user_id=target.id).delete(synchronize_session=False)
    for role in roles:
        db.session.add(MFloatUserRole(user_id=target.id, role=role, assigned_by_id=actor.id))
    db.session.commit()
    return jsonify({"data": {"user_id": target.id, "roles": sorted(roles)}})


def _crm_actor():
    return _require_roles("desk_agent", "supervisor")


def _customer_id(agent):
    return f"MF-{agent.id:06d}"


def _customer_name(agent):
    return (
        agent.owner_name
        or agent.business_name
        or agent.operator_name
        or "M-Pesa Customer"
    )


def _customer_phone(agent):
    return agent.operator_phone or agent.owner_phone or agent.alternative_phone


def _customer_dict(agent):
    return {
        "id": agent.id,
        "customer_id": _customer_id(agent),
        "full_name": _customer_name(agent),
        "phone_number": _customer_phone(agent),
        "alternative_phone": agent.alternative_phone,
        "email": agent.email,
        "customer_category": agent.customer_category or agent.customer_type,
        "customer_status": agent.customer_status,
        "messaging_consent": bool(agent.messaging_consent),
        "communication_preferences": agent.communication_preferences or {"sms": True},
        "tags": agent.customer_tags or [],
        "location": agent.business_location,
        "business_name": agent.business_name,
        "agent_number": agent.agent_number,
        "store_number": agent.store_number,
        "okoa_status": agent.okoa_status,
        "pipeline_stage": agent.pipeline_stage,
        "outreach_status": agent.outreach_status,
        "registration_date": agent.created_at.isoformat() if agent.created_at else None,
        "last_communication_at": agent.last_communication_at.isoformat() if agent.last_communication_at else None,
    }


def _personalize_message(template, agent):
    values = {
        "customer_name": _customer_name(agent),
        "customer_id": _customer_id(agent),
        "customer_phone": _customer_phone(agent) or "",
    }
    message = template
    for key, value in values.items():
        message = message.replace("{{" + key + "}}", str(value))
    return message


def _segment_recipients(rules):
    rules = rules if isinstance(rules, dict) else {}
    query = MFloatAgent.query.filter(
        MFloatAgent.customer_status != "Deleted",
        MFloatAgent.is_deleted.is_(False),
    )
    status = rules.get("customer_status")
    category = rules.get("customer_category")
    location = rules.get("location")
    pipeline = rules.get("pipeline_stage")
    okoa = rules.get("okoa_status")
    consent = rules.get("messaging_consent")
    registered_from = rules.get("registered_from")
    registered_to = rules.get("registered_to")
    recipient_ids = rules.get("recipient_ids")

    if status:
        query = query.filter(MFloatAgent.customer_status == status)
    if category:
        query = query.filter(MFloatAgent.customer_category == category)
    if location:
        query = query.filter(MFloatAgent.business_location.ilike(f"%{location}%"))
    if pipeline:
        query = query.filter(MFloatAgent.pipeline_stage == pipeline)
    if okoa:
        query = query.filter(MFloatAgent.okoa_status == okoa)
    if consent is not None:
        query = query.filter(MFloatAgent.messaging_consent == bool(consent))
    if recipient_ids:
        query = query.filter(MFloatAgent.id.in_([int(item) for item in recipient_ids if str(item).isdigit()]))
    if registered_from:
        try:
            query = query.filter(MFloatAgent.created_at >= datetime.fromisoformat(str(registered_from).replace("Z", "+00:00")).replace(tzinfo=None))
        except ValueError:
            pass
    if registered_to:
        try:
            query = query.filter(MFloatAgent.created_at <= datetime.fromisoformat(str(registered_to).replace("Z", "+00:00")).replace(tzinfo=None))
        except ValueError:
            pass

    tags = rules.get("tags") or []
    agents = query.order_by(MFloatAgent.id.asc()).all()
    if tags:
        required_tags = {str(tag).strip().lower() for tag in tags if str(tag).strip()}
        agents = [
            agent for agent in agents
            if required_tags.issubset({str(tag).strip().lower() for tag in (agent.customer_tags or [])})
        ]
    return [agent for agent in agents if _customer_phone(agent)]


def _sms_segment_count(message):
    length = len(message)
    if length <= 160:
        return 1
    return 1 + (length - 161) // 153 + 1


@mfloat_bp.post("/crm/customers")
@jwt_required()
def create_mfloat_customer():
    actor, error = _crm_actor()
    if error:
        return error
    payload = request.get_json(silent=True) or {}
    full_name = str(payload.get("full_name") or "").strip()
    phone_number = str(payload.get("phone_number") or "").strip()
    if not full_name:
        return _error("Customer name is required", 422)
    if not phone_number:
        return _error("Phone number is required", 422)

    for existing in MFloatAgent.query.all():
        if (existing.operator_phone or existing.owner_phone or existing.alternative_phone) == phone_number:
            return _error("A customer with this phone number already exists", 409)

    suffix = uuid4().hex[:10].upper()
    agent = MFloatAgent(
        agent_number=f"CRM-{suffix}",
        store_number=f"CLIENT-{suffix}",
        agent_number_key=f"crm-{suffix}".lower(),
        store_number_key=f"client-{suffix}".lower(),
        owner_name=full_name,
        operator_phone=phone_number,
        alternative_phone=str(payload.get("alternative_phone") or "").strip() or None,
        email=str(payload.get("email") or "").strip() or None,
        customer_category=str(payload.get("customer_category") or "").strip() or None,
        customer_status=str(payload.get("customer_status") or "Active").strip(),
        messaging_consent=bool(payload.get("messaging_consent", True)),
        communication_preferences={"sms": bool(payload.get("messaging_consent", True))},
        customer_tags=[
            str(tag).strip()
            for tag in (payload.get("tags") or [])
            if str(tag).strip()
        ] if isinstance(payload.get("tags"), list) else [],
        business_location=str(payload.get("business_location") or "").strip() or None,
        updated_by_id=actor.id,
    )
    db.session.add(agent)
    db.session.commit()
    return jsonify({"data": _customer_dict(agent)}), 201


@mfloat_bp.post("/crm/customers/import")
@jwt_required()
def import_mfloat_customers():
    actor, error = _crm_actor()
    if error:
        return error
    payload = request.get_json(silent=True) or {}
    rows = payload.get("rows")
    if not isinstance(rows, list) or not rows:
        return _error("rows must contain at least one customer", 422)
    existing_phones = {
        phone.strip()
        for phone, in db.session.query(
            MFloatAgent.operator_phone
        ).filter(MFloatAgent.operator_phone.isnot(None)).all()
        if phone and phone.strip()
    }
    for phone, in db.session.query(
        MFloatAgent.owner_phone
    ).filter(MFloatAgent.owner_phone.isnot(None)).all():
        if phone and phone.strip():
            existing_phones.add(phone.strip())
    for phone, in db.session.query(
        MFloatAgent.alternative_phone
    ).filter(MFloatAgent.alternative_phone.isnot(None)).all():
        if phone and phone.strip():
            existing_phones.add(phone.strip())

    def parse_consent(value):
        if isinstance(value, bool):
            return value
        normalized = str(value).strip().lower()
        if normalized in {"true", "yes", "1", "consented"}:
            return True
        if normalized in {"false", "no", "0", "no consent"}:
            return False
        raise ValueError("messaging_consent must be true/false, yes/no, or consented/no consent")

    valid_customers = []
    errors = []
    skipped = 0
    for row_number, row in enumerate(rows, start=2):
        if not isinstance(row, dict):
            errors.append({"row": row_number, "message": "Row must contain column values"})
            continue
        full_name = str(row.get("full_name") or row.get("name") or "").strip()
        phone_number = str(row.get("phone_number") or row.get("phone") or "").strip()
        if not full_name or not phone_number:
            errors.append({"row": row_number, "message": "full_name and phone_number are required"})
            continue
        if len(full_name) > 160 or len(phone_number) > 40:
            errors.append({"row": row_number, "message": "Name or phone number exceeds the allowed length"})
            continue
        if phone_number in existing_phones:
            skipped += 1
            errors.append({"row": row_number, "message": "Phone number already exists"})
            continue
        customer_status = str(row.get("customer_status") or row.get("status") or "Active").strip()
        if customer_status not in {"Active", "Inactive"}:
            errors.append({"row": row_number, "message": "customer_status must be Active or Inactive"})
            continue
        try:
            messaging_consent = parse_consent(row.get("messaging_consent", True))
        except ValueError as validation_error:
            errors.append({"row": row_number, "message": str(validation_error)})
            continue
        email = str(row.get("email") or "").strip() or None
        category = str(row.get("customer_category") or row.get("category") or "").strip() or None
        location = str(row.get("business_location") or row.get("location") or "").strip() or None
        alternative_phone = str(row.get("alternative_phone") or "").strip() or None
        if email and len(email) > 255:
            errors.append({"row": row_number, "message": "email must not exceed 255 characters"})
            continue
        if category and len(category) > 80:
            errors.append({"row": row_number, "message": "customer_category must not exceed 80 characters"})
            continue
        if location and len(location) > 255:
            errors.append({"row": row_number, "message": "location must not exceed 255 characters"})
            continue
        if alternative_phone and len(alternative_phone) > 40:
            errors.append({"row": row_number, "message": "alternative_phone must not exceed 40 characters"})
            continue
        raw_tags = row.get("tags") or row.get("customer_tags") or []
        if isinstance(raw_tags, str):
            tags = [tag.strip() for tag in re.split(r"[,;]", raw_tags) if tag.strip()]
        elif isinstance(raw_tags, list):
            tags = [str(tag).strip() for tag in raw_tags if str(tag).strip()]
        else:
            errors.append({"row": row_number, "message": "tags must be comma-separated text"})
            continue
        suffix = uuid4().hex[:10].upper()
        valid_customers.append(MFloatAgent(
            agent_number=f"CRM-{suffix}",
            store_number=f"CLIENT-{suffix}",
            agent_number_key=f"crm-{suffix}".lower(),
            store_number_key=f"client-{suffix}".lower(),
            owner_name=full_name,
            operator_phone=phone_number,
            alternative_phone=alternative_phone,
            email=email,
            customer_category=category,
            customer_status=customer_status,
            messaging_consent=messaging_consent,
            communication_preferences={"sms": messaging_consent},
            customer_tags=tags,
            business_location=location,
            updated_by_id=actor.id,
        ))
        existing_phones.add(phone_number)

    try:
        db.session.add_all(valid_customers)
        db.session.commit()
    except SQLAlchemyError:
        db.session.rollback()
        current_app.logger.exception("Unable to import M-Float customers")
        return _error("Unable to import customers. No records were imported.", 500)

    return jsonify({"data": {
        "imported": len(valid_customers),
        "skipped": skipped,
        "errors": errors,
    }})


@mfloat_bp.get("/crm/customers/ids")
@jwt_required()
def list_mfloat_customer_ids():
    actor, error = _crm_actor()
    if error:
        return error
    search = request.args.get("q", "").strip()
    query = MFloatAgent.query.filter(
        MFloatAgent.customer_status != "Deleted",
        MFloatAgent.is_deleted.is_(False),
    )
    if search:
        like = f"%{search}%"
        query = query.filter(or_(
            MFloatAgent.owner_name.ilike(like),
            MFloatAgent.business_name.ilike(like),
            MFloatAgent.operator_name.ilike(like),
            MFloatAgent.operator_phone.ilike(like),
            MFloatAgent.owner_phone.ilike(like),
            MFloatAgent.alternative_phone.ilike(like),
            MFloatAgent.email.ilike(like),
            MFloatAgent.agent_number.ilike(like),
            MFloatAgent.store_number.ilike(like),
        ))
    for field, model_field in (
        ("customer_status", MFloatAgent.customer_status),
        ("customer_category", MFloatAgent.customer_category),
        ("location", MFloatAgent.business_location),
        ("pipeline_stage", MFloatAgent.pipeline_stage),
        ("okoa_status", MFloatAgent.okoa_status),
    ):
        value = request.args.get(field)
        if value:
            query = query.filter(model_field.ilike(f"%{value}%") if field == "location" else model_field == value)
    consent = request.args.get("messaging_consent")
    if consent in {"true", "false"}:
        query = query.filter(MFloatAgent.messaging_consent == (consent == "true"))
    ids = [row.id for row in query.with_entities(MFloatAgent.id).order_by(MFloatAgent.id.asc()).all()]
    return jsonify({"data": ids, "total": len(ids)})


@mfloat_bp.get("/crm/customers")
@jwt_required()
def list_mfloat_customers():
    actor, error = _crm_actor()
    if error:
        return error
    _sync_agent_registry()
    db.session.commit()

    search = request.args.get("q", "").strip()
    page = max(int(request.args.get("page", "1") or 1), 1)
    per_page = min(max(int(request.args.get("per_page", "25") or 25), 1), PAGE_SIZE_MAX)
    query = MFloatAgent.query.filter(
        MFloatAgent.customer_status != "Deleted",
        MFloatAgent.is_deleted.is_(False),
    )
    if search:
        like = f"%{search}%"
        query = query.filter(or_(
            MFloatAgent.owner_name.ilike(like),
            MFloatAgent.business_name.ilike(like),
            MFloatAgent.operator_name.ilike(like),
            MFloatAgent.operator_phone.ilike(like),
            MFloatAgent.owner_phone.ilike(like),
            MFloatAgent.alternative_phone.ilike(like),
            MFloatAgent.email.ilike(like),
            MFloatAgent.agent_number.ilike(like),
            MFloatAgent.store_number.ilike(like),
        ))

    for field, model_field in (
        ("customer_status", MFloatAgent.customer_status),
        ("customer_category", MFloatAgent.customer_category),
        ("location", MFloatAgent.business_location),
        ("pipeline_stage", MFloatAgent.pipeline_stage),
        ("okoa_status", MFloatAgent.okoa_status),
    ):
        value = request.args.get(field)
        if value:
            query = query.filter(model_field.ilike(f"%{value}%") if field == "location" else model_field == value)
    consent = request.args.get("messaging_consent")
    if consent in {"true", "false"}:
        query = query.filter(MFloatAgent.messaging_consent == (consent == "true"))

    sort = request.args.get("sort", "id")
    direction = request.args.get("direction", "desc").lower()
    sort_fields = {
        "id": MFloatAgent.id,
        "name": MFloatAgent.owner_name,
        "phone": MFloatAgent.operator_phone,
        "location": MFloatAgent.business_location,
        "status": MFloatAgent.customer_status,
        "created_at": MFloatAgent.created_at,
    }
    sort_field = sort_fields.get(sort, MFloatAgent.id)
    query = query.order_by(sort_field.desc() if direction == "desc" else sort_field.asc())
    pagination = query.paginate(page=page, per_page=per_page, error_out=False)
    return jsonify({
        "data": [_customer_dict(agent) for agent in pagination.items],
        "pagination": {
            "page": pagination.page,
            "per_page": pagination.per_page,
            "pages": pagination.pages,
            "total": pagination.total,
        },
    })


@mfloat_bp.get("/crm/customers/<int:agent_id>")
@jwt_required()
def get_mfloat_customer(agent_id):
    actor, error = _crm_actor()
    if error:
        return error
    agent = db.session.get(MFloatAgent, agent_id)
    if not agent:
        return _error("Customer not found", 404)
    communications = MFloatInteraction.query.filter_by(agent_id=agent.id).order_by(
        MFloatInteraction.created_at.desc()
    ).limit(100).all()
    return jsonify({
        "data": {
            **_customer_dict(agent),
            "communication_history": [{
                "id": row.id,
                "channel": row.channel,
                "interaction_type": row.interaction_type,
                "response": row.outreach_response,
                "inquiry": row.inquiry,
                "resolution": row.resolution,
                "created_at": row.created_at.isoformat(),
            } for row in communications],
        }
    })


@mfloat_bp.patch("/crm/customers/<int:agent_id>")
@jwt_required()
def update_mfloat_customer(agent_id):
    actor, error = _crm_actor()
    if error:
        return error
    agent = db.session.get(MFloatAgent, agent_id)
    if not agent:
        return _error("Customer not found", 404)
    payload = request.get_json(silent=True) or {}
    allowed = {
        "owner_name": "owner_name",
        "alternative_phone": "alternative_phone",
        "email": "email",
        "customer_category": "customer_category",
        "customer_status": "customer_status",
        "messaging_consent": "messaging_consent",
        "communication_preferences": "communication_preferences",
        "tags": "customer_tags",
        "business_location": "business_location",
    }
    for source, target in allowed.items():
        if source in payload:
            setattr(agent, target, payload[source])
    agent.updated_by_id = actor.id
    db.session.commit()
    return jsonify({"data": _customer_dict(agent)})


@mfloat_bp.delete("/crm/customers/<int:agent_id>")
@jwt_required()
def delete_mfloat_customer(agent_id):
    actor, error = _crm_actor()
    if error:
        return error
    agent = db.session.get(MFloatAgent, agent_id)
    if not agent:
        return _error("Customer not found", 404)
    agent.customer_status = "Deleted"
    agent.messaging_consent = False
    agent.updated_by_id = actor.id
    db.session.commit()
    return jsonify({"data": {"id": agent.id, "deleted": True}})


@mfloat_bp.post("/crm/customers/bulk")
@jwt_required()
def bulk_update_mfloat_customers():
    actor, error = _crm_actor()
    if error:
        return error
    payload = request.get_json(silent=True) or {}
    customer_ids = payload.get("customer_ids") or []
    action = payload.get("action")
    if not isinstance(customer_ids, list) or not customer_ids:
        return _error("customer_ids must contain at least one customer", 422)
    agents = MFloatAgent.query.filter(MFloatAgent.id.in_(customer_ids)).all()
    if action == "activate":
        for agent in agents:
            agent.customer_status = "Active"
    elif action == "deactivate":
        for agent in agents:
            agent.customer_status = "Inactive"
    elif action in {"add_tags", "remove_tags"}:
        tags = payload.get("tags") or []
        if not isinstance(tags, list):
            return _error("tags must be a list", 422)
        for agent in agents:
            existing = {str(tag) for tag in (agent.customer_tags or [])}
            incoming = {str(tag) for tag in tags}
            agent.customer_tags = sorted(existing.union(incoming) if action == "add_tags" else existing.difference(incoming))
    else:
        return _error("Unsupported bulk action", 422)
    for agent in agents:
        agent.updated_by_id = actor.id
    db.session.commit()
    return jsonify({"data": {"updated": len(agents)}})


def _segment_dict(segment):
    return {
        "id": segment.id,
        "name": segment.name,
        "description": segment.description,
        "rules": segment.rules or {},
        "recipient_count": len(_segment_recipients(segment.rules or {})),
        "created_at": segment.created_at.isoformat(),
        "updated_at": segment.updated_at.isoformat(),
    }


@mfloat_bp.route("/crm/segments", methods=["GET", "POST"])
@jwt_required()
def mfloat_segments():
    actor, error = _crm_actor()
    if error:
        return error
    if request.method == "GET":
        segments = MFloatCustomerSegment.query.order_by(
            MFloatCustomerSegment.updated_at.desc()
        ).all()
        return jsonify({"data": [_segment_dict(segment) for segment in segments]})
    payload = request.get_json(silent=True) or {}
    name = str(payload.get("name") or "").strip()
    rules = payload.get("rules")
    if not name:
        return _error("Segment name is required", 422)
    if not isinstance(rules, dict):
        return _error("Segment rules must be an object", 422)
    segment = MFloatCustomerSegment(
        name=name,
        description=str(payload.get("description") or "").strip() or None,
        rules=rules,
        created_by_id=actor.id,
    )
    db.session.add(segment)
    db.session.commit()
    return jsonify({"data": _segment_dict(segment)}), 201


@mfloat_bp.route("/crm/segments/<int:segment_id>", methods=["GET", "PATCH", "DELETE"])
@jwt_required()
def mfloat_segment_detail(segment_id):
    actor, error = _crm_actor()
    if error:
        return error
    segment = db.session.get(MFloatCustomerSegment, segment_id)
    if not segment:
        return _error("Segment not found", 404)
    if request.method == "DELETE":
        db.session.delete(segment)
        db.session.commit()
        return jsonify({"data": {"deleted": True}})
    if request.method == "PATCH":
        payload = request.get_json(silent=True) or {}
        if "name" in payload:
            name = str(payload["name"]).strip()
            if not name:
                return _error("Segment name is required", 422)
            segment.name = name
        if "description" in payload:
            segment.description = str(payload["description"]).strip() or None
        if "rules" in payload:
            if not isinstance(payload["rules"], dict):
                return _error("Segment rules must be an object", 422)
            segment.rules = payload["rules"]
        db.session.commit()
    return jsonify({"data": _segment_dict(segment)})


@mfloat_bp.post("/crm/segments/import")
@jwt_required()
def import_mfloat_segments():
        actor, error = _crm_actor()
        if error:
            return error
        rows = (request.get_json(silent=True) or {}).get("rows")
        if not isinstance(rows, list) or not rows:
            return _error("rows must contain at least one segment", 422)
        segments = []
        errors = []
        for row_number, row in enumerate(rows, start=2):
            if not isinstance(row, dict):
                errors.append({"row": row_number, "message": "Row must contain column values"})
                continue
            name = str(row.get("name") or "").strip()
            if not name or len(name) > 160:
                errors.append({"row": row_number, "message": "name is required and must not exceed 160 characters"})
                continue
            raw_rules = row.get("rules")
            if isinstance(raw_rules, str) and raw_rules.strip():
                try:
                    raw_rules = json.loads(raw_rules)
                except json.JSONDecodeError:
                    errors.append({"row": row_number, "message": "rules must contain valid JSON"})
                    continue
            if raw_rules in (None, ""):
                consent = row.get("messaging_consent")
                rules = {
                    key: row.get(key)
                    for key in ("customer_status", "customer_category", "location", "pipeline_stage")
                    if row.get(key) not in (None, "")
                }
                if consent not in (None, ""):
                    normalized = str(consent).strip().lower()
                    if normalized not in {"true", "false", "yes", "no", "1", "0"}:
                        errors.append({"row": row_number, "message": "messaging_consent must be true/false or yes/no"})
                        continue
                    rules["messaging_consent"] = normalized in {"true", "yes", "1"}
                tags = row.get("tags")
                if isinstance(tags, str):
                    rules["tags"] = [tag.strip() for tag in re.split(r"[,;]", tags) if tag.strip()]
                elif isinstance(tags, list):
                    rules["tags"] = tags
            else:
                rules = raw_rules
            if not isinstance(rules, dict):
                errors.append({"row": row_number, "message": "rules must be an object"})
                continue
            description = str(row.get("description") or "").strip() or None
            if description and len(description) > 500:
                errors.append({"row": row_number, "message": "description must not exceed 500 characters"})
                continue
            segments.append(MFloatCustomerSegment(
                name=name,
                description=description,
                rules=rules,
                created_by_id=actor.id,
            ))

        try:
            db.session.add_all(segments)
            db.session.commit()
        except SQLAlchemyError:
            db.session.rollback()
            current_app.logger.exception("Unable to import M-Float customer segments")
            return _error("Unable to import segments. No records were imported.", 500)
        return jsonify({"data": {"imported": len(segments), "skipped": 0, "errors": errors}})


@mfloat_bp.get("/crm/segments/<int:segment_id>/recipients")
@jwt_required()
def mfloat_segment_recipients(segment_id):
    actor, error = _crm_actor()
    if error:
        return error
    segment = db.session.get(MFloatCustomerSegment, segment_id)
    if not segment:
        return _error("Segment not found", 404)
    recipients = _segment_recipients(segment.rules or {})
    return jsonify({"data": [_customer_dict(agent) for agent in recipients], "total": len(recipients)})


def _template_dict(template):
    return {
        "id": template.id,
        "name": template.name,
        "channel": template.channel,
        "body": template.body,
        "created_at": template.created_at.isoformat(),
        "updated_at": template.updated_at.isoformat(),
    }


@mfloat_bp.route("/crm/templates", methods=["GET", "POST"])
@jwt_required()
def mfloat_templates():
    actor, error = _crm_actor()
    if error:
        return error
    if request.method == "GET":
        templates = MFloatMessageTemplate.query.order_by(
            MFloatMessageTemplate.updated_at.desc()
        ).all()
        return jsonify({"data": [_template_dict(template) for template in templates]})
    payload = request.get_json(silent=True) or {}
    name = str(payload.get("name") or "").strip()
    body = str(payload.get("body") or "").strip()
    channel = str(payload.get("channel") or "SMS").upper()
    if not name or not body:
        return _error("Template name and body are required", 422)
    if channel != "SMS":
        return _error("Only SMS templates are currently supported", 422)
    template = MFloatMessageTemplate(
        name=name,
        channel=channel,
        body=body,
        created_by_id=actor.id,
    )
    db.session.add(template)
    db.session.commit()
    return jsonify({"data": _template_dict(template)}), 201


@mfloat_bp.post("/crm/templates/import")
@jwt_required()
def import_mfloat_templates():
    actor, error = _crm_actor()
    if error:
        return error
    rows = (request.get_json(silent=True) or {}).get("rows")
    if not isinstance(rows, list) or not rows:
        return _error("rows must contain at least one template", 422)
    templates = []
    errors = []
    for row_number, row in enumerate(rows, start=2):
        if not isinstance(row, dict):
            errors.append({"row": row_number, "message": "Row must contain column values"})
            continue
        name = str(row.get("name") or "").strip()
        body = str(row.get("body") or row.get("message") or "").strip()
        channel = str(row.get("channel") or "SMS").strip().upper()
        if not name or len(name) > 160 or not body:
            errors.append({"row": row_number, "message": "name (up to 160 characters) and body are required"})
            continue
        if channel != "SMS":
            errors.append({"row": row_number, "message": "Only SMS templates are currently supported"})
            continue
        templates.append(MFloatMessageTemplate(
            name=name,
            channel=channel,
            body=body,
            created_by_id=actor.id,
        ))

    try:
        db.session.add_all(templates)
        db.session.commit()
    except SQLAlchemyError:
        db.session.rollback()
        current_app.logger.exception("Unable to import M-Float message templates")
        return _error("Unable to import templates. No records were imported.", 500)
    return jsonify({"data": {"imported": len(templates), "skipped": 0, "errors": errors}})


@mfloat_bp.route("/crm/templates/<int:template_id>", methods=["PATCH", "DELETE"])
@jwt_required()
def mfloat_template_detail(template_id):
    actor, error = _crm_actor()
    if error:
        return error
    template = db.session.get(MFloatMessageTemplate, template_id)
    if not template:
        return _error("Template not found", 404)
    if request.method == "DELETE":
        db.session.delete(template)
        db.session.commit()
        return jsonify({"data": {"deleted": True}})
    payload = request.get_json(silent=True) or {}
    if "name" in payload:
        name = str(payload["name"]).strip()
        if not name:
            return _error("Template name is required", 422)
        template.name = name
    if "body" in payload:
        body = str(payload["body"]).strip()
        if not body:
            return _error("Template body is required", 422)
        template.body = body
    db.session.commit()
    return jsonify({"data": _template_dict(template)})


def _campaign_recipients(campaign):
    if campaign.segment_id:
        segment = db.session.get(MFloatCustomerSegment, campaign.segment_id)
        if segment:
            return _segment_recipients(segment.rules or {})
    return [recipient.agent for recipient in campaign.recipients]


def _campaign_dict(campaign):
    return {
        "id": campaign.id,
        "name": campaign.name,
        "channel": campaign.channel,
        "message_template": campaign.message_template,
        "status": campaign.status,
        "scheduled_at": campaign.scheduled_at.isoformat() if campaign.scheduled_at else None,
        "timezone_name": campaign.timezone_name,
        "segment_id": campaign.segment_id,
        "recipient_count": campaign.recipient_count,
        "sent_count": campaign.sent_count,
        "failed_count": campaign.failed_count,
        "started_at": campaign.started_at.isoformat() if campaign.started_at else None,
        "completed_at": campaign.completed_at.isoformat() if campaign.completed_at else None,
        "created_at": campaign.created_at.isoformat(),
        "updated_at": campaign.updated_at.isoformat(),
    }


def _parse_campaign_datetime(value):
    if value in (None, ""):
        return None
    if not isinstance(value, str):
        raise ValueError("scheduled_at must be an ISO-8601 datetime")
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError as error:
        raise ValueError("scheduled_at must be an ISO-8601 datetime") from error
    zone = ZoneInfo("Africa/Nairobi")
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=zone)
    return parsed.astimezone(timezone.utc).replace(tzinfo=None)


@mfloat_bp.route("/crm/campaigns", methods=["GET", "POST"])
@jwt_required()
def mfloat_campaigns():
    actor, error = _crm_actor()
    if error:
        return error
    if request.method == "GET":
        page = max(int(request.args.get("page", "1") or 1), 1)
        per_page = min(max(int(request.args.get("per_page", "25") or 25), 1), PAGE_SIZE_MAX)
        status = request.args.get("status")
        query = MFloatCampaign.query
        if status:
            query = query.filter(MFloatCampaign.status == status.upper())
        pagination = query.order_by(MFloatCampaign.updated_at.desc()).paginate(
            page=page, per_page=per_page, error_out=False
        )
        return jsonify({
            "data": [_campaign_dict(campaign) for campaign in pagination.items],
            "pagination": {
                "page": pagination.page,
                "per_page": pagination.per_page,
                "pages": pagination.pages,
                "total": pagination.total,
            },
        })

    payload = request.get_json(silent=True) or {}
    name = str(payload.get("name") or "").strip()
    channel = str(payload.get("channel") or "SMS").upper()
    message_template = str(payload.get("message_template") or "").strip()
    segment_id = payload.get("segment_id")
    if not name or not message_template:
        return _error("Campaign name and message are required", 422)
    if channel != "SMS":
        return _error("Only SMS campaigns are currently supported", 422)
    unknown_placeholders = sorted(set(re.findall(r"{{([^{}]+)}}", message_template)) - {
        "customer_name", "customer_id", "customer_phone"
    })
    if unknown_placeholders:
        return _error("Unsupported placeholders: " + ", ".join(unknown_placeholders), 422)
    if segment_id is not None:
        segment = db.session.get(MFloatCustomerSegment, int(segment_id))
        if not segment:
            return _error("Segment not found", 404)
    campaign = MFloatCampaign(
        name=name,
        channel=channel,
        message_template=message_template,
        status="DRAFT",
        segment_id=int(segment_id) if segment_id is not None else None,
        timezone_name="Africa/Nairobi",
        created_by_id=actor.id,
    )
    db.session.add(campaign)
    db.session.commit()

    recipient_ids = payload.get("recipient_ids") or []
    recipient_agents = []
    if recipient_ids:
        recipient_agents = MFloatAgent.query.filter(
            MFloatAgent.id.in_([int(item) for item in recipient_ids if str(item).isdigit()]),
            MFloatAgent.is_deleted.is_(False),
        ).all()
    elif campaign.segment_id:
        segment = db.session.get(MFloatCustomerSegment, campaign.segment_id)
        recipient_agents = _segment_recipients(segment.rules or {}) if segment else []
    recipient_count = len({agent.id for agent in recipient_agents})
    campaign.recipient_count = recipient_count
    db.session.commit()
    return jsonify({"data": _campaign_dict(campaign)}), 201


@mfloat_bp.post("/crm/campaigns/import")
@jwt_required()
def import_mfloat_campaigns():
    actor, error = _crm_actor()
    if error:
        return error
    rows = (request.get_json(silent=True) or {}).get("rows")
    if not isinstance(rows, list) or not rows:
        return _error("rows must contain at least one campaign", 422)
    campaigns = []
    errors = []
    for row_number, row in enumerate(rows, start=2):
        if not isinstance(row, dict):
            errors.append({"row": row_number, "message": "Row must contain column values"})
            continue
        name = str(row.get("name") or "").strip()
        message_template = str(row.get("message_template") or row.get("message") or "").strip()
        channel = str(row.get("channel") or "SMS").strip().upper()
        if not name or len(name) > 160 or not message_template:
            errors.append({"row": row_number, "message": "name (up to 160 characters) and message_template are required"})
            continue
        if channel != "SMS":
            errors.append({"row": row_number, "message": "Only SMS campaigns are currently supported"})
            continue
        unknown_placeholders = sorted(set(re.findall(r"{{([^{}]+)}}", message_template)) - {
            "customer_name", "customer_id", "customer_phone"
        })
        if unknown_placeholders:
            errors.append({"row": row_number, "message": "Unsupported placeholders: " + ", ".join(unknown_placeholders)})
            continue
        raw_segment_id = row.get("segment_id")
        segment_id = None
        if raw_segment_id not in (None, ""):
            try:
                segment_id = int(raw_segment_id)
            except (TypeError, ValueError):
                errors.append({"row": row_number, "message": "segment_id must be a saved segment ID"})
                continue
            if not db.session.get(MFloatCustomerSegment, segment_id):
                errors.append({"row": row_number, "message": f"Saved segment {segment_id} was not found"})
                continue
        campaigns.append(MFloatCampaign(
            name=name,
            channel=channel,
            message_template=message_template,
            status="DRAFT",
            segment_id=segment_id,
            timezone_name="Africa/Nairobi",
            created_by_id=actor.id,
        ))

    try:
        db.session.add_all(campaigns)
        db.session.commit()
    except SQLAlchemyError:
        db.session.rollback()
        current_app.logger.exception("Unable to import M-Float campaigns")
        return _error("Unable to import campaigns. No records were imported.", 500)
    return jsonify({
        "data": {
            "imported": len(campaigns),
            "skipped": 0,
            "errors": errors,
            "note": "Imported campaigns are drafts and will not send until reviewed and confirmed.",
        }
    })


@mfloat_bp.route("/crm/campaigns/<int:campaign_id>", methods=["GET", "PATCH", "DELETE"])
@jwt_required()
def mfloat_campaign_detail(campaign_id):
    actor, error = _crm_actor()
    if error:
        return error
    campaign = db.session.get(MFloatCampaign, campaign_id)
    if not campaign:
        return _error("Campaign not found", 404)
    if request.method == "DELETE":
        if campaign.status not in {"DRAFT", "CANCELLED"}:
            return _error("Only drafts or cancelled campaigns can be deleted", 409)
        db.session.delete(campaign)
        db.session.commit()
        return jsonify({"data": {"deleted": True}})
    if request.method == "PATCH":
        if campaign.status != "DRAFT":
            return _error("Only draft campaigns can be edited", 409)
        payload = request.get_json(silent=True) or {}
        for source, target in (
            ("name", "name"),
            ("channel", "channel"),
            ("message_template", "message_template"),
            ("segment_id", "segment_id"),
        ):
            if source in payload:
                setattr(campaign, target, payload[source])
        db.session.commit()
    return jsonify({"data": _campaign_dict(campaign)})


@mfloat_bp.post("/crm/campaigns/<int:campaign_id>/preview")
@jwt_required()
def preview_mfloat_campaign(campaign_id):
    actor, error = _crm_actor()
    if error:
        return error
    campaign = db.session.get(MFloatCampaign, campaign_id)
    if not campaign:
        return _error("Campaign not found", 404)
    payload = request.get_json(silent=True) or {}
    recipient_ids = payload.get("recipient_ids") or []
    if recipient_ids:
        recipients = MFloatAgent.query.filter(
            MFloatAgent.id.in_([int(item) for item in recipient_ids if str(item).isdigit()]),
            MFloatAgent.is_deleted.is_(False),
        ).all()
    elif campaign.segment_id:
        segment = db.session.get(MFloatCustomerSegment, campaign.segment_id)
        recipients = _segment_recipients(segment.rules or {}) if segment else []
    else:
        recipients = [recipient.agent for recipient in campaign.recipients]
    previews = [{
        "customer_id": _customer_id(agent),
        "name": _customer_name(agent),
        "phone": _customer_phone(agent),
        "message": _personalize_message(campaign.message_template, agent),
    } for agent in recipients[:20]]
    message_lengths = [_sms_segment_count(_personalize_message(campaign.message_template, agent)) for agent in recipients]
    return jsonify({
        "data": {
            "recipient_count": len(recipients),
            "previews": previews,
            "estimated_sms_segments": sum(message_lengths) if previews else 0,
        }
    })


@mfloat_bp.post("/crm/campaigns/<int:campaign_id>/confirm")
@jwt_required()
def confirm_mfloat_campaign(campaign_id):
    actor, error = _crm_actor()
    if error:
        return error
    campaign = db.session.get(MFloatCampaign, campaign_id)
    if not campaign:
        return _error("Campaign not found", 404)
    if campaign.status not in {"DRAFT"}:
        return _error("Only draft campaigns can be confirmed", 409)
    payload = request.get_json(silent=True) or {}
    recipient_ids = payload.get("recipient_ids") or []
    if recipient_ids:
        recipients = MFloatAgent.query.filter(
            MFloatAgent.id.in_([int(item) for item in recipient_ids if str(item).isdigit()]),
            MFloatAgent.is_deleted.is_(False),
        ).all()
    elif campaign.segment_id:
        segment = db.session.get(MFloatCustomerSegment, campaign.segment_id)
        recipients = _segment_recipients(segment.rules or {}) if segment else []
    else:
        recipients = []
    recipients = [
        agent for agent in recipients
        if agent.messaging_consent and agent.customer_status == "Active" and _customer_phone(agent)
    ]
    if not recipients:
        return _error("No eligible recipients with messaging consent were found", 422)

    for recipient in recipients:
        db.session.add(MFloatCampaignRecipient(
            campaign_id=campaign.id,
            agent_id=recipient.id,
            snapshot_name=_customer_name(recipient),
            snapshot_phone=_customer_phone(recipient),
            snapshot_customer_id=_customer_id(recipient),
            personalized_message=_personalize_message(campaign.message_template, recipient),
            status="PENDING",
        ))
    campaign.recipient_count = len(recipients)
    scheduled_at = payload.get("scheduled_at")
    if scheduled_at:
        try:
            campaign.scheduled_at = _parse_campaign_datetime(scheduled_at)
        except ValueError as parse_error:
            db.session.rollback()
            return _error(str(parse_error), 422)
        if campaign.scheduled_at <= datetime.utcnow():
            return _error("scheduled_at must be in the future", 422)
        campaign.status = "SCHEDULED"
    else:
        campaign.scheduled_at = None
        campaign.status = "QUEUED"
    db.session.commit()
    record_outbox_event("MFloatCampaignConfirmed", {
        "campaign_id": campaign.id,
        "recipient_count": campaign.recipient_count,
        "status": campaign.status,
    })
    db.session.commit()
    return jsonify({"data": _campaign_dict(campaign)}), 202


@mfloat_bp.post("/crm/campaigns/<int:campaign_id>/pause")
@jwt_required()
def pause_mfloat_campaign(campaign_id):
    actor, error = _crm_actor()
    if error:
        return error
    campaign = db.session.get(MFloatCampaign, campaign_id)
    if not campaign:
        return _error("Campaign not found", 404)
    if campaign.status not in {"SCHEDULED", "QUEUED", "PROCESSING"}:
        return _error("Only scheduled or active campaigns can be paused", 409)
    campaign.status = "PAUSED"
    db.session.commit()
    return jsonify({"data": _campaign_dict(campaign)})


@mfloat_bp.post("/crm/campaigns/<int:campaign_id>/cancel")
@jwt_required()
def cancel_mfloat_campaign(campaign_id):
    actor, error = _crm_actor()
    if error:
        return error
    campaign = db.session.get(MFloatCampaign, campaign_id)
    if not campaign:
        return _error("Campaign not found", 404)
    if campaign.status in {"COMPLETED", "FAILED", "PARTIALLY_COMPLETED"}:
        return _error("Terminal campaigns cannot be cancelled", 409)
    payload = request.get_json(silent=True) or {}
    campaign.status = "CANCELLED"
    campaign.cancel_reason = str(payload.get("reason") or "").strip() or None
    MFloatCampaignRecipient.query.filter_by(campaign_id=campaign.id).filter(
        MFloatCampaignRecipient.status.in_(["PENDING", "QUEUED"])
    ).update({"status": "CANCELLED"}, synchronize_session=False)
    db.session.commit()
    return jsonify({"data": _campaign_dict(campaign)})


@mfloat_bp.get("/crm/campaigns/<int:campaign_id>/deliveries")
@jwt_required()
def mfloat_campaign_deliveries(campaign_id):
    actor, error = _crm_actor()
    if error:
        return error
    campaign = db.session.get(MFloatCampaign, campaign_id)
    if not campaign:
        return _error("Campaign not found", 404)
    page = max(int(request.args.get("page", "1") or 1), 1)
    per_page = min(max(int(request.args.get("per_page", "25") or 25), 1), PAGE_SIZE_MAX)
    query = MFloatCampaignDelivery.query.filter_by(campaign_id=campaign.id)
    pagination = query.order_by(MFloatCampaignDelivery.queued_at.desc()).paginate(
        page=page, per_page=per_page, error_out=False
    )
    return jsonify({
        "data": [{
            "id": row.id,
            "recipient_id": row.recipient_id,
            "channel": row.channel,
            "phone_number": row.phone_number,
            "status": row.status,
            "provider_reference": row.provider_reference,
            "error_message": row.error_message,
            "attempts": row.attempts,
            "queued_at": row.queued_at.isoformat(),
            "sent_at": row.sent_at.isoformat() if row.sent_at else None,
            "completed_at": row.completed_at.isoformat() if row.completed_at else None,
        } for row in pagination.items],
        "pagination": {
            "page": pagination.page,
            "per_page": pagination.per_page,
            "pages": pagination.pages,
            "total": pagination.total,
        },
    })