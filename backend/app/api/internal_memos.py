from datetime import datetime

from flask import Blueprint, jsonify, request
from flask_jwt_extended import get_jwt_identity, jwt_required
from sqlalchemy.orm import joinedload

from app.extensions import db
from app.models import (
    Department,
    DepartmentAssignmentHistory,
    InternalMemo,
    InternalMemoRecipient,
    User,
)
from app.utils.organization import (
    ORGANIZATIONAL_ROLE_LEVELS,
    get_active_assignment,
)
from app.utils.rbac import is_system_admin


internal_memos_bp = Blueprint("internal_memos", __name__, url_prefix="/api/internal-memos")
SENDER_ROLES = {"general_manager", "department_manager", "team_leader"}


def _current_user():
    identity = get_jwt_identity()
    try:
        user_id = int(identity)
    except (TypeError, ValueError):
        return None
    user = db.session.get(User, user_id)
    if (
        not user
        or not user.is_currently_active()
        or user.account_status != "approved"
    ):
        return None
    return user


def _active_assignment(user):
    assignment = get_active_assignment(user.id)
    if assignment and assignment.started_at <= datetime.utcnow():
        return assignment
    return None


def _active_users():
    return User.active_query().filter(User.account_status == "approved")


def _active_assigned_users(department_id, manager_id=None):
    now = datetime.utcnow()
    query = (
        db.session.query(User)
        .join(
            DepartmentAssignmentHistory,
            User.id == DepartmentAssignmentHistory.user_id,
        )
        .filter(
            DepartmentAssignmentHistory.ended_at.is_(None),
            DepartmentAssignmentHistory.started_at <= now,
            DepartmentAssignmentHistory.department_id.is_not(None),
            User.is_active.is_(True),
            User.is_archived.is_(False),
            User.is_deleted.is_(False),
            User.account_status == "approved",
        )
    )
    if department_id is not None:
        query = query.filter(DepartmentAssignmentHistory.department_id == department_id)
    if manager_id is not None:
        query = query.filter(User.manager_id == manager_id)
    return query.distinct().order_by(User.full_name, User.id)


def _assignment_users(role):
    now = datetime.utcnow()
    return (
        db.session.query(User)
        .join(
            DepartmentAssignmentHistory,
            User.id == DepartmentAssignmentHistory.user_id,
        )
        .filter(
            DepartmentAssignmentHistory.organizational_role == role,
            DepartmentAssignmentHistory.ended_at.is_(None),
            DepartmentAssignmentHistory.started_at <= now,
            User.is_active.is_(True),
            User.is_archived.is_(False),
            User.is_deleted.is_(False),
            User.account_status == "approved",
        )
    )


def _user_summary(user, include_contact=False):
    department = user.department_record.name if user.department_record else user.department
    summary = {
        "id": user.id,
        "name": user.full_name,
        "employee_id": user.employee_id,
        "department": department or "",
        "position": user.job_position_title or user.role.replace("_", " ").title(),
    }
    if include_contact:
        summary["email"] = user.email or user.contact_email or ""
        summary["phone"] = user.phone_number or user.contact_phone or ""
    return summary


def _active_assignment_map(users):
    user_ids = [user.id for user in users]
    if not user_ids:
        return {}
    assignments = (
        DepartmentAssignmentHistory.query
        .filter(
            DepartmentAssignmentHistory.user_id.in_(user_ids),
            DepartmentAssignmentHistory.ended_at.is_(None),
            DepartmentAssignmentHistory.started_at <= datetime.utcnow(),
        )
        .order_by(
            DepartmentAssignmentHistory.started_at.desc(),
            DepartmentAssignmentHistory.id.desc(),
        )
        .all()
    )
    result = {}
    for assignment in assignments:
        result.setdefault(assignment.user_id, assignment)
    return result


def _can_edit_profile(actor, actor_assignment, target, target_assignment):
    if is_system_admin(target):
        return is_system_admin(actor)
    if is_system_admin(actor):
        return True

    actor_role = actor_assignment.organizational_role if actor_assignment else None
    if actor_role == "general_manager":
        return True

    if (
        actor_role in {"department_manager", "team_leader"}
        and target_assignment
        and actor_assignment.department_id == target_assignment.department_id
        and ORGANIZATIONAL_ROLE_LEVELS.get(actor_role, 0)
        < ORGANIZATIONAL_ROLE_LEVELS.get(target_assignment.organizational_role, 0)
    ):
        return actor_role != "team_leader" or target.manager_id == actor.id

    return (
        str(actor.role or "").upper() == "MANAGER"
        and target.manager_id == actor.id
    )


def _employee_summaries(actor, actor_assignment, users):
    assignments = _active_assignment_map(users)
    summaries = []
    for employee in users:
        summary = _user_summary(employee, include_contact=True)
        summary["status"] = "Active"
        summary["can_edit"] = _can_edit_profile(
            actor,
            actor_assignment,
            employee,
            assignments.get(employee.id),
        )
        summaries.append(summary)
    return summaries


def _department_users(department_id):
    users = {
        user.id: user
        for user in _active_users()
        .filter(User.department_id == department_id)
        .all()
    }
    users.update(
        (user.id, user)
        for user in _active_assigned_users(department_id).all()
    )
    return sorted(users.values(), key=lambda user: (user.full_name.lower(), user.id))


def _all_department_users():
    users = {
        user.id: user
        for user in _active_users()
        .filter(User.department_id.is_not(None))
        .all()
    }
    users.update(
        (user.id, user)
        for user in _active_assigned_users(None).all()
    )
    return sorted(users.values(), key=lambda user: (user.full_name.lower(), user.id))


def _recipient_candidates(user, assignment):
    if assignment.organizational_role == "department_manager":
        if assignment.department_id is None:
            return []
        return [
            candidate
            for candidate in _department_users(assignment.department_id)
            if candidate.id != user.id
        ]
    if assignment.organizational_role == "team_leader":
        if assignment.department_id is None:
            return []
        candidates = {
            candidate.id: candidate
            for candidate in _active_users()
            .filter(
                User.manager_id == user.id,
                User.department_id == assignment.department_id,
            )
            .all()
        }
        candidates.update(
            (candidate.id, candidate)
            for candidate in _active_assigned_users(
                assignment.department_id,
                manager_id=user.id,
            ).all()
        )
        return sorted(
            (candidate for candidate in candidates.values() if candidate.id != user.id),
            key=lambda candidate: (candidate.full_name.lower(), candidate.id),
        )
    return []


def _options(user):
    assignment = _active_assignment(user)
    role = assignment.organizational_role if assignment else None
    can_send = role in SENDER_ROLES
    result = {
        "can_send": can_send,
        "role": role,
        "departments": [],
        "heads": [],
        "employees": [],
        "recipients": [],
        "scope_department": None,
    }
    if not can_send:
        return result
    if role == "general_manager":
        result["departments"] = [
            {"id": department.id, "name": department.name}
            for department in Department.query.order_by(Department.name).all()
        ]
        result["heads"] = [
            _user_summary(user)
            for user in _assignment_users("department_manager")
            .order_by(User.full_name, User.id)
            .all()
        ]
        result["employees"] = _employee_summaries(
            user,
            assignment,
            _all_department_users(),
        )
    else:
        result["scope_department"] = assignment.department_name
        if assignment.department_id is not None:
            result["departments"] = [{
                "id": assignment.department_id,
                "name": assignment.department_name,
            }]
        result["recipients"] = _employee_summaries(
            user,
            assignment,
            _recipient_candidates(user, assignment),
        )
    return result


def _ids_from_payload(value, field):
    if not isinstance(value, list) or not value:
        raise ValueError(f"Select at least one {field}.")
    if any(
        isinstance(item, bool)
        or not isinstance(item, (int, str))
        or (isinstance(item, str) and not item.strip().isdecimal())
        for item in value
    ):
        raise ValueError(f"Invalid {field} selection.")
    try:
        ids = {int(item) for item in value}
    except (TypeError, ValueError):
        raise ValueError(f"Invalid {field} selection.") from None
    if len(ids) != len(value):
        raise ValueError(f"Invalid {field} selection.")
    return ids


def _resolve_general_manager_recipients(user, payload):
    audiences = payload.get("audiences")
    if (
        not isinstance(audiences, list)
        or not audiences
        or any(not isinstance(audience, str) for audience in audiences)
    ):
        raise ValueError("Select at least one audience.")
    recipients = {}
    for audience in set(audiences):
        if audience == "all_heads":
            candidates = _assignment_users("department_manager").all()
        elif audience == "selected_heads":
            head_ids = _ids_from_payload(payload.get("head_ids"), "department heads")
            candidates = _assignment_users("department_manager").filter(User.id.in_(head_ids)).all()
            if {candidate.id for candidate in candidates} != head_ids:
                raise ValueError("One or more selected department heads are unavailable.")
        elif audience == "all_employees":
            candidates = _all_department_users()
        elif audience == "selected_employees":
            employee_ids = _ids_from_payload(
                payload.get("employee_ids"), "employees"
            )
            candidates_by_id = {
                candidate.id: candidate
                for candidate in _all_department_users()
            }
            if set(candidates_by_id) & employee_ids != employee_ids:
                raise ValueError("One or more selected employees are unavailable.")
            candidates = [
                candidates_by_id[employee_id]
                for employee_id in sorted(employee_ids)
            ]
        elif audience == "selected_departments":
            department_ids = _ids_from_payload(
                payload.get("department_ids"), "departments"
            )
            available_ids = {
                row[0] for row in db.session.query(Department.id)
                .filter(Department.id.in_(department_ids)).all()
            }
            if available_ids != department_ids:
                raise ValueError("One or more selected departments are unavailable.")
            candidates = []
            for department_id in department_ids:
                candidates.extend(_department_users(department_id))
        else:
            raise ValueError("An audience selection is invalid.")
        recipients.update(
            (candidate.id, candidate)
            for candidate in candidates
            if candidate.id != user.id
        )
    return list(recipients.values())


def _resolve_scoped_recipients(user, assignment, payload):
    audience = payload.get("audience")
    if audience == "all_in_scope":
        return _recipient_candidates(user, assignment)
    if audience != "selected_recipients":
        raise ValueError("Select an audience within your assigned scope.")
    recipient_ids = _ids_from_payload(
        payload.get("recipient_ids"), "recipients"
    )
    candidates = _recipient_candidates(user, assignment)
    by_id = {candidate.id: candidate for candidate in candidates}
    if set(by_id) & recipient_ids != recipient_ids:
        raise ValueError("One or more selected recipients are outside your assigned scope.")
    return [by_id[recipient_id] for recipient_id in sorted(recipient_ids)]


def _memo_summary(memo, read_at=None, recipient_count=None, read_count=None):
    data = {
        "id": memo.id,
        "subject": memo.subject,
        "body": memo.body,
        "created_at": memo.created_at.isoformat(),
        "sender": _user_summary(memo.sender),
    }
    if read_at is not None:
        data["read_at"] = read_at.isoformat()
    if recipient_count is not None:
        data["recipient_count"] = recipient_count
        data["read_count"] = read_count
    return data


@internal_memos_bp.get("/options")
@jwt_required()
def get_internal_memo_options():
    user = _current_user()
    if not user:
        return jsonify({"error": {"message": "An active account is required."}}), 403
    return jsonify({"data": _options(user)})


@internal_memos_bp.get("")
@jwt_required()
def get_internal_memos():
    user = _current_user()
    if not user:
        return jsonify({"error": {"message": "An active account is required."}}), 403
    box = request.args.get("box", "inbox")
    if box == "inbox":
        rows = (
            InternalMemoRecipient.query
            .filter_by(user_id=user.id)
            .join(InternalMemo)
            .options(
                joinedload(InternalMemoRecipient.memo).joinedload(InternalMemo.sender)
            )
            .order_by(InternalMemo.created_at.desc(), InternalMemo.id.desc())
            .all()
        )
        memos = [
            _memo_summary(row.memo, read_at=row.read_at)
            for row in rows
        ]
        return jsonify({"data": memos})
    if box == "sent":
        memos = (
            InternalMemo.query
            .filter_by(sender_id=user.id)
            .options(
                joinedload(InternalMemo.sender),
                joinedload(InternalMemo.recipients).joinedload(InternalMemoRecipient.user),
            )
            .order_by(InternalMemo.created_at.desc(), InternalMemo.id.desc())
            .all()
        )
        data = []
        for memo in memos:
            item = _memo_summary(
                memo,
                recipient_count=len(memo.recipients),
                read_count=sum(row.read_at is not None for row in memo.recipients),
            )
            item["recipients"] = [
                {
                    **_user_summary(row.user),
                    "read_at": row.read_at.isoformat() if row.read_at else None,
                }
                for row in memo.recipients
            ]
            data.append(item)
        return jsonify({"data": data})
    return jsonify({"error": {"message": "Choose either the inbox or sent memos."}}), 400


@internal_memos_bp.post("")
@jwt_required()
def send_internal_memo():
    user = _current_user()
    if not user:
        return jsonify({"error": {"message": "An active account is required."}}), 403
    assignment = _active_assignment(user)
    if not assignment or assignment.organizational_role not in SENDER_ROLES:
        return jsonify({"error": {"message": "You are not allowed to send internal memos."}}), 403

    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return jsonify({"error": {"message": "Provide memo details in a JSON object."}}), 400
    subject = payload.get("subject")
    body = payload.get("body")
    if not isinstance(subject, str) or not subject.strip() or len(subject.strip()) > 160:
        return jsonify({"error": {"message": "Enter a subject of 1 to 160 characters."}}), 400
    if not isinstance(body, str) or not body.strip() or len(body.strip()) > 5000:
        return jsonify({"error": {"message": "Enter a message of 1 to 5000 characters."}}), 400

    try:
        recipients = (
            _resolve_general_manager_recipients(user, payload)
            if assignment.organizational_role == "general_manager"
            else _resolve_scoped_recipients(user, assignment, payload)
        )
    except ValueError as error:
        return jsonify({"error": {"message": str(error)}}), 400
    if not recipients:
        return jsonify({"error": {"message": "The selected audience has no eligible recipients."}}), 400

    memo = InternalMemo(
        sender_id=user.id,
        subject=subject.strip(),
        body=body.strip(),
    )
    memo.recipients = [
        InternalMemoRecipient(user_id=recipient.id)
        for recipient in recipients
    ]
    db.session.add(memo)
    db.session.commit()
    return jsonify({
        "data": {
            "id": memo.id,
            "recipient_count": len(recipients),
            "message": f"Memo sent to {len(recipients)} recipient(s).",
        }
    }), 201


@internal_memos_bp.post("/<int:memo_id>/read")
@jwt_required()
def mark_internal_memo_read(memo_id):
    user = _current_user()
    if not user:
        return jsonify({"error": {"message": "An active account is required."}}), 403
    recipient = InternalMemoRecipient.query.filter_by(
        memo_id=memo_id,
        user_id=user.id,
    ).first()
    if not recipient:
        return jsonify({"error": {"message": "Memo not found in your inbox."}}), 404
    if recipient.read_at is None:
        recipient.read_at = datetime.utcnow()
        db.session.commit()
    return jsonify({"data": {"read_at": recipient.read_at.isoformat()}})
