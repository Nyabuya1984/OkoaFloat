from datetime import datetime

from app.extensions import db


class SalesTrackingPing(db.Model):
    __tablename__ = "sales_tracking_pings"
    __table_args__ = (
        db.Index("ix_tracking_ping_user_recorded", "user_id", "recorded_at"),
        db.Index("ix_tracking_ping_recorded_coords", "recorded_at", "latitude", "longitude"),
        db.Index("ix_tracking_ping_territory_recorded", "territory_id", "recorded_at"),
        db.CheckConstraint(
            "activity_status IN ('MOVING', 'IDLE', 'CHECKED_IN', 'OFFLINE')",
            name="ck_tracking_ping_activity_status",
        ),
    )

    id = db.Column(db.BigInteger, primary_key=True)
    user_id = db.Column(
        db.Integer, db.ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    department_id = db.Column(
        db.Integer, db.ForeignKey("departments.id", ondelete="SET NULL"), nullable=True
    )
    territory_id = db.Column(
        db.Integer, db.ForeignKey("sales_tracking_territories.id", ondelete="SET NULL"),
        nullable=True,
    )
    client_id = db.Column(
        db.Integer, db.ForeignKey("clients.id", ondelete="SET NULL"), nullable=True
    )
    latitude = db.Column(db.Float, nullable=False)
    longitude = db.Column(db.Float, nullable=False)
    recorded_at = db.Column(db.DateTime, nullable=False, default=datetime.utcnow)
    speed = db.Column(db.Float, nullable=True)
    battery = db.Column(db.Integer, nullable=True)
    activity_status = db.Column(db.String(16), nullable=False, default="IDLE")
    registration_event = db.Column(db.JSON, nullable=True)
    is_simulated = db.Column(db.Boolean, nullable=False, default=False)


class SalesTrackingTerritory(db.Model):
    __tablename__ = "sales_tracking_territories"
    __table_args__ = (
        db.Index("ix_tracking_territory_department_active", "department_id", "is_active"),
        db.Index("ix_tracking_territory_leader_active", "team_leader_id", "is_active"),
    )

    id = db.Column(db.Integer, primary_key=True)
    name = db.Column(db.String(120), nullable=False)
    description = db.Column(db.String(500), nullable=True)
    department_id = db.Column(
        db.Integer, db.ForeignKey("departments.id", ondelete="CASCADE"), nullable=False
    )
    team_leader_id = db.Column(
        db.Integer, db.ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    boundary = db.Column(db.JSON, nullable=False)
    is_active = db.Column(db.Boolean, nullable=False, default=True)
    created_by_id = db.Column(
        db.Integer, db.ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at = db.Column(db.DateTime, nullable=False, default=datetime.utcnow)
    updated_at = db.Column(
        db.DateTime, nullable=False, default=datetime.utcnow, onupdate=datetime.utcnow
    )


class SalesTrackingEvent(db.Model):
    __tablename__ = "sales_tracking_events"
    __table_args__ = (
        db.Index("ix_tracking_event_user_recorded", "user_id", "recorded_at"),
        db.Index("ix_tracking_event_department_recorded", "department_id", "recorded_at"),
    )

    id = db.Column(db.BigInteger, primary_key=True)
    user_id = db.Column(
        db.Integer, db.ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    department_id = db.Column(
        db.Integer, db.ForeignKey("departments.id", ondelete="SET NULL"), nullable=True
    )
    territory_id = db.Column(
        db.Integer, db.ForeignKey("sales_tracking_territories.id", ondelete="SET NULL"),
        nullable=True,
    )
    client_id = db.Column(
        db.Integer, db.ForeignKey("clients.id", ondelete="SET NULL"), nullable=True
    )
    event_type = db.Column(db.String(32), nullable=False)
    latitude = db.Column(db.Float, nullable=False)
    longitude = db.Column(db.Float, nullable=False)
    recorded_at = db.Column(db.DateTime, nullable=False, default=datetime.utcnow)
    details = db.Column(db.JSON, nullable=False, default=dict)
