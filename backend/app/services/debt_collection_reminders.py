import re
from datetime import datetime, timezone
from decimal import Decimal
from zoneinfo import ZoneInfo

from app.services.sms import format_onfon_phone


REMINDER_PHONE_FIELDS = {
    "agent": "agent_msisdn",
    "owner": "owner_msisdn",
    "operator": "operator_msisdn",
}
REMINDER_PLACEHOLDERS = {
    "debtor_name",
    "business_name",
    "outstanding_balance",
    "loan_id",
    "agent_number",
}
DEFAULT_DEBT_REMINDER_TEMPLATE = (
    "Hello {{debtor_name}}, our records show an outstanding balance of "
    "Ksh {{outstanding_balance}} for {{business_name}}. Kindly repay this "
    "amount at your earliest convenience. If you have already paid, please "
    "disregard this reminder."
)


def validate_reminder_template(message_template):
    message_template = str(message_template or "").strip()
    if not message_template:
        raise ValueError("Enter a reminder message.")
    if len(message_template) > 1000:
        raise ValueError("Reminder messages must be 1,000 characters or fewer.")
    remaining = re.sub(r"{{([^{}]+)}}", "", message_template)
    if "{{" in remaining or "}}" in remaining:
        raise ValueError("Reminder message contains an invalid placeholder.")
    unknown = sorted(
        set(re.findall(r"{{([^{}]+)}}", message_template)) - REMINDER_PLACEHOLDERS
    )
    if unknown:
        raise ValueError("Unsupported placeholders: " + ", ".join(unknown))
    return message_template


def personalize_debt_reminder(message_template, loan):
    balance = Decimal(str(loan.outstanding_amount)).quantize(Decimal("0.01"))
    context = {
        "debtor_name": " ".join(
            part for part in (loan.debtor.first_name, loan.debtor.other_names) if part
        ).strip() or "Customer",
        "business_name": loan.debtor.business_name or "your account",
        "outstanding_balance": f"{balance:,.2f}",
        "loan_id": str(loan.id),
        "agent_number": loan.debtor.agent_no or "",
    }
    return re.sub(
        r"{{([^{}]+)}}",
        lambda match: context[match.group(1)],
        message_template,
    )


def debt_reminder_recipient_phone(loan, phone_field):
    model_field = REMINDER_PHONE_FIELDS[phone_field]
    formatted_phone = format_onfon_phone(getattr(loan.debtor, model_field))
    if not formatted_phone or not re.fullmatch(r"254\d{9}", formatted_phone):
        return None, "Missing or invalid phone number"
    return formatted_phone, None


def parse_debt_reminder_datetime(value):
    if not isinstance(value, str) or not value.strip():
        raise ValueError("scheduled_at must be an ISO-8601 datetime.")
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError as error:
        raise ValueError("scheduled_at must be an ISO-8601 datetime.") from error
    nairobi = ZoneInfo("Africa/Nairobi")
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=nairobi)
    return parsed.astimezone(timezone.utc).replace(tzinfo=None)
