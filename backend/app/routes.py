import csv
import io
from collections import OrderedDict
from datetime import date, datetime, timedelta
from decimal import Decimal, InvalidOperation

from flask import Blueprint, Response, jsonify, render_template, request
from sqlalchemy import case, func, select
from sqlalchemy.exc import IntegrityError

from .config import Config
from .db import SessionLocal
from .models import EXPENSE, INCOME, KINDS, Area, Movement

api = Blueprint("api", __name__)
web = Blueprint("web", __name__)

PALETTE = [
    "#6366f1", "#06b6d4", "#10b981", "#f59e0b",
    "#ef4444", "#8b5cf6", "#ec4899", "#14b8a6",
]

ZERO = Decimal("0")


class ApiError(Exception):
    def __init__(self, message: str, status: int = 400):
        super().__init__(message)
        self.message = message
        self.status = status


# --------------------------------------------------------------------------- #
# Parsing helpers
# --------------------------------------------------------------------------- #

def _payload() -> dict:
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        raise ApiError("Se esperaba un cuerpo JSON válido")
    return data


def _clean_str(value, field: str, *, max_len: int, required: bool = True) -> str:
    text = (value or "").strip() if isinstance(value, (str, type(None))) else str(value).strip()
    if required and not text:
        raise ApiError(f"El campo «{field}» es obligatorio")
    if len(text) > max_len:
        raise ApiError(f"El campo «{field}» supera los {max_len} caracteres")
    return text


def _parse_amount(value, field: str = "importe") -> Decimal:
    if value is None or value == "":
        raise ApiError(f"El campo «{field}» es obligatorio")
    try:
        amount = Decimal(str(value)).quantize(Decimal("0.01"))
    except (InvalidOperation, ValueError):
        raise ApiError(f"El campo «{field}» no es un número válido")
    if amount <= 0:
        raise ApiError("El importe debe ser mayor que cero")
    if amount >= Decimal("10000000000"):
        raise ApiError("El importe es demasiado grande")
    return amount


def _parse_optional_amount(value) -> Decimal | None:
    if value in (None, "", "null"):
        return None
    try:
        amount = Decimal(str(value)).quantize(Decimal("0.01"))
    except (InvalidOperation, ValueError):
        raise ApiError("El objetivo no es un número válido")
    if amount < 0:
        raise ApiError("El objetivo no puede ser negativo")
    return amount


def _parse_date(value, field: str = "fecha") -> date:
    if not value:
        return date.today()
    try:
        return datetime.strptime(str(value)[:10], "%Y-%m-%d").date()
    except ValueError:
        raise ApiError(f"El campo «{field}» debe tener formato AAAA-MM-DD")


def _parse_kind(value, default: str | None = None) -> str:
    if value in (None, ""):
        if default:
            return default
        raise ApiError("Debes indicar si es un ingreso o un gasto")
    kind = str(value).strip().lower()
    if kind not in KINDS:
        raise ApiError("El tipo debe ser «income» o «expense»")
    return kind


def _parse_color(value) -> str:
    color = (value or "").strip()
    if not color:
        return PALETTE[0]
    if not color.startswith("#") or len(color) not in (4, 7):
        raise ApiError("El color debe ser un hexadecimal tipo #6366f1")
    try:
        int(color[1:], 16)
    except ValueError:
        raise ApiError("El color debe ser un hexadecimal tipo #6366f1")
    return color


# --------------------------------------------------------------------------- #
# Aggregation helpers
# --------------------------------------------------------------------------- #

_income_sum = func.coalesce(
    func.sum(case((Movement.kind == INCOME, Movement.amount), else_=0)), 0
)
_expense_sum = func.coalesce(
    func.sum(case((Movement.kind == EXPENSE, Movement.amount), else_=0)), 0
)


def _area_stats(session) -> dict[int, dict]:
    """Income, expense, balance and counts, keyed by area id."""
    rows = session.execute(
        select(
            Movement.area_id,
            _income_sum,
            _expense_sum,
            func.count(Movement.id),
        ).group_by(Movement.area_id)
    ).all()

    return {
        area_id: {
            "income_total": float(income),
            "expense_total": float(expense),
            "balance": float(income - expense),
            "movement_count": count,
        }
        for area_id, income, expense, count in rows
    }


EMPTY_STATS = {
    "income_total": 0.0,
    "expense_total": 0.0,
    "balance": 0.0,
    "movement_count": 0,
}


# --------------------------------------------------------------------------- #
# Areas
# --------------------------------------------------------------------------- #

@api.get("/areas")
def list_areas():
    with SessionLocal() as session:
        areas = session.scalars(select(Area).order_by(Area.name)).all()
        stats = _area_stats(session)
        return jsonify([
            area.to_dict(stats.get(area.id, dict(EMPTY_STATS)))
            for area in areas
        ])


@api.post("/areas")
def create_area():
    data = _payload()
    with SessionLocal() as session:
        existing = session.scalar(select(func.count(Area.id)))
        area = Area(
            name=_clean_str(data.get("name"), "nombre", max_len=80),
            description=_clean_str(data.get("description"), "descripción", max_len=500, required=False),
            color=_parse_color(data.get("color") or PALETTE[existing % len(PALETTE)]),
            icon=_clean_str(data.get("icon"), "icono", max_len=8, required=False) or "\N{PIG FACE}",
            target=_parse_optional_amount(data.get("target")),
        )
        session.add(area)
        try:
            session.commit()
        except IntegrityError:
            session.rollback()
            raise ApiError("Ya existe un área con ese nombre", 409)
        return jsonify(area.to_dict(dict(EMPTY_STATS))), 201


@api.put("/areas/<int:area_id>")
def update_area(area_id: int):
    data = _payload()
    with SessionLocal() as session:
        area = session.get(Area, area_id)
        if not area:
            raise ApiError("Área no encontrada", 404)

        if "name" in data:
            area.name = _clean_str(data.get("name"), "nombre", max_len=80)
        if "description" in data:
            area.description = _clean_str(data.get("description"), "descripción", max_len=500, required=False)
        if "color" in data:
            area.color = _parse_color(data.get("color"))
        if "icon" in data:
            area.icon = _clean_str(data.get("icon"), "icono", max_len=8, required=False) or area.icon
        if "target" in data:
            area.target = _parse_optional_amount(data.get("target"))

        try:
            session.commit()
        except IntegrityError:
            session.rollback()
            raise ApiError("Ya existe un área con ese nombre", 409)

        stats = _area_stats(session)
        return jsonify(area.to_dict(stats.get(area.id, dict(EMPTY_STATS))))


@api.delete("/areas/<int:area_id>")
def delete_area(area_id: int):
    with SessionLocal() as session:
        area = session.get(Area, area_id)
        if not area:
            raise ApiError("Área no encontrada", 404)
        session.delete(area)  # movements cascade
        session.commit()
        return jsonify({"deleted": area_id})


# --------------------------------------------------------------------------- #
# Movements
# --------------------------------------------------------------------------- #

def _movement_filters(query):
    area_id = request.args.get("area_id", type=int)
    date_from = request.args.get("from")
    date_to = request.args.get("to")
    search = (request.args.get("q") or "").strip()
    kind = (request.args.get("kind") or "").strip().lower()

    if area_id:
        query = query.where(Movement.area_id == area_id)
    if kind in KINDS:
        query = query.where(Movement.kind == kind)
    if date_from:
        query = query.where(Movement.occurred_on >= _parse_date(date_from, "desde"))
    if date_to:
        query = query.where(Movement.occurred_on <= _parse_date(date_to, "hasta"))
    if search:
        query = query.where(Movement.concept.ilike(f"%{search}%"))
    return query


@api.get("/movements")
def list_movements():
    limit = min(request.args.get("limit", default=500, type=int), 2000)
    with SessionLocal() as session:
        query = _movement_filters(
            select(Movement).order_by(Movement.occurred_on.desc(), Movement.id.desc())
        ).limit(limit)
        movements = session.scalars(query).unique().all()
        return jsonify([m.to_dict() for m in movements])


@api.post("/movements")
def create_movement():
    data = _payload()
    area_id = data.get("area_id")
    if not area_id:
        raise ApiError("Debes seleccionar un área")

    with SessionLocal() as session:
        area = session.get(Area, int(area_id))
        if not area:
            raise ApiError("El área indicada no existe", 404)

        movement = Movement(
            area_id=area.id,
            kind=_parse_kind(data.get("kind"), default=INCOME),
            concept=_clean_str(data.get("concept"), "concepto", max_len=140),
            amount=_parse_amount(data.get("amount")),
            occurred_on=_parse_date(data.get("occurred_on")),
            note=_clean_str(data.get("note"), "nota", max_len=1000, required=False),
        )
        session.add(movement)
        session.commit()
        return jsonify(movement.to_dict()), 201


@api.put("/movements/<int:movement_id>")
def update_movement(movement_id: int):
    data = _payload()
    with SessionLocal() as session:
        movement = session.get(Movement, movement_id)
        if not movement:
            raise ApiError("Movimiento no encontrado", 404)

        if "area_id" in data:
            area = session.get(Area, int(data["area_id"]))
            if not area:
                raise ApiError("El área indicada no existe", 404)
            movement.area_id = area.id
        if "kind" in data:
            movement.kind = _parse_kind(data.get("kind"))
        if "concept" in data:
            movement.concept = _clean_str(data.get("concept"), "concepto", max_len=140)
        if "amount" in data:
            movement.amount = _parse_amount(data.get("amount"))
        if "occurred_on" in data:
            movement.occurred_on = _parse_date(data.get("occurred_on"))
        if "note" in data:
            movement.note = _clean_str(data.get("note"), "nota", max_len=1000, required=False)

        session.commit()
        return jsonify(movement.to_dict())


@api.delete("/movements/<int:movement_id>")
def delete_movement(movement_id: int):
    with SessionLocal() as session:
        movement = session.get(Movement, movement_id)
        if not movement:
            raise ApiError("Movimiento no encontrado", 404)
        session.delete(movement)
        session.commit()
        return jsonify({"deleted": movement_id})


# --------------------------------------------------------------------------- #
# Stats
# --------------------------------------------------------------------------- #

@api.get("/stats/summary")
def summary():
    months = min(request.args.get("months", default=12, type=int), 36)
    today = date.today()
    month_start = today.replace(day=1)

    with SessionLocal() as session:
        total_income, total_expense, movement_count = session.execute(
            select(_income_sum, _expense_sum, func.count(Movement.id))
        ).one()
        total_income = Decimal(total_income)
        total_expense = Decimal(total_expense)
        balance = total_income - total_expense

        areas_count = session.scalar(select(func.count(Area.id))) or 0

        # Per-area levels
        rows = session.execute(
            select(
                Area.id, Area.name, Area.color, Area.icon, Area.target,
                _income_sum, _expense_sum, func.count(Movement.id),
            )
            .select_from(Area)
            .outerjoin(Movement, Movement.area_id == Area.id)
            .group_by(Area.id)
            .order_by(Area.name)
        ).all()

        levels = []
        for aid, name, color, icon, target, inc, exp, count in rows:
            inc, exp = Decimal(inc), Decimal(exp)
            area_balance = inc - exp
            levels.append({
                "id": aid,
                "name": name,
                "color": color,
                "icon": icon,
                "target": float(target) if target is not None else None,
                "income_total": float(inc),
                "expense_total": float(exp),
                "balance": float(area_balance),
                "movement_count": count,
            })

        # Reference used to scale the level gauges: the largest absolute balance,
        # or the largest target when those are bigger.
        reference = max(
            [abs(l["balance"]) for l in levels] + [l["target"] or 0 for l in levels] + [0]
        )
        for level in levels:
            own_ref = level["target"] if level["target"] else reference
            level["fill"] = (
                round(min(abs(level["balance"]) / own_ref, 1.0) * 100, 1) if own_ref else 0.0
            )
            level["scaled"] = (
                round(abs(level["balance"]) / reference * 100, 1) if reference else 0.0
            )
            level["share"] = (
                round(level["balance"] / float(balance) * 100, 1)
                if balance > 0 and level["balance"] > 0 else 0.0
            )

        levels.sort(key=lambda l: l["balance"], reverse=True)

        # Monthly evolution — full window so empty months still show up.
        series: "OrderedDict[str, dict]" = OrderedDict()
        cursor = month_start
        for _ in range(months):
            series[cursor.strftime("%Y-%m")] = {"income": 0.0, "expense": 0.0}
            cursor = (cursor - timedelta(days=1)).replace(day=1)
        window_start = cursor + timedelta(days=1)

        month_expr = func.to_char(Movement.occurred_on, "YYYY-MM")
        month_rows = session.execute(
            select(month_expr, _income_sum, _expense_sum)
            .where(Movement.occurred_on >= window_start)
            .group_by(month_expr)
        ).all()
        for key, inc, exp in month_rows:
            if key in series:
                series[key] = {"income": float(inc), "expense": float(exp)}

        monthly = [
            {"month": k, "income": v["income"], "expense": v["expense"],
             "net": round(v["income"] - v["expense"], 2)}
            for k, v in reversed(series.items())
        ]

        positives = [l for l in levels if l["balance"] > 0]
        negatives = [l for l in levels if l["balance"] < 0]

        return jsonify({
            "currency": Config.CURRENCY,
            "locale": Config.CURRENCY_LOCALE,
            "balance": float(balance),
            "total_income": float(total_income),
            "total_expense": float(total_expense),
            "movement_count": movement_count,
            "areas_count": areas_count,
            "in_the_red": balance < 0,
            "negative_areas": len(negatives),
            "top_area": positives[0] if positives else None,
            "worst_area": negatives[-1] if negatives else None,
            "levels": levels,
            "monthly": monthly,
        })


@api.get("/export.csv")
def export_csv():
    with SessionLocal() as session:
        query = _movement_filters(
            select(Movement).order_by(Movement.occurred_on.desc(), Movement.id.desc())
        )
        movements = session.scalars(query).unique().all()

        buffer = io.StringIO()
        writer = csv.writer(buffer, delimiter=";")
        writer.writerow(["Fecha", "Area", "Tipo", "Concepto", "Importe", "Nota"])
        for m in movements:
            writer.writerow([
                m.occurred_on.isoformat(),
                m.area.name if m.area else "",
                "Ingreso" if m.kind == INCOME else "Gasto",
                m.concept,
                f"{m.signed_amount:.2f}".replace(".", ","),
                (m.note or "").replace("\n", " "),
            ])

        stamp = date.today().isoformat()
        return Response(
            "﻿" + buffer.getvalue(),
            mimetype="text/csv; charset=utf-8",
            headers={"Content-Disposition": f'attachment; filename="movimientos-{stamp}.csv"'},
        )


@api.get("/health")
def health():
    with SessionLocal() as session:
        session.execute(select(func.now()))
    return jsonify({"status": "ok"})


# --------------------------------------------------------------------------- #
# Web
# --------------------------------------------------------------------------- #

@web.get("/")
def index():
    return render_template(
        "index.html",
        currency=Config.CURRENCY,
        locale=Config.CURRENCY_LOCALE,
    )
