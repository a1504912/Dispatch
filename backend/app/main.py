from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.config import settings
from app.database import init_db
from app.routers import (
    accounts,
    agents,
    auth,
    budgets,
    categories,
    chat,
    claude,
    codex,
    events,
    games,
    google,
    health,
    holidays,
    invest,
    invoices,
    ledger_ai,
    ledger_categories,
    media,
    work,
    members,
    models,
    news,
    notes,
    prefs,
    pricing,
    quick_ledger,
    possessions,
    splitbills,
    push,
    schedule,
    settlements,
    subscriptions,
    subtasks,
    system,
    transactions,
    travel,
)
from app import scheduler

# 若前端已 build（frontend/dist 存在），後端會直接供應網頁 → VM 上只需跑 uvicorn
FRONTEND_DIST = Path(__file__).resolve().parent.parent.parent / "frontend" / "dist"


@asynccontextmanager
async def lifespan(app: FastAPI):
    init_db()
    scheduler.start()  # 背景通知排程
    yield
    scheduler.stop()


app = FastAPI(title="Dispatch API", version="0.1.0", lifespan=lifespan)


# 經 Cloudflare tunnel 對外時，後端回 5xx 會被 Cloudflare 換成它自己的錯誤訊息
# （"The origin web server returned an invalid or incomplete response..."），
# 真正原因就看不到了。所以一律把 5xx 改成 424，錯誤內容原封不動保留。
@app.exception_handler(StarletteHTTPException)
async def _http_exc_handler(request: Request, exc: StarletteHTTPException):
    status = 424 if exc.status_code >= 500 else exc.status_code
    return JSONResponse({"detail": exc.detail}, status_code=status, headers=getattr(exc, "headers", None))


@app.exception_handler(Exception)
async def _unhandled_exc_handler(request: Request, exc: Exception):
    # 程式沒預料到的錯誤：也用 424 帶出原因，方便看畫面就知道哪裡壞
    return JSONResponse({"detail": f"伺服器錯誤：{type(exc).__name__}: {str(exc)[:300]}"}, status_code=424)

# 不需要登入的路徑（登入本身、健康檢查、Google OAuth 回跳）
AUTH_EXEMPT_PATHS = {
    "/", "/api/health", "/api/auth/login", "/api/auth/status", "/api/google/callback",
    "/api/quick-ledger/hook",  # 手機通知自動記帳：不用登入，改用專屬金鑰（在 router 裡檢查）
}


# 注意：這個 middleware 要在 CORSMiddleware「之前」註冊，
# 401 回應才會帶 CORS 標頭（FastAPI 後加的 middleware 在外層）。
@app.middleware("http")
async def auth_middleware(request: Request, call_next):
    if not settings.auth_password:
        return await call_next(request)
    path = request.url.path
    # 只保護 API；網頁與靜態資源公開（登入頁本身也是網頁的一部分）
    if not path.startswith("/api"):
        return await call_next(request)
    # 旅程分享連結：不用登入，改用連結裡的 token（在 trip_share router 裡檢查，只碰得到那一趟）
    if request.method == "OPTIONS" or path in AUTH_EXEMPT_PATHS or path.startswith("/api/share/"):
        return await call_next(request)

    token = None
    header = request.headers.get("authorization", "")
    if header.startswith("Bearer "):
        token = header[7:]
    if not token:
        # 瀏覽器直接導頁的請求（如 Google OAuth 起點）改用 query string 帶 token
        token = request.query_params.get("token")

    if auth.verify_token(token):
        return await call_next(request)
    return JSONResponse({"detail": "未登入"}, status_code=401)


app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    # Also allow localhost and private LAN IPs on any port, so the frontend
    # works whether it's opened via localhost:5173 or http://192.168.x.x:5173.
    allow_origin_regex=(
        r"https?://("
        r"localhost|127\.0\.0\.1|"
        r"192\.168\.\d{1,3}\.\d{1,3}|"
        r"10\.\d{1,3}\.\d{1,3}\.\d{1,3}|"
        r"172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}|"
        r"100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3}|"  # Tailscale (100.64/10)
        r"[\w-]+\.[\w-]+\.ts\.net"  # Tailscale MagicDNS
        r")(:\d+)?"
    ),
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# 文字類回應（JSON、網頁、JS）gzip 壓縮：筆數多了以後，列表資料小 5～10 倍
from app.gzip_mw import SelectiveGZipMiddleware  # noqa: E402

app.add_middleware(SelectiveGZipMiddleware)

app.include_router(auth.router)
app.include_router(agents.router)
app.include_router(chat.router)
app.include_router(schedule.router)
app.include_router(events.router)
app.include_router(models.router)
app.include_router(google.router)
app.include_router(categories.router)
app.include_router(subtasks.router)
app.include_router(news.router)
app.include_router(games.router)
app.include_router(push.router)
app.include_router(transactions.router)
app.include_router(ledger_categories.router)
app.include_router(ledger_ai.router)
app.include_router(quick_ledger.router)
from app.routers import tx_drafts  # noqa: E402

app.include_router(tx_drafts.router)
app.include_router(members.router)
app.include_router(splitbills.router)
app.include_router(accounts.router)
app.include_router(budgets.router)
app.include_router(settlements.router)
app.include_router(system.router)
app.include_router(invoices.router)
app.include_router(subscriptions.router)
app.include_router(pricing.router)
app.include_router(codex.router)
app.include_router(claude.router)
app.include_router(health.router)
app.include_router(notes.router)
app.include_router(holidays.router)
app.include_router(invest.router)
app.include_router(media.router)
app.include_router(work.router)
app.include_router(prefs.router)
app.include_router(possessions.router)
app.include_router(travel.router)
from app.routers import trip_share  # noqa: E402

app.include_router(trip_share.owner_router)
app.include_router(trip_share.router)


@app.get("/api/health")
def health():
    return {"status": "ok"}


if FRONTEND_DIST.exists():
    # 部署模式：後端直接供應前端網頁（SPA fallback 到 index.html）
    class _HashedAssets(StaticFiles):
        """assets 檔名帶內容雜湊（改版就換檔名），瀏覽器可以放心快取一年，不用每次重新確認。"""

        async def get_response(self, path, scope):
            resp = await super().get_response(path, scope)
            if resp.status_code == 200:
                resp.headers["Cache-Control"] = "public, max-age=31536000, immutable"
            return resp

    app.mount("/assets", _HashedAssets(directory=FRONTEND_DIST / "assets"), name="assets")

    @app.get("/{full_path:path}")
    async def serve_spa(full_path: str):
        candidate = FRONTEND_DIST / full_path
        if full_path and candidate.is_file():
            return FileResponse(candidate)
        # index.html 每次都向主機確認（按「立即更新」後才會拿到新版）
        return FileResponse(FRONTEND_DIST / "index.html", headers={"Cache-Control": "no-cache"})

else:

    @app.get("/")
    def root():
        return {"service": "dispatch-api", "status": "ok"}
