from datetime import date
from types import SimpleNamespace

import pytest

from app.api.sales import DOCUMENT_REQUIREMENTS, _create_report


def _payload(category, outcome="ready_to_register", **overrides):
    customer_type = "sub_agent" if category == "sub_agent" else "agent"
    payload = {
        "agent_name": "Sample Agent",
        "agent_number": "AG-101",
        "store_number": "STORE-1",
        "business_owner_name": "Business Owner",
        "id_number": "ID-100",
        "contact_phone": "0712345678",
        "business_location": "Nairobi",
        "date_visited": "2026-10-22",
        "registration_date": "2026-10-23",
        "customer_type": customer_type,
        "outcome": outcome,
        "new_client": "true",
        "witness_name": "Witness Name",
        "witness_id_number": "ID-10",
        "witness_phone": "0712345678",
        "documents": {},
    }
    payload.update(overrides)
    return payload


@pytest.mark.parametrize("category", ["agent", "sub_agent"])
def test_ready_to_register_status_uses_each_category_checklist(category):
    employee = SimpleNamespace(id=123, department="Sales and Marketing")
    incomplete, error, _ = _create_report(employee, _payload(category))
    assert error is None
    assert incomplete.report_data["registration_status"] == "INCOMPLETE"
    assert incomplete.business_owner_name == "Business Owner"
    assert incomplete.id_number == "ID-100"
    assert incomplete.contact_phone == "0712345678"

    complete_payload = _payload(
        category,
        **{field: "true" for field in DOCUMENT_REQUIREMENTS[category]},
    )
    complete, error, _ = _create_report(employee, complete_payload)

    assert error is None
    assert complete.report_data["registration_status"] == "COMPLETE"
    assert complete.report_data["client_type"] == "new"


def test_ready_to_register_does_not_trust_client_supplied_registration_status():
    employee = SimpleNamespace(id=123, department="Sales and Marketing")
    payload = _payload("sub_agent", registration_status="COMPLETE")
    report, error, _ = _create_report(employee, payload)

    assert error is None
    assert report.report_data["registration_status"] == "INCOMPLETE"


def test_existing_referral_contact_and_required_visit_fields_are_validated():
    employee = SimpleNamespace(id=123, department="Sales and Marketing")
    payload = {
        "agent_name": "Sample Agent",
        "agent_number": "AG-101",
        "store_number": "STORE-1",
        "business_owner_name": "Business Owner",
        "id_number": "ID-100",
        "contact_phone": "0712345678",
        "business_location": "Nairobi",
        "date_visited": date.today().isoformat(),
        "customer_type": "agent",
        "outcome": "existing",
        "new_client": "false",
        "referral_agreed": "yes",
        "referral_name": "Referral Contact",
        "notes": "Visited the outlet",
    }
    report, error, status = _create_report(employee, payload)
    assert report is None
    assert status == 422
    assert "referral contact number" in error

    payload["referral_contact_number"] = "0712345678"
    payload["referral_details"] = "Owner of the neighboring outlet"
    report, error, _ = _create_report(employee, payload)

    assert error is None
    assert report.report_data["referral_contact_number"] == "0712345678"
    assert report.report_data["referral_name"] == "Referral Contact"
    assert report.report_data["referral_details"] == "Owner of the neighboring outlet"


def test_existing_referral_name_is_required_when_referral_is_agreed():
    employee = SimpleNamespace(id=123, department="Sales and Marketing")
    payload = {
        "agent_name": "Sample Agent",
        "agent_number": "AG-101",
        "store_number": "STORE-1",
        "business_owner_name": "Business Owner",
        "id_number": "ID-100",
        "contact_phone": "0712345678",
        "business_location": "Nairobi",
        "date_visited": date.today().isoformat(),
        "customer_type": "agent",
        "outcome": "existing",
        "new_client": "false",
        "referral_agreed": "yes",
        "referral_contact_number": "0712345678",
        "notes": "Visited the outlet",
    }
    report, error, status = _create_report(employee, payload)

    assert report is None
    assert status == 422
    assert error == "A referral name is required when a referral is agreed"


@pytest.mark.parametrize("customer_type", ["agent", "sub_agent"])
def test_existing_client_interaction_saves_owner_details(customer_type):
    employee = SimpleNamespace(id=123, department="Sales and Marketing")
    report, error, status = _create_report(
        employee,
        {
            "agent_name": "Existing Agent",
            "agent_number": "AG-202",
            "store_number": "STORE-202",
            "business_owner_name": "Owner One",
            "contact_phone": "0712345678",
            "business_location": "Nairobi",
            "date_visited": date.today().isoformat(),
            "customer_type": customer_type,
            "outcome": "existing",
            "new_client": "false",
            "notes": "The client likes the reliability of the product.",
            "product_experience": "The client likes the reliability of the product.",
            "market_insights": "Several nearby shops are interested.",
        },
    )

    assert status == 201
    assert error is None
    assert report.business_owner_name == "Owner One"
    assert report.contact_phone == "0712345678"
    assert report.report_data["product_experience"] == "The client likes the reliability of the product."
    assert report.report_data["market_insights"] == "Several nearby shops are interested."
    assert "referral_agreed" not in report.report_data


@pytest.mark.parametrize("customer_type", ["agent", "sub_agent"])
@pytest.mark.parametrize("required_field", ["business_owner_name", "contact_phone"])
def test_existing_client_interaction_requires_owner_name_and_contact(customer_type, required_field):
    employee = SimpleNamespace(id=123, department="Sales and Marketing")
    payload = {
        "agent_name": "Existing Agent",
        "agent_number": "AG-202",
        "store_number": "STORE-202",
        "business_owner_name": "Owner One",
        "contact_phone": "0712345678",
        "business_location": "Nairobi",
        "date_visited": date.today().isoformat(),
        "customer_type": customer_type,
        "outcome": "existing",
        "new_client": "false",
        "notes": "The client likes the reliability of the product.",
        required_field: "",
    }

    report, error, status = _create_report(employee, payload)

    assert report is None
    assert status == 422
    assert required_field in error


@pytest.mark.parametrize("next_step", ["appointment", "ready_to_register"])
def test_interested_new_client_persists_its_required_next_step(next_step):
    employee = SimpleNamespace(id=123, department="Sales and Marketing")
    overrides = {
        "interest_status": "interested",
        "interest_next_step": next_step,
    }
    if next_step == "appointment":
        overrides.update({
            "registration_date": "",
            "appointment_date": "2026-11-01",
            "appointment_time": "14:30",
            "notes": "Follow up at the agreed appointment.",
        })

    report, error, status = _create_report(
        employee,
        _payload("agent", outcome=next_step, **overrides),
    )

    assert status == 201
    assert error is None
    assert report.outcome == next_step
    assert report.report_data["interest_status"] == "interested"
    assert report.report_data["interest_next_step"] == next_step
    assert report.business_owner_name == "Business Owner"
    assert report.id_number == "ID-100"
    assert report.contact_phone == "0712345678"
    assert report.business_location == "Nairobi"
    assert "referral_agreed" not in report.report_data
    if next_step == "appointment":
        assert report.report_data["appointment_status"] == "scheduled"


def test_sales_report_persists_gps_coordinates_and_accuracy():
    employee = SimpleNamespace(id=123, department="Sales and Marketing")
    payload = _payload(
        "agent",
        outcome="appointment",
        registration_date="",
        appointment_date="2026-11-01",
        appointment_time="14:30",
        notes="Follow up at the agreed appointment.",
        gps_latitude="-1.2864",
        gps_longitude="36.8172",
        gps_accuracy_meters="12",
    )

    report, error, status = _create_report(employee, payload)

    assert status == 201
    assert error is None
    assert report.to_dict()["gps_latitude"] == -1.2864
    assert report.to_dict()["gps_longitude"] == 36.8172
    assert report.to_dict()["gps_accuracy_meters"] == 12


def test_referral_follow_up_is_initialized_for_referred_clients():
    employee = SimpleNamespace(id=123, department="Sales and Marketing")
    report, error, status = _create_report(
        employee,
        _payload(
            "agent",
            outcome="appointment",
            registration_date="",
            appointment_date="2026-11-01",
            appointment_time="14:30",
            notes="Follow up at the agreed appointment.",
            interest_status="interested",
            interest_next_step="appointment",
            referral_agreed="yes",
            referral_name="Referral Contact",
            referral_contact_number="0712345679",
        ),
    )

    assert status == 201
    assert error is None
    assert report.report_data["referral_follow_up"] == {
        "status": "open",
        "due_date": "2026-10-29",
        "notes": "",
    }


@pytest.mark.parametrize(
    ("gps_fields", "error_fragment"),
    [
        ({"gps_latitude": "91", "gps_longitude": "36"}, "outside valid ranges"),
        ({"gps_latitude": "-1.2"}, "must be provided together"),
        ({"gps_latitude": "nan", "gps_longitude": "36"}, "must be a valid number"),
    ],
)
def test_sales_report_rejects_invalid_gps_coordinates(gps_fields, error_fragment):
    employee = SimpleNamespace(id=123, department="Sales and Marketing")
    payload = _payload(
        "agent",
        outcome="appointment",
        registration_date="",
        appointment_date="2026-11-01",
        appointment_time="14:30",
        notes="Follow up at the agreed appointment.",
        **gps_fields,
    )

    report, error, status = _create_report(employee, payload)

    assert report is None
    assert status == 422
    assert error_fragment in error


@pytest.mark.parametrize("next_step", ["appointment", "ready_to_register"])
@pytest.mark.parametrize("required_field", ["business_owner_name", "id_number", "contact_phone"])
def test_interested_new_client_requires_owner_details(next_step, required_field):
    employee = SimpleNamespace(id=123, department="Sales and Marketing")
    overrides = {
        "interest_status": "interested",
        "interest_next_step": next_step,
        required_field: "",
    }
    if next_step == "appointment":
        overrides.update({
            "registration_date": "",
            "appointment_date": "2026-11-01",
            "appointment_time": "14:30",
            "notes": "Follow up at the agreed appointment.",
        })

    report, error, status = _create_report(
        employee,
        _payload("agent", outcome=next_step, **overrides),
    )

    assert report is None
    assert status == 422
    assert required_field in error


def test_interested_new_client_rejects_a_mismatched_next_step():
    employee = SimpleNamespace(id=123, department="Sales and Marketing")
    report, error, status = _create_report(
        employee,
        _payload(
            "agent",
            outcome="appointment",
            interest_status="interested",
            interest_next_step="ready_to_register",
        ),
    )

    assert report is None
    assert status == 422
    assert "must choose an appointment or ready-to-register next step" in error


def test_interested_new_client_requires_referral_details_only_when_referral_is_agreed():
    employee = SimpleNamespace(id=123, department="Sales and Marketing")
    payload = _payload(
        "agent",
        outcome="appointment",
        interest_status="interested",
        interest_next_step="appointment",
        appointment_date="2026-11-01",
        appointment_time="14:30",
        notes="Return for registration",
        referral_agreed="yes",
        referral_name="Nearby shop owner",
    )

    report, error, status = _create_report(employee, payload)

    assert report is None
    assert status == 422
    assert "referral contact number" in error

    payload["referral_contact_number"] = "0712345678"
    report, error, status = _create_report(employee, payload)

    assert status == 201
    assert error is None
    assert report.report_data["referral_name"] == "Nearby shop owner"
    assert report.report_data["referral_contact_number"] == "0712345678"


def test_appointment_accepts_valid_date_time_and_remarks():
    employee = SimpleNamespace(id=123, department="Sales and Marketing")
    payload = _payload(
        "agent",
        outcome="appointment",
        registration_date="",
        appointment_date="2026-11-01",
        appointment_time="14:30",
        notes="Return to complete registration",
    )
    report, error, status = _create_report(employee, payload)

    assert error is None
    assert status == 201
    assert report.report_data["appointment_date"] == "2026-11-01"

    payload["appointment_time"] = "not-a-time"
    report, error, status = _create_report(employee, payload)
    assert report is None
    assert status == 422
    assert error == "Appointment date and time must be valid"


def test_new_not_interested_outcome_accepts_required_client_details_and_remarks():
    employee = SimpleNamespace(id=123, department="Sales and Marketing")
    payload = _payload(
        "agent",
        outcome="not_interested",
        registration_date="",
        notes="Client declined at this time",
    )
    report, error, status = _create_report(employee, payload)

    assert error is None
    assert status == 201
    assert report.outcome == "not_interested"
    assert report.notes == "Client declined at this time"


def test_ready_to_register_requires_registration_date():
    employee = SimpleNamespace(id=123, department="Sales and Marketing")
    payload = _payload("agent", registration_date="")

    report, error, status = _create_report(employee, payload)

    assert report is None
    assert status == 422
    assert "registration_date" in error


def test_appointment_requires_a_date_as_well_as_a_valid_time():
    employee = SimpleNamespace(id=123, department="Sales and Marketing")
    payload = _payload(
        "agent",
        outcome="appointment",
        appointment_date="",
        appointment_time="14:30",
        notes="Return for registration",
    )

    report, error, status = _create_report(employee, payload)

    assert report is None
    assert status == 422
    assert error == "Appointment date and time must be valid"


@pytest.mark.parametrize(
    ("outcome", "fields"),
    [
        ("interested", {"notes": "Client is interested"}),
        ("not_interested", {"notes": "Client declined"}),
        (
            "appointment",
            {
                "notes": "Return for registration",
                "appointment_date": "2026-11-01",
                "appointment_time": "14:30",
            },
        ),
        (
            "ready_to_register",
            {
                "registration_date": "2026-10-23",
                "witness_name": "Witness",
                "witness_id_number": "ID-10",
                "witness_phone": "0712345678",
            },
        ),
    ],
)
def test_new_client_outcomes_do_not_require_owner_details(
    outcome, fields
):
    employee = SimpleNamespace(id=123, department="Sales and Marketing")
    overrides = {
        "business_owner_name": "",
        "id_number": "",
        "contact_phone": "",
        "registration_date": "",
        **fields,
    }
    payload = _payload(
        "agent",
        outcome=outcome,
        **overrides,
    )

    report, error, status = _create_report(employee, payload)

    assert error is None
    assert status == 201
    assert report.business_owner_name is None
    assert report.id_number is None
    assert report.contact_phone is None
    if outcome == "ready_to_register":
        assert report.report_data["registration_status"] == "INCOMPLETE"
