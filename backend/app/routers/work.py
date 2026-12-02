"""工作 → 廠商紀錄：以「案子」（一間公司一個）分開存客戶／廠商資料。

案子 → 分類（例：客戶聯繫單、PU客戶、版本更新，欄位可自訂）→ 一筆筆資料。
可以把 Excel 匯入：每個工作表偵測標題列變成一個分類，同名的分類會合併。
資料只存在主機的資料庫，不會進 git。
"""

import io
import json
import re
from datetime import date, datetime
from urllib.parse import quote

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from fastapi.responses import Response
from pydantic import BaseModel
from sqlmodel import Session, func, select

from app.database import get_session
from app.models import WorkCase, WorkRow, WorkTable

router = APIRouter(prefix="/api/work", tags=["work"])

MAX_XLSX = 15 * 1024 * 1024


# ---------- 小工具 ----------


def _cols(t: WorkTable) -> list[dict]:
    try:
        cols = json.loads(t.columns or "[]")
        return cols if isinstance(cols, list) else []
    except ValueError:
        return []


def _data(r: WorkRow) -> dict:
    try:
        d = json.loads(r.data or "{}")
        return d if isinstance(d, dict) else {}
    except ValueError:
        return {}


def _next_key(cols: list[dict]) -> str:
    used = {c.get("key") for c in cols}
    n = 1
    while f"c{n}" in used:
        n += 1
    return f"c{n}"


def _clean_columns(raw) -> list[dict]:
    raw = [c for c in raw or [] if isinstance(c, dict)]
    # 先保留既有欄位的 key，新欄位才不會搶到舊欄位的 key（資料會對錯欄）
    reserved = {str(c.get("key") or "").strip() for c in raw} - {""}
    out, seen = [], set()
    for c in raw:
        label = str(c.get("label") or "").strip()
        if not label:
            continue
        key = str(c.get("key") or "").strip()
        if not key or key in seen:
            key = _next_key([{"key": k} for k in reserved | seen])
        seen.add(key)
        col = {"key": key, "label": label[:60], "masked": bool(c.get("masked")),
               # pinned＝顯示在清單的副標；hidden＝不想看的欄位（資料保留，只是不顯示）
               "pinned": bool(c.get("pinned")), "hidden": bool(c.get("hidden"))}
        # 表格模式自己拉的欄寬（px）；不同電腦打開都一樣
        try:
            w = int(c.get("width") or 0)
        except (TypeError, ValueError):
            w = 0
        if w:
            col["width"] = max(60, min(w, 1000))
        out.append(col)
    return out


def _table_out(session, t: WorkTable) -> dict:
    count = session.exec(select(func.count()).select_from(WorkRow).where(WorkRow.table_id == t.id)).one()
    return {"id": t.id, "case_id": t.case_id, "name": t.name, "emoji": t.emoji,
            "columns": _cols(t), "sort": t.sort, "row_count": count}


def _row_out(r: WorkRow) -> dict:
    return {"id": r.id, "table_id": r.table_id, "data": _data(r), "sort": r.sort,
            "updated_at": r.updated_at}


def _get(session, model, id_, what):
    obj = session.get(model, id_)
    if not obj:
        raise HTTPException(404, f"找不到這個{what}")
    return obj


# ---------- 案子 ----------


class CaseIn(BaseModel):
    name: str
    emoji: str = "🏢"
    note: str = ""
    archived: bool = False


@router.get("/cases")
def list_cases(session: Session = Depends(get_session)):
    cases = session.exec(select(WorkCase).order_by(WorkCase.archived, WorkCase.sort, WorkCase.id)).all()
    out = []
    for c in cases:
        tables = session.exec(select(WorkTable).where(WorkTable.case_id == c.id)).all()
        ids = [t.id for t in tables]
        rows = session.exec(select(func.count()).select_from(WorkRow).where(WorkRow.table_id.in_(ids))).one() if ids else 0
        out.append({**c.model_dump(), "table_count": len(tables), "row_count": rows})
    return out


@router.post("/cases", status_code=201)
def create_case(payload: CaseIn, session: Session = Depends(get_session)):
    if not payload.name.strip():
        raise HTTPException(400, "請輸入案子名稱")
    n = session.exec(select(func.count()).select_from(WorkCase)).one()
    c = WorkCase(name=payload.name.strip(), emoji=payload.emoji or "🏢", note=payload.note, sort=n)
    session.add(c)
    session.commit()
    session.refresh(c)
    return c


@router.put("/cases/{case_id}")
def update_case(case_id: int, payload: CaseIn, session: Session = Depends(get_session)):
    c = _get(session, WorkCase, case_id, "案子")
    if not payload.name.strip():
        raise HTTPException(400, "請輸入案子名稱")
    c.name, c.emoji, c.note, c.archived = payload.name.strip(), payload.emoji or "🏢", payload.note, payload.archived
    session.add(c)
    session.commit()
    session.refresh(c)
    return c


@router.delete("/cases/{case_id}", status_code=204)
def delete_case(case_id: int, session: Session = Depends(get_session)):
    c = _get(session, WorkCase, case_id, "案子")
    for t in session.exec(select(WorkTable).where(WorkTable.case_id == c.id)).all():
        for r in session.exec(select(WorkRow).where(WorkRow.table_id == t.id)).all():
            session.delete(r)
        session.delete(t)
    session.delete(c)
    session.commit()


# ---------- 分類 ----------


class TableIn(BaseModel):
    name: str
    emoji: str = "📋"
    columns: list[dict] | None = None


@router.get("/cases/{case_id}/tables")
def list_tables(case_id: int, session: Session = Depends(get_session)):
    _get(session, WorkCase, case_id, "案子")
    tables = session.exec(select(WorkTable).where(WorkTable.case_id == case_id).order_by(WorkTable.sort, WorkTable.id)).all()
    return [_table_out(session, t) for t in tables]


@router.post("/cases/{case_id}/tables", status_code=201)
def create_table(case_id: int, payload: TableIn, session: Session = Depends(get_session)):
    _get(session, WorkCase, case_id, "案子")
    if not payload.name.strip():
        raise HTTPException(400, "請輸入分類名稱")
    cols = _clean_columns(payload.columns) or [{"key": "c1", "label": "名稱", "masked": False},
                                                {"key": "c2", "label": "電話", "masked": False},
                                                {"key": "c3", "label": "聯絡人", "masked": False},
                                                {"key": "c4", "label": "備註", "masked": False}]
    n = session.exec(select(func.count()).select_from(WorkTable).where(WorkTable.case_id == case_id)).one()
    t = WorkTable(case_id=case_id, name=payload.name.strip(), emoji=payload.emoji or "📋",
                  columns=json.dumps(cols, ensure_ascii=False), sort=n)
    session.add(t)
    session.commit()
    session.refresh(t)
    return _table_out(session, t)


@router.put("/tables/{table_id}")
def update_table(table_id: int, payload: TableIn, session: Session = Depends(get_session)):
    t = _get(session, WorkTable, table_id, "分類")
    if not payload.name.strip():
        raise HTTPException(400, "請輸入分類名稱")
    t.name, t.emoji = payload.name.strip(), payload.emoji or "📋"
    if payload.columns is not None:
        cols = _clean_columns(payload.columns)
        if not cols:
            raise HTTPException(400, "至少要有一個欄位")
        t.columns = json.dumps(cols, ensure_ascii=False)
    session.add(t)
    session.commit()
    return _table_out(session, t)


@router.delete("/tables/{table_id}", status_code=204)
def delete_table(table_id: int, session: Session = Depends(get_session)):
    t = _get(session, WorkTable, table_id, "分類")
    for r in session.exec(select(WorkRow).where(WorkRow.table_id == t.id)).all():
        session.delete(r)
    session.delete(t)
    session.commit()


# ---------- 資料 ----------


class RowIn(BaseModel):
    data: dict


def _clean_data(d: dict) -> str:
    return json.dumps({str(k): str(v).strip() for k, v in (d or {}).items() if str(v or "").strip()},
                      ensure_ascii=False)


@router.get("/tables/{table_id}/rows")
def list_rows(table_id: int, session: Session = Depends(get_session)):
    _get(session, WorkTable, table_id, "分類")
    rows = session.exec(select(WorkRow).where(WorkRow.table_id == table_id).order_by(WorkRow.sort, WorkRow.id)).all()
    return [_row_out(r) for r in rows]


@router.post("/tables/{table_id}/rows", status_code=201)
def create_row(table_id: int, payload: RowIn, session: Session = Depends(get_session)):
    _get(session, WorkTable, table_id, "分類")
    last = session.exec(select(func.max(WorkRow.sort)).where(WorkRow.table_id == table_id)).one() or 0
    r = WorkRow(table_id=table_id, data=_clean_data(payload.data), sort=last + 1)
    session.add(r)
    session.commit()
    session.refresh(r)
    return _row_out(r)


@router.put("/rows/{row_id}")
def update_row(row_id: int, payload: RowIn, session: Session = Depends(get_session)):
    r = _get(session, WorkRow, row_id, "資料")
    r.data = _clean_data(payload.data)
    r.updated_at = datetime.utcnow()
    session.add(r)
    session.commit()
    session.refresh(r)
    return _row_out(r)


@router.delete("/rows/{row_id}", status_code=204)
def delete_row(row_id: int, session: Session = Depends(get_session)):
    session.delete(_get(session, WorkRow, row_id, "資料"))
    session.commit()


@router.get("/cases/{case_id}/search")
def search(case_id: int, q: str, session: Session = Depends(get_session)):
    """在這個案子的所有分類裡找（例：找某間公司的電話，不用一個個分類翻）。"""
    words = [w.lower() for w in q.split() if w.strip()]
    if not words:
        return []
    out = []
    for t in session.exec(select(WorkTable).where(WorkTable.case_id == case_id).order_by(WorkTable.sort, WorkTable.id)).all():
        masked = {c["key"] for c in _cols(t) if c.get("masked")}
        for r in session.exec(select(WorkRow).where(WorkRow.table_id == t.id).order_by(WorkRow.sort, WorkRow.id)).all():
            d = _data(r)
            text = " ".join(v for k, v in d.items() if k not in masked).lower()
            if all(w in text for w in words):
                out.append({"table_id": t.id, "table_name": t.name, "table_emoji": t.emoji, "row": _row_out(r)})
                if len(out) >= 200:
                    return out
    return out


# ---------- Excel 匯入 ----------


def _cell(v) -> str:
    if v is None:
        return ""
    if isinstance(v, datetime):
        return v.strftime("%Y-%m-%d") if v.time() == datetime.min.time() else v.strftime("%Y-%m-%d %H:%M")
    if isinstance(v, date):
        return v.isoformat()
    if isinstance(v, float) and v.is_integer():
        return str(int(v))
    return str(v).strip()


def _col_letter(i: int) -> str:
    s = ""
    i += 1
    while i:
        i, r = divmod(i - 1, 26)
        s = chr(65 + r) + s
    return s


def _parse_workbook(raw: bytes) -> list[dict]:
    try:
        import openpyxl  # 延遲載入：沒裝也不影響其他功能
    except ImportError:
        raise HTTPException(424, "主機還沒裝 openpyxl：重新執行一次更新（win-restart.bat）就會自動安裝")
    try:
        wb = openpyxl.load_workbook(io.BytesIO(raw), data_only=True, read_only=True)
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(400, f"讀不到這個檔案（只支援 .xlsx）：{type(exc).__name__}")

    sheets = []
    for ws in wb.worksheets:
        raw_rows = [list(r) for r in ws.iter_rows(values_only=True)]
        rows = [[_cell(v) for v in r] for r in raw_rows]
        while rows and not any(rows[-1]):
            rows.pop()
            raw_rows.pop()
        if not rows:
            continue
        width = max(len(r) for r in rows)
        rows = [r + [""] * (width - len(r)) for r in rows]

        # 標題列：前 15 列中，第一個「至少 2 格有字、而且都是文字（不是數字）」的列
        header_idx = None
        for i, r in enumerate(raw_rows[:15]):
            vals = [v for v in r if v is not None and str(v).strip()]
            if len(vals) >= 2 and all(isinstance(v, str) and not re.fullmatch(r"[\d\-./: ]+", v.strip()) for v in vals):
                header_idx = i
                break
        # 分類名稱：標題列上方最後一個「只有一格字」的列（例：客戶聯繫單），否則用工作表名稱
        title = ws.title
        for r in rows[: header_idx or 0]:
            filled = [v for v in r if v]
            if len(filled) == 1:
                title = filled[0]

        header = rows[header_idx] if header_idx is not None else [""] * width
        body = [r for r in rows[(header_idx + 1 if header_idx is not None else 0):] if any(r)]
        used = [j for j in range(width) if header[j] or any(r[j] for r in body)]
        labels, seen = [], {}
        for j in used:
            lab = header[j] or f"欄{_col_letter(j)}"
            seen[lab] = seen.get(lab, 0) + 1
            labels.append(lab if seen[lab] == 1 else f"{lab} ({seen[lab]})")
        data = [[r[j] for j in used] for r in body]
        first_fill = sum(1 for r in data if r and r[0]) / len(data) if data else 0
        sheets.append({
            "sheet": ws.title,
            "title": title,
            "header_found": header_idx is not None,
            "columns": labels,
            "rows": data,
            # 第一欄空白的列多半是上一筆的續行（例：同一家公司的第二行聯絡人）
            "merge_default": header_idx is not None and first_fill >= 0.6,
        })
    wb.close()
    return sheets


@router.post("/import/preview")
async def import_preview(file: UploadFile = File(...)):
    raw = await file.read()
    if len(raw) > MAX_XLSX:
        raise HTTPException(400, "檔案太大（上限 15MB）")
    return {"filename": file.filename, "sheets": _parse_workbook(raw)}


class ImportTable(BaseModel):
    name: str
    columns: list[str]
    rows: list[list[str]]


class ImportIn(BaseModel):
    tables: list[ImportTable]


@router.post("/cases/{case_id}/import")
def import_commit(case_id: int, payload: ImportIn, session: Session = Depends(get_session)):
    """寫入匯入的資料：同名分類會合併（欄位依名稱對應，多的欄位自動加上）。"""
    _get(session, WorkCase, case_id, "案子")
    summary = []
    for it in payload.tables:
        name = it.name.strip()
        if not name or not it.columns:
            continue
        t = session.exec(select(WorkTable).where(WorkTable.case_id == case_id, WorkTable.name == name)).first()
        created = t is None
        if created:
            n = session.exec(select(func.count()).select_from(WorkTable).where(WorkTable.case_id == case_id)).one()
            t = WorkTable(case_id=case_id, name=name, columns="[]", sort=n)
            session.add(t)
            session.flush()
        cols = _cols(t)
        by_label = {c["label"]: c["key"] for c in cols}
        keys = []
        for lab in it.columns:
            lab = (lab or "").strip()[:60] or f"欄{len(cols) + 1}"
            if lab not in by_label:
                k = _next_key(cols)
                cols.append({"key": k, "label": lab, "masked": False})
                by_label[lab] = k
            keys.append(by_label[lab])
        t.columns = json.dumps(cols, ensure_ascii=False)
        session.add(t)
        last = session.exec(select(func.max(WorkRow.sort)).where(WorkRow.table_id == t.id)).one() or 0
        added = 0
        for r in it.rows:
            d = {keys[j]: str(v).strip() for j, v in enumerate(r[: len(keys)]) if str(v or "").strip()}
            if d:
                last += 1
                session.add(WorkRow(table_id=t.id, data=json.dumps(d, ensure_ascii=False), sort=last))
                added += 1
        summary.append({"name": name, "created": created, "rows": added})
    session.commit()
    return {"tables": summary}


# ---------- 匯出 Excel ----------


def _sheet_title(name: str, used: set) -> str:
    """Excel 工作表名稱：最多 31 字、不能有 []:*?/\\，也不能重複。"""
    base = re.sub(r"[\[\]:*?/\\]", "_", name).strip() or "工作表"
    base = base[:31]
    title, n = base, 2
    while title.lower() in used:
        suffix = f" ({n})"
        title = base[: 31 - len(suffix)] + suffix
        n += 1
    used.add(title.lower())
    return title


@router.get("/cases/{case_id}/export")
def export_xlsx(case_id: int, table_id: int | None = None, include_hidden: bool = False,
                session: Session = Depends(get_session)):
    """匯出 Excel：整個案子（每個分類一個工作表），或只匯出某個分類。"""
    try:
        from openpyxl import Workbook
        from openpyxl.styles import Alignment, Font, PatternFill
        from openpyxl.utils import get_column_letter
    except ImportError:
        raise HTTPException(424, "主機還沒裝 openpyxl：重新執行一次更新（win-restart.bat）就會自動安裝")
    case = _get(session, WorkCase, case_id, "案子")
    q = select(WorkTable).where(WorkTable.case_id == case_id).order_by(WorkTable.sort, WorkTable.id)
    tables = [t for t in session.exec(q).all() if table_id is None or t.id == table_id]
    if not tables:
        raise HTTPException(404, "沒有可以匯出的分類")

    wb = Workbook()
    wb.remove(wb.active)
    used: set = set()
    head_font = Font(bold=True, color="FFFFFF")
    head_fill = PatternFill("solid", fgColor="4F46E5")
    wrap = Alignment(wrap_text=True, vertical="top")
    for t in tables:
        ws = wb.create_sheet(_sheet_title(t.name, used))
        all_cols = _cols(t)
        cols = [c for i, c in enumerate(all_cols) if include_hidden or i == 0 or not c.get("hidden")]
        ws.append([c["label"] for c in cols])
        for cell in ws[1]:
            cell.font, cell.fill = head_font, head_fill
            cell.alignment = Alignment(vertical="center")
        widths = [max(6, len(c["label"]) * 2 + 2) for c in cols]
        rows = session.exec(select(WorkRow).where(WorkRow.table_id == t.id).order_by(WorkRow.sort, WorkRow.id)).all()
        for r in rows:
            d = _data(r)
            vals = [d.get(c["key"], "") for c in cols]
            ws.append(vals)
            for j, v in enumerate(vals):
                # 中文字約佔兩格寬；最寬 60，多行內容自動換行
                longest = max((sum(2 if ord(ch) > 0x2E80 else 1 for ch in line) for line in str(v).split("\n")), default=0)
                widths[j] = min(60, max(widths[j], longest + 2))
        for row in ws.iter_rows(min_row=2):
            for cell in row:
                cell.alignment = wrap
        for j, w in enumerate(widths, start=1):
            ws.column_dimensions[get_column_letter(j)].width = w
        ws.freeze_panes = "B2"  # 凍結標題列和第一欄
        if cols:
            ws.auto_filter.ref = f"A1:{get_column_letter(len(cols))}{max(1, len(rows) + 1)}"

    buf = io.BytesIO()
    wb.save(buf)
    part = f"-{tables[0].name}" if table_id is not None else ""
    fname = f"{case.name}{part}-{date.today():%Y%m%d}.xlsx"
    return Response(
        buf.getvalue(),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f"attachment; filename=\"export.xlsx\"; filename*=UTF-8''{quote(fname)}"},
    )


# ---------- 比對匯入（像 Excel 的 VLOOKUP）：用某個欄位對到既有資料，把別的欄位寫進去 ----------


def _norm_key(v) -> str:
    """比對用：去掉空白、橫線，數字的「.0」也拿掉（Excel 常把統編存成 16440757.0）。"""
    s = re.sub(r"[\s\-－]", "", str(v or "")).lower()
    return s[:-2] if re.fullmatch(r"\d+\.0", s) else s


# 公司名稱常見的尾巴：「拓邦營造股份有限公司」→「拓邦」，比對時拿掉
_CO_SUFFIXES = sorted(
    ["股份有限公司", "有限公司", "有限責任公司", "公司", "企業社", "工作室", "事務所", "營造", "建設", "工程",
     "實業", "企業", "開發", "科技", "國際", "興業", "工業", "商行", "建築", "營建", "機構", "集團", "分公司", "總公司"],
    key=len, reverse=True,
)


def _core_name(v) -> str:
    """部分符合用：去掉括號裡的備註、公司尾巴、標點，留下「名字本體」。"""
    s = re.sub(r"[（(【\[].*?[）)】\]]", "", str(v or ""))
    s = _norm_key(s)
    s = re.sub(r"[.,，。、·・'\"「」『』:：/／&＆]", "", s)
    s = s.replace("台", "臺")
    changed = True
    while changed:
        changed = False
        for suf in _CO_SUFFIXES:
            if s.endswith(suf) and len(s) - len(suf) >= 2:
                s = s[: -len(suf)]
                changed = True
                break
    return s


class MergeRow(BaseModel):
    match: str
    values: dict  # {分類欄位名稱: 值}；名稱不存在會新增欄位


class MergeIn(BaseModel):
    match_key: str  # 分類裡拿來比對的欄位 key
    rows: list[MergeRow]
    overwrite: bool = False  # 已經有值的也蓋掉（預設只填空白的）
    dry_run: bool = True  # 只算會改幾格，不寫入
    match_mode: str = "exact"  # exact 完全一樣 / contains 名稱有包含就算（拓邦 ＝ 拓邦營造）


@router.post("/tables/{table_id}/merge")
def merge_import(table_id: int, p: MergeIn, session: Session = Depends(get_session)):
    t = _get(session, WorkTable, table_id, "分類")
    cols = _cols(t)
    if not any(c["key"] == p.match_key for c in cols):
        raise HTTPException(400, "比對欄位不在這個分類裡")
    by_label = {c["label"]: c["key"] for c in cols}
    new_cols = []
    for r in p.rows:
        for lab in r.values:
            lab = str(lab).strip()[:60]
            if lab and lab not in by_label and lab not in new_cols:
                new_cols.append(lab)
    if new_cols and not p.dry_run:
        for lab in new_cols:
            k = _next_key(cols)
            cols.append({"key": k, "label": lab, "masked": False, "pinned": False, "hidden": False})
            by_label[lab] = k
        t.columns = json.dumps(cols, ensure_ascii=False)
        session.add(t)

    rows = session.exec(select(WorkRow).where(WorkRow.table_id == t.id)).all()
    index: dict[str, list] = {}
    datas = {}
    for r in rows:
        d = _data(r)
        datas[r.id] = d
        k = _norm_key(d.get(p.match_key, ""))
        if k:
            index.setdefault(k, []).append(r)

    contains = p.match_mode == "contains"
    cores: list[tuple[str, WorkRow]] = []  # (名字本體, row)
    if contains:
        for r in rows:
            c = _core_name(datas[r.id].get(p.match_key, ""))
            if c:
                cores.append((c, r))

    def name_of(r):
        return str(datas[r.id].get(p.match_key, "") or "")

    def find(raw) -> tuple[list, list]:
        """回傳 (對到的 rows, 模稜兩可的候選)；部分符合只在對到唯一一個名字時才算。"""
        k = _norm_key(raw)
        if k in index:
            return index[k], []
        if not contains:
            return [], []
        c = _core_name(raw)
        if len(c) < 2:
            return [], []
        same = [r for cc, r in cores if cc == c]
        if same:
            return same, []
        hits = [(cc, r) for cc, r in cores if len(cc) >= 2 and (cc in c or c in cc)]
        if not hits:
            return [], []
        names = {cc for cc, _ in hits}
        if len(names) == 1:
            return [r for _, r in hits], []
        # 好幾個名字都沾得上：挑最長（最像）的那個；一樣長就交給使用者
        best = max(len(cc) for cc in names)
        top = {cc for cc in names if len(cc) == best}
        if len(top) == 1:
            return [r for cc, r in hits if cc in top], []
        return [], [r for _, r in hits]

    stats = {"matched_rows": 0, "updated_rows": 0, "updated_cells": 0, "skipped_existing": 0,
             "unchanged": 0, "unmatched": 0, "unmatched_samples": [], "new_columns": new_cols, "samples": [],
             "fuzzy": [], "fuzzy_count": 0, "ambiguous": [], "ambiguous_count": 0}
    changed: dict[int, WorkRow] = {}
    seen_matched = set()
    for item in p.rows:
        k = _norm_key(item.match)
        if not k:
            continue
        targets, amb = find(item.match)
        if amb:
            if len(stats["ambiguous"]) < 30:
                stats["ambiguous"].append({"match": item.match, "candidates": sorted({name_of(r) for r in amb})[:6]})
            stats["ambiguous_count"] = stats.get("ambiguous_count", 0) + 1
            continue
        if targets and k not in index:
            stats["fuzzy_count"] += 1
            if len(stats["fuzzy"]) < 50:
                stats["fuzzy"].append({"match": item.match, "target": "、".join(sorted({name_of(r) for r in targets}))})
        if not targets:
            stats["unmatched"] += 1
            if len(stats["unmatched_samples"]) < 30:
                stats["unmatched_samples"].append(item.match)
            continue
        for r in targets:
            seen_matched.add(r.id)
            d = datas[r.id]
            for lab, val in item.values.items():
                val = str(val or "").strip()
                if not val:
                    continue
                key = by_label.get(str(lab).strip()[:60]) or f"__new__{lab}"
                cur = str(d.get(key, "") or "").strip()
                if cur == val:
                    stats["unchanged"] += 1
                    continue
                if cur and not p.overwrite:
                    stats["skipped_existing"] += 1
                    continue
                if len(stats["samples"]) < 8:
                    shown = item.match if k in index else f"{item.match} → {name_of(r)}"
                    stats["samples"].append({"match": shown, "column": lab, "old": cur, "new": val})
                d[key] = val
                stats["updated_cells"] += 1
                changed[r.id] = r
    stats["matched_rows"] = len(seen_matched)
    stats["updated_rows"] = len(changed)
    if not p.dry_run:
        now = datetime.utcnow()
        for rid, r in changed.items():
            r.data = json.dumps({k: v for k, v in datas[rid].items() if not k.startswith("__new__")}, ensure_ascii=False)
            r.updated_at = now
            session.add(r)
        session.commit()
    return stats
