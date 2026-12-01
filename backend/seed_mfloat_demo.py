"""Seed ten clearly marked M-Float cash-basis demonstration clients."""

from datetime import datetime, timedelta

from app import create_app
from app.extensions import db
from app.models import (
    MFloatAgent,
    MFloatAgentAssignment,
    MFloatFollowUpSchedule,
    MFloatInteraction,
    MFloatUserRole,
    Role,
    User,
    UserRole,
)


MARKER = "SYSTEM TEST - M-FLOAT"

DEMO_CLIENTS = (
    ("MF-DEMO-001", "STORE-DEMO-001", "M-Pesa Agent", "Nairobi Central Mobile", "Nairobi CBD", "SYSTEM TEST - Jane Njeri", "+254700900001", "Amina Operator", "+254710900001", "promised"),
    ("MF-DEMO-002", "STORE-DEMO-002", "M-Pesa Sub-Agent", "Kasarani Corner Shop", "Kasarani, Nairobi", "SYSTEM TEST - Peter Otieno", "+254700900002", "Kevin Operator", "+254710900002", "interested"),
    ("MF-DEMO-003", "STORE-DEMO-003", "M-Pesa Agent", "Westlands Float Hub", "Westlands, Nairobi", "SYSTEM TEST - Grace Wanjiku", "+254700900003", "Lydia Operator", "+254710900003", "appointment"),
    ("MF-DEMO-004", "STORE-DEMO-004", "M-Pesa Sub-Agent", "Milimani Mini Shop", "Milimani, Kisumu", "SYSTEM TEST - Brian Ouma", "+254700900004", "David Operator", "+254710900004", "unreachable"),
    ("MF-DEMO-005", "STORE-DEMO-005", "M-Pesa Agent", "Thika Town Airtime", "Thika Town", "SYSTEM TEST - Mary Muthoni", "+254700900005", "Sam Operator", "+254710900005", "interested"),
    ("MF-DEMO-006", "STORE-DEMO-006", "M-Pesa Sub-Agent", "Nyali Quick Shop", "Nyali, Mombasa", "SYSTEM TEST - Hassan Ali", "+254700900006", "Zainab Operator", "+254710900006", "promised"),
    ("MF-DEMO-007", "STORE-DEMO-007", "M-Pesa Agent", "Nakuru Mobile Point", "Nakuru Town", "SYSTEM TEST - Ruth Chebet", "+254700900007", "John Operator", "+254710900007", "not_interested"),
    ("MF-DEMO-008", "STORE-DEMO-008", "M-Pesa Sub-Agent", "Eldoret Express", "Eldoret Town", "SYSTEM TEST - Samuel Kiptoo", "+254700900008", "Rachael Operator", "+254710900008", "new"),
    ("MF-DEMO-009", "STORE-DEMO-009", "M-Pesa Agent", "Machakos Float Centre", "Machakos Town", "SYSTEM TEST - Lucy Mwende", "+254700900009", "James Operator", "+254710900009", "appointment"),
    ("MF-DEMO-010", "STORE-DEMO-010", "M-Pesa Sub-Agent", "Kisii Community Shop", "Kisii Town", "SYSTEM TEST - Faith Moraa", "+254700900010", "Eric Operator", "+254710900010", "promised"),
)


def _find_representative():
    juliet = User.query.filter(User.full_name.ilike("%Juliet%Moragwa%")).order_by(User.id).first()
    if juliet:
        role_assignment = MFloatUserRole.query.filter_by(user_id=juliet.id, role="field_agent").one_or_none()
        if role_assignment:
            role_assignment.is_active = True
        else:
            db.session.add(MFloatUserRole(user_id=juliet.id, role="field_agent", assigned_by_id=None))
        db.session.flush()
        return juliet

    mfloat_users = (
        User.query.join(MFloatUserRole, MFloatUserRole.user_id == User.id)
        .filter(MFloatUserRole.role == "field_agent", MFloatUserRole.is_active.is_(True))
        .filter(User.is_active.is_(True), User.is_archived.is_(False), User.is_deleted.is_(False))
        .order_by(User.id)
        .all()
    )
    if mfloat_users:
        return mfloat_users[0]

    candidates = (
        User.query.join(UserRole, UserRole.user_id == User.id)
        .join(Role, Role.id == UserRole.role_id)
        .filter(User.is_active.is_(True), User.is_archived.is_(False), User.is_deleted.is_(False))
        .filter(Role.name.in_(["sales", "field_agent", "employee"]))
        .order_by(User.id)
        .all()
    )
    if candidates:
        user = candidates[0]
        role_assignment = MFloatUserRole.query.filter_by(user_id=user.id, role="field_agent").one_or_none()
        if role_assignment:
            role_assignment.is_active = True
        else:
            db.session.add(MFloatUserRole(user_id=user.id, role="field_agent", assigned_by_id=None))
        db.session.flush()
        return user

    fallback = User.query.filter(
        User.is_active.is_(True),
        User.is_archived.is_(False),
        User.is_deleted.is_(False),
        User.account_status == "approved",
    ).order_by(User.id).first()
    if fallback:
        role_assignment = MFloatUserRole.query.filter_by(user_id=fallback.id, role="field_agent").one_or_none()
        if role_assignment:
            role_assignment.is_active = True
        else:
            db.session.add(MFloatUserRole(user_id=fallback.id, role="field_agent", assigned_by_id=None))
        db.session.flush()
    return fallback


def seed(app):
    with app.app_context():
        representative = _find_representative()
        if not representative:
            raise RuntimeError("No active approved user is available for M-Float demo assignment")

        created = 0
        for index, (agent_number, store_number, customer_type, business_name, location, owner_name, owner_phone, operator_name, operator_phone, response) in enumerate(DEMO_CLIENTS, start=1):
            agent = MFloatAgent.query.filter_by(
                agent_number_key=agent_number.casefold(),
                store_number_key=store_number.casefold(),
            ).one_or_none()
            if agent is None:
                agent = MFloatAgent(
                    agent_number=agent_number,
                    store_number=store_number,
                    agent_number_key=agent_number.casefold(),
                    store_number_key=store_number.casefold(),
                    customer_type=customer_type,
                    business_name=f"{MARKER} - {business_name}",
                    business_location=location,
                    owner_name=owner_name,
                    owner_phone=owner_phone,
                    operator_name=operator_name,
                    operator_phone=operator_phone,
                    okoa_status="Unknown",
                    outreach_status="New Lead",
                    pipeline_stage="Uncontacted" if response == "new" else "In Engagement",
                    updated_by_id=representative.id,
                )
                db.session.add(agent)
                db.session.flush()
                created += 1

            assignment = MFloatAgentAssignment.query.filter_by(
                agent_id=agent.id,
                assigned_to_id=representative.id,
                is_active=True,
            ).first()
            if assignment is None:
                db.session.add(MFloatAgentAssignment(
                    agent_id=agent.id,
                    assigned_to_id=representative.id,
                    assigned_by_id=representative.id,
                    team_supervisor_id=None,
                ))

            if not MFloatInteraction.query.filter_by(agent_id=agent.id).first():
                now = datetime.utcnow() - timedelta(days=11-index)
                interaction = MFloatInteraction(
                    agent_id=agent.id,
                    staff_user_id=representative.id,
                    interaction_type="outbound",
                    channel="Phone",
                    inquiry=f"M-Float cash float purchase explanation for {agent.business_name}",
                    resolution="Payment information and nearest Co-Op Kwa Jirani Outlet explained",
                    outreach_response=response,
                    customer_care_category="how_to_purchase_mfloat",
                    next_follow_up_at=(now + timedelta(days=2)) if response in {"promised", "appointment", "interested"} else None,
                    created_at=now,
                )
                db.session.add(interaction)
                db.session.flush()

                if response == "promised":
                    due = now + timedelta(days=2)
                    interaction.promised_date = due.date()
                    interaction.promised_time = "10:30"
                    interaction.promised_amount = 5000 + index * 500
                    db.session.add(MFloatFollowUpSchedule(
                        agent_id=agent.id,
                        representative_id=representative.id,
                        interaction_id=interaction.id,
                        follow_up_type="Purchase Promise",
                        due_at=due,
                        status="Pending",
                    ))
                elif response == "appointment":
                    due = now + timedelta(days=1)
                    interaction.callback_date = due.date()
                    interaction.callback_time = "14:00"
                    db.session.add(MFloatFollowUpSchedule(
                        agent_id=agent.id,
                        representative_id=representative.id,
                        interaction_id=interaction.id,
                        follow_up_type="Callback",
                        due_at=due,
                        status="Pending",
                    ))

        db.session.commit()
        representative_name = representative.full_name
        return representative_name, created


if __name__ == "__main__":
    app = create_app("development")
    representative_name, created = seed(app)
    print(f"Seeded/retained 10 M-Float demo clients for {representative_name}")
    print(f"Created {created} new M-Float records")
