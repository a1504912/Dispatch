"""暫存記帳：先快速記金額＋付款方式，之後再補分類、分帳，確認後才存成正式記帳。"""

from datetime import date as Date
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlmodel import Session, select

from app.database import get_session
from app.models import TxDraft
from app.routers.possessions import today_local

router = APIRouter(prefix="/api/tx-drafts", tags=["tx-drafts"])


class DraftIn(BaseModel):
    kind: str = "expense"
    amount: float
    account_id: Optional[int] = None
    date: Optional[Date] = None
    note: str = ""
    category: str = ""
    subcategory: str = ""
    event_id: Optional[int] = None
    fx_amount: Optional[float] = None
    fx_currency: str = ""


def _apply(d: TxDraft, p: DraftIn) -> None:
    if not p.amount:
        raise HTTPException(400, "請輸入金額")
    d.kind = p.kind if p.kind in ("expense", "income") else "expense"
    d.amount = p.amount
    d.account_id = p.account_id
    d.date = p.date or today_local()
    d.note = (p.note or "").strip()[:200]
    d.category = (p.category or "").strip()[:40]
    d.subcategory = (p.subcategory or "").strip()[:40]
    d.event_id = p.event_id
    d.fx_amount = p.fx_amount
    d.fx_currency = (p.fx_currency or "").upper()[:5]


@router.get("", response_model=list[TxDraft])
def list_drafts(session: Session = Depends(get_session)):
    return session.exec(select(TxDraft).order_by(TxDraft.date.desc(), TxDraft.id.desc())).all()


@router.post("", response_model=TxDraft, status_code=201)
def create_draft(p: DraftIn, session: Session = Depends(get_session)):
    d = TxDraft()
    _apply(d, p)
    session.add(d)
    session.commit()
    session.refresh(d)
    return d


@router.put("/{draft_id}", response_model=TxDraft)
def update_draft(draft_id: int, p: DraftIn, session: Session = Depends(get_session)):
    d = session.get(TxDraft, draft_id)
    if not d:
        raise HTTPException(404, "找不到這筆暫存")
    _apply(d, p)
    session.add(d)
    session.commit()
    session.refresh(d)
    return d


@router.delete("/{draft_id}", status_code=204)
def delete_draft(draft_id: int, session: Session = Depends(get_session)):
    d = session.get(TxDraft, draft_id)
    if d:
        session.delete(d)
        session.commit()
