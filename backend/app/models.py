from datetime import date, datetime
from enum import Enum
from typing import Optional

from sqlmodel import Field, SQLModel


class AgentStatus(str, Enum):
    active = "active"
    idle = "idle"
    disabled = "disabled"


class Agent(SQLModel, table=True):
    """An AI employee that tasks can be dispatched to."""

    id: Optional[int] = Field(default=None, primary_key=True)
    name: str
    role: str = ""
    model: str = ""
    system_prompt: str = ""
    status: AgentStatus = Field(default=AgentStatus.idle)
    created_at: datetime = Field(default_factory=datetime.utcnow)


class Category(SQLModel, table=True):
    """使用者自訂的行程分類（工作、家裡、出遊…）。"""

    id: Optional[int] = Field(default=None, primary_key=True)
    name: str
    color: str = "#6366f1"
    created_at: datetime = Field(default_factory=datetime.utcnow)


class Event(SQLModel, table=True):
    """A calendar event, optionally assigned to an agent."""

    id: Optional[int] = Field(default=None, primary_key=True)
    title: str
    start_time: datetime
    end_time: datetime
    description: str = ""
    agent_id: Optional[int] = Field(default=None, foreign_key="agent.id")
    color: str = "#3788d8"
    completed: bool = False
    # 整天活動（Google all-day；end_time 慣例上是「隔天 00:00」不含）
    all_day: bool = False
    # 附加圖片：image 存第一張，images 存全部（JSON 陣列），thumb 存很小的縮圖（列表用）
    image: Optional[str] = None
    images: Optional[str] = None
    thumb: Optional[str] = None
    # 分類（可為空）
    category_id: Optional[int] = Field(default=None, foreign_key="category.id")
    # 來源：local（在 Dispatch 建立）/ google（從 Google 拉進來）
    source: str = "local"
    # 對應的 Google 日曆事件 id（未同步則為 None）
    google_event_id: Optional[str] = Field(default=None, index=True)
    # 待辦事項（無特定日期，不進行事曆、不同步 Google）
    is_task: bool = False
    # 附加連結（JSON 陣列，例：["https://..."]）
    links: Optional[str] = None
    # 附加檔案（JSON 陣列 [{name,type,data(base64 data URL)}]；列表不回傳，開單筆才載）
    files: Optional[str] = None
    # 對應的記事本（可空）；記事本刪除時會自動解除
    notebook_id: Optional[int] = None
    # 自訂提醒（JSON 陣列）：[{"id","mode":"before|at","minutes":60,"at":"YYYY-MM-DDTHH:MM","text":"提醒文字"}]
    # before＝開始前幾分鐘（整天行程以當天 09:00 為基準）；at＝指定時間；text 空白就用標題
    reminders: Optional[str] = None
    # 列表用的摘要（存檔時自動算，見檔案最下面的 _event_media_summary）：
    # 讓總覽列表完全不用讀原圖／檔案那幾 MB 的 base64
    image_count: Optional[int] = None
    file_count: Optional[int] = None
    thumb_v: Optional[str] = None  # 縮圖版本（內容變了就變，給瀏覽器快取用）


class Subtask(SQLModel, table=True):
    """主行程底下的小明細（可打勾的子任務）。"""

    id: Optional[int] = Field(default=None, primary_key=True)
    event_id: int = Field(foreign_key="event.id", index=True)
    title: str
    done: bool = False
    # 明細自己的到期日；設了就會延到那天顯示（未設 = 跟主項同一天）
    due_date: Optional[date] = None
    # 這項明細專屬的照片（JSON 陣列，和主行程的圖片分開存）
    images: Optional[str] = None
    created_at: datetime = Field(default_factory=datetime.utcnow)


class Settlement(SQLModel, table=True):
    """分帳結算/還款。direction: in（對方還你）/ out（你還對方）。"""

    id: Optional[int] = Field(default=None, primary_key=True)
    member_id: int = Field(foreign_key="ledgermember.id", index=True)
    amount: float = 0
    direction: str = "in"  # in / out
    date: date
    method: str = "none"  # income / offset / expense / none（怎麼記進帳）
    account_id: Optional[int] = Field(default=None, foreign_key="account.id")
    note: str = ""
    transaction_id: Optional[int] = Field(default=None, foreign_key="transaction.id")
    # 沖銷支出橫跨不同分類時會拆成多筆，其餘幾筆的 id（JSON 陣列）
    extra_tx_ids: Optional[str] = None
    # 指定還哪幾筆分帳（JSON 陣列的 split bill id）；空＝從最早的開始抵
    bill_ids: Optional[str] = None
    created_at: datetime = Field(default_factory=datetime.utcnow)


class GoogleCredential(SQLModel, table=True):
    """單一列（id=1）存放 Google OAuth token。"""

    id: Optional[int] = Field(default=None, primary_key=True)
    access_token: str = ""
    refresh_token: str = ""
    expiry: Optional[datetime] = None
    email: str = ""


class LedgerCategory(SQLModel, table=True):
    """記帳分類（可自訂名稱、emoji；分支出/收入）。"""

    id: Optional[int] = Field(default=None, primary_key=True)
    kind: str = "expense"  # expense / income
    name: str
    emoji: str = "📦"
    sort: int = 0
    # 次分類：指向主分類的 id；主分類本身 parent_id 為 None
    parent_id: Optional[int] = Field(default=None, foreign_key="ledgercategory.id")
    created_at: datetime = Field(default_factory=datetime.utcnow)


class Budget(SQLModel, table=True):
    """每月預算。category 為空＝總預算；否則為某主分類的預算。每月重複套用。"""

    id: Optional[int] = Field(default=None, primary_key=True)
    category: str = ""  # "" = 總預算
    amount: float = 0  # 每月上限
    created_at: datetime = Field(default_factory=datetime.utcnow)


class Account(SQLModel, table=True):
    """記帳帳戶（現金／銀行／信用卡…），有初始餘額；目前餘額由交易算出。"""

    id: Optional[int] = Field(default=None, primary_key=True)
    name: str
    emoji: str = "💰"
    initial: float = 0  # 初始餘額
    sort: int = 0
    # 次分類：指向主分類（帳戶類型）的 id；主分類本身 parent_id 為 None
    parent_id: Optional[int] = Field(default=None, foreign_key="account.id")
    # 不計入總資產（例如「上繳款」這類代管/待付款項）
    exclude_from_total: bool = False
    # 信用卡帳單：結帳日（0＝月底）、繳款日（0＝沒設定，只顯示月份）
    card_close_day: int = 0
    card_due_day: int = 0
    # 外幣帳戶（外幣現金錢包）：幣別代碼（MOP、JPY…）；空＝台幣。餘額照樣用台幣算，外幣數量看交易的 fx_amount
    currency: str = ""
    # 外幣錢包的起始外幣數量（原本手上就有的）；它的台幣成本放在 initial
    initial_fx: float = 0
    created_at: datetime = Field(default_factory=datetime.utcnow)


class LedgerMember(SQLModel, table=True):
    """分帳的常用成員（朋友、室友…）。「我」是隱含的，不存在這張表。"""

    id: Optional[int] = Field(default=None, primary_key=True)
    name: str
    emoji: str = "🙂"
    created_at: datetime = Field(default_factory=datetime.utcnow)


class SplitBill(SQLModel, table=True):
    """一筆分帳。shares 存每個參與者分攤的金額（JSON）。"""

    id: Optional[int] = Field(default=None, primary_key=True)
    title: str
    total: float
    date: date
    category: str = ""
    payer: str = "self"  # "self"（我付）或成員 id 字串
    method: str = "equal"  # equal 平均 / exact 各自指定 / shares 份數
    # JSON: [{"who": "self"|"<member_id>", "value": <分攤金額>}]
    shares: str = ""
    note: str = ""
    settled: bool = False  # 這筆是否已結清（Phase 2b 用）
    # 反方向的帳（例：對方先幫我付）要抵掉對方哪幾筆分帳（JSON 陣列的 bill id）；空＝從最早的開始抵
    offset_ids: Optional[str] = None
    created_at: datetime = Field(default_factory=datetime.utcnow)


class Transaction(SQLModel, table=True):
    """記帳的一筆收支。"""

    id: Optional[int] = Field(default=None, primary_key=True)
    kind: str = "expense"  # expense（支出）/ income（收入）
    amount: float = 0  # 正數金額
    category: str = ""  # 主分類名稱，例：飲食、交通
    subcategory: str = ""  # 次分類名稱，例：早餐、午餐（可空）
    note: str = ""
    date: date  # 這筆的日期
    account: str = ""  # 帳戶名稱（顯示用；正式關聯看 account_id）
    account_id: Optional[int] = Field(default=None, foreign_key="account.id")  # 支出/收入/轉出的帳戶
    to_account_id: Optional[int] = Field(default=None, foreign_key="account.id")  # 轉帳的轉入帳戶
    event_id: Optional[int] = Field(default=None, foreign_key="event.id")  # 連結的行程
    split_bill_id: Optional[int] = Field(default=None, foreign_key="splitbill.id")  # 記帳時建立的分帳
    installments: int = 1  # 信用卡分期期數（amount 是總額；1＝一次付清）
    # 用外幣付的：外幣金額（正數）＋幣別；amount 仍是換算後的台幣。換匯（轉入外幣錢包）也記在這裡＝換到多少外幣
    fx_amount: Optional[float] = None
    fx_currency: str = ""
    created_at: datetime = Field(default_factory=datetime.utcnow)


class Subscription(SQLModel, table=True):
    """週期性訂閱（Netflix、Spotify…），到扣款日自動記一筆支出。"""

    id: Optional[int] = Field(default=None, primary_key=True)
    name: str
    emoji: str = "🔁"
    amount: float = 0
    category: str = "訂閱"
    subcategory: str = ""
    account: str = ""  # 帳戶名稱（顯示用）
    account_id: Optional[int] = Field(default=None, foreign_key="account.id")
    cycle: str = "monthly"  # monthly（每月）/ yearly（每年）
    day: int = 1  # 每月幾號 / 每年的「日」
    month: int = 1  # 每年扣款的月份（cycle=yearly 才用）
    next_date: date  # 下次要自動記帳的日期（記完就往後推一個週期）
    active: bool = True
    note: str = ""
    created_at: datetime = Field(default_factory=datetime.utcnow)


class Invoice(SQLModel, table=True):
    """從財政部電子發票平台（手機條碼載具）拉回來的一張發票。"""

    id: Optional[int] = Field(default=None, primary_key=True)
    inv_num: str = Field(index=True, unique=True)  # 發票號碼，例：AB12345678
    inv_date: date  # 開立日期
    seller_name: str = ""  # 賣方名稱
    seller_ban: str = ""  # 賣方統編
    amount: float = 0  # 總金額
    card_type: str = ""  # 載具類別（3J0002=手機條碼）
    status: str = ""  # 發票狀態（原始字串）
    donatable: bool = False  # 是否可捐贈（尚在可歸戶期）
    detail: str = ""  # 明細品項（JSON 陣列，之後才抓）
    # 若已把這張發票記成一筆支出，指向那筆 transaction
    transaction_id: Optional[int] = Field(default=None, foreign_key="transaction.id")
    synced_at: datetime = Field(default_factory=datetime.utcnow)


class Notebook(SQLModel, table=True):
    """記事本的一個「專案」（像 LINE 的一個聊天室，自己記給自己）。"""

    id: Optional[int] = Field(default=None, primary_key=True)
    name: str
    emoji: str = "📒"
    hidden: bool = False  # 隱藏：平常不列出，要連點標題 5 下才看得到
    pinned: bool = False  # 置頂
    category: str = ""  # 分類（自由輸入，例：工作、生活）；空＝未分類
    # 加密記事本：內容在瀏覽器用密碼加密後才送來，主機只存亂碼，主機無法解密
    encrypted: bool = False
    enc_salt: str = ""  # PBKDF2 的 salt（base64，非機密）
    enc_check: str = ""  # 用密碼加密的固定字串，用來驗證密碼對不對
    created_at: datetime = Field(default_factory=datetime.utcnow)
    updated_at: datetime = Field(default_factory=datetime.utcnow)  # 最後一則的時間，用來排序


class NoteItem(SQLModel, table=True):
    """記事本裡的一則：文字 / 照片 / 影片 / 檔案 / 連結。照片影片檔存在硬碟，不進資料庫。"""

    id: Optional[int] = Field(default=None, primary_key=True)
    notebook_id: int = Field(foreign_key="notebook.id", index=True)
    kind: str = "text"  # text / image / video / file / link / topic（事件）/ enc
    text: str = ""  # 文字內容，或照片/影片的說明；事件：第一行標題、其餘是說明
    # 事件底下的內容（照片、連結、說明…）指向那則事件；一般內容是 None
    parent_id: Optional[int] = Field(default=None, index=True)
    media_path: Optional[str] = None  # backend/data/notes/ 底下的檔名
    media_name: str = ""  # 原始檔名
    media_type: str = ""  # MIME
    media_size: int = 0
    meta: Optional[str] = None  # 連結預覽 JSON：{url, title, description, image}
    created_at: datetime = Field(default_factory=datetime.utcnow)


class HealthLog(SQLModel, table=True):
    """健康紀錄：體重／喝水／飲食／運動，用 kind 區分，同一張表。"""

    id: Optional[int] = Field(default=None, primary_key=True)
    kind: str  # weight（體重）/ water（喝水）/ food（飲食）/ exercise（運動）
    date: date  # 這筆屬於哪一天
    time: str = ""  # HH:MM（可空）
    # weight
    weight: Optional[float] = None  # 公斤
    # water
    amount: Optional[int] = None  # 毫升
    # food / exercise 共用
    name: str = ""  # 食物名稱 或 運動名稱
    meal: str = ""  # breakfast/lunch/dinner/snack（飲食用）
    calories: Optional[int] = None  # 飲食攝取 或 運動消耗 大卡
    duration: Optional[int] = None  # 運動時長（分鐘）
    note: str = ""
    created_at: datetime = Field(default_factory=datetime.utcnow)


class PriceProject(SQLModel, table=True):
    """比價專案：想買的一樣東西（電腦、螢幕…），底下放多個候選品牌/報價。"""

    id: Optional[int] = Field(default=None, primary_key=True)
    name: str
    emoji: str = "🛒"
    note: str = ""
    status: str = "shopping"  # shopping（未購買）/ bought（已購買）
    sort: int = 0
    # 已購買時記錄：買了哪個候選（可空，非強制外鍵）、最終品牌、最終價格、購買日
    bought_option_id: Optional[int] = None
    bought_brand: str = ""
    bought_price: Optional[float] = None
    bought_date: Optional[date] = None
    created_at: datetime = Field(default_factory=datetime.utcnow)


class PriceOption(SQLModel, table=True):
    """比價專案底下的一個候選（某品牌/型號的報價）。"""

    id: Optional[int] = Field(default=None, primary_key=True)
    project_id: int = Field(foreign_key="priceproject.id", index=True)
    brand: str = ""  # 品牌
    name: str = ""  # 型號/品名
    price: Optional[float] = None  # 價格
    url: str = ""  # 商品連結
    store: str = ""  # 通路（PChome、露天…）
    image: Optional[str] = None  # 商品預覽圖網址
    condition: str = ""  # new（新品）/ used（二手）/ ""（不明）
    note: str = ""
    sort: int = 0
    created_at: datetime = Field(default_factory=datetime.utcnow)


class InvestTrade(SQLModel, table=True):
    """一筆股票買進／賣出。持股、均價、已實現損益都由交易依時間順序算出（平均成本法）。"""

    id: Optional[int] = Field(default=None, primary_key=True)
    date: date
    code: str = Field(index=True)  # 股票代號，例：2330、0050
    name: str = ""
    side: str = "buy"  # buy / sell
    shares: float = 0  # 股數（1 張 = 1000 股）
    price: float = 0  # 成交價
    fee: float = 0  # 手續費
    tax: float = 0  # 證交稅（賣出才有）
    cash_account_id: Optional[int] = Field(default=None, foreign_key="account.id")  # 交割帳戶
    ledger: bool = True  # 是否自動同步到記帳
    tx_main_id: Optional[int] = None  # 自動產生的轉帳
    tx_pl_id: Optional[int] = None  # 自動產生的投資收益／損失
    note: str = ""
    created_at: datetime = Field(default_factory=datetime.utcnow)


class InvestDividend(SQLModel, table=True):
    """股利：現金股利（記成收入）與股票股利（配股，加股數、成本 0）。"""

    id: Optional[int] = Field(default=None, primary_key=True)
    date: date
    code: str = Field(index=True)
    name: str = ""
    cash: float = 0  # 現金股利（實拿金額）
    stock_shares: float = 0  # 配股股數
    cash_account_id: Optional[int] = Field(default=None, foreign_key="account.id")
    ledger: bool = True
    tx_id: Optional[int] = None
    note: str = ""
    created_at: datetime = Field(default_factory=datetime.utcnow)


class Setting(SQLModel, table=True):
    """通用 key-value 設定（存 VAPID 金鑰、通知偏好等）。"""

    key: str = Field(primary_key=True)
    value: str = ""


class PushSubscription(SQLModel, table=True):
    """一台裝置的 Web Push 訂閱資訊。"""

    id: Optional[int] = Field(default=None, primary_key=True)
    endpoint: str = Field(index=True, unique=True)
    p256dh: str = ""
    auth: str = ""
    ua: str = ""  # 瀏覽器 User-Agent，方便使用者辨識是哪台裝置
    created_at: datetime = Field(default_factory=datetime.utcnow)


class SentNotification(SQLModel, table=True):
    """已送出的通知標記，用來去重複（同一件事不重複提醒）。"""

    tag: str = Field(primary_key=True)
    created_at: datetime = Field(default_factory=datetime.utcnow)


# ---------- 自媒體 ----------
class MediaPillar(SQLModel, table=True):
    """自媒體主題方向（content pillar）：帳號固定經營的題材。

    target_ratio 是這個主題應佔的發文比例（0-100），數據分析拿來比對實際比例。
    """

    id: Optional[int] = Field(default=None, primary_key=True)
    name: str
    description: str = ""
    audience: str = ""
    tone: str = ""
    color: str = "#2a78d6"
    target_ratio: int = 0
    created_at: datetime = Field(default_factory=datetime.utcnow)


class MediaPost(SQLModel, table=True):
    """一篇自媒體貼文：從點子、草稿、排程到已發佈。"""

    id: Optional[int] = Field(default=None, primary_key=True)
    title: str
    body: str = ""
    # instagram / facebook / threads / youtube / tiktok / x / blog / other
    platform: str = "instagram"
    # idea / draft / scheduled / published
    status: str = Field(default="idea", index=True)
    pillar_id: Optional[int] = Field(default=None, index=True)
    tags: str = ""  # 逗號分隔
    scheduled_at: Optional[datetime] = None
    published_at: Optional[datetime] = None
    url: str = ""
    # 圖片（JSON 陣列 data URL；列表不回傳，開單篇才載）與列表用小縮圖
    images: Optional[str] = None
    thumb: Optional[str] = None
    created_at: datetime = Field(default_factory=datetime.utcnow)
    updated_at: datetime = Field(default_factory=datetime.utcnow)


class MediaMetric(SQLModel, table=True):
    """貼文成效的一次記錄。數字是從平台後台抄的累計值，最新一筆＝目前總數。"""

    id: Optional[int] = Field(default=None, primary_key=True)
    post_id: int = Field(index=True)
    recorded_at: datetime = Field(default_factory=datetime.utcnow)
    views: int = 0
    likes: int = 0
    comments: int = 0
    shares: int = 0
    saves: int = 0
    followers_gained: int = 0


class WorkCase(SQLModel, table=True):
    """廠商紀錄的「案子」：一間公司（工作）一個案子，換工作就開新案子，舊的可封存。"""

    id: Optional[int] = Field(default=None, primary_key=True)
    name: str
    emoji: str = "🏢"
    note: str = ""
    archived: bool = False
    sort: int = 0
    created_at: datetime = Field(default_factory=datetime.utcnow)


class WorkTable(SQLModel, table=True):
    """案子底下的分類（例：客戶聯繫單、PU客戶、版本更新），欄位可自訂。"""

    id: Optional[int] = Field(default=None, primary_key=True)
    case_id: int = Field(foreign_key="workcase.id", index=True)
    name: str
    emoji: str = "📋"
    # 欄位定義 JSON：[{"key": "c1", "label": "名稱", "masked": false, "pinned": false, "hidden": false}]
    # masked＝畫面先遮住（例如密碼）；pinned＝顯示在清單；hidden＝不顯示
    columns: str = "[]"
    sort: int = 0
    created_at: datetime = Field(default_factory=datetime.utcnow)


class WorkRow(SQLModel, table=True):
    """分類裡的一筆資料，內容是 JSON {欄位 key: 文字}。"""

    id: Optional[int] = Field(default=None, primary_key=True)
    table_id: int = Field(foreign_key="worktable.id", index=True)
    data: str = "{}"
    sort: int = 0
    created_at: datetime = Field(default_factory=datetime.utcnow)
    updated_at: datetime = Field(default_factory=datetime.utcnow)


class PropertyItem(SQLModel, table=True):
    """身家財產：保險、汽機車、貴重物品、3C 家電、房產…

    各類別專屬欄位（保險公司、車牌、序號…）放 fields JSON；自訂欄位放 extra；
    重要日期（保固到期、繳費、牌照稅、驗車…）放 dates JSON，排程會照提前天數推播提醒。
    """

    id: Optional[int] = Field(default=None, primary_key=True)
    kind: str = "other"  # insurance / car / motorcycle / valuable / electronics / house / other
    name: str
    status: str = "active"  # active（使用中）/ sold / cancelled / scrapped / ended
    purchase_date: Optional[date] = None  # 購買日；保險＝生效日
    purchase_price: Optional[float] = None
    current_value: Optional[float] = None  # 目前估值（不填就用購買價估）
    fields: str = "{}"  # {欄位 key: 值}
    extra: str = "[]"  # [{"label": "...", "value": "..."}]
    # [{"id","label","date":"YYYY-MM-DD","repeat":"none|monthly|quarterly|halfyear|yearly|2years",
    #   "remind_days":30,"done":false,"note":"","history":[{"date","done_at"}]}]
    dates: str = "[]"
    note: str = ""
    created_at: datetime = Field(default_factory=datetime.utcnow)
    updated_at: datetime = Field(default_factory=datetime.utcnow)


class PropertyFile(SQLModel, table=True):
    """財產的附件：照片、保單 PDF、發票、保固卡…（檔案存硬碟 data/property/）。"""

    id: Optional[int] = Field(default=None, primary_key=True)
    item_id: int = Field(foreign_key="propertyitem.id", index=True)
    path: str
    name: str = ""
    mime: str = ""
    size: int = 0
    created_at: datetime = Field(default_factory=datetime.utcnow)


_Date = date  # 欄位名稱也叫 date，型別另外取名，免得被欄位預設值蓋掉


class TxDraft(SQLModel, table=True):
    """暫存的記帳：先記金額、付款方式，分類／分帳之後再整理；整理完才真的存成一筆記帳（不影響餘額、支出）。"""

    id: Optional[int] = Field(default=None, primary_key=True)
    kind: str = "expense"
    amount: float = 0  # 台幣（退款是負的）
    account_id: Optional[int] = None
    date: Optional[_Date] = None
    note: str = ""
    category: str = ""
    subcategory: str = ""
    event_id: Optional[int] = None
    fx_amount: Optional[float] = None
    fx_currency: str = ""
    created_at: datetime = Field(default_factory=datetime.utcnow)


class QuickEntry(SQLModel, table=True):
    """手機通知自動記帳收到的一則（iPhone 捷徑：錢包感應、LINE Pay、銀行 App 通知…）。

    status：recorded（已記帳）/ pending（待確認）/ ignored（不像付款，略過）/
            duplicate（跟剛剛那筆重複，略過）/ undone（已復原）/ error
    """

    id: Optional[int] = Field(default=None, primary_key=True)
    source: str = ""  # 捷徑送來的來源名稱，例：wallet、LINE、國泰世華
    raw_text: str = ""
    kind: str = "expense"
    amount: Optional[float] = None
    merchant: str = ""
    category: str = ""
    subcategory: str = ""
    account_id: Optional[int] = None
    status: str = "pending"
    message: str = ""  # 給使用者看的處理說明（例：「沿用上次全家的分類」）
    tx_id: Optional[int] = None
    created_at: datetime = Field(default_factory=datetime.utcnow)


# ---------- 旅遊規劃 ----------
class Trip(SQLModel, table=True):
    """一趟旅程。有日期時會在行事曆建一個整天行程（分類「旅遊」），記帳選這個行程就算進這趟的花費。"""

    id: Optional[int] = Field(default=None, primary_key=True)
    name: str
    destination: str = ""  # 目的地（例：澳門）
    emoji: str = "🧳"
    start_date: Optional[date] = None
    end_date: Optional[date] = None
    status: str = "planning"  # planning 規劃中 / ready 準備好了 / done 已結束 / cancelled 取消
    budget: Optional[float] = None  # 總預算（台幣）
    budget_split: str = "{}"  # 各分類預算（台幣）{"交通": 8000, "住宿": 12000, ...}
    currency: str = "TWD"  # 當地幣別
    fx_rate: Optional[float] = None  # 1 單位當地幣 = 幾台幣
    travelers: int = 1
    lat: Optional[float] = None  # 目的地座標（天氣、地圖）
    lon: Optional[float] = None
    country: str = ""  # 國家代碼（MO、JP…）
    event_id: Optional[int] = None  # 行事曆上的整天行程
    notebook_id: Optional[int] = None  # 對應的記事本（放訂房確認、截圖）
    sync_items: bool = False  # 有時間的行程細項也排進行事曆
    active_plan_id: Optional[int] = None  # 主方案
    note: str = ""
    created_at: datetime = Field(default_factory=datetime.utcnow)
    updated_at: datetime = Field(default_factory=datetime.utcnow)


class TripPlan(SQLModel, table=True):
    """行程方案（Plan A、Plan B 雨天版…）：同一趟旅程可以排好幾套，隨時切換主方案、並排比較。"""

    id: Optional[int] = Field(default=None, primary_key=True)
    trip_id: int = Field(index=True)
    name: str = "Plan A"
    note: str = ""
    sort: int = 0
    created_at: datetime = Field(default_factory=datetime.utcnow)


class TripItem(SQLModel, table=True):
    """行程細項：某個方案某一天的一個安排。parent_id 有值＝那一項的備案（雨天、客滿、太累時改去）。"""

    id: Optional[int] = Field(default=None, primary_key=True)
    trip_id: int = Field(index=True)
    plan_id: int = Field(index=True)
    day: Optional[date] = None  # 空＝還沒排日期
    start_time: str = ""  # HH:MM
    end_time: str = ""
    title: str
    kind: str = "spot"  # spot 景點 / food 美食 / shopping 購物 / activity 活動 / transport 交通 / hotel 住宿 / other
    place_id: Optional[int] = None
    parent_id: Optional[int] = None
    backup_reason: str = ""  # 備案原因：雨天、客滿…
    cost: Optional[float] = None  # 預估花費
    cost_local: bool = False  # True＝金額是當地幣
    booked: bool = False  # 已預約／已買票
    done: bool = False
    url: str = ""
    address: str = ""
    note: str = ""
    sort: int = 0
    event_id: Optional[int] = None  # 同步到行事曆的行程
    lat: Optional[float] = None  # 地圖座標（從地址查，或在地圖上拖曳修正）
    lon: Optional[float] = None
    created_at: datetime = Field(default_factory=datetime.utcnow)


class TripPlace(SQLModel, table=True):
    """想去的地方（景點、美食、購物…）：可以篩選、排進行程。"""

    id: Optional[int] = Field(default=None, primary_key=True)
    trip_id: int = Field(index=True)
    name: str
    kind: str = "spot"
    area: str = ""  # 區域（氹仔、澳門半島…）
    tags: str = "[]"  # ["室內", "夜景", ...]
    priority: int = 2  # 1 一定要去 / 2 想去 / 3 有空再去
    status: str = "want"  # want 想去 / planned 已排入 / visited 去過了 / skip 不去了
    est_cost: Optional[float] = None
    cost_local: bool = False
    duration_min: Optional[int] = None  # 建議停留（分鐘）
    open_hours: str = ""
    indoor: bool = False  # 室內（雨天備案用）
    rating: Optional[float] = None  # 網路評分
    url: str = ""
    address: str = ""
    note: str = ""
    sort: int = 0
    lat: Optional[float] = None
    lon: Optional[float] = None
    created_at: datetime = Field(default_factory=datetime.utcnow)


class TripStay(SQLModel, table=True):
    """住宿比較：一個候選（飯店＋房型）。可設首選／備案（Plan B）／已訂／淘汰。"""

    id: Optional[int] = Field(default=None, primary_key=True)
    trip_id: int = Field(index=True)
    hotel: str
    room: str = ""  # 房型
    area: str = ""
    platform: str = ""  # Agoda、Booking、官網…
    check_in: Optional[date] = None
    check_out: Optional[date] = None
    price_total: Optional[float] = None  # 總價
    price_local: bool = False  # True＝金額是當地幣
    beds: str = ""  # 床型
    size: Optional[float] = None  # 坪數／平方公尺
    capacity: Optional[int] = None  # 可住幾人
    breakfast: bool = False
    free_cancel: bool = False
    cancel_deadline: Optional[date] = None  # 免費取消期限
    pay_at_hotel: bool = False  # 到店付款
    rating: Optional[float] = None  # 評分（10 分制）
    distance: str = ""  # 交通（離景點、步行幾分鐘）
    url: str = ""
    pros: str = ""
    cons: str = ""
    note: str = ""
    status: str = "candidate"  # candidate 候選 / favorite 首選 / backup 備案 / booked 已訂 / rejected 淘汰
    tx_id: Optional[int] = None  # 已記帳的那一筆
    sort: int = 0
    lat: Optional[float] = None
    lon: Optional[float] = None
    created_at: datetime = Field(default_factory=datetime.utcnow)


class TripCheck(SQLModel, table=True):
    """行前清單：證件、行李、出發前待辦。"""

    id: Optional[int] = Field(default=None, primary_key=True)
    trip_id: int = Field(index=True)
    title: str
    section: str = "其他"  # 證件、金錢、電子、衣物…
    done: bool = False
    sort: int = 0
    share_id: Optional[int] = Field(default=None, index=True)  # 分享連結的人自己的清單；空＝我的
    created_at: datetime = Field(default_factory=datetime.utcnow)


class TripFile(SQLModel, table=True):
    """旅程的檔案：機票、訂房確認、房型照片、景點照片…（存硬碟 data/travel/）。owner：trip / stay / place。"""

    id: Optional[int] = Field(default=None, primary_key=True)
    trip_id: int = Field(index=True)
    owner: str = "trip"
    owner_id: Optional[int] = None
    path: str
    name: str = ""
    mime: str = ""
    size: int = 0
    created_at: datetime = Field(default_factory=datetime.utcnow)


# ---------- 行程存檔時順便算列表摘要 ----------
def event_media_summary(ev) -> tuple[int, int, str | None]:
    import json as _json
    import zlib as _zlib

    def _n(raw):
        try:
            arr = _json.loads(raw) if raw else []
        except (ValueError, TypeError):
            return 0
        return len(arr) if isinstance(arr, list) else 0

    imgs = _n(ev.images) or (1 if ev.image else 0)
    files = _n(ev.files)
    tv = f"{_zlib.crc32(ev.thumb.encode()) & 0xFFFFFFFF:x}" if ev.thumb else None
    return imgs, files, tv


def _event_media_summary(mapper, connection, target):  # noqa: ARG001
    target.image_count, target.file_count, target.thumb_v = event_media_summary(target)


from sqlalchemy import event as _sa_event  # noqa: E402

_sa_event.listen(Event, "before_insert", _event_media_summary)
_sa_event.listen(Event, "before_update", _event_media_summary)


class TripShare(SQLModel, table=True):
    """旅程分享連結：拿到連結的人只能看／改這一趟（行程、景點、住宿、文件），看不到記帳、預算和我的清單。"""

    id: Optional[int] = Field(default=None, primary_key=True)
    trip_id: int = Field(index=True)
    token: str = Field(index=True, unique=True)
    name: str = ""  # 給誰的（例：亮）
    can_edit: bool = True  # False＝只能看
    last_seen: Optional[datetime] = None
    created_at: datetime = Field(default_factory=datetime.utcnow)
