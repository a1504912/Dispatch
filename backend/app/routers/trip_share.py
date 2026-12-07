"""旅程分享連結。

拿到連結的人（不用登入）只能碰這一趟旅程：行程、景點、住宿、文件可以看／改（看權限），
看不到記帳、預算、行事曆、記事本；清單是各自一份（他看不到我的，我也不會被他的混進來）。

路徑跟 /api/travel 一模一樣，只是前面換成 /api/share/{token}，前端換個前綴就能沿用同一套畫面。
每個動作都先確認要改的東西屬於這趟旅程，避免拿 id 去動別趟。
"""

import json
import re
import secrets
from datetime import datetime
from typing import Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from pydantic import BaseModel
from sqlmodel import Session, select

from app.database import get_session
from app.models import Trip, TripCheck, TripFile, TripItem, TripPlace, TripPlan, TripShare, TripStay
from app.routers import travel as T

router = APIRouter(prefix="/api/share", tags=["share"])
owner_router = APIRouter(prefix="/api/travel", tags=["travel"])

# 分享連結開的背景工作（貼網址抓景點、找座標、補照片）：只能查自己開的
_SHARE_JOBS: dict[str, set[str]] = {}


# ---------- 我這邊：產生／列出／收回連結 ----------


class ShareIn(BaseModel):
    name: str = ""
    can_edit: bool = True


def _share_out(sh: TripShare) -> dict:
    return {"id": sh.id, "token": sh.token, "name": sh.name, "can_edit": sh.can_edit,
            "last_seen": sh.last_seen.isoformat() + "Z" if sh.last_seen else None,
            "created_at": sh.created_at.isoformat() + "Z"}


@owner_router.get("/trips/{trip_id}/shares")
def list_shares(trip_id: int, session: Session = Depends(get_session)):
    T._get_trip(session, trip_id)
    rows = session.exec(select(TripShare).where(TripShare.trip_id == trip_id).order_by(TripShare.id)).all()
    return [_share_out(s) for s in rows]


@owner_router.post("/trips/{trip_id}/shares", status_code=201)
def create_share(trip_id: int, d: ShareIn, session: Session = Depends(get_session)):
    T._get_trip(session, trip_id)
    sh = TripShare(trip_id=trip_id, token=secrets.token_urlsafe(18), name=d.name.strip()[:40], can_edit=d.can_edit)
    session.add(sh)
    session.commit()
    session.refresh(sh)
    return _share_out(sh)


@owner_router.put("/shares/{share_id}")
def update_share(share_id: int, d: ShareIn, session: Session = Depends(get_session)):
    sh = session.get(TripShare, share_id)
    if not sh:
        raise HTTPException(404, "找不到這個連結")
    sh.name, sh.can_edit = d.name.strip()[:40], d.can_edit
    session.add(sh)
    session.commit()
    session.refresh(sh)
    return _share_out(sh)


@owner_router.delete("/shares/{share_id}")
def delete_share(share_id: int, session: Session = Depends(get_session)):
    """收回連結：之後再開那個網址就打不開。對方建的清單一起清掉。"""
    sh = session.get(TripShare, share_id)
    if not sh:
        raise HTTPException(404, "找不到這個連結")
    for c in session.exec(select(TripCheck).where(TripCheck.share_id == sh.id)).all():
        session.delete(c)
    session.delete(sh)
    session.commit()
    return {"ok": True}


# ---------- 對方：用連結進來 ----------


def _share(session: Session, token: str) -> TripShare:
    sh = session.exec(select(TripShare).where(TripShare.token == token)).first() if token else None
    if not sh or not session.get(Trip, sh.trip_id):
        raise HTTPException(404, "這個分享連結已失效，請跟對方要新的連結")
    now = datetime.utcnow()
    if not sh.last_seen or (now - sh.last_seen).total_seconds() > 300:
        sh.last_seen = now
        session.add(sh)
        session.commit()
    return sh


def _editable(session: Session, token: str) -> TripShare:
    sh = _share(session, token)
    if not sh.can_edit:
        raise HTTPException(403, "這個連結只能看，不能修改")
    return sh


def _mine(session: Session, sh: TripShare, model, obj_id: int, label: str):
    o = session.get(model, obj_id)
    if not o or o.trip_id != sh.trip_id:
        raise HTTPException(404, f"找不到這個{label}")
    return o


def _view(session: Session, sh: TripShare) -> dict:
    """給對方看的版本：拿掉記帳、預算、行事曆／記事本，清單換成他自己那份，檔案網址改走分享連結。"""
    trip = session.get(Trip, sh.trip_id)
    d = T._detail(session, trip)
    checks = sorted(T._checks_of(session, trip.id, sh.id), key=lambda c: (c.sort, c.id))
    d["checks"] = [{"id": c.id, "title": c.title, "section": c.section, "done": c.done, "sort": c.sort} for c in checks]
    d.update({"txs": [], "wallets": [], "budget": None, "budget_split": {}, "event_id": None, "event_exists": False,
              "notebook_id": None, "notebook_exists": False})
    s = d.get("summary") or {}
    for k in ("spent", "paid_total", "advanced", "per_person"):
        if k in s:
            s[k] = 0
    s["spent_by_cat"] = {}
    s["phase"] = {"before": 0, "during": 0, "after": 0}
    s["budget"], s["budget_split"] = None, {}
    s["checks_done"] = sum(1 for c in checks if c.done)
    s["checks_total"] = len(checks)
    d["summary"] = s
    for st in d.get("stays", []):
        st.pop("tx_id", None)
    d["share"] = {"name": sh.name, "can_edit": sh.can_edit, "token": sh.token}
    raw = json.dumps(d, ensure_ascii=False).replace('"/api/travel/files/', f'"/api/share/{sh.token}/files/')
    return json.loads(raw)


def _job(sh: TripShare, out: dict) -> dict:
    if isinstance(out, dict) and out.get("job_id"):
        _SHARE_JOBS.setdefault(sh.token, set()).add(out["job_id"])
    return out


@router.get("/{token}")
def share_get(token: str, session: Session = Depends(get_session)):
    return _view(session, _share(session, token))


@router.get("/{token}/trips/{trip_id}")
def share_get_trip(token: str, trip_id: int, session: Session = Depends(get_session)):
    sh = _share(session, token)
    if trip_id != sh.trip_id:
        raise HTTPException(404, "找不到這趟旅程")
    return _view(session, sh)


def _trip_ok(sh: TripShare, trip_id: int):
    if trip_id != sh.trip_id:
        raise HTTPException(404, "找不到這趟旅程")


# 方案
@router.post("/{token}/trips/{trip_id}/plans", status_code=201)
def s_create_plan(token: str, trip_id: int, p: T.PlanIn, session: Session = Depends(get_session)):
    sh = _editable(session, token)
    _trip_ok(sh, trip_id)
    T.create_plan(trip_id, p, session)
    return _view(session, sh)


@router.put("/{token}/plans/{plan_id}")
def s_update_plan(token: str, plan_id: int, p: T.PlanIn, session: Session = Depends(get_session)):
    sh = _editable(session, token)
    _mine(session, sh, TripPlan, plan_id, "方案")
    T.update_plan(plan_id, p, session)
    return _view(session, sh)


@router.post("/{token}/plans/{plan_id}/activate")
def s_activate_plan(token: str, plan_id: int, session: Session = Depends(get_session)):
    sh = _editable(session, token)
    _mine(session, sh, TripPlan, plan_id, "方案")
    T.activate_plan(plan_id, session)
    return _view(session, sh)


@router.delete("/{token}/plans/{plan_id}")
def s_delete_plan(token: str, plan_id: int, session: Session = Depends(get_session)):
    sh = _editable(session, token)
    _mine(session, sh, TripPlan, plan_id, "方案")
    T.delete_plan(plan_id, session)
    return _view(session, sh)


# 行程細項
@router.post("/{token}/trips/{trip_id}/items", status_code=201)
def s_create_item(token: str, trip_id: int, p: T.ItemIn, session: Session = Depends(get_session)):
    sh = _editable(session, token)
    _trip_ok(sh, trip_id)
    T.create_item(trip_id, p, session)
    return _view(session, sh)


@router.put("/{token}/items/{item_id}")
def s_update_item(token: str, item_id: int, p: T.ItemIn, session: Session = Depends(get_session)):
    sh = _editable(session, token)
    _mine(session, sh, TripItem, item_id, "行程")
    T.update_item(item_id, p, session)
    return _view(session, sh)


@router.patch("/{token}/items/{item_id}")
def s_patch_item(token: str, item_id: int, p: T.ItemPatch, session: Session = Depends(get_session)):
    sh = _editable(session, token)
    _mine(session, sh, TripItem, item_id, "行程")
    T.patch_item(item_id, p, session)
    return _view(session, sh)


@router.delete("/{token}/items/{item_id}")
def s_delete_item(token: str, item_id: int, session: Session = Depends(get_session)):
    sh = _editable(session, token)
    _mine(session, sh, TripItem, item_id, "行程")
    T.delete_item(item_id, session)
    return _view(session, sh)


@router.post("/{token}/items/{item_id}/swap")
def s_swap(token: str, item_id: int, session: Session = Depends(get_session)):
    sh = _editable(session, token)
    _mine(session, sh, TripItem, item_id, "行程")
    T.swap_backup(item_id, session)
    return _view(session, sh)


@router.post("/{token}/trips/{trip_id}/items/reorder")
def s_reorder(token: str, trip_id: int, p: T.ReorderIn, session: Session = Depends(get_session)):
    sh = _editable(session, token)
    _trip_ok(sh, trip_id)
    T.reorder_items(trip_id, p, session)
    return _view(session, sh)


# 景點
@router.post("/{token}/trips/{trip_id}/places", status_code=201)
def s_create_place(token: str, trip_id: int, d: T.PlaceIn, session: Session = Depends(get_session)):
    sh = _editable(session, token)
    _trip_ok(sh, trip_id)
    T.create_place(trip_id, d, session)
    return _view(session, sh)


@router.post("/{token}/trips/{trip_id}/places/bulk", status_code=201)
def s_places_bulk(token: str, trip_id: int, d: T.PlacesBulkIn, session: Session = Depends(get_session)):
    sh = _editable(session, token)
    _trip_ok(sh, trip_id)
    T.create_places_bulk(trip_id, d, session)
    return _view(session, sh)


@router.put("/{token}/places/{place_id}")
def s_update_place(token: str, place_id: int, d: T.PlaceIn, session: Session = Depends(get_session)):
    sh = _editable(session, token)
    _mine(session, sh, TripPlace, place_id, "地點")
    T.update_place(place_id, d, session)
    return _view(session, sh)


@router.delete("/{token}/places/{place_id}")
def s_delete_place(token: str, place_id: int, session: Session = Depends(get_session)):
    sh = _editable(session, token)
    _mine(session, sh, TripPlace, place_id, "地點")
    T.delete_place(place_id, session)
    return _view(session, sh)


@router.post("/{token}/places/{place_id}/schedule")
def s_schedule_place(token: str, place_id: int, d: T.ScheduleIn, session: Session = Depends(get_session)):
    sh = _editable(session, token)
    _mine(session, sh, TripPlace, place_id, "地點")
    T.schedule_place(place_id, d, session)
    return _view(session, sh)


@router.post("/{token}/trips/{trip_id}/places/from-url")
def s_from_url(token: str, trip_id: int, d: T.FromUrlIn, session: Session = Depends(get_session)):
    sh = _editable(session, token)
    _trip_ok(sh, trip_id)
    return _job(sh, T.place_from_url(trip_id, d, session))


@router.post("/{token}/trips/{trip_id}/places/auto-photos")
def s_auto_photos(token: str, trip_id: int, session: Session = Depends(get_session)):
    sh = _editable(session, token)
    _trip_ok(sh, trip_id)
    return _job(sh, T.auto_photos(trip_id, session))


# 住宿
@router.post("/{token}/trips/{trip_id}/stays", status_code=201)
def s_create_stay(token: str, trip_id: int, d: T.StayIn, session: Session = Depends(get_session)):
    sh = _editable(session, token)
    _trip_ok(sh, trip_id)
    d.tx_id = None
    T.create_stay(trip_id, d, session)
    return _view(session, sh)


def _keep_tx(session: Session, stay_id: int, d):
    """對方編輯住宿時，不能動到我這邊綁的記帳。"""
    if hasattr(d, "tx_id"):
        d.tx_id = session.get(TripStay, stay_id).tx_id


@router.put("/{token}/stays/{stay_id}")
def s_update_stay(token: str, stay_id: int, d: T.StayIn, session: Session = Depends(get_session)):
    sh = _editable(session, token)
    _mine(session, sh, TripStay, stay_id, "住宿")
    _keep_tx(session, stay_id, d)
    T.update_stay(stay_id, d, session)
    return _view(session, sh)


@router.patch("/{token}/stays/{stay_id}")
def s_patch_stay(token: str, stay_id: int, d: T.StayPatch, session: Session = Depends(get_session)):
    sh = _editable(session, token)
    _mine(session, sh, TripStay, stay_id, "住宿")
    d.tx_id, d.clear_tx = None, False
    T.patch_stay(stay_id, d, session)
    return _view(session, sh)


@router.delete("/{token}/stays/{stay_id}")
def s_delete_stay(token: str, stay_id: int, session: Session = Depends(get_session)):
    sh = _editable(session, token)
    _mine(session, sh, TripStay, stay_id, "住宿")
    T.delete_stay(stay_id, session)
    return _view(session, sh)


# 清單：對方自己的一份
@router.post("/{token}/trips/{trip_id}/checks", status_code=201)
def s_create_check(token: str, trip_id: int, d: T.CheckIn, session: Session = Depends(get_session)):
    sh = _share(session, token)  # 只能看的連結，也可以有自己的清單
    _trip_ok(sh, trip_id)
    rows = [(d.section, t) for t in re.split(r"[\n、，,]+", d.title) if t.strip()]
    if not rows:
        raise HTTPException(400, "請輸入內容")
    T._add_checks(session, session.get(Trip, sh.trip_id), rows, share_id=sh.id)
    session.commit()
    return _view(session, sh)


def _my_check(session: Session, sh: TripShare, check_id: int) -> TripCheck:
    c = session.get(TripCheck, check_id)
    if not c or c.trip_id != sh.trip_id or c.share_id != sh.id:
        raise HTTPException(404, "找不到這個項目")
    return c


@router.put("/{token}/checks/{check_id}")
def s_update_check(token: str, check_id: int, d: T.CheckIn, session: Session = Depends(get_session)):
    sh = _share(session, token)
    c = _my_check(session, sh, check_id)
    if d.title.strip():
        c.title = d.title.strip()[:120]
    if d.section.strip():
        c.section = d.section.strip()[:20]
    if d.done is not None:
        c.done = d.done
    session.add(c)
    session.commit()
    return _view(session, sh)


@router.delete("/{token}/checks/{check_id}")
def s_delete_check(token: str, check_id: int, session: Session = Depends(get_session)):
    sh = _share(session, token)
    session.delete(_my_check(session, sh, check_id))
    session.commit()
    return _view(session, sh)


@router.post("/{token}/trips/{trip_id}/checks/template")
def s_template(token: str, trip_id: int, d: T.TemplateIn, session: Session = Depends(get_session)):
    sh = _share(session, token)
    _trip_ok(sh, trip_id)
    trip = session.get(Trip, sh.trip_id)
    T._add_checks(session, trip, T.checklist_template(d.kind, trip.country), share_id=sh.id)
    session.commit()
    return _view(session, sh)


@router.post("/{token}/trips/{trip_id}/checks/reset")
def s_reset(token: str, trip_id: int, session: Session = Depends(get_session)):
    sh = _share(session, token)
    _trip_ok(sh, trip_id)
    for c in T._checks_of(session, sh.trip_id, sh.id):
        if c.done:
            c.done = False
            session.add(c)
    session.commit()
    return _view(session, sh)


# 檔案
@router.get("/{token}/files/{file_id}")
def s_get_file(token: str, file_id: int, download: int = 0, session: Session = Depends(get_session)):
    sh = _share(session, token)
    _mine(session, sh, TripFile, file_id, "檔案")
    return T.get_file(file_id, download, session)


@router.post("/{token}/trips/{trip_id}/files", status_code=201)
def s_upload(token: str, trip_id: int, file: UploadFile = File(...), owner: str = Form("trip"),
             owner_id: Optional[int] = Form(None), session: Session = Depends(get_session)):
    sh = _editable(session, token)
    _trip_ok(sh, trip_id)
    T.upload_file(trip_id, file, owner, owner_id, session)
    return _view(session, sh)


@router.delete("/{token}/files/{file_id}")
def s_delete_file(token: str, file_id: int, session: Session = Depends(get_session)):
    sh = _editable(session, token)
    _mine(session, sh, TripFile, file_id, "檔案")
    T.delete_file(file_id, session)
    return _view(session, sh)


# 地圖
@router.post("/{token}/trips/{trip_id}/geocode")
def s_geocode(token: str, trip_id: int, session: Session = Depends(get_session)):
    sh = _editable(session, token)
    _trip_ok(sh, trip_id)
    return _job(sh, T.geocode_trip(trip_id, session))


@router.put("/{token}/trips/{trip_id}/coords")
def s_coords(token: str, trip_id: int, d: T.CoordsIn, session: Session = Depends(get_session)):
    sh = _editable(session, token)
    _trip_ok(sh, trip_id)
    model = {"place": TripPlace, "item": TripItem, "stay": TripStay}.get(d.kind)
    if not model:
        raise HTTPException(400, "種類不對")
    _mine(session, sh, model, d.id, "項目")
    T.set_coords(trip_id, d, session)
    return _view(session, sh)


@router.get("/{token}/ai/jobs/{job_id}")
def s_job(token: str, job_id: str, session: Session = Depends(get_session)):
    _share(session, token)
    if job_id not in _SHARE_JOBS.get(token, set()):
        raise HTTPException(404, "找不到這個工作")
    return T.ai_job(job_id)


@router.get("/{token}/fx")
def s_fx(token: str, base: str, quote: str = "TWD", session: Session = Depends(get_session)):
    _share(session, token)
    return T.fx_rate(base, quote)
