from datetime import datetime

from app.extensions import db


class InternalMemo(db.Model):
    __tablename__ = "internal_memos"

    id = db.Column(db.Integer, primary_key=True)
    sender_id = db.Column(
        db.Integer, db.ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    subject = db.Column(db.String(160), nullable=False)
    body = db.Column(db.Text, nullable=False)
    created_at = db.Column(db.DateTime, nullable=False, default=datetime.utcnow)

    sender = db.relationship("User", foreign_keys=[sender_id])
    recipients = db.relationship(
        "InternalMemoRecipient",
        back_populates="memo",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )


class InternalMemoRecipient(db.Model):
    __tablename__ = "internal_memo_recipients"
    __table_args__ = (
        db.UniqueConstraint("memo_id", "user_id", name="uq_internal_memo_recipient"),
        db.Index("ix_internal_memo_recipient_user_read", "user_id", "read_at"),
    )

    id = db.Column(db.Integer, primary_key=True)
    memo_id = db.Column(
        db.Integer,
        db.ForeignKey("internal_memos.id", ondelete="CASCADE"),
        nullable=False,
    )
    user_id = db.Column(
        db.Integer, db.ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    read_at = db.Column(db.DateTime, nullable=True)

    memo = db.relationship("InternalMemo", back_populates="recipients")
    user = db.relationship("User", foreign_keys=[user_id])
