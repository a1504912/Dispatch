import json

from fastapi import APIRouter, Depends, HTTPException
from sqlmodel import Session, select

from app.database import get_session
from app.models import LedgerMember, Settlement, SplitBill, Transaction
from app.schemas import SplitBillCreate

router = APIRouter(prefix="/api/splitbills", tags=["splitbills"])


@router.get("", response_model=list[SplitBill])
def list_bills(session: Session = Depends(get_session)):
    return session.exec(
        select(SplitBill).order_by(SplitBill.date.desc(), SplitBill.id.desc())
    ).all()


@router.get("/balances")
def balances(session: Session = Depends(get_session)):
    """算出我和每個成員之間的淨額。正數＝對方欠我，負數＝我欠對方。"""
    bills = session.exec(select(SplitBill).where(SplitBill.settled == False)).all()  # noqa: E712
    net: dict[str, float] = {}
    for bill in bills:
        try:
            shares = json.loads(bill.shares or "[]")
        except (ValueError, TypeError):
            shares = []
        smap = {str(s.get("who")): float(s.get("value", 0)) for s in shares}
        if bill.payer == "self":
            for who, val in smap.items():
                if who != "self":
                    net[who] = round(net.get(who, 0) + val, 2)
        else:
            self_share = smap.get("self", 0)
            if self_share:
                net[bill.payer] = round(net.get(bill.payer, 0) - self_share, 2)
    return {"balances": net}


def _norm_ids(raw) -> str | None:
    from app.routers.settlements import _parse_ids

    ids = _parse_ids(raw)
    return json.dumps(ids) if ids else None


def self_share(bill: SplitBill) -> float:
    try:
        shares = json.loads(bill.shares or "[]")
    except (ValueError, TypeError):
        return 0.0
    return round(sum(float(x.get("value") or 0) for x in shares if isinstance(x, dict) and str(x.get("who")) == "self"), 2)


def record_owed_tx(session: Session, bill: SplitBill) -> Transaction | None:
    """朋友先付、我有份：我那一份當天就記一筆支出（不扣任何帳戶，因為錢還沒出去），
    這樣本月支出、預算、分析、旅遊花費都看得到；之後還錢只是從帳戶轉出，不會再算一次支出。"""
    if bill.payer == "self":
        return None
    mine = self_share(bill)
    if mine <= 0.004:
        return None
    m = session.get(LedgerMember, int(bill.payer)) if str(bill.payer).isdigit() else None
    who = m.name if m else "朋友"
    tx = Transaction(kind="expense", amount=mine, category=bill.category or "分帳", date=bill.date,
                     note=f"{bill.title}（{who} 先付）", account="", account_id=None, split_bill_id=bill.id)
    # 落在某趟旅程期間的，直接算進那趟（旅遊頁預算、行程花費看得到）
    from app.models import Trip

    for trip in session.exec(select(Trip).where(Trip.event_id != None, Trip.status != "cancelled")).all():  # noqa: E711
        if trip.start_date and trip.start_date <= bill.date <= (trip.end_date or trip.start_date):
            tx.event_id = trip.event_id
            break
    session.add(tx)
    return tx


@router.get("/summary")
def summary(session: Session = Depends(get_session)):
    """扣掉還款後，每個人跟我之間還差多少（正＝對方欠我，負＝我欠對方）。記帳首頁的「待還」用。"""
    net: dict[str, float] = {}
    for bill in session.exec(select(SplitBill).where(SplitBill.settled == False)).all():  # noqa: E712
        try:
            shares = json.loads(bill.shares or "[]")
        except (ValueError, TypeError):
            shares = []
        smap = {str(x.get("who")): float(x.get("value") or 0) for x in shares if isinstance(x, dict)}
        if bill.payer == "self":
            for who, v in smap.items():
                if who != "self":
                    net[who] = net.get(who, 0) + v
        elif smap.get("self"):
            net[str(bill.payer)] = net.get(str(bill.payer), 0) - smap["self"]
    for st in session.exec(select(Settlement)).all():
        k = str(st.member_id)
        net[k] = net.get(k, 0) + (-st.amount if st.direction == "in" else st.amount)
    names = {str(m.id): m for m in session.exec(select(LedgerMember)).all()}
    people = []
    for k, v in net.items():
        v = round(v)
        if v:
            m = names.get(k)
            people.append({"id": k, "name": m.name if m else "?", "emoji": (m.emoji if m else "") or "🙂", "net": v})
    people.sort(key=lambda x: x["net"])
    return {
        "i_owe": -sum(p["net"] for p in people if p["net"] < 0),
        "owed_to_me": sum(p["net"] for p in people if p["net"] > 0),
        "people": people,
    }


@router.post("", response_model=SplitBill, status_code=201)
def create_bill(payload: SplitBillCreate, session: Session = Depends(get_session)):
    payload.offset_ids = _norm_ids(payload.offset_ids)
    bill = SplitBill.model_validate(payload)
    session.add(bill)
    session.commit()
    session.refresh(bill)
    if record_owed_tx(session, bill):
        session.commit()
    return bill


@router.put("/{bill_id}", response_model=SplitBill)
def update_bill(bill_id: int, payload: SplitBillCreate, session: Session = Depends(get_session)):
    """編輯分帳（金額、誰付、誰分攤…）。朋友先付時自動記的「我那一份」跟著改；我先付時綁的記帳不動。"""
    bill = session.get(SplitBill, bill_id)
    if not bill:
        raise HTTPException(status_code=404, detail="Bill not found")
    if not (payload.title or "").strip() or payload.total <= 0:
        raise HTTPException(status_code=400, detail="項目和金額要填")
    old_payer = bill.payer
    payload.offset_ids = _norm_ids(payload.offset_ids)
    for k, v in payload.model_dump().items():
        setattr(bill, k, v)
    session.add(bill)
    owed = [t for t in session.exec(select(Transaction).where(Transaction.split_bill_id == bill_id)).all()
            if old_payer != "self" and t.account_id is None and t.kind == "expense"]
    mine = self_share(bill)
    if bill.payer != "self" and mine > 0.004:
        if owed:
            t = owed[0]
            m = session.get(LedgerMember, int(bill.payer)) if str(bill.payer).isdigit() else None
            t.amount, t.date = mine, bill.date
            t.category = bill.category or t.category or "分帳"
            t.note = f"{bill.title}（{m.name if m else '朋友'} 先付）"
            session.add(t)
            for extra in owed[1:]:
                session.delete(extra)
        else:
            record_owed_tx(session, bill)
    else:
        for t in owed:
            session.delete(t)
    session.commit()
    session.refresh(bill)
    return bill


@router.delete("/{bill_id}", status_code=204)
def delete_bill(bill_id: int, session: Session = Depends(get_session)):
    bill = session.get(SplitBill, bill_id)
    if not bill:
        raise HTTPException(status_code=404, detail="Bill not found")
    # 記帳上綁著這張分帳的：朋友先付時自動記的「我那一份」一起刪；
    # 我先付的那筆記帳保留，只解除綁定（金額變回全部自己出）
    for t in session.exec(select(Transaction).where(Transaction.split_bill_id == bill_id)).all():
        if bill.payer != "self" and t.account_id is None:
            session.delete(t)
        else:
            t.split_bill_id = None
            session.add(t)
    session.delete(bill)
    session.commit()


def backfill_owed_txs() -> int:
    """一次性：以前建的「朋友先付」分帳補記我那一份的支出。
    已經用「記為支出」還過錢的朋友不補（那時的還款已經算過支出，補了會重複）。"""
    from app.database import engine
    from app.models import Setting

    with Session(engine) as session:
        if session.get(Setting, "owed_tx_backfill"):
            return 0
        paid_as_expense = {
            str(st.member_id)
            for st in session.exec(select(Settlement).where(Settlement.direction == "out", Settlement.method == "expense")).all()
        }
        bound = {t.split_bill_id for t in session.exec(select(Transaction).where(Transaction.split_bill_id != None)).all()}  # noqa: E711
        n = 0
        for b in session.exec(select(SplitBill).where(SplitBill.payer != "self", SplitBill.settled == False)).all():  # noqa: E712
            if b.id in bound or str(b.payer) in paid_as_expense:
                continue
            if record_owed_tx(session, b):
                n += 1
        session.add(Setting(key="owed_tx_backfill", value="1"))
        session.commit()
        return n
