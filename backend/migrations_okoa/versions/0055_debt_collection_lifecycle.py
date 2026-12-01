"""Add debt collection lifecycle fields and immutable interaction logs."""

from datetime import datetime, time

from alembic import op
import sqlalchemy as sa


revision = "0055_debt_collection_lifecycle"
down_revision = "0054_leave_sms_approval_chain"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column(
        "debt_collection_debtors",
        sa.Column("secondary_contact_notes", sa.Text(), nullable=True),
    )
    op.add_column(
        "debt_collection_debtors",
        sa.Column(
            "is_archived",
            sa.Boolean(),
            nullable=False,
            server_default=sa.false(),
        ),
    )
    op.create_index(
        op.f("ix_debt_collection_debtors_is_archived"),
        "debt_collection_debtors",
        ["is_archived"],
        unique=False,
    )
    op.add_column(
        "debt_collection_loans",
        sa.Column(
            "portfolio_status",
            sa.String(length=24),
            nullable=False,
            server_default="ACTIVE",
        ),
    )
    op.add_column(
        "debt_collection_loans",
        sa.Column("collection_stage", sa.String(length=32), nullable=True),
    )
    op.create_index(
        op.f("ix_debt_collection_loans_portfolio_status"),
        "debt_collection_loans",
        ["portfolio_status"],
        unique=False,
    )
    op.create_index(
        op.f("ix_debt_collection_loans_collection_stage"),
        "debt_collection_loans",
        ["collection_stage"],
        unique=False,
    )
    op.add_column(
        "debt_collection_payments",
        sa.Column("external_reference", sa.String(length=120), nullable=True),
    )
    op.create_index(
        op.f("ix_debt_collection_payments_external_reference"),
        "debt_collection_payments",
        ["external_reference"],
        unique=True,
    )
    op.execute(
        """
        UPDATE debt_collection_loans
        SET portfolio_status = CASE
            WHEN is_archived = 1 OR is_deleted = 1 THEN 'ARCHIVED'
            WHEN LOWER(REPLACE(status, ' ', '_')) = 'written_off' THEN 'WRITTEN_OFF'
            WHEN LOWER(status) = 'settled' OR
                 COALESCE(imported_balance, loan_amount - amount_paid, 0) <= 0
                THEN 'SETTLED_PAID'
            ELSE 'ACTIVE'
        END
        """
    )
    op.execute(
        """
        UPDATE debt_collection_loans
        SET collection_stage = CASE
            WHEN portfolio_status = 'ACTIVE' THEN 'NEW_ASSIGNMENT'
            ELSE NULL
        END
        """
    )
    op.create_table(
        "debt_collection_logs",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("debtor_id", sa.Integer(), nullable=False),
        sa.Column("loan_id", sa.Integer(), nullable=True),
        sa.Column("collector_id", sa.Integer(), nullable=False),
        sa.Column(
            "called_at",
            sa.DateTime(),
            nullable=False,
            server_default=sa.text("CURRENT_TIMESTAMP"),
        ),
        sa.Column("disposition", sa.String(length=40), nullable=False),
        sa.Column("promised_amount", sa.Numeric(precision=14, scale=2), nullable=True),
        sa.Column("promised_date", sa.Date(), nullable=True),
        sa.Column("next_followup_at", sa.DateTime(), nullable=True),
        sa.Column(
            "amount_paid_reported",
            sa.Numeric(precision=14, scale=2),
            nullable=True,
        ),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.ForeignKeyConstraint(["collector_id"], ["users.id"]),
        sa.PrimaryKeyConstraint("id"),
    )
    for column in ("debtor_id", "loan_id", "collector_id", "called_at", "disposition"):
        op.create_index(
            op.f(f"ix_debt_collection_logs_{column}"),
            "debt_collection_logs",
            [column],
            unique=False,
        )
    connection = op.get_bind()
    dispositions = {
        "phone_off": "PHONE_OFF_UNREACHABLE",
        "no_answer": "RINGING_NO_ANSWER",
        "wrong_number": "WRONG_NUMBER",
        "negotiation": "NEGOTIATION",
        "promise_to_pay": "PROMISE_TO_PAY",
        "callback_requested": "CALLBACK_REQUESTED",
        "partial_payment": "PARTIAL_PAYMENT",
        "full_payment": "FULL_PAYMENT",
    }
    for row in connection.execute(
        sa.text(
            """
            SELECT debtor_id, loan_id, collector_id, outcome, notes, promised_date,
                   promised_time, promised_amount, callback_date, callback_time,
                   amount_paid, created_at
            FROM debt_collection_call_logs
            """
        )
    ).mappings():
        disposition = dispositions.get(str(row["outcome"]).lower())
        if not disposition:
            continue
        due_date, due_time = (
            (row["promised_date"], row["promised_time"])
            if disposition == "PROMISE_TO_PAY"
            else (row["callback_date"], row["callback_time"])
        )
        next_followup_at = None
        if due_date and due_time:
            try:
                parsed_time = (
                    due_time
                    if isinstance(due_time, time)
                    else time.fromisoformat(str(due_time))
                )
                next_followup_at = datetime.combine(due_date, parsed_time)
            except ValueError:
                next_followup_at = None
        connection.execute(
            sa.text(
                """
                INSERT INTO debt_collection_logs
                    (debtor_id, loan_id, collector_id, called_at, disposition,
                     promised_amount, promised_date, next_followup_at,
                     amount_paid_reported, notes)
                VALUES
                    (:debtor_id, :loan_id, :collector_id, :called_at, :disposition,
                     :promised_amount, :promised_date, :next_followup_at,
                     :amount_paid_reported, :notes)
                """
            ),
            {
                "debtor_id": row["debtor_id"],
                "loan_id": row["loan_id"],
                "collector_id": row["collector_id"],
                "called_at": row["created_at"],
                "disposition": disposition,
                "promised_amount": row["promised_amount"],
                "promised_date": row["promised_date"],
                "next_followup_at": next_followup_at,
                "amount_paid_reported": row["amount_paid"],
                "notes": row["notes"],
            },
        )


def downgrade():
    for column in ("disposition", "called_at", "collector_id", "loan_id", "debtor_id"):
        op.drop_index(
            op.f(f"ix_debt_collection_logs_{column}"),
            table_name="debt_collection_logs",
        )
    op.drop_table("debt_collection_logs")
    op.drop_index(
        op.f("ix_debt_collection_payments_external_reference"),
        table_name="debt_collection_payments",
    )
    op.drop_column("debt_collection_payments", "external_reference")
    op.drop_index(
        op.f("ix_debt_collection_loans_collection_stage"),
        table_name="debt_collection_loans",
    )
    op.drop_index(
        op.f("ix_debt_collection_loans_portfolio_status"),
        table_name="debt_collection_loans",
    )
    op.drop_column("debt_collection_loans", "collection_stage")
    op.drop_column("debt_collection_loans", "portfolio_status")
    op.drop_index(
        op.f("ix_debt_collection_debtors_is_archived"),
        table_name="debt_collection_debtors",
    )
    op.drop_column("debt_collection_debtors", "is_archived")
    op.drop_column("debt_collection_debtors", "secondary_contact_notes")
