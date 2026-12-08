"""旅遊規劃：一趟旅程的行程（Plan A／B 方案＋每一項的備案）、想去的地方、住宿比較、預算、行前清單、檔案。

跟其他畫面的連動：
- 行事曆：有日期就自動建一個整天行程（分類「旅遊」）；可選擇把有時間的行程細項也排進去
- 記帳：記帳時「所屬行程」選這趟（旅遊期間會自動帶入），預算頁就算得出實際花費
- 記事本：可自動建一本記事本放訂房確認、截圖
- 排程推播：免費取消期限、出發前清單、旅途中每天早上的行程（見 scheduler）
資料、檔案都只存在主機（檔案在 data/travel/），不進 git。
"""

import html as htmllib
import json
import re
import threading
import time
import uuid
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Optional

import httpx
from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel
from sqlmodel import Session, select

from app.database import get_session
from app.models import (
    Account,
    Category,
    SplitBill,
    Event,
    Notebook,
    Subtask,
    Transaction,
    Trip,
    TripCheck,
    TripFile,
    TripItem,
    TripPlace,
    TripPlan,
    TripStay,
)
from app.routers.possessions import today_local

router = APIRouter(prefix="/api/travel", tags=["travel"])

FILE_DIR = Path(__file__).resolve().parent.parent.parent / "data" / "travel"
MAX_FILE = 60 * 1024 * 1024
TRAVEL_RE = re.compile(r"旅遊|旅行|出國|度假")
TIME_RE = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")
TRIP_STATUS = {"planning", "ready", "done", "cancelled"}
KINDS = {"spot", "food", "shopping", "activity", "transport", "hotel", "other"}
KIND_EMOJI = {"spot": "📍", "food": "🍜", "shopping": "🛍️", "activity": "🎟️", "transport": "🚆", "hotel": "🏨", "other": "📌"}
PLACE_STATUS = {"want", "visited", "skip"}
STAY_STATUS = {"candidate", "favorite", "backup", "booked", "rejected"}


# ---------- 小工具 ----------


def _loads(raw, default):
    try:
        v = json.loads(raw or "")
        return v if isinstance(v, type(default)) else default
    except (ValueError, TypeError):
        return default


def _d(v) -> Optional[date]:
    try:
        return date.fromisoformat(str(v)[:10]) if v else None
    except ValueError:
        return None


def _iso(v):
    return v.isoformat() if v else None


def _num(v) -> Optional[float]:
    if v in (None, ""):
        return None
    try:
        f = float(str(v).replace(",", ""))
    except ValueError:
        return None
    return f if f == f else None  # NaN


def _time(v) -> str:
    v = str(v or "").strip()
    if re.fullmatch(r"\d:[0-5]\d", v):
        v = "0" + v
    return v if TIME_RE.match(v) else ""


def _get_trip(session: Session, trip_id: int) -> Trip:
    t = session.get(Trip, trip_id)
    if not t:
        raise HTTPException(404, "找不到這趟旅程")
    return t


def _get(session: Session, model, obj_id: int, label: str):
    o = session.get(model, obj_id)
    if not o:
        raise HTTPException(404, f"找不到這個{label}")
    return o


def _touch(session: Session, trip_id: int) -> None:
    t = session.get(Trip, trip_id)
    if t:
        t.updated_at = datetime.utcnow()
        session.add(t)


def to_twd(trip: Trip, amount: Optional[float], local: bool) -> float:
    """換成台幣：local＝當地幣，有匯率就乘上去。"""
    if amount is None:
        return 0.0
    if local and trip.fx_rate:
        return float(amount) * float(trip.fx_rate)
    return float(amount)


def _tx_cost(t: Transaction) -> float:
    """這筆記帳算進花費多少：支出正（退款是負的會自動扣）、收入（退款、退稅）扣掉。"""
    if t.kind == "expense":
        return float(t.amount or 0)
    if t.kind == "income":
        return -float(t.amount or 0)
    return 0.0


def _trip_event_ids(session: Session, trip: Trip) -> set[int]:
    ids = {trip.event_id} if trip.event_id else set()
    for it in session.exec(select(TripItem).where(TripItem.trip_id == trip.id, TripItem.event_id.is_not(None))).all():
        ids.add(it.event_id)
    return ids


def _trip_txs(session: Session, trip: Trip) -> list[Transaction]:
    ids = _trip_event_ids(session, trip)
    if not ids:
        return []
    return session.exec(
        select(Transaction).where(Transaction.event_id.in_(ids)).order_by(Transaction.date, Transaction.id)
    ).all()


# ---------- 行事曆同步 ----------


def travel_category_id(session: Session) -> int:
    """行事曆分類「旅遊」：有名字像的就用，沒有就建一個（記帳的自動帶入也靠這個分類判斷）。"""
    for c in session.exec(select(Category).order_by(Category.created_at)).all():
        if TRAVEL_RE.search(c.name or ""):
            return c.id
    c = Category(name="旅遊", color="#0ea5e9")
    session.add(c)
    session.flush()
    return c.id


def _push(session: Session, ev: Event) -> None:
    try:
        from app.routers.events import _propagate_push

        _propagate_push(session, ev)
    except Exception as exc:  # noqa: BLE001  Google 同步失敗不影響本地
        print("travel: google push failed:", str(exc)[:120])


def _drop_event(session: Session, event_id: Optional[int], move_tx_to: Optional[int] = None) -> None:
    """刪行事曆上的行程；連到它的記帳改連 move_tx_to（沒有就解除），明細一起刪。"""
    if not event_id:
        return
    for t in session.exec(select(Transaction).where(Transaction.event_id == event_id)).all():
        t.event_id = move_tx_to
        session.add(t)
    ev = session.get(Event, event_id)
    if not ev:
        return
    gid = ev.google_event_id
    for s in session.exec(select(Subtask).where(Subtask.event_id == event_id)).all():
        session.delete(s)
    session.delete(ev)
    if gid:
        try:
            from app.routers.events import _propagate_delete

            _propagate_delete(session, gid)
        except Exception:  # noqa: BLE001
            pass


def _move_txs(session: Session, old_id: int, new_id: int) -> None:
    for t in session.exec(select(Transaction).where(Transaction.event_id == old_id)).all():
        t.event_id = new_id
        session.add(t)


def sync_trip_event(session: Session, trip: Trip) -> None:
    """旅程日期 → 行事曆整天行程（沒有就建、日期名稱改了就更新）。"""
    if not trip.start_date:
        return
    end = trip.end_date if trip.end_date and trip.end_date >= trip.start_date else trip.start_date
    cat_id = travel_category_id(session)
    cat = session.get(Category, cat_id)
    title = f"{trip.emoji} {trip.name}".strip()
    start_dt = datetime.combine(trip.start_date, datetime.min.time())
    end_dt = datetime.combine(end + timedelta(days=1), datetime.min.time())
    ev = session.get(Event, trip.event_id) if trip.event_id else None
    if ev is None:
        old_id = trip.event_id  # 行事曆上的行程被刪了 → 重建，原本連過去的記帳搬到新的
        ev = Event(
            title=title,
            start_time=start_dt,
            end_time=end_dt,
            all_day=True,
            description=f"{trip.destination}（旅遊規劃自動建立）".strip(),
            color=cat.color if cat else "#0ea5e9",
            category_id=cat_id,
            notebook_id=trip.notebook_id,
        )
        session.add(ev)
        session.flush()
        trip.event_id = ev.id
        session.add(trip)
        if old_id:
            _move_txs(session, old_id, ev.id)
    else:
        nb = trip.notebook_id or ev.notebook_id  # 旅程沒記事本時，不要把行程原本連的記事本清掉
        changed = (ev.title, ev.start_time, ev.end_time, ev.all_day, ev.notebook_id) != (
            title, start_dt, end_dt, True, nb)
        if not changed:
            return
        ev.title, ev.start_time, ev.end_time, ev.all_day = title, start_dt, end_dt, True
        ev.notebook_id = nb
        if not ev.category_id:
            ev.category_id = cat_id
        session.add(ev)
    session.flush()
    _push(session, ev)


def sync_item_events(session: Session, trip: Trip) -> None:
    """主方案裡有日期＋時間的行程細項 → 行事曆（trip.sync_items 開著才排；關掉就收回）。"""
    items = session.exec(select(TripItem).where(TripItem.trip_id == trip.id)).all()
    cat_id = None
    for it in items:
        want = (
            trip.sync_items
            and it.plan_id == trip.active_plan_id
            and not it.parent_id
            and it.day is not None
            and _time(it.start_time)
        )
        if not want:
            if it.event_id:
                _drop_event(session, it.event_id, move_tx_to=trip.event_id)
                it.event_id = None
                session.add(it)
            continue
        hh, mm = (int(x) for x in it.start_time.split(":"))
        start_dt = datetime.combine(it.day, datetime.min.time()).replace(hour=hh, minute=mm)
        end_dt = start_dt + timedelta(hours=1)
        if _time(it.end_time):
            eh, em = (int(x) for x in it.end_time.split(":"))
            e = datetime.combine(it.day, datetime.min.time()).replace(hour=eh, minute=em)
            if e > start_dt:
                end_dt = e
        title = f"{KIND_EMOJI.get(it.kind, '📌')} {it.title}"
        desc = "\n".join(x for x in [it.address, it.note, f"（{trip.name}）"] if x)
        ev = session.get(Event, it.event_id) if it.event_id else None
        if ev is None:
            old_id = it.event_id
            if cat_id is None:
                cat_id = travel_category_id(session)
            cat = session.get(Category, cat_id)
            ev = Event(title=title, start_time=start_dt, end_time=end_dt, all_day=False, description=desc,
                       color=cat.color if cat else "#0ea5e9", category_id=cat_id, notebook_id=trip.notebook_id,
                       completed=it.done)
            session.add(ev)
            session.flush()
            it.event_id = ev.id
            session.add(it)
            if old_id:
                _move_txs(session, old_id, ev.id)
            _push(session, ev)
        elif (ev.title, ev.start_time, ev.end_time, ev.description, ev.completed) != (title, start_dt, end_dt, desc, it.done):
            ev.title, ev.start_time, ev.end_time, ev.description, ev.completed = title, start_dt, end_dt, desc, it.done
            ev.all_day = False
            session.add(ev)
            session.flush()
            _push(session, ev)


def _resync(session: Session, trip: Trip) -> None:
    sync_trip_event(session, trip)
    sync_item_events(session, trip)


# ---------- 序列化 ----------


def _file_out(f: TripFile) -> dict:
    return {"id": f.id, "owner": f.owner, "owner_id": f.owner_id, "name": f.name, "mime": f.mime, "size": f.size,
            "url": f"/api/travel/files/{f.id}", "created_at": f.created_at.isoformat() + "Z"}


def _plan_out(p: TripPlan) -> dict:
    return {"id": p.id, "name": p.name, "note": p.note, "sort": p.sort}


def _item_out(it: TripItem) -> dict:
    return {
        "id": it.id, "plan_id": it.plan_id, "day": _iso(it.day), "start_time": it.start_time, "end_time": it.end_time,
        "title": it.title, "kind": it.kind, "place_id": it.place_id, "parent_id": it.parent_id,
        "backup_reason": it.backup_reason, "cost": it.cost, "cost_local": it.cost_local, "booked": it.booked,
        "done": it.done, "url": it.url, "address": it.address, "note": it.note, "sort": it.sort, "event_id": it.event_id,
        "lat": it.lat, "lon": it.lon,
    }


def _place_out(p: TripPlace, photos: list[TripFile]) -> dict:
    return {
        "id": p.id, "name": p.name, "kind": p.kind, "area": p.area, "tags": _loads(p.tags, []), "priority": p.priority,
        "status": p.status, "est_cost": p.est_cost, "cost_local": p.cost_local, "duration_min": p.duration_min,
        "open_hours": p.open_hours, "indoor": p.indoor, "rating": p.rating, "url": p.url, "address": p.address,
        "note": p.note, "sort": p.sort, "photos": [_file_out(f) for f in photos], "lat": p.lat, "lon": p.lon,
    }


def _stay_out(trip: Trip, s: TripStay, photos: list[TripFile]) -> dict:
    nights = (s.check_out - s.check_in).days if s.check_in and s.check_out and s.check_out > s.check_in else None
    total_twd = round(to_twd(trip, s.price_total, s.price_local), 2) if s.price_total is not None else None
    return {
        "id": s.id, "hotel": s.hotel, "room": s.room, "area": s.area, "platform": s.platform,
        "check_in": _iso(s.check_in), "check_out": _iso(s.check_out), "nights": nights,
        "price_total": s.price_total, "price_local": s.price_local, "total_twd": total_twd,
        "per_night_twd": (total_twd / nights) if total_twd is not None and nights else None,
        "beds": s.beds, "size": s.size, "capacity": s.capacity, "breakfast": s.breakfast,
        "free_cancel": s.free_cancel, "cancel_deadline": _iso(s.cancel_deadline), "pay_at_hotel": s.pay_at_hotel,
        "rating": s.rating, "distance": s.distance, "url": s.url, "pros": s.pros, "cons": s.cons, "note": s.note,
        "status": s.status, "tx_id": s.tx_id, "sort": s.sort, "photos": [_file_out(f) for f in photos],
        "lat": s.lat, "lon": s.lon,
    }


def _tx_out(t: Transaction) -> dict:
    return {"id": t.id, "kind": t.kind, "amount": t.amount, "category": t.category, "subcategory": t.subcategory,
            "note": t.note, "date": _iso(t.date), "account": t.account, "account_id": t.account_id,
            "event_id": t.event_id, "installments": t.installments, "to_account_id": t.to_account_id,
            "split_bill_id": t.split_bill_id, "fx_amount": t.fx_amount, "fx_currency": t.fx_currency}


def my_costs(session: Session, txs: list[Transaction]) -> dict[int, float]:
    """每筆記帳「我自己負擔」多少：有分帳（記帳時快速分攤、我先付）的只算我那一份，其他是幫別人代墊。"""
    ids = {t.split_bill_id for t in txs if t.split_bill_id}
    bills = {b.id: b for b in session.exec(select(SplitBill).where(SplitBill.id.in_(ids))).all()} if ids else {}
    # 在「分帳」頁另外建的分帳（沒跟記帳綁在一起）：同一天、同金額、我先付的就當成同一筆
    loose = [t for t in txs if not t.split_bill_id and t.kind == "expense" and (t.amount or 0) > 0]
    by_day: dict = {}
    if loose:
        days = {t.date for t in loose}
        for b in session.exec(select(SplitBill).where(SplitBill.payer == "self", SplitBill.date.in_(days))).all():
            by_day.setdefault(b.date, []).append(b)
    used: set[int] = set()
    out: dict[int, float] = {}
    for t in txs:
        c = _tx_cost(t)
        b = bills.get(t.split_bill_id)
        if not b and t in loose:
            b = next((x for x in by_day.get(t.date, []) if x.id not in used and abs(float(x.total or 0) - float(t.amount)) < 1), None)
            if b:
                used.add(b.id)
        if b and t.kind == "expense" and c > 0 and b.payer == "self" and b.total:
            try:
                shares = json.loads(b.shares or "[]")
            except ValueError:
                shares = []
            mine = sum(float(x.get("value") or 0) for x in shares if isinstance(x, dict) and str(x.get("who")) == "self")
            out[t.id] = round(c * mine / float(b.total), 2)  # 記帳金額跟分帳總額不同時照比例
        else:
            out[t.id] = c
    return out


def _summary(trip: Trip, items: list[TripItem], stays: list[TripStay], txs: list[Transaction],
             checks: list[TripCheck], mine: dict[int, float] | None = None) -> dict:
    """預算：實際花費（連到這趟的記帳，有分帳的只算我負擔的）＋預計還會花（主方案的預估、已訂還沒記帳的住宿）。"""
    mine = mine or {}
    spent_by_cat: dict[str, float] = {}
    phase = {"before": 0.0, "during": 0.0, "after": 0.0}
    paid_total = sum(_tx_cost(t) for t in txs)
    for t in txs:
        c = mine.get(t.id, _tx_cost(t))
        if not c:
            continue
        spent_by_cat[t.category or "其他"] = spent_by_cat.get(t.category or "其他", 0.0) + c
        if trip.start_date and t.date < trip.start_date:
            phase["before"] += c
        elif trip.end_date and t.date > trip.end_date:
            phase["after"] += c
        else:
            phase["during"] += c
    planned_by_kind: dict[str, float] = {}
    for it in items:
        if it.plan_id != trip.active_plan_id or it.parent_id or it.cost is None:
            continue
        # 行程的預估是「每人」金額 → 乘上人數才跟預算、實際花費（整團）比得起來
        planned_by_kind[it.kind] = planned_by_kind.get(it.kind, 0.0) + to_twd(trip, it.cost, it.cost_local) * max(1, trip.travelers or 1)
    stays_planned = sum(
        to_twd(trip, s.price_total, s.price_local) for s in stays
        if s.status == "booked" and s.price_total is not None and not s.tx_id
    )
    spent = sum(spent_by_cat.values())
    planned = sum(planned_by_kind.values()) + stays_planned
    return {
        "spent": round(spent, 2),
        "paid_total": round(paid_total, 2),  # 實際刷出去的（含幫別人代墊）
        "advanced": round(paid_total - spent, 2),  # 幫別人代墊、之後會收回的
        "spent_by_cat": {k: round(v, 2) for k, v in sorted(spent_by_cat.items(), key=lambda x: -x[1])},
        "phase": {k: round(v, 2) for k, v in phase.items()},
        "planned": round(planned, 2),
        "planned_by_kind": {k: round(v, 2) for k, v in planned_by_kind.items()},
        "stays_planned": round(stays_planned, 2),
        "budget": _eff_budget(trip),
        "budget_split": _loads(trip.budget_split, {}),
        "per_person": round(spent / max(1, trip.travelers or 1), 2),
        "checks_done": sum(1 for c in checks if c.done),
        "checks_total": len(checks),
    }


def _countdown(trip: Trip, today: date) -> dict:
    if not trip.start_date:
        return {"phase": "undated", "days": None}
    end = trip.end_date or trip.start_date
    if today < trip.start_date:
        return {"phase": "upcoming", "days": (trip.start_date - today).days}
    if today <= end:
        return {"phase": "ongoing", "days": (today - trip.start_date).days + 1, "total": (end - trip.start_date).days + 1}
    return {"phase": "past", "days": (today - end).days}


def _trip_base(trip: Trip, today: date) -> dict:
    days = None
    if trip.start_date:
        end = trip.end_date or trip.start_date
        days = (end - trip.start_date).days + 1
    return {
        "id": trip.id, "name": trip.name, "destination": trip.destination, "emoji": trip.emoji,
        "start_date": _iso(trip.start_date), "end_date": _iso(trip.end_date), "days": days, "status": trip.status,
        "budget": _eff_budget(trip), "budget_split": _loads(trip.budget_split, {}), "currency": trip.currency,
        "fx_rate": trip.fx_rate, "travelers": trip.travelers, "lat": trip.lat, "lon": trip.lon,
        "country": trip.country, "event_id": trip.event_id, "notebook_id": trip.notebook_id,
        "sync_items": trip.sync_items, "active_plan_id": trip.active_plan_id, "note": trip.note,
        "countdown": _countdown(trip, today),
        "updated_at": trip.updated_at.isoformat() + "Z",
    }


def _all(session: Session, model, trip_id: int):
    return session.exec(select(model).where(model.trip_id == trip_id)).all()


def _checks_of(session: Session, trip_id: int, share_id: int | None = None):
    """清單是各自的：我的（share_id 空）跟分享連結那個人的分開。"""
    q = select(TripCheck).where(TripCheck.trip_id == trip_id)
    q = q.where(TripCheck.share_id == share_id) if share_id else q.where(TripCheck.share_id == None)  # noqa: E711
    return session.exec(q).all()


def _detail(session: Session, trip: Trip) -> dict:
    today = today_local()
    plans = sorted(_all(session, TripPlan, trip.id), key=lambda p: (p.sort, p.id))
    items = sorted(_all(session, TripItem, trip.id),
                   key=lambda i: (str(i.day or "9999"), i.start_time or "99:99", i.sort, i.id))
    places = sorted(_all(session, TripPlace, trip.id), key=lambda p: (p.priority, p.sort, p.id))
    stays = sorted(_all(session, TripStay, trip.id), key=lambda s: (s.sort, s.id))
    checks = sorted(_checks_of(session, trip.id), key=lambda c: (c.sort, c.id))
    files = sorted(_all(session, TripFile, trip.id), key=lambda f: f.id)
    txs = _trip_txs(session, trip)
    mine = my_costs(session, txs)
    photos: dict[tuple[str, int], list[TripFile]] = {}
    for f in files:
        if f.owner in ("stay", "place") and f.owner_id:
            photos.setdefault((f.owner, f.owner_id), []).append(f)
    out = _trip_base(trip, today)
    out.update({
        "plans": [_plan_out(p) for p in plans],
        "items": [_item_out(i) for i in items],
        "places": [_place_out(p, photos.get(("place", p.id), [])) for p in places],
        "stays": [_stay_out(trip, s, photos.get(("stay", s.id), [])) for s in stays],
        "checks": [{"id": c.id, "title": c.title, "section": c.section, "done": c.done, "sort": c.sort} for c in checks],
        "files": [_file_out(f) for f in files if f.owner == "trip"],
        "txs": [{**_tx_out(t), "my_share": mine.get(t.id)} for t in txs],
        "summary": _summary(trip, items, stays, txs, checks, mine),
        "wallets": trip_wallets(session, trip, txs),
        "event_exists": bool(trip.event_id and session.get(Event, trip.event_id)),
        "notebook_exists": bool(trip.notebook_id and session.get(Notebook, trip.notebook_id)),
    })
    return out


# ---------- 外幣錢包（換匯、用外幣記帳） ----------


def wallet_balance(session: Session, acc: Account) -> dict:
    """外幣錢包目前有多少：外幣數量看交易的 fx_amount，台幣成本照一般帳戶餘額算；
    兩個相除就是「手上這些外幣平均多少錢換來的」（移動平均），用外幣記帳時就照這個匯率換算台幣。"""
    from sqlalchemy import or_

    twd = float(acc.initial or 0)
    fx = float(acc.initial_fx or 0)  # 原本手上就有的外幣
    rows = session.exec(select(Transaction).where(or_(Transaction.account_id == acc.id, Transaction.to_account_id == acc.id))).all()
    for t in rows:
        a = float(t.amount or 0)
        f = float(t.fx_amount or 0)
        if t.kind == "transfer":
            if t.to_account_id == acc.id:
                twd += a
                fx += f
            if t.account_id == acc.id:
                twd -= a
                fx -= f
        elif t.account_id != acc.id:
            continue
        elif t.kind == "expense":  # 退款是負數，會自動加回來
            twd -= a
            fx -= f
        elif t.kind in ("income", "adjust"):
            twd += a
            fx += f
    rate = round(twd / fx, 4) if fx > 0.0001 and twd > 0 else None
    return {"twd": round(twd, 2), "fx": round(fx, 2), "rate": rate}


def _wallets_for(session: Session, currency: str) -> list[Account]:
    if not currency or currency == "TWD":
        return []
    return session.exec(select(Account).where(Account.currency == currency).order_by(Account.id)).all()


def trip_wallets(session: Session, trip: Trip, txs: list[Transaction] | None = None) -> list[dict]:
    """這趟幣別的外幣錢包：餘額、平均匯率、換匯紀錄、這趟用外幣花了多少。"""
    out = []
    for acc in _wallets_for(session, trip.currency):
        bal = wallet_balance(session, acc)
        ex = session.exec(
            select(Transaction).where(Transaction.kind == "transfer", Transaction.fx_currency == trip.currency)
            .where((Transaction.to_account_id == acc.id) | (Transaction.account_id == acc.id))
            .order_by(Transaction.date.desc(), Transaction.id.desc())
        ).all()
        spent_here = [t for t in (txs or []) if t.account_id == acc.id and t.kind == "expense"]
        out.append({
            "id": acc.id, "name": acc.name, "emoji": acc.emoji, "currency": acc.currency, **bal,
            "initial_fx": acc.initial_fx or 0, "initial_twd": acc.initial or 0,
            "exchanges": [{
                "id": t.id, "date": _iso(t.date), "twd": t.amount, "fx": t.fx_amount, "note": t.note,
                "direction": "in" if t.to_account_id == acc.id else "out",
                "other_account_id": t.account_id if t.to_account_id == acc.id else t.to_account_id,
                "rate": round(float(t.amount) / float(t.fx_amount), 4) if t.fx_amount else None,
            } for t in ex],
            "trip_spent_fx": round(sum(float(t.fx_amount or 0) for t in spent_here), 2),
            "trip_spent_twd": round(sum(float(t.amount or 0) for t in spent_here), 2),
        })
    return out


def _ensure_wallet(session: Session, currency: str) -> Account:
    have = _wallets_for(session, currency)
    if have:
        return have[0]
    parent = session.exec(select(Account).where(Account.parent_id == None, Account.name.contains("外幣"))).first()  # noqa: E711
    if not parent:
        parent = Account(name="外幣", emoji="💱", sort=99)
        session.add(parent)
        session.flush()
    acc = Account(name=f"{currency} 現金", emoji="💴", parent_id=parent.id, currency=currency)
    session.add(acc)
    session.flush()
    return acc


class ExchangeIn(BaseModel):
    date: str = ""
    twd: float  # 付出（換回時是拿回）的台幣
    amount: float  # 換到（換回時是交出）的外幣
    account_id: Optional[int] = None  # 台幣那邊的帳戶（從哪裡付／換回存到哪）
    wallet_id: Optional[int] = None
    direction: str = "in"  # in 換外幣 / out 剩的換回台幣
    note: str = ""


class OpeningIn(BaseModel):
    fx: float  # 原本手上有多少外幣
    twd: Optional[float] = None  # 這些當初大概花多少台幣換的；空＝照旅程設定的匯率估
    wallet_id: Optional[int] = None


@router.put("/trips/{trip_id}/wallet-opening")
def wallet_opening(trip_id: int, d: OpeningIn, session: Session = Depends(get_session)):
    """外幣錢包的起點：原本就有的外幣（不是這次換的）。台幣成本算進平均匯率，也算進總資產。"""
    trip = _get_trip(session, trip_id)
    cur = (trip.currency or "TWD").upper()
    if cur == "TWD":
        raise HTTPException(400, "這趟的幣別是台幣，先在「編輯旅程」設定當地幣別")
    if d.fx < 0:
        raise HTTPException(400, "外幣數量不能是負的")
    twd = d.twd
    if twd is None or twd < 0:
        if d.fx and not trip.fx_rate:
            raise HTTPException(400, "請填這些外幣大概值多少台幣（或先在旅程設定匯率）")
        twd = d.fx * float(trip.fx_rate or 0)
    wallet = session.get(Account, d.wallet_id) if d.wallet_id else _ensure_wallet(session, cur)
    if not wallet or wallet.currency != cur:
        raise HTTPException(400, "外幣錢包不對")
    wallet.initial_fx = round(d.fx, 2)
    wallet.initial = round(twd, 2)
    session.add(wallet)
    session.commit()
    return _detail(session, trip)


@router.post("/trips/{trip_id}/exchange")
def exchange(trip_id: int, d: ExchangeIn, session: Session = Depends(get_session)):
    """換匯：台幣帳戶 → 外幣錢包（轉帳，不算花費）。換回台幣時，跟當初成本的差額記一筆「匯差」。"""
    trip = _get_trip(session, trip_id)
    cur = (trip.currency or "TWD").upper()
    if cur == "TWD":
        raise HTTPException(400, "這趟的幣別是台幣，先在「編輯旅程」設定當地幣別")
    if d.twd <= 0 or d.amount <= 0:
        raise HTTPException(400, "台幣和外幣金額都要大於 0")
    acc = session.get(Account, d.account_id) if d.account_id else None
    if not acc or acc.currency:
        raise HTTPException(400, "請選台幣帳戶（從哪裡付）")
    wallet = session.get(Account, d.wallet_id) if d.wallet_id else _ensure_wallet(session, cur)
    if not wallet or wallet.currency != cur:
        raise HTTPException(400, "外幣錢包不對")
    day = _d(d.date) or today_local()
    if d.direction == "out":
        bal = wallet_balance(session, wallet)
        if d.amount > bal["fx"] + 0.01:
            raise HTTPException(400, f"錢包只剩 {cur} {bal['fx']:,.0f}")
        cost = round(d.amount * (bal["rate"] or (d.twd / d.amount)), 2)
        session.add(Transaction(kind="transfer", amount=round(d.twd, 2), account_id=wallet.id, account=wallet.name,
                                to_account_id=acc.id, fx_amount=d.amount, fx_currency=cur, date=day,
                                note=d.note or f"{cur} 換回台幣", event_id=trip.event_id))
        diff = round(cost - d.twd, 2)
        if abs(diff) >= 1:
            # 成本 > 換回的台幣＝匯差損失（支出）；反之賺到（收入）。這筆不動外幣數量
            session.add(Transaction(kind="expense" if diff > 0 else "income", amount=abs(diff), category="匯差",
                                    account_id=wallet.id, account=wallet.name, fx_amount=0, fx_currency=cur,
                                    date=day, note=f"{cur} 換回台幣的匯差", event_id=None))
    else:
        session.add(Transaction(kind="transfer", amount=round(d.twd, 2), account_id=acc.id, account=acc.name,
                                to_account_id=wallet.id, fx_amount=d.amount, fx_currency=cur, date=day,
                                note=d.note or f"換匯 {cur} {d.amount:,.0f}", event_id=trip.event_id))
    session.commit()
    return _detail(session, trip)


# ---------- 旅程 ----------


@router.get("/trips")
def list_trips(session: Session = Depends(get_session)):
    today = today_local()
    trips = session.exec(select(Trip)).all()
    if not trips:
        return []
    ids = [t.id for t in trips]
    checks = session.exec(select(TripCheck).where(TripCheck.trip_id.in_(ids), TripCheck.share_id == None)).all()  # noqa: E711
    stays = session.exec(select(TripStay).where(TripStay.trip_id.in_(ids))).all()
    places = session.exec(select(TripPlace.trip_id).where(TripPlace.trip_id.in_(ids))).all()
    items = session.exec(select(TripItem).where(TripItem.trip_id.in_(ids))).all()
    covers = session.exec(select(TripFile).where(TripFile.trip_id.in_(ids), TripFile.mime.like("image/%"))).all()
    ev_trip: dict[int, int] = {}
    for t in trips:
        if t.event_id:
            ev_trip[t.event_id] = t.id
    for it in items:
        if it.event_id:
            ev_trip[it.event_id] = it.trip_id
    spent: dict[int, float] = {}
    if ev_trip:
        all_tx = session.exec(select(Transaction).where(Transaction.event_id.in_(list(ev_trip)))).all()
        mine = my_costs(session, all_tx)
        for tx in all_tx:
            tid = ev_trip.get(tx.event_id)
            spent[tid] = spent.get(tid, 0.0) + mine.get(tx.id, _tx_cost(tx))
    out = []
    for t in trips:
        tc = [c for c in checks if c.trip_id == t.id]
        ts = [s for s in stays if s.trip_id == t.id]
        cover = next((f for f in covers if f.trip_id == t.id and f.owner == "trip"), None) or next(
            (f for f in covers if f.trip_id == t.id), None)
        d = _trip_base(t, today)
        d.update({
            "spent": round(spent.get(t.id, 0.0), 2),
            "checks_done": sum(1 for c in tc if c.done),
            "checks_total": len(tc),
            "stays_total": sum(1 for s in ts if s.status != "rejected"),
            "stays_booked": sum(1 for s in ts if s.status == "booked"),
            "places_total": sum(1 for p in places if p == t.id),
            "items_total": sum(1 for i in items if i.trip_id == t.id and i.plan_id == t.active_plan_id and not i.parent_id),
            "cover": f"/api/travel/files/{cover.id}" if cover else None,
        })
        out.append(d)
    # 旅途中 → 即將出發（近的先）→ 還沒定日期 → 已結束（新的先）
    order = {"ongoing": 0, "upcoming": 1, "undated": 2}
    rest = sorted((x for x in out if x["countdown"]["phase"] != "past"),
                  key=lambda x: (order[x["countdown"]["phase"]], x["start_date"] or "", x["id"]))
    past = sorted((x for x in out if x["countdown"]["phase"] == "past"),
                  key=lambda x: x["start_date"] or "", reverse=True)
    return rest + past


class TripIn(BaseModel):
    name: str
    destination: str = ""
    emoji: str = "🧳"
    start_date: Optional[str] = None
    end_date: Optional[str] = None
    status: str = "planning"
    budget: Optional[float] = None
    budget_split: Optional[dict] = None
    currency: str = "TWD"
    fx_rate: Optional[float] = None
    travelers: int = 1
    lat: Optional[float] = None
    lon: Optional[float] = None
    country: str = ""
    sync_items: bool = False
    note: str = ""
    # 只在新增時用
    create_event: bool = True
    create_notebook: bool = False
    checklist: str = ""  # overseas / domestic / ""
    link_event_id: Optional[int] = None  # 用行事曆上已經有的行程（不另外建，原本連過去的記帳直接算進來）


def _eff_budget(trip: Trip):
    """總預算：有替分類設預算就是各分類加總（以明細為準），沒有才用手填的總額。"""
    split = _loads(trip.budget_split, {})
    tot = sum(float(v) for v in split.values() if isinstance(v, (int, float)) and v > 0) if isinstance(split, dict) else 0
    return round(tot, 2) if tot > 0 else trip.budget


def _apply_trip(trip: Trip, p: TripIn) -> None:
    name = p.name.strip()
    if not name:
        raise HTTPException(400, "請輸入旅程名稱")
    start, end = _d(p.start_date), _d(p.end_date)
    if start and end and end < start:
        raise HTTPException(400, "結束日期不能早於出發日期")
    trip.name = name[:80]
    trip.destination = p.destination.strip()[:80]
    trip.emoji = (p.emoji or "🧳")[:8]
    trip.start_date, trip.end_date = start, end or start
    trip.status = p.status if p.status in TRIP_STATUS else "planning"
    trip.budget = p.budget if p.budget and p.budget > 0 else None
    if p.budget_split is not None:
        clean = {}
        for k, v in p.budget_split.items():
            n = _num(v)
            if str(k).strip() and n and n > 0:
                clean[str(k).strip()[:30]] = n
        trip.budget_split = json.dumps(clean, ensure_ascii=False)
    trip.budget = _eff_budget(trip)
    trip.currency = (p.currency or "TWD").upper()[:5]
    trip.fx_rate = p.fx_rate if p.fx_rate and p.fx_rate > 0 else None
    if trip.currency == "TWD":
        trip.fx_rate = None
    trip.travelers = max(1, min(int(p.travelers or 1), 50))
    trip.lat, trip.lon = p.lat, p.lon
    trip.country = (p.country or "").upper()[:2]
    trip.sync_items = bool(p.sync_items)
    trip.note = p.note.strip()[:2000]


PLUGS = {
    **{c: "英規三孔（G 型）轉接頭" for c in ["MO", "HK", "SG", "MY", "GB", "IE", "AE", "QA", "MT", "CY", "BN"]},
    **{c: "歐規圓孔（C／F 型）轉接頭" for c in [
        "KR", "DE", "FR", "IT", "ES", "NL", "BE", "AT", "CH", "PT", "GR", "CZ", "PL", "HU", "SE", "NO", "FI", "DK",
        "IS", "TR", "RU", "ID", "VN", "HR", "SI", "SK"]},
    **{c: "澳規八字（I 型）轉接頭" for c in ["AU", "NZ", "FJ"]},
    "CN": "中規轉接頭（A／C／I 型）", "TH": "萬用轉接頭（A／C／O 型）", "PH": "萬用轉接頭（A／C 型）",
    "IN": "印度規（D／M 型）轉接頭", "ZA": "南非規（M 型）轉接頭", "IL": "以色列規（H 型）轉接頭",
}


def checklist_template(kind: str, country: str = "") -> list[tuple[str, str]]:
    if kind == "domestic":
        return [
            ("證件", "身分證、健保卡"), ("證件", "訂房確認"), ("金錢", "現金、悠遊卡"),
            ("電子", "手機充電器"), ("電子", "行動電源"), ("衣物", "換洗衣物"), ("衣物", "好走的鞋"),
            ("衣物", "雨傘／外套"), ("盥洗", "牙刷牙膏、保養品"), ("藥品", "常備藥"),
            ("出發前", "確認交通（車票、加油）"), ("出發前", "家裡關燈、關瓦斯"),
        ]
    items = [
        ("證件", "護照（效期 6 個月以上）"), ("證件", "機票／電子登機證"), ("證件", "訂房確認"),
        ("證件", "旅遊平安險／不便險"), ("證件", "入境文件、簽證（如需要）"),
        ("金錢", "當地貨幣現金"), ("金錢", "海外回饋高的信用卡"), ("金錢", "一點台幣（回程用）"),
        ("電子", "手機、充電器"), ("電子", "行動電源（只能隨身帶）"), ("電子", "網卡／eSIM／漫遊"),
        ("衣物", "換洗衣物"), ("衣物", "睡衣"), ("衣物", "外套"), ("衣物", "好走的鞋"), ("衣物", "折疊傘"),
        ("盥洗", "牙刷牙膏"), ("盥洗", "保養品、防曬"), ("藥品", "常備藥（感冒、腸胃、止痛）"), ("藥品", "個人用藥"),
        ("出發前", "開通信用卡海外交易"), ("出發前", "換匯"), ("出發前", "線上報到、選位"),
        ("出發前", "確認航班時間、怎麼去機場"), ("出發前", "家裡關燈、關瓦斯、倒垃圾"),
    ]
    plug = PLUGS.get((country or "").upper())
    if plug:
        items.insert(11, ("電子", plug))
    return items


def _add_checks(session: Session, trip: Trip, rows: list[tuple[str, str]], share_id: int | None = None) -> int:
    have = {c.title.strip() for c in _checks_of(session, trip.id, share_id)}
    n = len(have)
    added = 0
    for sec, title in rows:
        title = title.strip()[:120]
        if not title or title in have:
            continue
        session.add(TripCheck(trip_id=trip.id, title=title, section=(sec or "其他")[:20], sort=n + added, share_id=share_id))
        have.add(title)
        added += 1
    return added


@router.post("/trips", status_code=201)
def create_trip(p: TripIn, session: Session = Depends(get_session)):
    trip = Trip(name=p.name or "")
    linked = session.get(Event, p.link_event_id) if p.link_event_id else None
    if p.link_event_id and not linked:
        raise HTTPException(400, "找不到要連結的行事曆行程")
    if linked and session.exec(select(Trip).where(Trip.event_id == linked.id)).first():
        raise HTTPException(400, "這個行事曆行程已經連到另一趟旅程了")
    if linked and not p.start_date:
        # 沒填日期就用行事曆那個行程的日期（整天行程的結束是隔天 0 點）
        end = linked.end_time
        if linked.all_day or (end.hour == 0 and end.minute == 0 and end.date() > linked.start_time.date()):
            end = end - timedelta(days=1)
        p.start_date = linked.start_time.date().isoformat()
        p.end_date = max(end.date(), linked.start_time.date()).isoformat()
    _apply_trip(trip, p)
    session.add(trip)
    session.flush()
    plan = TripPlan(trip_id=trip.id, name="Plan A", sort=0)
    session.add(plan)
    session.flush()
    trip.active_plan_id = plan.id
    if linked and linked.notebook_id and session.get(Notebook, linked.notebook_id):
        trip.notebook_id = linked.notebook_id  # 行事曆那個行程已經連了記事本，就用那本
    elif p.create_notebook:
        nb = Notebook(name=trip.name, emoji=trip.emoji or "🧳", category="旅遊")
        session.add(nb)
        session.flush()
        trip.notebook_id = nb.id
    if p.checklist in ("overseas", "domestic"):
        _add_checks(session, trip, checklist_template(p.checklist, trip.country))
    if linked:
        trip.event_id = linked.id
        if not linked.category_id:
            linked.category_id = travel_category_id(session)
        if trip.notebook_id and not linked.notebook_id:
            linked.notebook_id = trip.notebook_id
        session.add(linked)
    session.add(trip)
    if p.create_event or linked:
        sync_trip_event(session, trip)
    session.commit()
    session.refresh(trip)
    return _detail(session, trip)


@router.get("/trips/{trip_id}")
def get_trip(trip_id: int, session: Session = Depends(get_session)):
    return _detail(session, _get_trip(session, trip_id))


@router.put("/trips/{trip_id}")
def update_trip(trip_id: int, p: TripIn, session: Session = Depends(get_session)):
    trip = _get_trip(session, trip_id)
    _apply_trip(trip, p)
    trip.updated_at = datetime.utcnow()
    session.add(trip)
    session.flush()
    _resync(session, trip)
    session.commit()
    session.refresh(trip)
    return _detail(session, trip)


@router.post("/trips/{trip_id}/sync")
def resync_trip(trip_id: int, session: Session = Depends(get_session)):
    """行事曆上的行程被刪掉了、或想重新同步：重建／更新。"""
    trip = _get_trip(session, trip_id)
    _resync(session, trip)
    session.commit()
    return _detail(session, trip)


@router.post("/trips/{trip_id}/notebook")
def ensure_notebook(trip_id: int, session: Session = Depends(get_session)):
    trip = _get_trip(session, trip_id)
    if not (trip.notebook_id and session.get(Notebook, trip.notebook_id)):
        nb = Notebook(name=trip.name, emoji=trip.emoji or "🧳", category="旅遊")
        session.add(nb)
        session.flush()
        trip.notebook_id = nb.id
        session.add(trip)
        if trip.event_id:
            ev = session.get(Event, trip.event_id)
            if ev:
                ev.notebook_id = nb.id
                session.add(ev)
    session.commit()
    return _detail(session, trip)


@router.delete("/trips/{trip_id}")
def delete_trip(trip_id: int, delete_event: int = 0, session: Session = Depends(get_session)):
    trip = _get_trip(session, trip_id)
    for it in _all(session, TripItem, trip.id):
        if it.event_id:  # 細項同步出去的行程一定收回（記帳改連到主行程）
            _drop_event(session, it.event_id, move_tx_to=None if delete_event else trip.event_id)
        session.delete(it)
    if delete_event and trip.event_id:
        _drop_event(session, trip.event_id, move_tx_to=None)
    for f in _all(session, TripFile, trip.id):
        (FILE_DIR / f.path).unlink(missing_ok=True)
        session.delete(f)
    from app.models import TripShare

    for model in (TripPlan, TripPlace, TripStay, TripCheck, TripShare):
        for o in _all(session, model, trip.id):
            session.delete(o)
    session.delete(trip)
    session.commit()
    return {"ok": True}


# ---------- 方案（Plan A／B） ----------


class PlanIn(BaseModel):
    name: str = ""
    note: str = ""
    copy_from: Optional[int] = None  # 從哪個方案複製（做 Plan B 時先複製一份再改）


@router.post("/trips/{trip_id}/plans", status_code=201)
def create_plan(trip_id: int, p: PlanIn, session: Session = Depends(get_session)):
    trip = _get_trip(session, trip_id)
    plans = _all(session, TripPlan, trip.id)
    if len(plans) >= 8:
        raise HTTPException(400, "方案太多了（最多 8 個）")
    name = p.name.strip() or f"Plan {chr(65 + len(plans))}"
    plan = TripPlan(trip_id=trip.id, name=name[:40], note=p.note.strip()[:300], sort=max([x.sort for x in plans] + [0]) + 1)
    session.add(plan)
    session.flush()
    if p.copy_from:
        src = [i for i in _all(session, TripItem, trip.id) if i.plan_id == p.copy_from]
        id_map: dict[int, int] = {}
        for it in sorted(src, key=lambda x: (x.parent_id is not None, x.id)):  # 先複製主項目，再複製備案
            new = TripItem(**{k: getattr(it, k) for k in (
                "trip_id", "day", "start_time", "end_time", "title", "kind", "place_id", "backup_reason", "cost",
                "cost_local", "booked", "done", "url", "address", "note", "sort", "lat", "lon")})
            new.plan_id = plan.id
            new.parent_id = id_map.get(it.parent_id) if it.parent_id else None
            session.add(new)
            session.flush()
            id_map[it.id] = new.id
    _touch(session, trip.id)
    session.commit()
    return _detail(session, trip)


@router.put("/plans/{plan_id}")
def update_plan(plan_id: int, p: PlanIn, session: Session = Depends(get_session)):
    plan = _get(session, TripPlan, plan_id, "方案")
    if p.name.strip():
        plan.name = p.name.strip()[:40]
    plan.note = p.note.strip()[:300]
    session.add(plan)
    session.commit()
    return _detail(session, _get_trip(session, plan.trip_id))


@router.post("/plans/{plan_id}/activate")
def activate_plan(plan_id: int, session: Session = Depends(get_session)):
    plan = _get(session, TripPlan, plan_id, "方案")
    trip = _get_trip(session, plan.trip_id)
    trip.active_plan_id = plan.id
    session.add(trip)
    session.flush()
    sync_item_events(session, trip)
    session.commit()
    return _detail(session, trip)


@router.delete("/plans/{plan_id}")
def delete_plan(plan_id: int, session: Session = Depends(get_session)):
    plan = _get(session, TripPlan, plan_id, "方案")
    trip = _get_trip(session, plan.trip_id)
    plans = _all(session, TripPlan, trip.id)
    if len(plans) <= 1:
        raise HTTPException(400, "至少要留一個方案")
    for it in _all(session, TripItem, trip.id):
        if it.plan_id == plan.id:
            if it.event_id:
                _drop_event(session, it.event_id, move_tx_to=trip.event_id)
            session.delete(it)
    session.delete(plan)
    if trip.active_plan_id == plan.id:
        rest = sorted([x for x in plans if x.id != plan.id], key=lambda x: (x.sort, x.id))
        trip.active_plan_id = rest[0].id
        session.add(trip)
    session.flush()
    sync_item_events(session, trip)
    session.commit()
    return _detail(session, trip)


# ---------- 行程細項 ----------


class ItemIn(BaseModel):
    plan_id: Optional[int] = None
    day: Optional[str] = None
    start_time: str = ""
    end_time: str = ""
    title: str = ""
    kind: str = "spot"
    place_id: Optional[int] = None
    parent_id: Optional[int] = None
    backup_reason: str = ""
    cost: Optional[float] = None
    cost_local: bool = False
    booked: bool = False
    done: bool = False
    url: str = ""
    address: str = ""
    note: str = ""


def _apply_item(session: Session, trip: Trip, it: TripItem, p: ItemIn) -> None:
    title = p.title.strip()
    if not title:
        raise HTTPException(400, "請輸入名稱")
    plan_id = p.plan_id or it.plan_id or trip.active_plan_id
    plan = session.get(TripPlan, plan_id) if plan_id else None
    if not plan or plan.trip_id != trip.id:
        raise HTTPException(400, "方案不對")
    if (it.address, it.title, it.place_id) != (p.address.strip()[:200], title[:120], p.place_id):
        it.lat = it.lon = None  # 地址、名稱換了，座標要重查
    it.plan_id = plan.id
    it.title = title[:120]
    it.kind = p.kind if p.kind in KINDS else "other"
    it.day = _d(p.day)
    it.start_time = _time(p.start_time)
    it.end_time = _time(p.end_time)
    it.place_id = p.place_id
    if p.parent_id:
        parent = session.get(TripItem, p.parent_id)
        if not parent or parent.trip_id != trip.id or parent.parent_id or parent.id == it.id:
            raise HTTPException(400, "備案要掛在一個主項目底下")
        it.parent_id = parent.id
        it.plan_id = parent.plan_id
    else:
        it.parent_id = None
    it.backup_reason = p.backup_reason.strip()[:40]
    it.cost = p.cost if p.cost is not None and p.cost >= 0 else None
    it.cost_local = bool(p.cost_local)
    it.booked, it.done = bool(p.booked), bool(p.done)
    it.url = p.url.strip()[:500]
    it.address = p.address.strip()[:200]
    it.note = p.note.strip()[:1000]


@router.post("/trips/{trip_id}/items", status_code=201)
def create_item(trip_id: int, p: ItemIn, session: Session = Depends(get_session)):
    trip = _get_trip(session, trip_id)
    it = TripItem(trip_id=trip.id, plan_id=p.plan_id or trip.active_plan_id or 0, title=p.title or "")
    _apply_item(session, trip, it, p)
    same_day = [x for x in _all(session, TripItem, trip.id) if x.plan_id == it.plan_id and x.day == it.day]
    it.sort = max([x.sort for x in same_day] + [0]) + 1
    session.add(it)
    session.flush()
    _touch(session, trip.id)
    sync_item_events(session, trip)
    session.commit()
    return _detail(session, trip)


@router.put("/items/{item_id}")
def update_item(item_id: int, p: ItemIn, session: Session = Depends(get_session)):
    it = _get(session, TripItem, item_id, "行程")
    trip = _get_trip(session, it.trip_id)
    old_plan = it.plan_id
    _apply_item(session, trip, it, p)
    session.add(it)
    if old_plan != it.plan_id:  # 主項目換方案：備案跟著走
        for b in _all(session, TripItem, trip.id):
            if b.parent_id == it.id:
                b.plan_id = it.plan_id
                session.add(b)
    session.flush()
    _touch(session, trip.id)
    sync_item_events(session, trip)
    session.commit()
    return _detail(session, trip)


class ItemPatch(BaseModel):
    done: Optional[bool] = None
    booked: Optional[bool] = None
    day: Optional[str] = None
    clear_day: bool = False
    start_time: Optional[str] = None
    end_time: Optional[str] = None
    plan_id: Optional[int] = None


@router.patch("/items/{item_id}")
def patch_item(item_id: int, p: ItemPatch, session: Session = Depends(get_session)):
    """快速改：打勾完成、已預約、換日期、搬到別的方案。"""
    it = _get(session, TripItem, item_id, "行程")
    trip = _get_trip(session, it.trip_id)
    if p.done is not None:
        it.done = p.done
    if p.booked is not None:
        it.booked = p.booked
    if p.clear_day:
        it.day = None
    elif p.day is not None:
        it.day = _d(p.day)
    if p.start_time is not None:
        it.start_time = _time(p.start_time)
    if p.end_time is not None:
        it.end_time = _time(p.end_time)
    if p.plan_id and p.plan_id != it.plan_id:
        plan = session.get(TripPlan, p.plan_id)
        if not plan or plan.trip_id != trip.id:
            raise HTTPException(400, "方案不對")
        it.plan_id = plan.id
        it.parent_id = None
        for b in _all(session, TripItem, trip.id):
            if b.parent_id == it.id:
                b.plan_id = plan.id
                session.add(b)
    session.add(it)
    session.flush()
    sync_item_events(session, trip)
    session.commit()
    return _detail(session, trip)


@router.delete("/items/{item_id}")
def delete_item(item_id: int, session: Session = Depends(get_session)):
    it = _get(session, TripItem, item_id, "行程")
    trip = _get_trip(session, it.trip_id)
    backups = [b for b in _all(session, TripItem, trip.id) if b.parent_id == it.id]
    if backups and not it.parent_id:
        # 刪主項目：第一個備案升上來接手（不會連備案一起不見）
        first = sorted(backups, key=lambda b: (b.sort, b.id))[0]
        first.parent_id = None
        first.day, first.start_time, first.end_time, first.sort = it.day, it.start_time, it.end_time, it.sort
        first.backup_reason = ""
        session.add(first)
        for b in backups[1:]:
            b.parent_id = first.id
            session.add(b)
    if it.event_id:
        _drop_event(session, it.event_id, move_tx_to=trip.event_id)
    session.delete(it)
    session.flush()
    _touch(session, trip.id)
    sync_item_events(session, trip)
    session.commit()
    return _detail(session, trip)


@router.post("/items/{item_id}/swap")
def swap_backup(item_id: int, session: Session = Depends(get_session)):
    """改用備案：備案變成正式安排（接手原本的時間），原本的安排變成備案。"""
    b = _get(session, TripItem, item_id, "行程")
    if not b.parent_id:
        raise HTTPException(400, "這一項不是備案")
    m = _get(session, TripItem, b.parent_id, "行程")
    trip = _get_trip(session, b.trip_id)
    for o in _all(session, TripItem, trip.id):
        if o.parent_id == m.id and o.id != b.id:
            o.parent_id = b.id
            session.add(o)
    b.day, b.start_time, b.end_time, b.sort = m.day, m.start_time, m.end_time, m.sort
    reason = b.backup_reason
    b.parent_id, b.backup_reason = None, ""
    m.parent_id = b.id
    m.backup_reason = f"原本的安排{f'（因{reason}改）' if reason else ''}"[:40]
    # 行事曆上的行程跟著主項目走
    b.event_id, m.event_id = m.event_id, b.event_id
    session.add(b)
    session.add(m)
    session.flush()
    sync_item_events(session, trip)
    session.commit()
    return _detail(session, trip)


class ReorderIn(BaseModel):
    ids: list[int]
    day: Optional[str] = None  # 一起搬到這天（拖到別天時用）
    move_day: bool = False


@router.post("/trips/{trip_id}/items/reorder")
def reorder_items(trip_id: int, p: ReorderIn, session: Session = Depends(get_session)):
    trip = _get_trip(session, trip_id)
    by_id = {i.id: i for i in _all(session, TripItem, trip.id)}
    for n, iid in enumerate(p.ids):
        it = by_id.get(iid)
        if not it:
            continue
        it.sort = n
        if p.move_day:
            it.day = _d(p.day)
        session.add(it)
    session.flush()
    sync_item_events(session, trip)
    session.commit()
    return _detail(session, trip)


# ---------- 想去的地方 ----------


class PlaceIn(BaseModel):
    name: str = ""
    kind: str = "spot"
    area: str = ""
    tags: list[str] = []
    priority: int = 2
    status: str = "want"
    est_cost: Optional[float] = None
    cost_local: bool = False
    duration_min: Optional[int] = None
    open_hours: str = ""
    indoor: bool = False
    rating: Optional[float] = None
    url: str = ""
    address: str = ""
    note: str = ""
    lat: Optional[float] = None  # 新增時可以直接帶座標（例：從 Google 地圖網址讀到的）
    lon: Optional[float] = None
    image_url: str = ""  # 新增時順便下載這張當照片（貼網址讀到的代表圖）


def _apply_place(p: TripPlace, d: PlaceIn) -> None:
    name = d.name.strip()
    if not name:
        raise HTTPException(400, "請輸入名稱")
    if (p.name, p.address) != (name[:120], d.address.strip()[:200]):
        p.lat = p.lon = None
    p.name = name[:120]
    p.kind = d.kind if d.kind in KINDS else "other"
    p.area = d.area.strip()[:40]
    tags = []
    for t in d.tags or []:
        t = str(t).strip()[:20]
        if t and t not in tags:
            tags.append(t)
    p.tags = json.dumps(tags[:15], ensure_ascii=False)
    p.priority = d.priority if d.priority in (1, 2, 3) else 2
    p.status = d.status if d.status in PLACE_STATUS else "want"
    p.est_cost = d.est_cost if d.est_cost is not None and d.est_cost >= 0 else None
    p.cost_local = bool(d.cost_local)
    p.duration_min = d.duration_min if d.duration_min and d.duration_min > 0 else None
    p.open_hours = d.open_hours.strip()[:120]
    p.indoor = bool(d.indoor)
    p.rating = d.rating if d.rating is not None and 0 <= d.rating <= 10 else None
    p.url = d.url.strip()[:500]
    p.address = d.address.strip()[:200]
    p.note = d.note.strip()[:1000]
    if d.lat is not None and d.lon is not None and -90 <= d.lat <= 90 and -180 <= d.lon <= 180:
        p.lat, p.lon = d.lat, d.lon


@router.post("/trips/{trip_id}/places", status_code=201)
def create_place(trip_id: int, d: PlaceIn, session: Session = Depends(get_session)):
    trip = _get_trip(session, trip_id)
    p = TripPlace(trip_id=trip.id, name=d.name or "")
    _apply_place(p, d)
    p.sort = len(_all(session, TripPlace, trip.id))
    session.add(p)
    _touch(session, trip.id)
    session.commit()
    if d.image_url:
        attach_remote_photo(session, trip.id, p.id, d.image_url)
    return _detail(session, trip)


@router.put("/places/{place_id}")
def update_place(place_id: int, d: PlaceIn, session: Session = Depends(get_session)):
    p = _get(session, TripPlace, place_id, "地點")
    _apply_place(p, d)
    session.add(p)
    _touch(session, p.trip_id)
    session.commit()
    return _detail(session, _get_trip(session, p.trip_id))


@router.delete("/places/{place_id}")
def delete_place(place_id: int, session: Session = Depends(get_session)):
    p = _get(session, TripPlace, place_id, "地點")
    trip_id = p.trip_id
    for it in _all(session, TripItem, trip_id):
        if it.place_id == p.id:
            it.place_id = None
            session.add(it)
    for f in _all(session, TripFile, trip_id):
        if f.owner == "place" and f.owner_id == p.id:
            (FILE_DIR / f.path).unlink(missing_ok=True)
            session.delete(f)
    session.delete(p)
    session.commit()
    return _detail(session, _get_trip(session, trip_id))


class ScheduleIn(BaseModel):
    plan_id: Optional[int] = None
    day: Optional[str] = None
    start_time: str = ""
    parent_id: Optional[int] = None  # 排成某一項的備案
    backup_reason: str = ""


@router.post("/places/{place_id}/schedule")
def schedule_place(place_id: int, d: ScheduleIn, session: Session = Depends(get_session)):
    """把想去的地方排進行程（某方案、某天，或某一項的備案）。"""
    p = _get(session, TripPlace, place_id, "地點")
    trip = _get_trip(session, p.trip_id)
    start = _time(d.start_time)
    end = ""
    if start and p.duration_min:
        hh, mm = (int(x) for x in start.split(":"))
        t = hh * 60 + mm + p.duration_min
        if t < 24 * 60:
            end = f"{t // 60:02d}:{t % 60:02d}"
    body = ItemIn(plan_id=d.plan_id or trip.active_plan_id, day=d.day, start_time=start, end_time=end, title=p.name,
                  kind=p.kind, place_id=p.id, parent_id=d.parent_id, backup_reason=d.backup_reason,
                  cost=p.est_cost, cost_local=p.cost_local, url=p.url, address=p.address)
    return create_item(trip.id, body, session)


# ---------- 住宿比較 ----------


class StayIn(BaseModel):
    hotel: str = ""
    room: str = ""
    area: str = ""
    platform: str = ""
    check_in: Optional[str] = None
    check_out: Optional[str] = None
    price_total: Optional[float] = None
    price_local: bool = False
    beds: str = ""
    size: Optional[float] = None
    capacity: Optional[int] = None
    breakfast: bool = False
    free_cancel: bool = False
    cancel_deadline: Optional[str] = None
    pay_at_hotel: bool = False
    rating: Optional[float] = None
    distance: str = ""
    url: str = ""
    pros: str = ""
    cons: str = ""
    note: str = ""
    status: str = "candidate"
    tx_id: Optional[int] = None


def _apply_stay(s: TripStay, d: StayIn) -> None:
    hotel = d.hotel.strip()
    if not hotel:
        raise HTTPException(400, "請輸入飯店名稱")
    if s.hotel != hotel[:120]:
        s.lat = s.lon = None
    s.hotel = hotel[:120]
    s.room = d.room.strip()[:120]
    s.area = d.area.strip()[:40]
    s.platform = d.platform.strip()[:40]
    s.check_in, s.check_out = _d(d.check_in), _d(d.check_out)
    if s.check_in and s.check_out and s.check_out <= s.check_in:
        raise HTTPException(400, "退房要晚於入住")
    s.price_total = d.price_total if d.price_total is not None and d.price_total >= 0 else None
    s.price_local = bool(d.price_local)
    s.beds = d.beds.strip()[:60]
    s.size = d.size if d.size and d.size > 0 else None
    s.capacity = d.capacity if d.capacity and d.capacity > 0 else None
    s.breakfast, s.free_cancel, s.pay_at_hotel = bool(d.breakfast), bool(d.free_cancel), bool(d.pay_at_hotel)
    s.cancel_deadline = _d(d.cancel_deadline) if d.free_cancel else None
    s.rating = d.rating if d.rating is not None and 0 <= d.rating <= 10 else None
    s.distance = d.distance.strip()[:120]
    s.url = d.url.strip()[:500]
    s.pros, s.cons = d.pros.strip()[:500], d.cons.strip()[:500]
    s.note = d.note.strip()[:1000]
    s.status = d.status if d.status in STAY_STATUS else "candidate"
    s.tx_id = d.tx_id


@router.post("/trips/{trip_id}/stays", status_code=201)
def create_stay(trip_id: int, d: StayIn, session: Session = Depends(get_session)):
    trip = _get_trip(session, trip_id)
    s = TripStay(trip_id=trip.id, hotel=d.hotel or "")
    if not d.check_in and trip.start_date:
        d.check_in = trip.start_date.isoformat()
    if not d.check_out and trip.end_date and trip.end_date != trip.start_date:
        d.check_out = trip.end_date.isoformat()
    _apply_stay(s, d)
    s.sort = len(_all(session, TripStay, trip.id))
    session.add(s)
    _touch(session, trip.id)
    session.commit()
    return _detail(session, trip)


@router.put("/stays/{stay_id}")
def update_stay(stay_id: int, d: StayIn, session: Session = Depends(get_session)):
    s = _get(session, TripStay, stay_id, "住宿")
    _apply_stay(s, d)
    session.add(s)
    _touch(session, s.trip_id)
    session.commit()
    return _detail(session, _get_trip(session, s.trip_id))


class StayPatch(BaseModel):
    status: Optional[str] = None
    tx_id: Optional[int] = None
    clear_tx: bool = False


@router.patch("/stays/{stay_id}")
def patch_stay(stay_id: int, d: StayPatch, session: Session = Depends(get_session)):
    """快速改狀態（首選／備案／已訂／淘汰）、綁定記帳。設成首選時，原本的首選退回候選。"""
    s = _get(session, TripStay, stay_id, "住宿")
    if d.status is not None:
        if d.status not in STAY_STATUS:
            raise HTTPException(400, "狀態不對")
        if d.status == "favorite":
            for o in _all(session, TripStay, s.trip_id):
                if o.id != s.id and o.status == "favorite":
                    o.status = "candidate"
                    session.add(o)
        s.status = d.status
    if d.clear_tx:
        s.tx_id = None
    elif d.tx_id is not None:
        s.tx_id = d.tx_id
    session.add(s)
    _touch(session, s.trip_id)
    session.commit()
    return _detail(session, _get_trip(session, s.trip_id))


@router.delete("/stays/{stay_id}")
def delete_stay(stay_id: int, session: Session = Depends(get_session)):
    s = _get(session, TripStay, stay_id, "住宿")
    trip_id = s.trip_id
    for f in _all(session, TripFile, trip_id):
        if f.owner == "stay" and f.owner_id == s.id:
            (FILE_DIR / f.path).unlink(missing_ok=True)
            session.delete(f)
    session.delete(s)
    session.commit()
    return _detail(session, _get_trip(session, trip_id))


# ---------- 行前清單 ----------


class CheckIn(BaseModel):
    title: str = ""
    section: str = "其他"
    done: Optional[bool] = None


@router.post("/trips/{trip_id}/checks", status_code=201)
def create_check(trip_id: int, d: CheckIn, session: Session = Depends(get_session)):
    trip = _get_trip(session, trip_id)
    rows = [(d.section, t) for t in re.split(r"[\n、，,]+", d.title) if t.strip()]  # 一次貼好幾項
    if not rows:
        raise HTTPException(400, "請輸入內容")
    _add_checks(session, trip, rows)
    session.commit()
    return _detail(session, trip)


@router.put("/checks/{check_id}")
def update_check(check_id: int, d: CheckIn, session: Session = Depends(get_session)):
    c = _get(session, TripCheck, check_id, "項目")
    if d.title.strip():
        c.title = d.title.strip()[:120]
    if d.section.strip():
        c.section = d.section.strip()[:20]
    if d.done is not None:
        c.done = d.done
    session.add(c)
    session.commit()
    return _detail(session, _get_trip(session, c.trip_id))


@router.delete("/checks/{check_id}")
def delete_check(check_id: int, session: Session = Depends(get_session)):
    c = _get(session, TripCheck, check_id, "項目")
    trip_id = c.trip_id
    session.delete(c)
    session.commit()
    return _detail(session, _get_trip(session, trip_id))


class TemplateIn(BaseModel):
    kind: str = "overseas"


@router.post("/trips/{trip_id}/checks/template")
def apply_template(trip_id: int, d: TemplateIn, session: Session = Depends(get_session)):
    trip = _get_trip(session, trip_id)
    _add_checks(session, trip, checklist_template(d.kind, trip.country))
    session.commit()
    return _detail(session, trip)


@router.post("/trips/{trip_id}/checks/reset")
def reset_checks(trip_id: int, session: Session = Depends(get_session)):
    """全部取消勾選（下次出遊重複用）。"""
    trip = _get_trip(session, trip_id)
    for c in _checks_of(session, trip.id):
        if c.done:
            c.done = False
            session.add(c)
    session.commit()
    return _detail(session, trip)


# ---------- 記帳連動 ----------


class LinkTxIn(BaseModel):
    tx_ids: list[int]
    unlink: bool = False


@router.post("/trips/{trip_id}/link-txs")
def link_txs(trip_id: int, d: LinkTxIn, session: Session = Depends(get_session)):
    """把既有的記帳（例如出發前訂的機票）連到這趟；unlink＝解除。"""
    trip = _get_trip(session, trip_id)
    if not d.unlink and not trip.event_id:
        if not trip.start_date:
            raise HTTPException(400, "先設定旅程日期（會在行事曆建行程），才能連結記帳")
        sync_trip_event(session, trip)
    ids = _trip_event_ids(session, trip)
    for tid in d.tx_ids:
        t = session.get(Transaction, tid)
        if not t:
            continue
        if d.unlink:
            if t.event_id in ids:
                t.event_id = None
        else:
            t.event_id = trip.event_id
        session.add(t)
    session.commit()
    return _detail(session, trip)


@router.get("/trips/{trip_id}/link-candidates")
def link_candidates(trip_id: int, session: Session = Depends(get_session)):
    """還沒連到行程的支出（出發前 120 天～回來後 14 天），給「連結既有記帳」挑。"""
    trip = _get_trip(session, trip_id)
    today = today_local()
    start = (trip.start_date or today) - timedelta(days=120)
    end = (trip.end_date or trip.start_date or today) + timedelta(days=14)
    rows = session.exec(
        select(Transaction).where(Transaction.event_id.is_(None), Transaction.kind.in_(["expense", "income"]),
                                  Transaction.date >= start, Transaction.date <= end)
        .order_by(Transaction.date.desc(), Transaction.id.desc())
    ).all()
    return [_tx_out(t) for t in rows[:300]]


# ---------- 檔案 ----------


@router.post("/trips/{trip_id}/files", status_code=201)
def upload_file(
    trip_id: int,
    file: UploadFile = File(...),
    owner: str = Form("trip"),
    owner_id: Optional[int] = Form(None),
    session: Session = Depends(get_session),
):
    trip = _get_trip(session, trip_id)
    if owner not in ("trip", "stay", "place"):
        owner = "trip"
    if owner != "trip":
        model = TripStay if owner == "stay" else TripPlace
        o = session.get(model, owner_id) if owner_id else None
        if not o or o.trip_id != trip.id:
            raise HTTPException(400, "找不到要放照片的項目")
    FILE_DIR.mkdir(parents=True, exist_ok=True)
    suffix = Path(file.filename or "").suffix.lower()
    if not re.fullmatch(r"\.[a-z0-9]{1,8}", suffix or ""):
        suffix = ""
    name = f"{uuid.uuid4().hex}{suffix}"
    dest = FILE_DIR / name
    size = 0
    with open(dest, "wb") as out:
        while True:
            chunk = file.file.read(1024 * 1024)
            if not chunk:
                break
            size += len(chunk)
            if size > MAX_FILE:
                out.close()
                dest.unlink(missing_ok=True)
                raise HTTPException(413, "檔案太大（單檔上限 60MB）")
            out.write(chunk)
    session.add(TripFile(trip_id=trip.id, owner=owner, owner_id=owner_id if owner != "trip" else None, path=name,
                         name=(file.filename or name)[:200],
                         mime=(file.content_type or "application/octet-stream").lower(), size=size))
    _touch(session, trip.id)
    session.commit()
    return _detail(session, trip)


@router.get("/files/{file_id}")
def get_file(file_id: int, download: int = 0, session: Session = Depends(get_session)):
    f = session.get(TripFile, file_id)
    if not f or not (FILE_DIR / f.path).is_file():
        raise HTTPException(404, "找不到檔案")
    return FileResponse(
        FILE_DIR / f.path,
        media_type=f.mime or "application/octet-stream",
        filename=f.name if download else None,
        content_disposition_type="attachment" if download else "inline",
        headers={"Cache-Control": "private, max-age=31536000, immutable"},
    )


@router.delete("/files/{file_id}")
def delete_file(file_id: int, session: Session = Depends(get_session)):
    f = session.get(TripFile, file_id)
    if not f:
        raise HTTPException(404, "找不到檔案")
    trip_id = f.trip_id
    (FILE_DIR / f.path).unlink(missing_ok=True)
    session.delete(f)
    session.commit()
    return _detail(session, _get_trip(session, trip_id))


# ---------- 其他畫面用 ----------


@router.get("/event-map")
def event_map(session: Session = Depends(get_session)):
    """行事曆、記帳分析用：哪個行事曆行程屬於哪趟旅程，以及最近的旅程（總覽的倒數卡片）。"""
    today = today_local()
    trips = session.exec(select(Trip)).all()
    m: dict[str, int] = {}
    for t in trips:
        if t.event_id:
            m[str(t.event_id)] = t.id
    for it in session.exec(select(TripItem).where(TripItem.event_id.is_not(None))).all():
        m[str(it.event_id)] = it.trip_id
    brief = []
    for t in trips:
        if t.status == "cancelled":
            continue
        cd = _countdown(t, today)
        brief.append({"id": t.id, "name": t.name, "emoji": t.emoji, "destination": t.destination,
                      "start_date": _iso(t.start_date), "end_date": _iso(t.end_date), "event_id": t.event_id,
                      "budget": _eff_budget(t), "countdown": cd})
    return {"events": m, "trips": brief}


_FX_CACHE: dict[str, tuple[float, dict]] = {}


@router.get("/fx")
def fx_rate(base: str, quote: str = "TWD"):
    """匯率（open.er-api.com 免費、免金鑰；快取 6 小時）。回傳 1 base = ? quote。"""
    base, quote = base.upper()[:5], quote.upper()[:5]
    if not re.fullmatch(r"[A-Z]{3}", base) or not re.fullmatch(r"[A-Z]{3}", quote):
        raise HTTPException(400, "幣別代碼不對")
    if base == quote:
        return {"base": base, "quote": quote, "rate": 1.0, "updated": None}
    hit = _FX_CACHE.get(base)
    if not hit or time.time() - hit[0] > 6 * 3600:
        try:
            r = httpx.get(f"https://open.er-api.com/v6/latest/{base}", timeout=10.0)
            r.raise_for_status()
            data = r.json()
            if data.get("result") != "success":
                raise ValueError(data.get("error-type") or "查不到")
        except Exception as exc:  # noqa: BLE001
            if hit:
                data = hit[1]
            else:
                raise HTTPException(502, f"查匯率失敗（主機連不到外網？）：{exc}") from exc
        else:
            _FX_CACHE[base] = (time.time(), data)
        hit = _FX_CACHE.get(base) or (time.time(), data)
    data = hit[1]
    rate = (data.get("rates") or {}).get(quote)
    if not rate:
        raise HTTPException(404, f"查不到 {base} → {quote} 的匯率")
    return {"base": base, "quote": quote, "rate": float(rate), "updated": data.get("time_last_update_utc")}



# ---------- 想去的地方：一次加好幾個（AI 推薦挑好後用） ----------


class PlacesBulkIn(BaseModel):
    places: list[PlaceIn]


@router.post("/trips/{trip_id}/places/bulk", status_code=201)
def create_places_bulk(trip_id: int, d: PlacesBulkIn, session: Session = Depends(get_session)):
    trip = _get_trip(session, trip_id)
    have = {p.name.strip() for p in _all(session, TripPlace, trip.id)}
    n = len(have)
    pending: list[tuple[int, str]] = []
    for body in d.places[:60]:
        if not body.name.strip() or body.name.strip() in have:
            continue
        p = TripPlace(trip_id=trip.id, name=body.name)
        _apply_place(p, body)
        p.sort = n
        n += 1
        have.add(p.name)
        session.add(p)
        if body.image_url:
            session.flush()
            pending.append((p.id, body.image_url))
    _touch(session, trip.id)
    session.commit()
    for pid, img in pending:
        attach_remote_photo(session, trip.id, pid, img)
    return _detail(session, trip)


# ---------- AI（主機上已登入的 Codex／Claude CLI，不另外付費） ----------
# AI 一次常要 30～120 秒，走 Cloudflare 網址單一請求超過 100 秒會被切斷，
# 所以改成背景工作：POST 開工拿 job id，前端每幾秒問一次 /ai/jobs/{id}。

_JOBS: dict[str, dict] = {}
_JOBS_LOCK = threading.Lock()
WD = "一二三四五六日"


def _start_job(kind: str, fn) -> dict:
    jid = uuid.uuid4().hex[:12]
    job = {"id": jid, "kind": kind, "status": "running", "result": None, "error": "", "started": time.time()}
    with _JOBS_LOCK:
        for k in [k for k, v in _JOBS.items() if time.time() - v["started"] > 3600]:
            _JOBS.pop(k, None)
        _JOBS[jid] = job

    def run():
        try:
            job["result"] = fn()
            job["status"] = "done"
        except HTTPException as exc:
            job["status"], job["error"] = "error", str(exc.detail)
        except Exception as exc:  # noqa: BLE001
            job["status"], job["error"] = "error", str(exc)[:500]

    threading.Thread(target=run, name=f"travel-ai-{kind}", daemon=True).start()
    return {"job_id": jid}


@router.get("/ai/jobs/{job_id}")
def ai_job(job_id: str):
    job = _JOBS.get(job_id)
    if not job:
        raise HTTPException(404, "找不到這個 AI 工作（主機可能重開過），請再按一次")
    return {"id": job["id"], "kind": job["kind"], "status": job["status"], "result": job["result"],
            "error": job["error"], "elapsed": round(time.time() - job["started"])}


def _ask(provider: str, prompt: str, image: bytes | None = None, ext: str = "jpg") -> str:
    from app import ai_advise

    if provider not in ("gpt", "claude"):
        raise HTTPException(400, "請選 GPT 或 Claude")
    try:
        if image:
            return ai_advise.ask_with_image(provider, prompt, image, ext)
        return ai_advise.ask(provider, prompt)
    except (RuntimeError, ValueError) as exc:
        name = "GPT" if provider == "gpt" else "Claude"
        raise HTTPException(424, f"{name} 失敗：{exc}") from exc


def _loose(raw: str):
    from app.routers.schedule import _loads_loose

    return _loads_loose(raw)


def _fmt_day(d: date) -> str:
    return f"{d.isoformat()}（{WD[d.weekday()]}）"


def _context(session: Session, trip: Trip, with_items: bool = True) -> str:
    lines = [f"旅程：{trip.name}", f"目的地：{trip.destination or '（未填）'}"]
    if trip.start_date:
        end = trip.end_date or trip.start_date
        lines.append(f"日期：{_fmt_day(trip.start_date)} ～ {_fmt_day(end)}，共 {(end - trip.start_date).days + 1} 天")
    lines.append(f"人數：{trip.travelers}")
    if trip.currency and trip.currency != "TWD":
        rate = f"（1 {trip.currency} ≈ {trip.fx_rate} 台幣）" if trip.fx_rate else ""
        lines.append(f"當地幣別：{trip.currency}{rate}")
    stays = [s for s in _all(session, TripStay, trip.id) if s.status in ("booked", "favorite")]
    for s in stays:
        st = "已訂" if s.status == "booked" else "首選"
        lines.append(f"住宿（{st}）：{s.hotel}{f'（{s.area}）' if s.area else ''} "
                     f"{_iso(s.check_in) or ''}～{_iso(s.check_out) or ''}")
    places = sorted(_all(session, TripPlace, trip.id), key=lambda p: (p.priority, p.id))
    if places:
        lines.append("想去的地方（priority 1＝一定要去）：")
        for p in places[:80]:
            if p.status == "skip":
                continue
            bits = [k for k in [p.area, {1: "必去", 2: "想去", 3: "有空再去"}.get(p.priority, ""),
                                f"停留{p.duration_min}分" if p.duration_min else "", f"營業{p.open_hours}" if p.open_hours else "",
                                "室內" if p.indoor else "", "、".join(_loads(p.tags, []))] if k]
            lines.append(f"- {p.name}［{p.kind}］{'，'.join(bits)}")
    if with_items and trip.active_plan_id:
        items = [i for i in _all(session, TripItem, trip.id) if i.plan_id == trip.active_plan_id and not i.parent_id]
        if items:
            lines.append("目前主方案已排：")
            for i in sorted(items, key=lambda x: (str(x.day or "9999"), x.start_time or "99", x.sort)):
                lines.append(f"- {_iso(i.day) or '未排日期'} {i.start_time or ''} {i.title}［{i.kind}］{'（已預約）' if i.booked else ''}")
    if trip.note:
        lines.append(f"備註：{trip.note[:300]}")
    return "\n".join(lines)


def _clean_place(it: dict, trip: Trip) -> Optional[dict]:
    if not isinstance(it, dict):
        return None
    name = str(it.get("name") or "").strip()
    if not name:
        return None
    kind = it.get("kind") if it.get("kind") in KINDS else "spot"
    cur = str(it.get("currency") or "").upper()
    cost = _num(it.get("est_cost") if it.get("est_cost") is not None else it.get("cost"))
    try:
        pr = int(it.get("priority") or 2)
    except (TypeError, ValueError):
        pr = 2
    try:
        dur = int(it.get("duration_min") or 0) or None
    except (TypeError, ValueError):
        dur = None
    rating = _num(it.get("rating"))
    return {
        "name": name[:120], "kind": kind, "area": str(it.get("area") or "")[:40],
        "tags": [str(t)[:20] for t in (it.get("tags") or []) if str(t).strip()][:8],
        "priority": pr if pr in (1, 2, 3) else 2, "status": "want",
        "est_cost": cost if cost is not None and cost >= 0 else None,
        "cost_local": bool(cur and cur != "TWD" and trip.currency != "TWD"),
        "duration_min": dur, "open_hours": str(it.get("open_hours") or "")[:120],
        "indoor": bool(it.get("indoor")), "rating": rating if rating is not None and 0 <= rating <= 5 else None,
        "url": "", "address": str(it.get("address") or "")[:200], "note": str(it.get("note") or "")[:300],
    }


class AIIn(BaseModel):
    provider: str = "gpt"
    prompt: str = ""
    count: int = 12


@router.post("/trips/{trip_id}/ai/places")
async def ai_places(
    trip_id: int,
    provider: str = Form("gpt"),
    prompt: str = Form(""),
    count: int = Form(12),
    file: Optional[UploadFile] = File(None),
    session: Session = Depends(get_session),
):
    """AI 推薦想去的地方；有給截圖（IG、部落格、地圖）就從圖裡整理出地點。回傳建議（還沒存）。"""
    trip = _get_trip(session, trip_id)
    ctx = _context(session, trip, with_items=False)
    have = [p.name for p in _all(session, TripPlace, trip.id)]
    image = await file.read() if file else None
    ext = "png"
    if file and file.content_type:
        ct = file.content_type.lower()
        ext = "jpg" if "jpeg" in ct or "jpg" in ct else "webp" if "webp" in ct else "png"
    count = max(3, min(int(count or 12), 30))
    task = (f"請從圖片裡找出提到的所有地點（景點、餐廳、店家、活動），整理成清單。" if image else
            f"請推薦 {count} 個在「{trip.destination or trip.name}」值得去的地方（景點、美食、購物、活動都要有）。")
    if prompt.strip():
        task += f"\n使用者的需求：{prompt.strip()[:500]}"
    full = (
        "你是很懂當地的旅遊規劃助手，用繁體中文回答。\n" + ctx + "\n\n" + task + "\n"
        f"已經在清單裡的不要重複：{'、'.join(have[:80]) or '（無）'}\n"
        "規則：\n"
        "- kind 只能是 spot（景點）、food（美食）、shopping（購物）、activity（活動／體驗）、other。\n"
        "- area 寫所在區域（例：澳門半島、氹仔、路環），方便排行程時把同區的排在一起。\n"
        "- tags 從這些挑（可多個）：室內、戶外、免費、夜景、拍照、親子、排隊名店、需預約、雨天OK、在地人推薦。\n"
        "- priority：1＝來了一定要去、2＝值得去、3＝有空再去。\n"
        "- est_cost 是每人大約花費，currency 寫幣別（當地幣或 TWD），免費寫 0，不知道寫 null。\n"
        "- duration_min 建議停留分鐘；open_hours 營業時間（不確定就留空）；indoor 室內為 true。\n"
        "- rating 是 Google 地圖星等大約值（0～5），不確定寫 null。note 一句話說特色或注意事項。\n"
        "只輸出一個 JSON 物件，不要任何說明、不要 ``` 標記，格式：\n"
        '{"places":[{"name":"","kind":"spot","area":"","tags":[],"priority":2,"est_cost":null,"currency":"",'
        '"duration_min":60,"open_hours":"","indoor":false,"rating":null,"address":"","note":""}]}'
    )

    def work():
        raw = _ask(provider, full, image, ext)
        data = _loose(raw)
        items = data.get("places") if isinstance(data, dict) else data
        out = [x for x in (_clean_place(i, trip) for i in (items if isinstance(items, list) else [])) if x]
        if not out and data is None:
            raise HTTPException(424, f"AI 回覆看不懂：{str(raw)[:200]}")
        return {"places": [x for x in out if x["name"] not in have]}

    return _start_job("places", work)


@router.post("/trips/{trip_id}/ai/itinerary")
def ai_itinerary(trip_id: int, d: AIIn, session: Session = Depends(get_session)):
    """AI 依想去的地方、住宿、日期排一套完整行程，存成一個新方案（含雨天備案），可以跟原本的並排比較。"""
    trip = _get_trip(session, trip_id)
    if not trip.start_date:
        raise HTTPException(400, "先設定旅程日期，AI 才知道要排幾天")
    end = trip.end_date or trip.start_date
    days = [trip.start_date + timedelta(days=i) for i in range((end - trip.start_date).days + 1)]
    ctx = _context(session, trip)
    full = (
        "你是專業的旅遊行程規劃師，用繁體中文回答。幫使用者排一套完整、實際走得完的行程。\n" + ctx + "\n\n"
        f"要排的日期：{'、'.join(_fmt_day(x) for x in days)}\n"
        + (f"使用者的需求：{d.prompt.strip()[:600]}\n" if d.prompt.strip() else "")
        + "規則：\n"
        "- 優先排「想去的地方」清單裡的地點，必去的一定要排進去；不夠可以補當地知名的。\n"
        "- 同一區的排在同一天、照順路的順序；注意營業時間；每天要有午餐、晚餐（用美食清單或推薦當地餐廳）。\n"
        "- 第一天、最後一天考慮抵達／離開，排輕鬆一點；每項給合理的開始、結束時間，中間留交通時間。\n"
        "- 戶外的行程盡量附一個 backup（室內的雨天備案），reason 寫「雨天」；太遠或可能客滿的也可以給備案。\n"
        "- kind 只能是 spot、food、shopping、activity、transport、hotel、other。\n"
        "- cost 是每人大約花費（數字，不知道寫 null），currency 寫幣別；note 寫交通方式或提醒（短）。\n"
        "- place 填清單裡對應的名字（沒有對應就留空）。\n"
        "只輸出一個 JSON 物件，不要任何說明、不要 ``` 標記，格式：\n"
        '{"plan_name":"AI 方案","tips":"整體建議（2～3 句）","days":[{"date":"YYYY-MM-DD","items":[{"start":"10:00",'
        '"end":"11:30","title":"","kind":"spot","place":"","cost":null,"currency":"","note":"",'
        '"backup":{"title":"","kind":"spot","reason":"雨天","note":""}}]}]}'
    )
    provider = d.provider

    def work():
        from app.database import engine

        raw = _ask(provider, full)
        data = _loose(raw)
        if not isinstance(data, dict) or not isinstance(data.get("days"), list):
            raise HTTPException(424, f"AI 回覆看不懂：{str(raw)[:200]}")
        with Session(engine) as s2:
            t2 = s2.get(Trip, trip_id)
            if not t2:
                raise HTTPException(404, "旅程不見了")
            plans = _all(s2, TripPlan, t2.id)
            name = str(data.get("plan_name") or "AI 方案").strip()[:40] or "AI 方案"
            if any(p.name == name for p in plans):
                name = f"{name} {len(plans) + 1}"
            plan = TripPlan(trip_id=t2.id, name=name, note=str(data.get("tips") or "")[:300],
                            sort=max([p.sort for p in plans] + [0]) + 1)
            s2.add(plan)
            s2.flush()
            places = _all(s2, TripPlace, t2.id)

            def match(n: str) -> Optional[int]:
                n = (n or "").strip()
                if not n:
                    return None
                for p in places:
                    if p.name == n:
                        return p.id
                for p in places:
                    if n in p.name or p.name in n:
                        return p.id
                return None

            def mk(it: dict, day: Optional[date], sort: int, parent: Optional[int] = None) -> Optional[TripItem]:
                if not isinstance(it, dict) or not str(it.get("title") or "").strip():
                    return None
                cur = str(it.get("currency") or "").upper()
                cost = _num(it.get("cost"))
                pid = match(it.get("place") or it.get("title"))
                place = next((p for p in places if p.id == pid), None)
                row = TripItem(
                    trip_id=t2.id, plan_id=plan.id, day=day, start_time=_time(it.get("start")) if not parent else "",
                    end_time=_time(it.get("end")) if not parent else "", title=str(it["title"]).strip()[:120],
                    kind=it.get("kind") if it.get("kind") in KINDS else "spot", place_id=pid, parent_id=parent,
                    backup_reason=str(it.get("reason") or "")[:40] if parent else "",
                    cost=cost if cost is not None and cost >= 0 else None,
                    cost_local=bool(cur and cur != "TWD" and t2.currency != "TWD"),
                    url=place.url if place else "", address=place.address if place else "",
                    note=str(it.get("note") or "")[:500], sort=sort,
                )
                s2.add(row)
                s2.flush()
                return row

            n_items = 0
            for dd in data["days"]:
                if not isinstance(dd, dict):
                    continue
                day = _d(dd.get("date"))
                if day not in days:
                    day = None
                for k, it in enumerate(dd.get("items") or []):
                    row = mk(it, day, k)
                    if not row:
                        continue
                    n_items += 1
                    if isinstance(it.get("backup"), dict):
                        mk(it["backup"], day, k, parent=row.id)
            if not n_items:
                raise HTTPException(424, "AI 沒有排出任何行程，換個說法再試一次")
            t2.updated_at = datetime.utcnow()
            s2.add(t2)
            s2.commit()
            return {"plan_id": plan.id, "plan_name": plan.name, "tips": plan.note, "items": n_items}

    return _start_job("itinerary", work)


@router.post("/trips/{trip_id}/ai/checklist")
def ai_checklist(trip_id: int, d: AIIn, session: Session = Depends(get_session)):
    """AI 依目的地、季節、天數補行前清單（不重複的才加）。"""
    trip = _get_trip(session, trip_id)
    have = [c.title for c in _checks_of(session, trip.id)]
    full = (
        "你是細心的旅遊助手，用繁體中文。幫使用者列出這趟旅行要準備的東西和出發前要做的事，"
        "要考慮目的地的季節天氣、插座、貨幣、入境規定、當地交通卡等特別的地方。\n"
        + _context(session, trip, with_items=False) + "\n"
        + (f"使用者補充：{d.prompt.strip()[:300]}\n" if d.prompt.strip() else "")
        + f"已經有的（不要重複）：{'、'.join(have[:120]) or '（無）'}\n"
        "section 只能是：證件、金錢、電子、衣物、盥洗、藥品、出發前、其他。每項一句話、要具體。\n"
        "只輸出一個 JSON 物件，不要任何說明、不要 ``` 標記，格式：\n"
        '{"items":[{"section":"證件","title":""}]}'
    )
    provider = d.provider

    def work():
        from app.database import engine

        raw = _ask(provider, full)
        data = _loose(raw)
        items = data.get("items") if isinstance(data, dict) else data
        rows = [(str(i.get("section") or "其他"), str(i.get("title") or "")) for i in (items if isinstance(items, list) else [])
                if isinstance(i, dict) and str(i.get("title") or "").strip()]
        if not rows and data is None:
            raise HTTPException(424, f"AI 回覆看不懂：{str(raw)[:200]}")
        with Session(engine) as s2:
            t2 = s2.get(Trip, trip_id)
            if not t2:
                raise HTTPException(404, "旅程不見了")
            added = _add_checks(s2, t2, rows)
            s2.commit()
        return {"added": added}

    return _start_job("checklist", work)


@router.post("/trips/{trip_id}/ai/stay")
async def ai_stay(
    trip_id: int,
    provider: str = Form("gpt"),
    text: str = Form(""),
    file: Optional[UploadFile] = File(None),
    session: Session = Depends(get_session),
):
    """訂房網站截圖或貼上的文字 → 整理成住宿比較的一筆（還沒存，給表單預先填好）。"""
    trip = _get_trip(session, trip_id)
    image = await file.read() if file else None
    if not image and not text.strip():
        raise HTTPException(400, "請貼截圖或文字")
    ext = "png"
    if file and file.content_type:
        ct = file.content_type.lower()
        ext = "jpg" if "jpeg" in ct or "jpg" in ct else "webp" if "webp" in ct else "png"
    full = (
        "你是訂房資訊整理助手。從使用者給的訂房網站截圖或文字，整理出飯店與房型資料，用繁體中文。\n"
        f"旅程日期：{_iso(trip.start_date) or '未定'} ～ {_iso(trip.end_date) or '未定'}；當地幣別：{trip.currency}\n"
        + (f"使用者貼的文字：\n{text.strip()[:3000]}\n" if text.strip() else "請看圖片。\n")
        + "規則：price_total 是整段住宿的總價（數字），currency 寫幣別；看到的是每晚價格就乘上晚數。"
        "日期用 YYYY-MM-DD；沒有的欄位給 null 或空字串；rating 用 10 分制（5 分制的乘 2）；"
        "size 是房間大小數字（平方公尺）；capacity 是可住人數；pros／cons 各一句話。\n"
        "只輸出一個 JSON 物件，不要任何說明、不要 ``` 標記，格式：\n"
        '{"hotel":"","room":"","area":"","platform":"","check_in":null,"check_out":null,"price_total":null,'
        '"currency":"","beds":"","size":null,"capacity":null,"breakfast":false,"free_cancel":false,'
        '"cancel_deadline":null,"pay_at_hotel":false,"rating":null,"distance":"","pros":"","cons":""}'
    )

    def work():
        raw = _ask(provider, full, image, ext)
        data = _loose(raw)
        if not isinstance(data, dict) or not str(data.get("hotel") or "").strip():
            raise HTTPException(424, f"AI 看不出飯店資料：{str(raw)[:200]}")
        cur = str(data.get("currency") or "").upper()
        rating = _num(data.get("rating"))
        out = {
            "hotel": str(data.get("hotel") or "")[:120], "room": str(data.get("room") or "")[:120],
            "area": str(data.get("area") or "")[:40], "platform": str(data.get("platform") or "")[:40],
            "check_in": _iso(_d(data.get("check_in"))), "check_out": _iso(_d(data.get("check_out"))),
            "price_total": _num(data.get("price_total")),
            "price_local": bool(cur and cur != "TWD" and trip.currency != "TWD"),
            "beds": str(data.get("beds") or "")[:60], "size": _num(data.get("size")),
            "capacity": int(_num(data.get("capacity")) or 0) or None,
            "breakfast": bool(data.get("breakfast")), "free_cancel": bool(data.get("free_cancel")),
            "cancel_deadline": _iso(_d(data.get("cancel_deadline"))), "pay_at_hotel": bool(data.get("pay_at_hotel")),
            "rating": rating if rating is not None and 0 <= rating <= 10 else None,
            "distance": str(data.get("distance") or "")[:120], "pros": str(data.get("pros") or "")[:500],
            "cons": str(data.get("cons") or "")[:500],
        }
        return {"stay": out}

    return _start_job("stay", work)


class AdviceIn(BaseModel):
    provider: str = "gpt"
    topic: str = "free"  # stays / itinerary / budget / free
    question: str = ""


@router.post("/trips/{trip_id}/ai/advice")
def ai_advice(trip_id: int, d: AdviceIn, session: Session = Depends(get_session)):
    """問 AI：住宿怎麼選、行程順不順、預算夠不夠，或任何問題。回一段文字。"""
    trip = _get_trip(session, trip_id)
    extra = ""
    if d.topic == "stays":
        rows = []
        for s in _all(session, TripStay, trip.id):
            if s.status == "rejected":
                continue
            o = _stay_out(trip, s, [])
            rows.append(
                f"- {s.hotel}／{s.room}（{s.area}）總價約 {round(o['total_twd'] or 0)} 台幣、{o['nights'] or '?'} 晚、"
                f"評分 {s.rating or '?'}、{'含早' if s.breakfast else '不含早'}、"
                f"{'可免費取消至 ' + (_iso(s.cancel_deadline) or '') if s.free_cancel else '不可免費取消'}、"
                f"{s.size or '?'}㎡、床型 {s.beds or '?'}、交通 {s.distance or '?'}、優點 {s.pros or '-'}、缺點 {s.cons or '-'}"
            )
        extra = "住宿候選：\n" + ("\n".join(rows) or "（還沒有候選）") + "\n請比較並推薦首選和備案（Plan B），說明理由。"
    elif d.topic == "itinerary":
        extra = "請檢查目前主方案：時間夠不夠、順不順路、有沒有漏掉必去的、營業時間有沒有問題，給具體修改建議。"
    elif d.topic == "budget":
        txs = _trip_txs(session, trip)
        extra = (f"總預算：{_eff_budget(trip) or '未設'} 台幣；已花：{round(sum(_tx_cost(t) for t in txs))} 台幣。"
                 "請估算這趟大概要花多少（交通、住宿、餐飲、門票、購物），並給省錢建議。")
    full = (
        "你是貼心又專業的旅遊顧問，用繁體中文、條列重點回答，不要太長。\n" + _context(session, trip) + "\n\n"
        + extra + ("\n使用者的問題：" + d.question.strip()[:800] if d.question.strip() else "")
    )
    provider = d.provider

    def work():
        return {"answer": _ask(provider, full).strip()}

    return _start_job("advice", work)



# ---------- 地圖：地址 → 座標（OpenStreetMap Nominatim，免費、每秒最多 1 次） ----------

_GEO_CACHE: dict[str, Optional[tuple[float, float]]] = {}


def _nominatim(q: str, trip: Trip) -> Optional[tuple[float, float]]:
    key = f"{trip.country}|{q}"
    if key in _GEO_CACHE:
        return _GEO_CACHE[key]
    params = {"q": q, "format": "jsonv2", "limit": 1, "accept-language": "zh-TW,zh,en"}
    if trip.country:
        params["countrycodes"] = trip.country.lower()
    if trip.lat is not None and trip.lon is not None:  # 偏好目的地附近
        params["viewbox"] = f"{trip.lon - 0.6},{trip.lat + 0.6},{trip.lon + 0.6},{trip.lat - 0.6}"
    time.sleep(1.1)  # Nominatim 規定每秒最多一次
    try:
        r = httpx.get("https://nominatim.openstreetmap.org/search", params=params, timeout=15.0,
                      headers={"User-Agent": "Dispatch-travel-planner/1.0"})
        r.raise_for_status()
        rows = r.json()
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(502, f"查座標失敗（主機連不到地圖服務？）：{exc}") from exc
    hit = (float(rows[0]["lat"]), float(rows[0]["lon"])) if rows else None
    _GEO_CACHE[key] = hit
    return hit


VAGUE_ADDR = {"澳門", "澳门", "macau", "macao", "香港", "hong kong", "台灣", "台湾", "日本", "中國", "中国"}


def _near(trip: Trip, hit: Optional[tuple[float, float]]) -> Optional[tuple[float, float]]:
    """離目的地太遠（同名的別處）就不要。"""
    if not hit or trip.lat is None or trip.lon is None:
        return hit
    from math import asin, cos, radians, sin, sqrt

    dlat, dlon = radians(hit[0] - trip.lat), radians(hit[1] - trip.lon)
    a = sin(dlat / 2) ** 2 + cos(radians(trip.lat)) * cos(radians(hit[0])) * sin(dlon / 2) ** 2
    return hit if 2 * 6371 * asin(sqrt(a)) <= 300 else None


def _photon(q: str, trip: Trip) -> Optional[tuple[float, float]]:
    """Photon（也是 OpenStreetMap 資料，但模糊比對比較厲害，中文店名比較找得到）。"""
    key = f"photon|{trip.country}|{q}"
    if key in _GEO_CACHE:
        return _GEO_CACHE[key]
    params = {"q": q, "limit": 3}
    if trip.lat is not None and trip.lon is not None:
        params.update({"lat": trip.lat, "lon": trip.lon})
    try:
        r = httpx.get("https://photon.komoot.io/api/", params=params, timeout=12.0,
                      headers={"User-Agent": "Dispatch-travel-planner/1.0"})
        feats = (r.json().get("features") or []) if r.status_code == 200 else []
    except Exception:  # noqa: BLE001
        feats = []
    hit = None
    for f in feats:
        props = f.get("properties") or {}
        if trip.country and str(props.get("countrycode") or "").upper() not in ("", trip.country.upper()):
            continue
        lon, lat = (f.get("geometry") or {}).get("coordinates") or [None, None]
        if lat is not None:
            hit = _near(trip, (float(lat), float(lon)))
            if hit:
                break
    _GEO_CACHE[key] = hit
    return hit


def _locate(trip: Trip, name: str, address: str, url: str = "") -> Optional[tuple[float, float]]:
    """Google 地圖網址先讀網頁裡的座標；再用地址、「名稱 目的地」、名稱查 OpenStreetMap，最後用 Photon 模糊找。"""
    if url and _is_gmaps(url):
        try:
            info = scrape_place(url)
            if info.get("lat") is not None:
                hit = _near(trip, (info["lat"], info["lon"]))
                if hit:
                    return hit
        except HTTPException:
            pass
    addr = address.strip()
    if addr.lower() in VAGUE_ADDR or addr == name.strip() or len(addr) <= 3:
        addr = ""  # 只寫「澳門」這種地址查了也只會落在市中心
    tries = [x for x in [addr, f"{name} {trip.destination}".strip(), name.strip()] if x]
    seen = set()
    for q in tries:
        if q in seen:
            continue
        seen.add(q)
        try:
            hit = _near(trip, _nominatim(q, trip))
        except HTTPException:
            hit = None  # 這個服務連不到就換下一個方法
        if hit:
            return hit
    for q in dict.fromkeys(x for x in [f"{name} {trip.destination}".strip(), name.strip(), addr] if x):
        hit = _photon(q, trip)
        if hit:
            return hit
    return None


@router.post("/trips/{trip_id}/geocode")
def geocode_trip(trip_id: int, session: Session = Depends(get_session)):
    """把還沒有座標的地點、行程、住宿（已訂／首選／備案）查出座標。背景跑，前端輪詢。"""
    _get_trip(session, trip_id)

    def work():
        from app.database import engine

        found, failed = 0, []
        with Session(engine) as s2:
            trip = s2.get(Trip, trip_id)
            places = {p.id: p for p in _all(s2, TripPlace, trip.id)}
            todo = [("place", p, p.name, p.address, p.url) for p in places.values() if p.lat is None and p.status != "skip"]
            todo += [("stay", st, st.hotel, "", st.url) for st in _all(s2, TripStay, trip.id)
                     if st.lat is None and st.status in ("booked", "favorite", "backup")]
            for it in _all(s2, TripItem, trip.id):
                if it.lat is not None or it.kind == "transport":
                    continue
                if it.place_id and it.place_id in places:
                    continue  # 用地點的座標
                todo.append(("item", it, it.title, it.address, it.url))
            for _kind, obj, name, address, url in todo[:80]:
                hit = _locate(trip, name, address, url)
                if hit:
                    obj.lat, obj.lon = hit
                    s2.add(obj)
                    s2.commit()
                    found += 1
                else:
                    failed.append(name)
        return {"found": found, "failed": list(dict.fromkeys(failed)), "total": len(todo)}

    return _start_job("geocode", work)


class CoordsIn(BaseModel):
    kind: str  # place / item / stay
    id: int
    lat: Optional[float] = None
    lon: Optional[float] = None


@router.put("/trips/{trip_id}/coords")
def set_coords(trip_id: int, d: CoordsIn, session: Session = Depends(get_session)):
    """在地圖上拖曳、點一下修正位置（lat/lon 給 null＝清掉重查）。"""
    trip = _get_trip(session, trip_id)
    model = {"place": TripPlace, "item": TripItem, "stay": TripStay}.get(d.kind)
    if not model:
        raise HTTPException(400, "kind 不對")
    o = session.get(model, d.id)
    if not o or o.trip_id != trip.id:
        raise HTTPException(404, "找不到")
    if d.lat is not None and not (-90 <= d.lat <= 90 and -180 <= d.lon <= 180):
        raise HTTPException(400, "座標不對")
    o.lat, o.lon = d.lat, d.lon
    session.add(o)
    session.commit()
    return _detail(session, trip)



# ---------- 貼網址新增地點：讀網頁（Google 地圖、官網、部落格…）＋ AI 補內容 ----------

from html.parser import HTMLParser  # noqa: E402
from urllib.parse import unquote, unquote_plus, urljoin, urlparse  # noqa: E402


class _PageParser(HTMLParser):
    """只抓需要的：<title>、meta（og:*、description）、JSON-LD、內文前幾千字。"""

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.meta: dict[str, str] = {}
        self.title = ""
        self.ld: list[str] = []
        self.text: list[str] = []
        self._in = None
        self._skip = 0

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag == "meta":
            k = (a.get("property") or a.get("name") or a.get("itemprop") or "").lower()
            if k and a.get("content") and k not in self.meta:
                self.meta[k] = a["content"]
        elif tag == "title":
            self._in = "title"
        elif tag == "script" and (a.get("type") or "").lower() == "application/ld+json":
            self._in = "ld"
            self.ld.append("")
        elif tag in ("script", "style", "noscript", "svg"):
            self._skip += 1

    def handle_endtag(self, tag):
        if tag in ("title", "script"):
            if self._in in ("title", "ld"):
                self._in = None
            elif tag == "script" and self._skip:
                self._skip -= 1
        elif tag in ("style", "noscript", "svg") and self._skip:
            self._skip -= 1

    def handle_data(self, data):
        if self._in == "title":
            self.title += data
        elif self._in == "ld":
            self.ld[-1] += data
        elif not self._skip and sum(len(t) for t in self.text) < 6000:
            t = data.strip()
            if t:
                self.text.append(t)


PLACE_TYPES = ("Restaurant", "FoodEstablishment", "CafeOrCoffeeShop", "Bakery", "BarOrPub", "TouristAttraction",
               "LocalBusiness", "Place", "Museum", "Store", "ShoppingCenter", "LandmarksOrHistoricalBuildings",
               "Park", "AmusementPark", "Hotel", "LodgingBusiness", "Zoo", "Aquarium", "Event")


def _ld_place(blobs: list[str]) -> dict:
    def walk(o):
        if isinstance(o, list):
            for x in o:
                yield from walk(x)
        elif isinstance(o, dict):
            yield o
            for k in ("@graph", "mainEntity", "itemListElement"):
                if k in o:
                    yield from walk(o[k])

    for raw in blobs:
        try:
            data = json.loads(raw.strip())
        except ValueError:
            continue
        for o in walk(data):
            t = o.get("@type")
            ts = t if isinstance(t, list) else [t]
            if not any(str(x) in PLACE_TYPES for x in ts):
                continue
            addr = o.get("address")
            if isinstance(addr, dict):
                addr = " ".join(str(addr.get(k) or "") for k in ("addressCountry", "addressRegion", "addressLocality", "streetAddress")).strip()
            geo = o.get("geo") if isinstance(o.get("geo"), dict) else {}
            rating = o.get("aggregateRating") if isinstance(o.get("aggregateRating"), dict) else {}
            hours = o.get("openingHours")
            if isinstance(hours, list):
                hours = "、".join(str(h) for h in hours[:4])
            return {
                "type": str(ts[0]), "name": str(o.get("name") or ""), "address": str(addr or ""),
                "lat": _num(geo.get("latitude")), "lon": _num(geo.get("longitude")),
                "rating": _num(rating.get("ratingValue")), "hours": str(hours or ""),
                "price": str(o.get("priceRange") or ""), "phone": str(o.get("telephone") or ""),
                "description": str(o.get("description") or "")[:400],
                "image": _ld_image(o.get("image")),
            }
    return {}


def _ld_image(v) -> str:
    if isinstance(v, list):
        v = v[0] if v else ""
    if isinstance(v, dict):
        v = v.get("url") or v.get("contentUrl") or ""
    return str(v or "")


def _gmaps(url: str) -> dict:
    """Google 地圖網址本身就有地點名稱和座標：/maps/place/大三巴牌坊/@22.19,113.54,17z/…!3d…!4d…"""
    out = {}
    m = re.search(r"/maps/place/([^/@?]+)", url)
    if m:
        out["name"] = unquote_plus(unquote(m.group(1))).strip()
    m = re.search(r"!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)", url) or re.search(r"@(-?\d+\.\d+),(-?\d+\.\d+)", url)
    if m:
        out["lat"], out["lon"] = float(m.group(1)), float(m.group(2))
    m = re.search(r"[?&]q=([^&]+)", url)
    if m and "name" not in out:
        q = unquote_plus(m.group(1)).strip()
        mm = re.fullmatch(r"(-?\d+\.\d+),\s*(-?\d+\.\d+)", q)
        if mm:
            out["lat"], out["lon"] = float(mm.group(1)), float(mm.group(2))
        else:
            out["name"] = q
    return out


def _clean_title(t: str) -> str:
    t = htmllib.unescape(t or "").strip()
    t = re.sub(r"\s*[-|｜–—]\s*(Google\s*(地圖|Maps)|Instagram|Facebook|YouTube|痞客邦|PIXNET|Tripadvisor|食記|部落格).*$", "", t, flags=re.I)
    return re.split(r"\s+[|｜]\s+|\s+-\s+|・|·", t)[0].strip()[:120]


def _is_gmaps(url: str) -> bool:
    h = (urlparse(url).hostname or "").lower()
    return ("google." in h and "/maps" in url) or h in ("maps.app.goo.gl", "goo.gl") or h.startswith("maps.google.")


GENERIC_DESC = re.compile(
    r"find local businesses|view maps and get driving directions|在 ?google ?地圖|google ?maps|"
    r"instagram photos and videos|log in|登入|sign up|facebook 上的|join facebook", re.I)


def _generic_desc(desc: str) -> bool:
    return bool(desc) and bool(GENERIC_DESC.search(desc))


WD_ZH = {"Mo": "一", "Tu": "二", "We": "三", "Th": "四", "Fr": "五", "Sa": "六", "Su": "日", "PH": "國定假日"}


def _coords_from_gmaps_html(body: str) -> Optional[tuple[float, float]]:
    """Google 地圖頁面沒地址也有座標：預覽圖（staticmap 的 center／markers）或頁面初始畫面的中心點。"""
    b = htmllib.unescape(body)
    for pat in (r"staticmap\?[^\"'\s]*?(?:center|markers)=(-?\d{1,2}\.\d+)(?:%2C|,)(-?\d{1,3}\.\d+)",
                r"[?&]ll=(-?\d{1,2}\.\d+),(-?\d{1,3}\.\d+)"):
        m = re.search(pat, b)
        if m:
            return float(m.group(1)), float(m.group(2))
    m = re.search(r"APP_INITIALIZATION_STATE=\[\[\[(-?[\d.]+),(-?[\d.]+),(-?[\d.]+)\]", b)
    if m:
        lon, lat = float(m.group(2)), float(m.group(3))
        if abs(lat) > 0.01 or abs(lon) > 0.01:
            return lat, lon
    return None


def _osm_hours(v: str) -> str:
    """OSM 的營業時間（Mo-Fr 10:00-22:00; Sa,Su 09:00-23:00）→ 週一–五 10:00-22:00；週六,日 …"""
    if not v:
        return ""
    if v.strip() == "24/7":
        return "24 小時"
    out = re.sub(r"\b(Mo|Tu|We|Th|Fr|Sa|Su|PH)\b", lambda m: WD_ZH[m.group(1)], v)
    out = re.sub(r"(^|;\s*)([一二三四五六日])", r"\1週\2", out).replace(" off", " 公休").replace("-", "–")
    return out[:120]


def _osm_enrich(info: dict, trip: Trip) -> None:
    """有座標就用 OpenStreetMap 反查：區域、中文地址；附近同名的店有登記營業時間就帶過來。"""
    lat, lon = info.get("lat"), info.get("lon")
    if lat is None or lon is None:
        return
    hdr = {"User-Agent": "Dispatch-travel-planner/1.0"}
    try:
        time.sleep(1.1)
        r = httpx.get("https://nominatim.openstreetmap.org/reverse", timeout=12.0, headers=hdr, params={
            "lat": lat, "lon": lon, "format": "jsonv2", "zoom": 18, "addressdetails": 1, "accept-language": "zh-TW,zh,en"})
        rev = r.json() if r.status_code == 200 else {}
    except Exception:  # noqa: BLE001
        rev = {}
    addr = rev.get("address") or {}
    for k in ("suburb", "city_district", "district", "quarter", "neighbourhood", "borough", "town", "city", "county"):
        if addr.get(k):
            info.setdefault("area", addr[k])
            break
    if rev.get("display_name") and not info.get("address"):
        parts = [x.strip() for x in rev["display_name"].split(",") if x.strip()]
        info["address"] = "".join(reversed(parts[:-1])) if len(parts) > 2 else rev["display_name"]  # 中文習慣：大到小
    name = (info.get("name") or "").strip()
    if not name or info.get("hours"):
        return
    try:
        time.sleep(1.1)
        r = httpx.get("https://nominatim.openstreetmap.org/search", timeout=12.0, headers=hdr, params={
            "q": name, "format": "jsonv2", "limit": 3, "extratags": 1, "accept-language": "zh-TW,zh,en",
            "viewbox": f"{lon - 0.004},{lat + 0.004},{lon + 0.004},{lat - 0.004}", "bounded": 1})
        hits = r.json() if r.status_code == 200 else []
    except Exception:  # noqa: BLE001
        hits = []
    for h in hits:
        ex = h.get("extratags") or {}
        if ex.get("opening_hours"):
            info["hours"] = _osm_hours(ex["opening_hours"])
            break


def scrape_place(url: str) -> dict:
    """讀網頁抓地點資料（失敗不丟例外，盡量回傳讀得到的）。"""
    info: dict = {"url": url, "final_url": url}
    if not re.match(r"^https?://", url):
        raise HTTPException(400, "請貼 http(s) 開頭的網址")
    host = (urlparse(url).hostname or "").lower()
    if host in ("localhost", "127.0.0.1") or host.endswith(".local") or re.match(r"^(10|192\.168|172\.(1[6-9]|2\d|3[01]))\.", host):
        raise HTTPException(400, "不能讀內部網址")
    try:
        r = httpx.get(url, follow_redirects=True, timeout=12.0, headers={
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36",
            "Accept-Language": "zh-TW,zh;q=0.9,en;q=0.8",
        })
        info["final_url"] = str(r.url)
        if _is_gmaps(info["final_url"]) and "hl=" not in info["final_url"]:
            try:
                sep = "&" if "?" in info["final_url"] else "?"
                r2 = httpx.get(info["final_url"] + f"{sep}hl=zh-TW", follow_redirects=True, timeout=12.0,
                               headers={"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36",
                                        "Accept-Language": "zh-TW,zh;q=0.9"})
                if r2.status_code == 200:
                    r = r2
            except Exception:  # noqa: BLE001
                pass
        body = r.text[:800_000] if "html" in (r.headers.get("content-type") or "") else ""
    except Exception as exc:  # noqa: BLE001  連不到也還有網址本身可以用
        info["error"] = str(exc)[:200]
        body = ""
    info.update({k: v for k, v in _gmaps(info["final_url"]).items() if v is not None})
    if body and info.get("lat") is None and _is_gmaps(info["final_url"]):
        hit = _coords_from_gmaps_html(body)
        if hit:
            info["lat"], info["lon"] = hit
    if body:
        p = _PageParser()
        try:
            p.feed(body)
        except Exception:  # noqa: BLE001
            pass
        ld = _ld_place(p.ld)
        meta = p.meta
        raw_title = htmllib.unescape(meta.get("og:title") or p.title or "")
        info["title"] = _clean_title(raw_title)
        desc = htmllib.unescape(meta.get("og:description") or meta.get("description") or "")
        if _is_gmaps(info["final_url"]):
            # Google 地圖的標題常是「店名 · 地址」；說明常是一句通用英文，要丟掉
            parts = [x.strip() for x in re.split(r"\s+·\s+", raw_title) if x.strip()]
            if parts and not re.search(r"google", parts[0], re.I):
                info.setdefault("name", parts[0])
                if len(parts) > 1 and not re.search(r"google", parts[-1], re.I):
                    addr = " ".join(parts[1:])[:200]
                    if addr.strip().lower() not in VAGUE_ADDR:  # 只寫「澳門」不算地址，等等用座標反查
                        info["address"] = addr
            m = re.search(r"([1-5](?:\.\d)?)\s*(?:★|stars?|顆星)", desc)
            if m:
                info["rating"] = float(m.group(1))
            elif "★" in desc:
                info["rating"] = float(desc.count("★"))  # ★★★★☆ → 4
        if _generic_desc(desc):
            desc = ""
        info["description"] = desc[:500]
        img = meta.get("og:image") or meta.get("og:image:url") or meta.get("twitter:image") or meta.get("twitter:image:src") or ld.get("image") or ""
        if img:
            info["image"] = urljoin(info["final_url"], htmllib.unescape(img))
        info["site"] = meta.get("og:site_name", "")
        info["text"] = " ".join(p.text)[:3000]
        for k in ("address", "hours", "price", "phone", "rating", "type"):
            if ld.get(k):
                info[k] = ld[k]
        if ld.get("name") and not info.get("name"):
            info["name"] = ld["name"]
        if ld.get("lat") is not None and info.get("lat") is None:
            info["lat"], info["lon"] = ld["lat"], ld["lon"]
        if ld.get("description") and not info["description"]:
            info["description"] = ld["description"]
    if not info.get("name"):
        info["name"] = info.get("title") or ""
    return info


def scrape_and_enrich(url: str, trip: Trip) -> dict:
    info = scrape_place(url)
    if not info.get("area") or not info.get("address") or not info.get("hours"):
        _osm_enrich(info, trip)
    return info


def _guess_kind(text: str) -> str:
    t = text.lower()
    if re.search(r"餐|麵|飯|食|咖啡|甜點|小吃|茶|酒吧|燒|鍋|restaurant|cafe|food|bakery|bar\b|noodle|dim sum", t):
        return "food"
    if re.search(r"商場|購物|百貨|市集|outlet|mall|shop|store|market", t):
        return "shopping"
    if re.search(r"體驗|門票|樂園|表演|秀|活動|tour|ticket|show|experience|park", t):
        return "activity"
    return "spot"


class FromUrlIn(BaseModel):
    url: str
    provider: str = "gpt"
    use_ai: bool = True


@router.post("/trips/{trip_id}/places/from-url")
def place_from_url(trip_id: int, d: FromUrlIn, session: Session = Depends(get_session)):
    """貼網址 → 讀網頁 →（可選）AI 補分類、區域、標籤、花費、停留時間 → 回傳建議（還沒存）。背景跑。"""
    trip = _get_trip(session, trip_id)
    url = d.url.strip()
    if not url:
        raise HTTPException(400, "請貼網址")

    def work():
        info = scrape_and_enrich(url, trip)
        name = (info.get("name") or "").strip()
        rating = info.get("rating")
        base = {
            "name": name[:120], "kind": _guess_kind(" ".join(str(info.get(k) or "") for k in ("type", "title", "description", "name"))),
            "area": str(info.get("area") or "")[:40], "tags": [], "priority": 2, "status": "want", "est_cost": None, "cost_local": False,
            "duration_min": None, "open_hours": str(info.get("hours") or "")[:120], "indoor": False,
            "rating": rating if rating is not None and 0 <= rating <= 5 else None,
            "url": url, "address": str(info.get("address") or "")[:200],
            "note": str(info.get("description") or "")[:200], "lat": info.get("lat"), "lon": info.get("lon"),
            "image_url": str(info.get("image") or "")[:1000],
        }
        if d.use_ai and d.provider in ("gpt", "claude") and (name or info.get("text") or info.get("description")):
            facts = {k: info.get(k) for k in ("name", "title", "site", "description", "address", "area", "hours", "price", "phone", "rating") if info.get(k)}
            prompt = (
                "你是旅遊規劃助手，用繁體中文。使用者貼了一個地點的網址，下面是從網頁讀到的資料，"
                f"請整理成「想去的地方」的一筆。旅程目的地：{trip.destination or '（未填）'}；當地幣別：{trip.currency}。\n"
                f"網址：{info.get('final_url')}\n網頁資料：{json.dumps(facts, ensure_ascii=False)}\n"
                f"網頁內文（節錄）：{(info.get('text') or '')[:2000]}\n"
                "規則：name 用地點本身的名稱（不要整句文章標題）；kind 只能是 spot、food、shopping、activity、other；"
                "area 寫所在區域；tags 從這些挑：室內、戶外、免費、夜景、拍照、親子、排隊名店、需預約、雨天OK、在地人推薦；"
                "est_cost 每人大約花費（數字，不知道 null），currency 幣別；duration_min 建議停留分鐘；open_hours 營業時間；"
                "indoor 室內 true；address 地址（網頁有才寫）。"
                "open_hours：網頁有就用；沒有但你確定知道這間（知名店家、景點）的營業時間也可以填，不確定就留空。"
                "note：用繁體中文寫一句重點（招牌菜、特色、要不要排隊／訂位），網頁是英文或其他語言要翻成繁體中文。"
                "所有文字都用繁體中文。不知道的欄位給 null 或空字串，不要亂編。\n"
                "只輸出一個 JSON 物件，不要任何說明、不要 ``` 標記，格式：\n"
                '{"name":"","kind":"food","area":"","tags":[],"est_cost":null,"currency":"","duration_min":null,'
                '"open_hours":"","indoor":false,"address":"","note":""}'
            )
            try:
                data = _loose(_ask(d.provider, prompt))
                ai = _clean_place(data, trip) if isinstance(data, dict) else None
            except HTTPException:
                ai = None  # AI 失敗就用讀到的資料
            if ai:
                for k in ("kind", "tags", "est_cost", "cost_local", "duration_min", "indoor", "note"):
                    if ai.get(k) not in (None, "", []):
                        base[k] = ai[k]
                for k in ("name", "area", "open_hours", "address"):
                    if not base.get(k) and ai.get(k):
                        base[k] = ai[k]
                if ai.get("name") and len(base["name"]) > 30:  # 讀到的是一長串文章標題 → 用 AI 整理的名稱
                    base["name"] = ai["name"]
        if base["name"] and base.get("lat") is None:
            hit = _locate(trip, base["name"], base.get("address") or "")
            if hit:
                base["lat"], base["lon"] = hit
        if not base["name"]:
            raise HTTPException(424, "這個網址讀不到地點名稱，請手動新增" + (f"（{info['error']}）" if info.get("error") else ""))
        return {"place": base, "read": {k: info.get(k) for k in ("final_url", "title", "error") if info.get(k)}}

    return _start_job("from-url", work)



# ---------- 地點照片：下載網頁代表圖、維基百科找圖 ----------

def _safe_url(url: str) -> bool:
    if not re.match(r"^https?://", url or ""):
        return False
    host = (urlparse(url).hostname or "").lower()
    return not (host in ("localhost", "127.0.0.1") or host.endswith(".local")
                or re.match(r"^(10|127|192\.168|172\.(1[6-9]|2\d|3[01]))\.", host))


def attach_remote_photo(session: Session, trip_id: int, place_id: int, url: str) -> bool:
    """下載一張圖片存成地點照片（失敗就算了，不影響存檔）。"""
    if not _safe_url(url):
        return False
    try:
        r = httpx.get(url, follow_redirects=True, timeout=15.0, headers={
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36",
            "Referer": "https://www.google.com/"})
        mime = (r.headers.get("content-type") or "").split(";")[0].strip().lower()
        data = r.content
        if r.status_code != 200 or not mime.startswith("image/") or not (1500 < len(data) <= 8 * 1024 * 1024):
            return False
    except Exception:  # noqa: BLE001
        return False
    ext = {"image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp", "image/gif": ".gif"}.get(mime, ".jpg")
    FILE_DIR.mkdir(parents=True, exist_ok=True)
    name = f"{uuid.uuid4().hex}{ext}"
    (FILE_DIR / name).write_bytes(data)
    session.add(TripFile(trip_id=trip_id, owner="place", owner_id=place_id, path=name, name=f"photo{ext}", mime=mime, size=len(data)))
    session.commit()
    return True


def _wiki_image(name: str, trip: Trip) -> str:
    """維基百科找這個地點的代表圖（知名景點多半有）。先中文、再英文。"""
    for lang, q in (("zh", f"{name} {trip.destination}".strip()), ("zh", name), ("en", name)):
        try:
            r = httpx.get(f"https://{lang}.wikipedia.org/w/api.php", timeout=10.0, headers={"User-Agent": "Dispatch-travel-planner/1.0"}, params={
                "action": "query", "generator": "search", "gsrsearch": q, "gsrlimit": 1, "prop": "pageimages",
                "piprop": "thumbnail", "pithumbsize": 900, "format": "json"})
            pages = (r.json().get("query") or {}).get("pages") or {}
        except Exception:  # noqa: BLE001
            continue
        for pg in pages.values():
            title = pg.get("title", "")
            thumb = (pg.get("thumbnail") or {}).get("source")
            # 搜尋結果要跟名字有關才用，避免抓到不相干的圖
            if thumb and (name[:2] in title or title[:2] in name or lang == "en"):
                return thumb
    return ""


@router.post("/trips/{trip_id}/places/auto-photos")
def auto_photos(trip_id: int, session: Session = Depends(get_session)):
    """幫還沒有照片的地點找一張：有網址就抓網頁代表圖，沒有就找維基百科。背景跑。"""
    _get_trip(session, trip_id)

    def work():
        from app.database import engine

        found, miss = 0, []
        with Session(engine) as s2:
            trip = s2.get(Trip, trip_id)
            have = {f.owner_id for f in _all(s2, TripFile, trip.id) if f.owner == "place"}
            for p in _all(s2, TripPlace, trip.id):
                if p.id in have or p.status == "skip":
                    continue
                img = ""
                if p.url:
                    try:
                        img = scrape_place(p.url).get("image", "")
                    except HTTPException:
                        img = ""
                if not img:
                    img = _wiki_image(p.name, trip)
                if img and attach_remote_photo(s2, trip.id, p.id, img):
                    found += 1
                else:
                    miss.append(p.name)
        return {"found": found, "missing": miss}

    return _start_job("photos", work)
