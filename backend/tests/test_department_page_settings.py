from app.models import Department, DepartmentPageConfiguration, User


def test_super_admin_can_read_defaults_and_configure_department_pages(
    client, admin_token, session
):
    department = Department(name="People & Culture")
    session.add(department)
    session.commit()
    headers = {"Authorization": f"Bearer {admin_token}"}

    defaults = client.get("/api/admin/department-pages", headers=headers)
    assert defaults.status_code == 200
    department_data = next(
        row for row in defaults.get_json()["data"] if row["id"] == department.id
    )
    assert department_data["pages"] == ["", ""]

    updated = client.put(
        f"/api/admin/departments/{department.id}/pages",
        headers=headers,
        json={"pages": ["", "sales-reports"]},
    )
    assert updated.status_code == 200
    assert updated.get_json()["data"]["pages"] == ["", "sales-reports"]

    persisted = session.get(DepartmentPageConfiguration, department.id)
    assert persisted.pages == ["", "sales-reports"]
    reread = client.get("/api/admin/department-pages", headers=headers)
    department_data = next(
        row for row in reread.get_json()["data"] if row["id"] == department.id
    )
    assert department_data["pages"] == ["", "sales-reports"]


def test_department_page_configuration_is_super_admin_only(
    client, rbac_tokens, session
):
    department = Department(name="Engineering")
    session.add(department)
    session.commit()
    headers = {"Authorization": f"Bearer {rbac_tokens['sales']}"}

    assert client.get("/api/admin/department-pages", headers=headers).status_code == 403
    assert client.put(
        f"/api/admin/departments/{department.id}/pages",
        headers=headers,
        json={"pages": ["sales-reports"]},
    ).status_code == 403


def test_department_page_configuration_rejects_unsupported_page_ids(
    client, admin_token, session
):
    department = Department(name="Engineering")
    session.add(department)
    session.commit()

    response = client.put(
        f"/api/admin/departments/{department.id}/pages",
        headers={"Authorization": f"Bearer {admin_token}"},
        json={"pages": ["not-a-department-page"]},
    )
    assert response.status_code == 422


def test_mfloat_department_defaults_to_configurable_crm_page(
    client, admin_token, session
):
    department = Department(name="M-Float")
    session.add(department)
    session.commit()
    headers = {"Authorization": f"Bearer {admin_token}"}

    defaults = client.get("/api/admin/department-pages", headers=headers)
    department_data = next(
        row for row in defaults.get_json()["data"] if row["id"] == department.id
    )
    assert department_data["pages"] == ["mfloat"]

    updated = client.put(
        f"/api/admin/departments/{department.id}/pages",
        headers=headers,
        json={"pages": ["mfloat"]},
    )
    assert updated.status_code == 200
    assert updated.get_json()["data"]["pages"] == ["mfloat"]


def test_sales_department_defaults_include_separate_client_reports_and_telesales_pages(
    client, admin_token, session
):
    department = Department(name="Sales & Marketing")
    session.add(department)
    session.commit()

    response = client.get(
        "/api/admin/department-pages",
        headers={"Authorization": f"Bearer {admin_token}"},
    )
    department_data = next(
        row for row in response.get_json()["data"] if row["id"] == department.id
    )
    assert department_data["pages"][:3] == [
        "client-registration",
        "sales-reports",
        "telesales",
    ]


def test_empty_department_page_selection_uses_known_department_defaults(
    client, admin_token, session
):
    department = Department(name="Debt Collection")
    session.add(department)
    session.flush()
    session.add(DepartmentPageConfiguration(
        department_id=department.id,
        pages=[],
    ))
    session.commit()
    headers = {"Authorization": f"Bearer {admin_token}"}

    configured = client.get("/api/admin/department-pages", headers=headers)
    department_data = next(
        row for row in configured.get_json()["data"] if row["id"] == department.id
    )
    assert department_data["pages"] == ["debt-collection"]

    reset = client.put(
        f"/api/admin/departments/{department.id}/pages",
        headers=headers,
        json={"pages": []},
    )
    assert reset.status_code == 200
    assert reset.get_json()["data"]["pages"] == ["debt-collection"]
    assert session.get(DepartmentPageConfiguration, department.id) is None


def test_user_can_read_only_their_own_department_page_configuration(
    client, rbac_tokens, session
):
    department = Department(name="Customer Care")
    session.add(department)
    session.flush()
    user = User.query.filter_by(email="rbac.customer_care@example.test").one()
    user.department_id = department.id
    session.add(DepartmentPageConfiguration(
        department_id=department.id,
        pages=["customer-care-logs", "okia-overview"],
    ))
    session.commit()

    response = client.get(
        "/api/organization/department-pages/me",
        headers={"Authorization": f"Bearer {rbac_tokens['customer_care']}"},
    )

    assert response.status_code == 200
    assert response.get_json()["data"] == {
        "department_id": department.id,
        "department_name": "Customer Care",
        "pages": ["customer-care-logs", "okia-overview"],
    }
