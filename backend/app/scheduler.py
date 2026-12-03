"""背景排程：每分鐘檢查行程，到點就送 Web Push 通知。

在自架主機（一直開著）上跑，所以就算網頁沒開、瀏覽器關了，也會推播。
用一個 daemon 執行緒，避免卡住 FastAPI 主事件迴圈。
"""

import threading
from datetime import date, datetime, time as dtime, timedelta
from zoneinfo import ZoneInfo

from sqlmodel import Session, select

from app import push
from app.config import settings
from app.database import engine
from app.models import Budget, Event, SentNotification, Transaction

_stop = threading.Event()
_thread: threading.Thread | None = None


def _now_local() -> datetime:
    """主機當地（設定時區）的當下時間，naive（行程 start_time 也是 naive 當地時間）。"""
    return datetime.now(ZoneInfo(settings.timezone)).replace(tzinfo=None)


def _already_sent(session: Session, tag: str) -> bool:
    return session.get(SentNotification, tag) is not None


def _mark_sent(session: Session, tag: str) -> None:
    session.add(SentNotification(tag=tag))
    session.commit()


def _prune(session: Session) -> None:
    """清掉 7 天前的去重標記，避免資料表無限長大（免費遊戲的標記保留，以免重複提醒）。"""
    cutoff = datetime.utcnow() - timedelta(days=7)
    for row in session.exec(
        select(SentNotification).where(SentNotification.created_at < cutoff)
    ).all():
        if row.tag.startswith("game:"):
            continue
        session.delete(row)
    session.commit()


def _check_new_free_games(session: Session, now: datetime) -> None:
    """定時抓免費遊戲，發現沒看過的就推播（每半點檢查一次，配合 30 分快取）。"""
    if now.minute not in (0, 30):
        return
    from app.routers import games as games_mod

    try:
        games = games_mod.fetch_games_sync()
    except Exception:  # noqa: BLE001
        return
    if not games:
        return

    first_run = session.get(SentNotification, "game:init") is None
    new_games = []
    for g in games:
        gid = g.get("id")
        if gid is None:
            continue
        if _already_sent(session, f"game:{gid}"):
            continue
        new_games.append(g)

    # 一律更新「已看過」基準（即使關閉/第一次），再決定要不要推，避免之後灌爆
    for g in new_games:
        _mark_sent(session, f"game:{g['id']}")
    if first_run:
        _mark_sent(session, "game:init")
        return
    if not new_games:
        return

    # 開關 + 平台過濾
    if push.get_setting(session, "games_notify", "1") != "1":
        return
    import json

    try:
        wanted = json.loads(push.get_setting(session, "games_platforms", "[]") or "[]")
    except (ValueError, TypeError):
        wanted = []
    if wanted:
        new_games = [g for g in new_games if _match_platform(g, wanted)]
    if not new_games:
        return

    titles = "、".join(g.get("title", "") for g in new_games[:3])
    more = f" 等 {len(new_games)} 款" if len(new_games) > 3 else ""
    push.send_to_all(
        session,
        {
            "title": "🎮 新的免費遊戲！",
            "body": f"{titles}{more} 現在可以免費領取",
            "url": "/games",
            "tag": f"games:{now.strftime('%Y%m%d%H%M')}",
        },
    )


# 平台關鍵字（對應 GamerPower 的 platforms 字串）
PLATFORM_MATCH = {
    "steam": ["steam"],
    "epic": ["epic"],
    "gog": ["gog"],
    "ubisoft": ["ubisoft", "uplay"],
    "ea": ["origin", "ea app"],
    "itchio": ["itch"],
    "xbox": ["xbox"],
    "playstation": ["playstation", "ps4", "ps5"],
    "android": ["android"],
    "ios": ["ios", "iphone"],
    "drmfree": ["drm-free"],
}


def _match_platform(game: dict, wanted: list) -> bool:
    p = (game.get("platforms") or "").lower()
    for key in wanted:
        for kw in PLATFORM_MATCH.get(key, [key]):
            if kw in p:
                return True
    return False


def _fmt_time(dt: datetime) -> str:
    return dt.strftime("%H:%M")


def _check_event_reminders(session: Session, now: datetime) -> None:
    try:
        remind_before = int(push.get_setting(session, "remind_before_minutes", "10"))
    except ValueError:
        remind_before = 10

    events = session.exec(
        select(Event).where(
            Event.completed == False,  # noqa: E712
            Event.is_task == False,  # noqa: E712
            Event.all_day == False,  # noqa: E712
        )
    ).all()

    for ev in events:
        if ev.start_time is None:
            continue
        reminder_at = ev.start_time - timedelta(minutes=remind_before)
        # 視窗：到了提醒時間、且行程還沒過太久（避免主機剛開機時狂補舊通知）
        if not (reminder_at <= now < ev.start_time + timedelta(minutes=2)):
            continue
        tag = f"ev:{ev.id}:{ev.start_time.isoformat()}"
        if _already_sent(session, tag):
            continue

        when = _fmt_time(ev.start_time)
        if remind_before > 0 and now < ev.start_time:
            body = f"{when} 開始（還有 {remind_before} 分鐘）"
        else:
            body = f"{when} 開始"
        if ev.description:
            snippet = ev.description.strip().splitlines()[0][:40]
            if snippet:
                body += f"\n{snippet}"

        push.send_to_all(session, {"title": f"⏰ {ev.title}", "body": body, "url": "/dashboard", "tag": tag})
        _mark_sent(session, tag)


def custom_reminder_times(ev: Event) -> list[tuple[dict, datetime]]:
    """行程的自訂提醒 → [(提醒, 觸發時間)]。整天行程的「提前」以當天 09:00 為基準。"""
    import json

    try:
        items = json.loads(ev.reminders or "[]")
    except ValueError:
        return []
    out = []
    base = ev.start_time.replace(hour=9, minute=0) if ev.all_day else ev.start_time
    for r in items if isinstance(items, list) else []:
        if not isinstance(r, dict):
            continue
        try:
            if r.get("mode") == "at":
                at = datetime.fromisoformat(str(r.get("at", ""))[:16])
            else:
                at = base - timedelta(minutes=int(r.get("minutes", 0)))
        except (ValueError, TypeError):
            continue
        out.append((r, at))
    return out


def _check_custom_reminders(session: Session, now: datetime) -> None:
    """行程裡自己設的提醒：到了時間推播（文字自訂，沒填就用標題）。"""
    events = session.exec(
        select(Event).where(Event.completed == False, Event.reminders != None)  # noqa: E711, E712
    ).all()
    for ev in events:
        if ev.start_time is None:
            continue
        for r, at in custom_reminder_times(ev):
            # 視窗 15 分鐘：主機剛開機不會補發很久以前的提醒
            if not (at <= now < at + timedelta(minutes=15)):
                continue
            tag = f"evr:{ev.id}:{r.get('id', '')}:{at.isoformat()}"
            if _already_sent(session, tag):
                continue
            text = str(r.get("text") or "").strip()
            when = "整天" if ev.all_day else f"{ev.start_time.month}/{ev.start_time.day} {_fmt_time(ev.start_time)}"
            if text:
                title, body = f"🔔 {text}", f"{ev.title}・{when}"
            else:
                title, body = f"🔔 {ev.title}", when
            push.send_to_all(session, {"title": title, "body": body, "url": f"/dashboard?event={ev.id}", "tag": tag})
            _mark_sent(session, tag)


def _check_daily_summary(session: Session, now: datetime) -> None:
    raw = push.get_setting(session, "daily_summary_time", "08:00").strip()
    if not raw:
        return
    try:
        hh, mm = (int(x) for x in raw.split(":"))
        target = dtime(hour=hh, minute=mm)
    except (ValueError, TypeError):
        return

    today = now.date()
    tag = f"daily:{today.isoformat()}"
    if now.time() < target or _already_sent(session, tag):
        return

    events = session.exec(
        select(Event).where(
            Event.completed == False,  # noqa: E712
            Event.is_task == False,  # noqa: E712
        )
    ).all()
    today_count = sum(1 for e in events if e.start_time and e.start_time.date() == today)
    overdue = sum(1 for e in events if e.start_time and e.start_time.date() < today)
    todos = len(
        session.exec(
            select(Event).where(
                Event.completed == False,  # noqa: E712
                Event.is_task == True,  # noqa: E712
            )
        ).all()
    )

    # 標記已送（就算內容為空也標記，才不會這一天一直重試）
    _mark_sent(session, tag)
    if today_count or overdue or todos:
        parts = [f"今天 {today_count} 件行程"]
        if overdue:
            parts.append(f"逾期 {overdue} 件")
        if todos:
            parts.append(f"待辦 {todos} 件")
        body = "・".join(parts)
        push.send_to_all(
            session, {"title": "☀️ 今日摘要", "body": body, "url": "/dashboard", "tag": tag}
        )


def _check_budget_overspend(session: Session, now: datetime) -> None:
    """本月支出超過預算就推播（總預算 + 各分類；每月每項只提醒一次）。"""
    budgets = session.exec(select(Budget)).all()
    if not budgets:
        return
    ym = f"{now.year:04d}{now.month:02d}"
    # 本月支出：總額 + 各分類
    txs = session.exec(
        select(Transaction).where(Transaction.kind == "expense")
    ).all()
    total = 0.0
    by_cat: dict[str, float] = {}
    for t in txs:
        if t.date and t.date.year == now.year and t.date.month == now.month:
            total += t.amount
            by_cat[t.category] = by_cat.get(t.category, 0) + t.amount

    for b in budgets:
        if b.amount <= 0:
            continue
        spent = total if b.category == "" else by_cat.get(b.category, 0)
        if spent <= b.amount:
            continue
        tag = f"budget:{b.category or 'overall'}:{ym}"
        if _already_sent(session, tag):
            continue
        label = "本月總支出" if b.category == "" else f"「{b.category}」"
        over = int(spent - b.amount)
        push.send_to_all(
            session,
            {
                "title": "💸 預算超支提醒",
                "body": f"{label}已超出預算 ${over:,}（{int(spent):,}/{int(b.amount):,}）",
                "url": "/ledger",
                "tag": tag,
            },
        )
        _mark_sent(session, tag)


def _check_subscriptions(session: Session, now: datetime) -> None:
    """到扣款日的訂閱自動記一筆支出，並推播通知（charge_due 會推進日期，不會重複）。"""
    from app.routers.subscriptions import charge_due

    for s, d in charge_due(session, now.date()):
        tag = f"sub:{s.id}:{d.isoformat()}"
        if _already_sent(session, tag):
            continue
        push.send_to_all(
            session,
            {
                "title": "🔁 已自動記帳",
                "body": f"{s.emoji} {s.name} ${int(s.amount):,}（{d.month}/{d.day}）",
                "url": "/ledger",
                "tag": tag,
            },
        )
        _mark_sent(session, tag)


def _check_usage_resets(session: Session, now: datetime) -> None:
    """每 15 分鐘看一次 Codex/Claude 用量；某窗格重置、且之前用超過門檻就推播。

    只在「之前用量高（被卡住過）」時提醒重置，避免每 5 小時／每週都被吵。
    讀用量本身不消耗對話額度。憑證缺失時安靜略過。
    """
    if now.minute % 15 != 0:
        return
    # 不管有沒有開提醒，都順便替 Codex / Claude 的登入 token 續期（還很新就不會連網）
    for mod in ("codex_usage", "claude_usage"):
        try:
            __import__(f"app.{mod}", fromlist=["x"]).refresh_if_needed()
        except Exception:  # noqa: BLE001
            pass
    if push.get_setting(session, "usage_reset_notify", "1") != "1":
        return
    try:
        threshold = float(push.get_setting(session, "usage_reset_threshold", "80"))
    except (ValueError, TypeError):
        threshold = 80.0

    checks: list[tuple] = []  # (provider, emoji, key, label, used, reset_val)

    try:
        from app import codex_usage

        cx = codex_usage.fetch_usage(session)
        for key, label, w in [
            ("primary", "5 小時", cx.get("primary")),
            ("secondary", "每週", cx.get("secondary")),
        ]:
            if w and w.get("used_percent") is not None:
                rv = w.get("reset_at")
                if rv is None and w.get("reset_after_seconds") is not None:
                    rv = (cx.get("fetched_at") or 0) + w["reset_after_seconds"]
                checks.append(("Codex", "🤖", key, label, w["used_percent"], rv))
    except Exception:  # noqa: BLE001
        pass

    try:
        from app import claude_usage

        cl = claude_usage.fetch_usage(session)
        wanted = {"five_hour": "5 小時", "seven_day": "每週"}
        for w in cl.get("windows") or []:
            if w.get("key") in wanted and w.get("used_percent") is not None:
                checks.append(("Claude", "✳️", w["key"], wanted[w["key"]], w["used_percent"], w.get("resets_at")))
    except Exception:  # noqa: BLE001
        pass

    for provider, emoji, key, label, used, reset_val in checks:
        skey = f"usage_state:{provider}:{key}"
        prev = push.get_setting(session, skey, "")
        if prev and reset_val is not None:
            try:
                p_reset_s, p_used_s = prev.split("|")
                p_reset = float(p_reset_s) if p_reset_s not in ("", "None") else None
                p_used = float(p_used_s)
            except (ValueError, TypeError):
                p_reset, p_used = None, None
            if p_reset is not None and reset_val > p_reset and p_used >= threshold:
                tag = f"usagereset:{provider}:{key}:{int(reset_val)}"
                if not _already_sent(session, tag):
                    push.send_to_all(
                        session,
                        {
                            "title": f"{emoji} {provider} 額度已重置",
                            "body": f"{label}額度重置了（之前用到 {int(p_used)}%），現在可以繼續用了。",
                            "url": "/dashboard",
                            "tag": tag,
                        },
                    )
                    _mark_sent(session, tag)
        push.set_setting(session, skey, f"{reset_val}|{round(float(used), 1)}")


def _check_property_reminders(session: Session, now: datetime) -> None:
    """身家財產的重要日期（保固到期、保費、牌照稅、驗車…）：照提前天數、前 7／3／1 天、當天推播；
    會重複的事項逾期沒處理，每 7 天再提醒一次。每天設定的時間之後送，同一件同一天只送一次。"""
    import json

    from app.models import PropertyItem
    from app.routers.possessions import date_state, remind_settings

    cfg = remind_settings(session)
    if not cfg["enabled"]:
        return
    try:
        hh, mm = (int(x) for x in cfg["time"].split(":"))
    except ValueError:
        hh, mm = 9, 0
    if now.time() < dtime(hour=hh, minute=mm):
        return
    today = now.date()
    due: list[tuple[str, str, str]] = []  # (tag, 一行說明, 標題用 emoji)
    emoji = {"insurance": "🛡️", "car": "🚗", "motorcycle": "🛵", "valuable": "💎",
             "electronics": "📱", "house": "🏠", "other": "📦"}
    for it in session.exec(select(PropertyItem).where(PropertyItem.status == "active")).all():
        try:
            dates = json.loads(it.dates or "[]")
        except ValueError:
            continue
        for d in dates if isinstance(dates, list) else []:
            if not isinstance(d, dict):
                continue
            remind = d.get("remind_days", 30)
            if not isinstance(remind, int) or remind < 0:
                continue
            st = date_state(d, today)
            left = st["days_left"]
            if left is None:
                continue
            repeat = d.get("repeat", "none") != "none"
            hit = left in {remind, 7, 3, 1, 0} and left <= remind
            if left < 0 and repeat and (-left) % 7 == 0:
                hit = True  # 逾期沒處理（例如保費），每週再提醒
            if not hit:
                continue
            tag = f"prop:{it.id}:{d.get('id')}:{d.get('date')}:{left}"
            if _already_sent(session, tag):
                continue
            when = "今天到期" if left == 0 else (f"已逾期 {-left} 天" if left < 0 else f"還有 {left} 天")
            dt = d.get("date", "")
            md = f"{int(dt[5:7])}/{int(dt[8:10])}" if len(dt) >= 10 else dt
            due.append((tag, f"{emoji.get(it.kind, '📦')} {it.name}｜{d.get('label')} {when}（{md}）", emoji.get(it.kind, "📦")))
    if not due:
        return
    for tag, _, _ in due:
        _mark_sent(session, tag)
    if len(due) == 1:
        title, body = "⏰ 財產提醒", due[0][1]
    else:
        title = f"⏰ {len(due)} 件財產／保險事項要注意"
        body = "\n".join(x[1] for x in due[:4]) + (f"\n…還有 {len(due) - 4} 件" if len(due) > 4 else "")
    push.send_to_all(session, {"title": title, "body": body, "url": "/property", "tag": f"prop-day:{today.isoformat()}"})


def _check_travel_reminders(session: Session, now: datetime) -> None:
    """旅遊：免費取消期限（前 3／1 天、當天）、出發前 7 天和前一天、旅途中每天早上的行程。"""
    from app.models import Trip, TripCheck, TripItem, TripStay

    today = now.date()
    trips = {t.id: t for t in session.exec(select(Trip)).all() if t.status != "cancelled"}
    if not trips:
        return
    msgs: list[tuple[str, str, str, str]] = []  # (tag, title, body, url)
    if now.time() >= dtime(hour=9):
        for s in session.exec(select(TripStay).where(TripStay.free_cancel == True)).all():  # noqa: E712
            if s.trip_id not in trips or not s.cancel_deadline or s.status not in ("booked", "favorite", "backup"):
                continue
            left = (s.cancel_deadline - today).days
            if left not in (3, 1, 0):
                continue
            when = "今天截止" if left == 0 else ("明天截止" if left == 1 else f"還有 {left} 天")
            md = f"{s.cancel_deadline.month}/{s.cancel_deadline.day}"
            msgs.append((f"trip-cancel:{s.id}:{s.cancel_deadline}:{left}", f"🏨 免費取消期限 {when}",
                         f"{s.hotel}{f'（{s.room}）' if s.room else ''}｜{md} 前可免費取消，"
                         + ("要改行程或退訂記得在期限前處理" if s.status == "booked" else "這是備案／首選，留不留記得在期限前決定"),
                         f"/travel/{s.trip_id}?tab=stays"))
        for t in trips.values():
            if not t.start_date:
                continue
            left = (t.start_date - today).days
            if left not in (7, 1):
                continue
            checks = session.exec(select(TripCheck).where(TripCheck.trip_id == t.id, TripCheck.share_id == None)).all()  # noqa: E711
            undone = [c.title for c in checks if not c.done]
            booked = session.exec(select(TripStay).where(TripStay.trip_id == t.id, TripStay.status == "booked")).first()
            bits = [f"行前清單還有 {len(undone)} 項沒準備" if undone else "行前清單都準備好了 ✓"]
            if not booked:
                bits.append("住宿還沒標「已訂」")
            when = "明天出發" if left == 1 else f"還有 {left} 天出發"
            msgs.append((f"trip-depart:{t.id}:{t.start_date}:{left}", f"{t.emoji} {t.name} {when}！",
                         "；".join(bits) + (f"\n例如：{'、'.join(undone[:3])}" if undone else ""), f"/travel/{t.id}?tab=checklist"))
    if now.time() >= dtime(hour=8):
        for t in trips.values():
            if not t.start_date or not t.active_plan_id:
                continue
            end = t.end_date or t.start_date
            if not (t.start_date <= today <= end):
                continue
            items = session.exec(select(TripItem).where(TripItem.trip_id == t.id, TripItem.plan_id == t.active_plan_id,
                                                        TripItem.day == today, TripItem.parent_id.is_(None))).all()
            if not items:
                continue
            items.sort(key=lambda i: (i.start_time or "99:99", i.sort))
            n = (today - t.start_date).days + 1
            body = "、".join(f"{i.start_time} {i.title}".strip() for i in items[:5]) + (f"…等 {len(items)} 項" if len(items) > 5 else "")
            msgs.append((f"trip-day:{t.id}:{today}", f"📍 {t.name} 第 {n} 天", body, f"/travel/{t.id}?tab=itinerary"))
    for tag, title, body, url in msgs:
        if _already_sent(session, tag):
            continue
        _mark_sent(session, tag)
        push.send_to_all(session, {"title": title, "body": body, "url": url, "tag": tag})


def _tick() -> None:
    now = _now_local()
    with Session(engine) as session:
        try:
            _check_event_reminders(session, now)
            _check_custom_reminders(session, now)
            _check_daily_summary(session, now)
            _check_budget_overspend(session, now)
            _check_subscriptions(session, now)
            _check_new_free_games(session, now)
            _check_usage_resets(session, now)
            _check_property_reminders(session, now)
            _check_travel_reminders(session, now)
            if now.minute == 0:  # 每小時整點清一次舊標記
                _prune(session)
        except Exception as exc:  # noqa: BLE001
            print("scheduler tick error:", str(exc)[:200])


def _run() -> None:
    while not _stop.is_set():
        _tick()
        # 每 5 秒檢查一次停止旗標，最多睡 60 秒
        for _ in range(12):
            if _stop.wait(5):
                return


def start() -> None:
    global _thread
    if _thread and _thread.is_alive():
        return
    _stop.clear()
    _thread = threading.Thread(target=_run, name="dispatch-scheduler", daemon=True)
    _thread.start()


def stop() -> None:
    _stop.set()
