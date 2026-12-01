from sqlalchemy import inspect, text
from app import create_app
from app.extensions import db


def ensure_schema(app):
    with app.app_context():
        inspector = inspect(db.engine)
        agent_columns = {column["name"] for column in inspector.get_columns("mfloat_agents")}
        agent_sql = {
            "business_name": "ALTER TABLE mfloat_agents ADD COLUMN business_name VARCHAR(160) NULL",
            "business_location": "ALTER TABLE mfloat_agents ADD COLUMN business_location VARCHAR(255) NULL",
            "owner_name": "ALTER TABLE mfloat_agents ADD COLUMN owner_name VARCHAR(160) NULL",
            "owner_phone": "ALTER TABLE mfloat_agents ADD COLUMN owner_phone VARCHAR(40) NULL",
            "customer_type": "ALTER TABLE mfloat_agents ADD COLUMN customer_type VARCHAR(40) NULL",
        }
        for name, sql in agent_sql.items():
            if name not in agent_columns:
                db.session.execute(text(sql))

        interaction_columns = {column["name"] for column in inspector.get_columns("mfloat_interactions")}
        interaction_sql = {
            "outreach_response": "ALTER TABLE mfloat_interactions ADD COLUMN outreach_response VARCHAR(40) NULL",
            "customer_care_category": "ALTER TABLE mfloat_interactions ADD COLUMN customer_care_category VARCHAR(40) NULL",
            "promised_date": "ALTER TABLE mfloat_interactions ADD COLUMN promised_date DATE NULL",
            "promised_time": "ALTER TABLE mfloat_interactions ADD COLUMN promised_time VARCHAR(20) NULL",
            "promised_amount": "ALTER TABLE mfloat_interactions ADD COLUMN promised_amount DECIMAL(14,2) NULL",
            "callback_date": "ALTER TABLE mfloat_interactions ADD COLUMN callback_date DATE NULL",
            "callback_time": "ALTER TABLE mfloat_interactions ADD COLUMN callback_time VARCHAR(20) NULL",
        }
        for name, sql in interaction_sql.items():
            if name not in interaction_columns:
                db.session.execute(text(sql))

        if not inspector.has_table("mfloat_follow_up_schedules"):
            db.session.execute(text("CREATE TABLE mfloat_follow_up_schedules (id INT AUTO_INCREMENT PRIMARY KEY, agent_id INT NOT NULL, representative_id INT NOT NULL, interaction_id INT NULL, follow_up_type VARCHAR(40) NOT NULL DEFAULT 'Callback', due_at DATETIME NOT NULL, status VARCHAR(30) NOT NULL DEFAULT 'Pending', created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT fk_mfloat_fu_agent FOREIGN KEY (agent_id) REFERENCES mfloat_agents(id) ON DELETE CASCADE, CONSTRAINT fk_mfloat_fu_rep FOREIGN KEY (representative_id) REFERENCES users(id) ON DELETE CASCADE, CONSTRAINT fk_mfloat_fu_interaction FOREIGN KEY (interaction_id) REFERENCES mfloat_interactions(id) ON DELETE SET NULL, INDEX ix_mfloat_follow_up_agent_due (agent_id,due_at,status), INDEX ix_mfloat_follow_up_owner_due (representative_id,due_at,status))"))

        db.session.execute(text("DROP VIEW IF EXISTS vw_mfloat_agents_master"))
        db.session.execute(text("""
        CREATE VIEW vw_mfloat_agents_master AS
        SELECT agent.id, agent.agent_number, agent.store_number,
               COALESCE(agent.business_name, sales_lead.company_name, sales_lead.business_name, report.business_owner_name) AS business_name,
               COALESCE(agent.business_location, sales_lead.business_location, sales_lead.location, report.business_location) AS business_location,
               COALESCE(agent.owner_name, report.business_owner_name) AS owner_name,
               COALESCE(agent.owner_phone, report.contact_phone, sales_lead.phone_number) AS owner_phone,
               COALESCE(report.contact_phone, sales_lead.phone_number) AS client_phone,
               agent.operator_phone, agent.operator_name,
               CASE WHEN sales_lead.id IS NOT NULL OR report.id IS NOT NULL THEN 'Sales & Marketing' ELSE 'M-Float Field' END AS source_department,
               agent.customer_type, agent.okoa_status, agent.outreach_status, agent.pipeline_stage, agent.contact_policy,
               (SELECT MAX(interaction.created_at) FROM mfloat_interactions interaction WHERE interaction.agent_id = agent.id) AS last_contacted_at,
               (SELECT interaction.outreach_response FROM mfloat_interactions interaction WHERE interaction.agent_id = agent.id ORDER BY interaction.created_at DESC, interaction.id DESC LIMIT 1) AS last_response,
               (SELECT follow_up.due_at FROM mfloat_follow_up_schedules follow_up WHERE follow_up.agent_id = agent.id AND follow_up.status = 'Pending' ORDER BY follow_up.due_at ASC LIMIT 1) AS next_follow_up_at,
               agent.updated_at
        FROM mfloat_agents agent
        LEFT JOIN sales_leads sales_lead ON sales_lead.id = (
          SELECT candidate.id FROM sales_leads candidate
          WHERE LOWER(TRIM(candidate.mpesa_agent_number)) = agent.agent_number_key
            AND LOWER(TRIM(candidate.mpesa_store_number)) = agent.store_number_key
            AND candidate.is_archived = 0
          ORDER BY candidate.updated_at DESC, candidate.id DESC LIMIT 1
        )
        LEFT JOIN sales_daily_reports report ON report.id = (
          SELECT candidate.id FROM sales_daily_reports candidate
          WHERE LOWER(TRIM(candidate.agent_number)) = agent.agent_number_key
            AND LOWER(TRIM(candidate.store_number)) = agent.store_number_key
          ORDER BY candidate.date_visited DESC, candidate.id DESC LIMIT 1
        )
        """))
        db.session.commit()


if __name__ == "__main__":
    app = create_app("development")
    ensure_schema(app)
