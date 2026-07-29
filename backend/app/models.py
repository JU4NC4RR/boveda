from datetime import date, datetime, timezone
from decimal import Decimal

from sqlalchemy import (
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Numeric,
    String,
    Text,
    func,
)
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship

INCOME = "income"
EXPENSE = "expense"
KINDS = (INCOME, EXPENSE)


class Base(DeclarativeBase):
    pass


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


class Area(Base):
    """A piggy bank: money goes in, money comes out, it has a level."""

    __tablename__ = "areas"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(80), unique=True, nullable=False)
    description: Mapped[str | None] = mapped_column(Text)
    color: Mapped[str] = mapped_column(String(9), default="#6366f1", nullable=False)
    icon: Mapped[str] = mapped_column(String(8), default="\N{PIG FACE}", nullable=False)
    target: Mapped[Decimal | None] = mapped_column(Numeric(12, 2))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utcnow, server_default=func.now()
    )

    movements: Mapped[list["Movement"]] = relationship(
        back_populates="area",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )

    __table_args__ = (
        CheckConstraint("target IS NULL OR target >= 0", name="ck_area_target_positive"),
    )

    def to_dict(self, stats: dict | None = None) -> dict:
        data = {
            "id": self.id,
            "name": self.name,
            "description": self.description or "",
            "color": self.color,
            "icon": self.icon,
            "target": float(self.target) if self.target is not None else None,
            "created_at": self.created_at.isoformat() if self.created_at else None,
        }
        if stats is not None:
            data.update(stats)
        return data


class Movement(Base):
    """Money in (income) or out (expense). `amount` is always stored positive;
    the sign lives in `kind` so totals stay unambiguous."""

    __tablename__ = "movements"

    id: Mapped[int] = mapped_column(primary_key=True)
    area_id: Mapped[int] = mapped_column(
        ForeignKey("areas.id", ondelete="CASCADE"), nullable=False, index=True
    )
    kind: Mapped[str] = mapped_column(
        String(7), nullable=False, default=INCOME, server_default=INCOME, index=True
    )
    concept: Mapped[str] = mapped_column(String(140), nullable=False)
    amount: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)
    occurred_on: Mapped[date] = mapped_column(Date, nullable=False, index=True)
    note: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utcnow, server_default=func.now()
    )

    area: Mapped[Area] = relationship(back_populates="movements")

    __table_args__ = (
        CheckConstraint("amount > 0", name="ck_movement_amount_positive"),
        CheckConstraint("kind IN ('income', 'expense')", name="ck_movement_kind"),
    )

    @property
    def signed_amount(self) -> Decimal:
        return self.amount if self.kind == INCOME else -self.amount

    def to_dict(self) -> dict:
        return {
            "id": self.id,
            "area_id": self.area_id,
            "area_name": self.area.name if self.area else None,
            "area_color": self.area.color if self.area else None,
            "area_icon": self.area.icon if self.area else None,
            "kind": self.kind,
            "concept": self.concept,
            "amount": float(self.amount),
            "signed_amount": float(self.signed_amount),
            "occurred_on": self.occurred_on.isoformat(),
            "note": self.note or "",
            "created_at": self.created_at.isoformat() if self.created_at else None,
        }
