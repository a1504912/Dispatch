import { memo, useEffect, useMemo, useRef, useState } from "react";

/*
 * 表格（像 Excel）：
 * - 欄位：拖曳標題換順序、拉右邊線改寬度（雙擊自動）、點標題排序、凍結左邊的欄、每欄篩選
 * - 格子：點一下選取、雙擊／Enter／直接打字修改、方向鍵／Tab 移動、Ctrl+C 複製、Ctrl+V 貼上、Delete 清空（可復原）
 * - 欄位順序、寬度存在主機（每台電腦打開都一樣）；排序、凍結、密度存在這台瀏覽器
 */

const ROWNUM_W = 52;
const EDITED = { key: "__edited", label: "🕒 最後編輯", virtual: true };
const ls = {
  get(k, d) {
    try {
      const v = localStorage.getItem(k);
      return v == null ? d : JSON.parse(v);
    } catch {
      return d;
    }
  },
  set(k, v) {
    try {
      localStorage.setItem(k, JSON.stringify(v));
    } catch {
      /* 無痕模式 */
    }
  },
};

function defaultWidth(col, first) {
  if (col.virtual) return 130;
  if (first) return 200;
  const n = [...(col.label || "")].length;
  return Math.min(240, Math.max(110, n * 14 + 56));
}

const NUM_RE = /^-?[\d,]+(\.\d+)?$/;
function cmp(a, b) {
  const x = String(a ?? "").trim();
  const y = String(b ?? "").trim();
  if (!x && !y) return 0;
  if (!x) return 1; // 空的永遠排最後
  if (!y) return -1;
  if (NUM_RE.test(x) && NUM_RE.test(y)) return Number(x.replace(/,/g, "")) - Number(y.replace(/,/g, ""));
  return x.localeCompare(y, "zh-Hant", { numeric: true, sensitivity: "base" });
}

let measureCtx = null;
function textWidth(text, font) {
  if (!measureCtx) measureCtx = document.createElement("canvas").getContext("2d");
  measureCtx.font = font;
  return measureCtx.measureText(text).width;
}

/* 改一格：浮在格子上的編輯框。Enter 存並往下、Tab 存並往右、Shift+Enter 換行、Esc 取消、點別處也存 */
function CellEditor({ value, init, onSave, onCancel }) {
  const [v, setV] = useState(init != null ? init : value);
  const done = useRef(false);
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    if (init != null) el.setSelectionRange(el.value.length, el.value.length);
    else el.select();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  function finish(move) {
    if (done.current) return;
    done.current = true;
    onSave(v, move);
  }
  return (
    <textarea
      ref={ref}
      value={v}
      rows={Math.min(8, Math.max(1, v.split("\n").length))}
      onChange={(e) => setV(e.target.value)}
      onMouseDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onBlur={() => finish(null)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Escape") {
          done.current = true;
          onCancel();
        } else if (e.key === "Enter" && !e.shiftKey) {
          e.preventDefault();
          finish("down");
        } else if (e.key === "Tab") {
          e.preventDefault();
          finish(e.shiftKey ? "left" : "right");
        }
      }}
      className="absolute left-0 top-0 z-40 block min-h-full w-full min-w-[260px] resize rounded-md border-2 border-indigo-500 bg-white px-2 py-1.5 text-[13px] leading-snug text-slate-800 shadow-xl outline-none"
    />
  );
}

/* 一列（memo：選取別的格子時其他列不用重畫） */
const GridRow = memo(function GridRow({ row, index, cols, widths, lefts, frozen, selKey, editKey, editInit, revealed, density, wrap, dragKey, fmtEdited, onCellDown, onCellDouble, onSave, onCancel, onOpenRow, onReveal }) {
  const pad = density === "compact" ? "py-1" : "py-2";
  const zebra = index % 2 ? "bg-slate-50" : "bg-white";
  return (
    <tr className="group">
      <td
        className={`sticky left-0 z-[6] border-b border-r border-slate-100 ${zebra} px-1 text-center align-top text-[11px] tabular-nums text-slate-400 group-hover:bg-indigo-50`}
        style={{ width: ROWNUM_W, minWidth: ROWNUM_W }}
      >
        <button onClick={() => onOpenRow(row)} className={`w-full rounded ${pad} hover:bg-white hover:text-indigo-600`} title="整筆編輯／刪除">
          <span className="group-hover:hidden">{index + 1}</span>
          <span className="hidden group-hover:inline">✏️</span>
        </button>
      </td>
      {cols.map((c, ci) => {
        const isSel = selKey === c.key;
        const isEdit = editKey === c.key;
        const v = c.virtual ? fmtEdited(row.updated_at) : row.data[c.key] || "";
        const fz = ci < frozen;
        const shown = c.masked && v && !revealed.has(`${row.id}|${c.key}`);
        return (
          <td
            key={c.key}
            data-k={`${row.id}|${c.key}`}
            onMouseDown={(e) => onCellDown(e, row, c)}
            onDoubleClick={() => onCellDouble(row, c)}
            title={!isEdit && !c.masked && v.length > 18 ? v : undefined}
            className={`relative border-b border-slate-100 px-2.5 ${pad} align-top text-[13px] ${
              fz ? `sticky z-[5] ${zebra} group-hover:bg-indigo-50` : "group-hover:bg-indigo-50/60"
            } ${ci === frozen - 1 ? "border-r border-r-slate-200 shadow-[4px_0_6px_-4px_rgba(15,23,42,0.15)]" : ""} ${ci === 0 ? "font-semibold text-slate-800" : c.virtual ? "text-xs text-slate-400" : "text-slate-700"} ${
              dragKey === c.key ? "opacity-40" : ""
            } ${c.virtual ? "cursor-default" : "cursor-cell"}`}
            style={{ width: widths[c.key], minWidth: widths[c.key], maxWidth: widths[c.key], left: fz ? lefts[ci] : undefined, boxShadow: isSel && !isEdit ? "inset 0 0 0 2px #6366f1" : undefined }}
          >
            {isEdit ? (
              <CellEditor value={v} init={editInit} onSave={(nv, move) => onSave(row, c, nv, move)} onCancel={onCancel} />
            ) : shown ? (
              <span className="flex min-w-0 items-center gap-1 overflow-hidden">
                <button onMouseDown={(e) => e.stopPropagation()} onClick={() => onReveal(row.id, c.key)} className="shrink-0 rounded px-0.5 text-xs text-slate-400 hover:bg-white hover:text-indigo-600" title="顯示">👁</button>
                <span className="truncate tracking-wider text-slate-400">••••••</span>
              </span>
            ) : v ? (
              <span className={`block ${wrap ? "whitespace-pre-wrap break-words" : "truncate"}`}>{wrap ? v : v.replace(/\n/g, "  ")}</span>
            ) : (
              <span className="text-slate-200">—</span>
            )}
          </td>
        );
      })}
      <td className="border-b border-slate-100" />
    </tr>
  );
});

/* 標題的選單 */
function HeaderMenu({ menu, col, isFirstCol, frozenHere, sort, onClose, actions }) {
  const ref = useRef(null);
  useEffect(() => {
    const off = (e) => !ref.current?.contains(e.target) && onClose();
    const esc = (e) => e.key === "Escape" && onClose();
    setTimeout(() => window.addEventListener("mousedown", off), 0);
    window.addEventListener("keydown", esc);
    return () => {
      window.removeEventListener("mousedown", off);
      window.removeEventListener("keydown", esc);
    };
  }, [onClose]);
  const item = "flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[13px] text-slate-700 hover:bg-slate-100";
  const left = Math.max(8, Math.min(menu.x, window.innerWidth - 220));
  return (
    <div ref={ref} className="fixed z-[60] w-52 rounded-xl bg-white p-1.5 shadow-2xl ring-1 ring-slate-200" style={{ left, top: menu.y }}>
      <p className="truncate px-2.5 pb-1 pt-0.5 text-[11px] font-bold text-slate-400">{col.label}</p>
      <button className={item} onClick={() => actions.sort("asc")}>↑ 由小到大{sort?.key === col.key && sort.dir === "asc" && " ✓"}</button>
      <button className={item} onClick={() => actions.sort("desc")}>↓ 由大到小{sort?.key === col.key && sort.dir === "desc" && " ✓"}</button>
      {sort?.key === col.key && <button className={item} onClick={() => actions.sort(null)}>✕ 取消排序</button>}
      <div className="my-1 h-px bg-slate-100" />
      <button className={item} onClick={actions.filter}>🔍 篩選這一欄</button>
      {!col.virtual && (
        <>
          <button className={item} onClick={() => actions.move(-1)}>⇤ 往左移</button>
          <button className={item} onClick={() => actions.move(1)}>⇥ 往右移</button>
        </>
      )}
      <button className={item} onClick={actions.freeze}>{frozenHere ? "🧊 取消凍結" : "🧊 凍結到這一欄"}</button>
      <button className={item} onClick={actions.autosize}>↔ 自動調整寬度</button>
      {!col.virtual && (
        <>
          <div className="my-1 h-px bg-slate-100" />
          <button className={item} onClick={actions.rename}>✎ 重新命名</button>
          <button className={item} onClick={actions.mask}>{col.masked ? "🔓 不要遮住" : "🔒 遮住內容（密碼）"}</button>
          {!isFirstCol && <button className={item} onClick={actions.hide}>🙈 隱藏這一欄</button>}
        </>
      )}
    </div>
  );
}

export default function DataGrid({ table, rows, showEmpty, setShowEmpty, onSaveValue, onSaveColumns, onOpenRow, onAddRow, fmtEdited, copyText }) {
  const tid = table.id;
  const [localCols, setLocalCols] = useState(null); // 拖曳／改寬度時先畫出來，主機存好再換回正式的
  useEffect(() => setLocalCols(null), [table.columns]);
  const allCols = localCols || table.columns;

  const [sort, setSortState] = useState(() => ls.get(`dispatch.grid.sort.${tid}`, null));
  const [frozen, setFrozenState] = useState(() => ls.get(`dispatch.grid.frozen.${tid}`, 1));
  const [density, setDensityState] = useState(() => ls.get("dispatch.grid.density", "normal"));
  const [wrap, setWrapState] = useState(() => ls.get("dispatch.grid.wrap", false));
  useEffect(() => {
    setSortState(ls.get(`dispatch.grid.sort.${tid}`, null));
    setFrozenState(ls.get(`dispatch.grid.frozen.${tid}`, 1));
    setFilters({});
    setSel(null);
    setEdit(null);
  }, [tid]);
  const setSort = (v) => { setSortState(v); ls.set(`dispatch.grid.sort.${tid}`, v); };
  const setFrozen = (v) => { setFrozenState(v); ls.set(`dispatch.grid.frozen.${tid}`, v); };
  const setDensity = (v) => { setDensityState(v); ls.set("dispatch.grid.density", v); };
  const setWrap = (v) => { setWrapState(v); ls.set("dispatch.grid.wrap", v); };

  const [filters, setFilters] = useState({});
  const [showFilters, setShowFilters] = useState(false);
  const [sel, setSel] = useState(null); // {rowId, key}
  const [edit, setEdit] = useState(null); // {rowId, key, init}
  const [revealed, setRevealed] = useState(() => new Set());
  const [drag, setDrag] = useState(null); // 拖曳中的欄 key
  const [dropAt, setDropAt] = useState(null); // {key, side}
  const [liveW, setLiveW] = useState({}); // 拉寬度中的即時寬度
  const [menu, setMenu] = useState(null); // {key, x, y}
  const [toast, setToast] = useState(null); // {text, undo}
  const boxRef = useRef(null);
  const filterRefs = useRef({});
  const moveByKey = useRef(false);

  // 要顯示的欄：沒隱藏、（不顯示空白欄時）這些資料裡有值；第一欄一定顯示
  const cols = useMemo(() => {
    const first = allCols[0]?.key;
    const vis = allCols.filter((c) => !c.hidden && (showEmpty || c.key === first || rows.some((r) => (r.data[c.key] || "").trim())));
    return [...vis, EDITED];
  }, [allCols, rows, showEmpty]);
  const widths = useMemo(() => Object.fromEntries(cols.map((c, i) => [c.key, liveW[c.key] || c.width || defaultWidth(c, i === 0)])), [cols, liveW]);
  const fz = Math.min(frozen, cols.length - 1);
  const lefts = useMemo(() => {
    const out = [];
    let x = ROWNUM_W;
    cols.forEach((c, i) => {
      out[i] = x;
      if (i < fz) x += widths[c.key];
    });
    return out;
  }, [cols, widths, fz]);

  const view = useMemo(() => {
    const fs = Object.entries(filters).filter(([, v]) => v.trim()).map(([k, v]) => [k, v.trim().toLowerCase()]);
    let rs = fs.length
      ? rows.filter((r) => fs.every(([k, q]) => (k === EDITED.key ? fmtEdited(r.updated_at) : r.data[k] || "").toLowerCase().includes(q)))
      : rows;
    if (sort?.key) {
      const get = (r) => (sort.key === EDITED.key ? r.updated_at || "" : r.data[sort.key] || "");
      rs = [...rs].sort((a, b) => {
        const d = cmp(get(a), get(b));
        // 空的永遠在最後，不管升降冪
        if (!String(get(a)).trim() || !String(get(b)).trim()) return d;
        return sort.dir === "desc" ? -d : d;
      });
    }
    return rs;
  }, [rows, filters, sort, fmtEdited]);

  function flash(text, undo = null) {
    setToast({ text, undo });
    clearTimeout(flash.t);
    flash.t = setTimeout(() => setToast(null), undo ? 6000 : 1800);
  }

  async function saveCols(next) {
    setLocalCols(next);
    try {
      await onSaveColumns(next);
    } catch (e) {
      setLocalCols(null);
      window.alert(`欄位設定沒存成功：${e?.response?.data?.detail || e.message}`);
    }
  }
  function reorder(dragKey, targetKey, side) {
    if (!dragKey || dragKey === targetKey) return;
    const rest = allCols.filter((c) => c.key !== dragKey);
    const moving = allCols.find((c) => c.key === dragKey);
    let idx = rest.findIndex((c) => c.key === targetKey);
    if (idx < 0) idx = rest.length;
    else if (side === "after") idx += 1;
    saveCols([...rest.slice(0, idx), moving, ...rest.slice(idx)]);
  }
  function moveCol(key, dir) {
    const vis = cols.filter((c) => !c.virtual);
    const i = vis.findIndex((c) => c.key === key);
    const target = vis[i + dir];
    if (target) reorder(key, target.key, dir > 0 ? "after" : "before");
  }

  // ---- 選取、移動、編輯 ----
  const editable = (c) => c && !c.virtual;
  function cellAt(rowId, key) {
    const r = view.find((x) => x.id === rowId);
    const c = cols.find((x) => x.key === key);
    return r && c ? { r, c } : null;
  }
  function move(dir, from = sel) {
    if (!from) return;
    const ri = view.findIndex((r) => r.id === from.rowId);
    const ci = cols.findIndex((c) => c.key === from.key);
    if (ri < 0 || ci < 0) return;
    let r = ri;
    let c = ci;
    if (dir === "up") r = Math.max(0, ri - 1);
    if (dir === "down") r = Math.min(view.length - 1, ri + 1);
    if (dir === "left") c = Math.max(0, ci - 1);
    if (dir === "right") c = Math.min(cols.length - 1, ci + 1);
    moveByKey.current = true;
    setSel({ rowId: view[r].id, key: cols[c].key });
  }
  useEffect(() => {
    if (!sel || !moveByKey.current) return;
    moveByKey.current = false;
    const el = boxRef.current?.querySelector(`[data-k="${CSS.escape(`${sel.rowId}|${sel.key}`)}"]`);
    el?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [sel]);

  async function saveCell(row, c, value, { undoText } = {}) {
    const prev = row.data[c.key] || "";
    if (value === prev) return;
    try {
      await onSaveValue(row, c.key, value);
      if (undoText) flash(undoText, () => onSaveValue({ ...row, data: { ...row.data, [c.key]: value } }, c.key, prev));
    } catch (e) {
      window.alert(`儲存失敗：${e?.response?.data?.detail || e.message}`);
    }
  }

  function onKeyDown(e) {
    if (edit || !sel) return;
    const k = e.key;
    const mod = e.ctrlKey || e.metaKey;
    if (k === "ArrowUp" || k === "ArrowDown" || k === "ArrowLeft" || k === "ArrowRight") {
      e.preventDefault();
      move(k.slice(5).toLowerCase());
    } else if (k === "Tab") {
      e.preventDefault();
      move(e.shiftKey ? "left" : "right");
    } else if (k === "Enter" || k === "F2") {
      e.preventDefault();
      if (editable(cellAt(sel.rowId, sel.key)?.c)) setEdit({ ...sel, init: null });
    } else if (k === "Escape") {
      setSel(null);
    } else if ((k === "Delete" || k === "Backspace") && !mod) {
      const hit = cellAt(sel.rowId, sel.key);
      if (hit && editable(hit.c) && (hit.r.data[hit.c.key] || "")) {
        e.preventDefault();
        saveCell(hit.r, hit.c, "", { undoText: `已清空「${hit.c.label}」` });
      }
    } else if (k === "Process" || e.keyCode === 229) {
      const hit = cellAt(sel.rowId, sel.key);
      if (editable(hit?.c)) setEdit({ ...sel, init: null });
    } else if (k.length === 1 && !mod && !e.altKey) {
      const hit = cellAt(sel.rowId, sel.key);
      if (editable(hit?.c)) {
        e.preventDefault();
        setEdit({ ...sel, init: k }); // 直接打字＝取代內容
      }
    }
  }
  function onCopy(e) {
    if (edit || !sel || window.getSelection()?.toString()) return;
    const hit = cellAt(sel.rowId, sel.key);
    if (!hit) return;
    const v = hit.c.virtual ? fmtEdited(hit.r.updated_at) : hit.r.data[hit.c.key] || "";
    e.clipboardData.setData("text/plain", v);
    e.preventDefault();
    flash(`已複製「${hit.c.label}」`);
  }
  function onPaste(e) {
    if (edit || !sel) return;
    const hit = cellAt(sel.rowId, sel.key);
    if (!editable(hit?.c)) return;
    const text = e.clipboardData.getData("text/plain");
    if (text == null) return;
    e.preventDefault();
    saveCell(hit.r, hit.c, text.replace(/\r\n/g, "\n").replace(/\n$/, ""), { undoText: `已貼上到「${hit.c.label}」` });
  }

  // 傳給每一列的事件（用 ref 包住，memo 的列才不會每次都重畫）
  const h = useRef({});
  h.current.onCellDown = (e, row, c) => {
    if (e.button !== 0) return;
    if (edit && edit.rowId === row.id && edit.key === c.key) return; // 正在改這格
    setSel({ rowId: row.id, key: c.key }); // 正在改別格的話，編輯框失去焦點時會自動存
    requestAnimationFrame(() => boxRef.current?.focus({ preventScroll: true }));
  };
  h.current.onCellDouble = (row, c) => editable(c) && setEdit({ rowId: row.id, key: c.key, init: null });
  h.current.onSave = async (row, c, value, mv) => {
    setEdit(null);
    await saveCell(row, c, value);
    if (mv) move(mv, { rowId: row.id, key: c.key });
    else setSel({ rowId: row.id, key: c.key });
    requestAnimationFrame(() => boxRef.current?.focus({ preventScroll: true }));
  };
  h.current.onCancel = () => {
    setEdit(null);
    requestAnimationFrame(() => boxRef.current?.focus({ preventScroll: true }));
  };
  h.current.onReveal = (rowId, key) =>
    setRevealed((s) => {
      const n = new Set(s);
      n.add(`${rowId}|${key}`);
      return n;
    });
  const stable = useMemo(
    () => ({
      onCellDown: (...a) => h.current.onCellDown(...a),
      onCellDouble: (...a) => h.current.onCellDouble(...a),
      onSave: (...a) => h.current.onSave(...a),
      onCancel: () => h.current.onCancel(),
      onReveal: (...a) => h.current.onReveal(...a),
    }),
    []
  );

  // ---- 欄寬 ----
  function startResize(e, c) {
    e.preventDefault();
    e.stopPropagation();
    const x0 = e.clientX;
    const w0 = widths[c.key];
    let w = w0;
    const mv = (ev) => {
      w = Math.max(60, Math.min(1000, w0 + ev.clientX - x0));
      setLiveW((s) => ({ ...s, [c.key]: w }));
    };
    const up = () => {
      window.removeEventListener("mousemove", mv);
      window.removeEventListener("mouseup", up);
      document.body.style.cursor = "";
      if (Math.round(w) !== Math.round(w0) && !c.virtual) saveCols(allCols.map((x) => (x.key === c.key ? { ...x, width: Math.round(w) } : x)));
      setTimeout(() => setLiveW((s) => {
        const n = { ...s };
        if (c.virtual) return n;
        delete n[c.key];
        return n;
      }), 400);
    };
    document.body.style.cursor = "col-resize";
    window.addEventListener("mousemove", mv);
    window.addEventListener("mouseup", up);
  }
  function autosize(c) {
    const font = "13px ui-sans-serif, system-ui, 'Noto Sans TC', sans-serif";
    let w = textWidth(c.label, "600 12px ui-sans-serif, system-ui, sans-serif") + 64;
    for (const r of view.slice(0, 400)) {
      const v = c.virtual ? fmtEdited(r.updated_at) : c.masked ? "••••••" : (r.data[c.key] || "").split("\n")[0];
      w = Math.max(w, textWidth(v, font) + 30);
    }
    w = Math.round(Math.max(80, Math.min(520, w)));
    if (c.virtual) setLiveW((s) => ({ ...s, [c.key]: w }));
    else saveCols(allCols.map((x) => (x.key === c.key ? { ...x, width: w } : x)));
  }

  const menuCol = menu ? cols.find((c) => c.key === menu.key) : null;
  const menuIdx = menuCol ? cols.indexOf(menuCol) : -1;
  const activeFilters = Object.values(filters).filter((v) => v.trim()).length;
  const tableW = ROWNUM_W + cols.reduce((s, c) => s + widths[c.key], 0) + 48;
  const headH = density === "compact" ? 36 : 42;

  return (
    <div>
      {/* 工具列 */}
      <div className="mb-2 flex flex-wrap items-center gap-1.5 text-xs">
        <button onClick={() => setShowFilters((v) => !v)} className={`rounded-lg px-2.5 py-1.5 font-semibold ring-1 transition ${showFilters || activeFilters ? "bg-indigo-50 text-indigo-700 ring-indigo-200" : "bg-white text-slate-600 ring-slate-200 hover:bg-slate-50"}`}>
          🔍 篩選欄位{activeFilters ? `（${activeFilters}）` : ""}
        </button>
        {activeFilters > 0 && <button onClick={() => setFilters({})} className="px-1 text-slate-400 hover:text-slate-600">清除篩選</button>}
        {sort?.key && (
          <button onClick={() => setSort(null)} className="rounded-lg bg-amber-50 px-2.5 py-1.5 font-semibold text-amber-700 ring-1 ring-amber-200">
            排序：{cols.find((c) => c.key === sort.key)?.label || "?"} {sort.dir === "asc" ? "↑" : "↓"} ✕
          </button>
        )}
        <div className="flex rounded-lg bg-slate-100 p-0.5 font-semibold">
          {[["normal", "標準"], ["compact", "緊湊"]].map(([k, l]) => (
            <button key={k} onClick={() => setDensity(k)} className={`rounded-md px-2 py-1 ${density === k ? "bg-white text-slate-900 shadow-sm" : "text-slate-500"}`}>{l}</button>
          ))}
        </div>
        <button onClick={() => setWrap(!wrap)} className={`rounded-lg px-2.5 py-1.5 font-semibold ring-1 ${wrap ? "bg-indigo-50 text-indigo-700 ring-indigo-200" : "bg-white text-slate-600 ring-slate-200 hover:bg-slate-50"}`}>
          ↵ 長文字換行
        </button>
        <label className="flex cursor-pointer items-center gap-1 rounded-lg px-2 py-1.5 text-slate-500 ring-1 ring-slate-200">
          <input type="checkbox" checked={showEmpty} onChange={(e) => setShowEmpty(e.target.checked)} className="h-3 w-3 accent-indigo-600" />
          顯示空白欄位
        </label>
        <span className="ml-auto text-[11px] text-slate-400">拖曳標題換順序・拉標題右邊線改寬度・雙擊或直接打字修改・方向鍵移動・Ctrl+C／V</span>
      </div>

      <div
        ref={boxRef}
        tabIndex={0}
        onKeyDown={onKeyDown}
        onCopy={onCopy}
        onPaste={onPaste}
        className="relative max-h-[calc(100vh-330px)] min-h-[320px] overflow-auto rounded-xl bg-white outline-none ring-1 ring-slate-200 focus-visible:ring-2 focus-visible:ring-indigo-200"
      >
        <table className="border-separate border-spacing-0" style={{ width: tableW, tableLayout: "fixed" }}>
          <thead>
            <tr>
              <th className="sticky left-0 top-0 z-[30] border-b border-r border-slate-200 bg-slate-100" style={{ width: ROWNUM_W, minWidth: ROWNUM_W, height: headH }}>
                <span className="text-[10px] font-semibold text-slate-400">#</span>
              </th>
              {cols.map((c, ci) => {
                const isFz = ci < fz;
                const dz = dropAt?.key === c.key ? dropAt.side : null;
                const sorted = sort?.key === c.key ? sort.dir : null;
                return (
                  <th
                    key={c.key}
                    draggable={!c.virtual}
                    onDragStart={(e) => {
                      setDrag(c.key);
                      setMenu(null);
                      e.dataTransfer.effectAllowed = "move";
                      e.dataTransfer.setData("text/plain", c.key);
                    }}
                    onDragOver={(e) => {
                      if (!drag || c.virtual) return;
                      e.preventDefault();
                      const rc = e.currentTarget.getBoundingClientRect();
                      const side = e.clientX < rc.left + rc.width / 2 ? "before" : "after";
                      if (dropAt?.key !== c.key || dropAt?.side !== side) setDropAt({ key: c.key, side });
                    }}
                    onDragLeave={(e) => {
                      if (!e.currentTarget.contains(e.relatedTarget)) setDropAt((d) => (d?.key === c.key ? null : d));
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      reorder(drag, c.key, dropAt?.side || "before");
                      setDrag(null);
                      setDropAt(null);
                    }}
                    onDragEnd={() => {
                      setDrag(null);
                      setDropAt(null);
                    }}
                    className={`group/th sticky top-0 select-none border-b border-slate-200 bg-slate-100 p-0 text-left text-xs font-semibold text-slate-600 ${isFz ? "z-[25]" : "z-[20]"} ${ci === fz - 1 ? "border-r border-r-slate-300" : ""} ${drag === c.key ? "opacity-40" : ""} ${c.virtual ? "" : "cursor-grab active:cursor-grabbing"}`}
                    style={{
                      width: widths[c.key],
                      minWidth: widths[c.key],
                      maxWidth: widths[c.key],
                      height: headH,
                      left: isFz ? lefts[ci] : undefined,
                      boxShadow: dz === "before" ? "inset 3px 0 0 #6366f1" : dz === "after" ? "inset -3px 0 0 #6366f1" : undefined,
                    }}
                  >
                    <div className="flex h-full items-center gap-1 pl-2.5 pr-1">
                      {!c.virtual && <span className="shrink-0 text-[10px] text-slate-300 opacity-0 transition group-hover/th:opacity-100" title="拖曳換順序">⋮⋮</span>}
                      <button
                        onClick={() => setSort(sorted === "asc" ? { key: c.key, dir: "desc" } : sorted === "desc" ? null : { key: c.key, dir: "asc" })}
                        className="flex min-w-0 flex-1 items-center gap-1 text-left hover:text-indigo-700"
                        title="點一下排序（再點一下反過來）"
                      >
                        <span className="truncate">{c.label}</span>
                        {c.masked && <span className="shrink-0">🔒</span>}
                        {isFz && ci === fz - 1 && <span className="shrink-0 text-[10px]" title="凍結到這一欄">🧊</span>}
                        {sorted && <span className="shrink-0 text-indigo-600">{sorted === "asc" ? "↑" : "↓"}</span>}
                        {filters[c.key]?.trim() && <span className="shrink-0 text-indigo-600">🔍</span>}
                      </button>
                      <button
                        onClick={(e) => {
                          const rc = e.currentTarget.getBoundingClientRect();
                          setMenu(menu?.key === c.key ? null : { key: c.key, x: rc.left - 170, y: rc.bottom + 4 });
                        }}
                        className="shrink-0 rounded px-1 py-0.5 text-slate-400 opacity-0 transition hover:bg-white hover:text-slate-700 group-hover/th:opacity-100"
                        title="更多"
                      >
                        ▾
                      </button>
                    </div>
                    <span
                      draggable={false}
                      onMouseDown={(e) => startResize(e, c)}
                      onDoubleClick={(e) => { e.stopPropagation(); autosize(c); }}
                      onDragStart={(e) => { e.preventDefault(); e.stopPropagation(); }}
                      className="absolute right-0 top-0 z-10 h-full w-1.5 cursor-col-resize hover:bg-indigo-400"
                      title="拖曳改寬度・雙擊自動調整"
                    />
                  </th>
                );
              })}
              <th className="sticky top-0 z-[20] border-b border-slate-200 bg-slate-100 p-0" style={{ height: headH }}>
                <button
                  onClick={async () => {
                    const label = window.prompt("新增欄位名稱：");
                    if (label?.trim()) saveCols([...allCols, { key: "", label: label.trim() }]);
                  }}
                  className="h-full w-full text-sm font-bold text-slate-400 hover:bg-white hover:text-indigo-600"
                  title="新增欄位"
                >
                  ＋
                </button>
              </th>
            </tr>
            {(showFilters || activeFilters > 0) && (
              <tr>
                <th className="sticky left-0 z-[30] border-b border-r border-slate-200 bg-slate-50" style={{ top: headH }} />
                {cols.map((c, ci) => (
                  <th key={c.key} className={`sticky border-b border-slate-200 bg-slate-50 p-1 ${ci < fz ? "z-[25]" : "z-[20]"}`} style={{ top: headH, left: ci < fz ? lefts[ci] : undefined }}>
                    <input
                      ref={(el) => (filterRefs.current[c.key] = el)}
                      value={filters[c.key] || ""}
                      onChange={(e) => setFilters((f) => ({ ...f, [c.key]: e.target.value }))}
                      onKeyDown={(e) => e.stopPropagation()}
                      placeholder="篩選…"
                      className="w-full rounded-md border border-slate-200 bg-white px-1.5 py-1 text-xs font-normal outline-none focus:border-indigo-400"
                    />
                  </th>
                ))}
                <th className="sticky border-b border-slate-200 bg-slate-50" style={{ top: headH }} />
              </tr>
            )}
          </thead>
          <tbody>
            {view.map((r, i) => (
              <GridRow
                key={r.id}
                row={r}
                index={i}
                cols={cols}
                widths={widths}
                lefts={lefts}
                frozen={fz}
                selKey={sel?.rowId === r.id ? sel.key : null}
                editKey={edit?.rowId === r.id ? edit.key : null}
                editInit={edit?.rowId === r.id ? edit.init : null}
                revealed={revealed}
                density={density}
                wrap={wrap}
                dragKey={drag}
                fmtEdited={fmtEdited}
                onOpenRow={onOpenRow}
                {...stable}
              />
            ))}
          </tbody>
        </table>
        {view.length === 0 && <p className="py-10 text-center text-sm text-slate-400">沒有符合篩選的資料</p>}
        <button onClick={onAddRow} className="sticky left-0 block px-4 py-2.5 text-left text-sm font-semibold text-slate-400 hover:text-indigo-600">＋ 新增一筆</button>
      </div>
      <p className="mt-1.5 text-[11px] text-slate-400">
        {view.length === rows.length ? `${rows.length} 筆` : `${view.length} / ${rows.length} 筆`}
        ・{cols.length - 1} 欄{fz > 0 && `・凍結左邊 ${fz} 欄`}
        ・點左邊的編號可以整筆編輯或刪除
      </p>

      {menu && menuCol && (
        <HeaderMenu
          menu={menu}
          col={menuCol}
          isFirstCol={menuIdx === 0}
          frozenHere={fz === menuIdx + 1}
          sort={sort}
          onClose={() => setMenu(null)}
          actions={{
            sort: (dir) => { setSort(dir ? { key: menuCol.key, dir } : null); setMenu(null); },
            filter: () => {
              setShowFilters(true);
              setMenu(null);
              setTimeout(() => filterRefs.current[menuCol.key]?.focus(), 50);
            },
            move: (d) => { moveCol(menuCol.key, d); setMenu(null); },
            freeze: () => { setFrozen(fz === menuIdx + 1 ? 0 : menuIdx + 1); setMenu(null); },
            autosize: () => { autosize(menuCol); setMenu(null); },
            rename: () => {
              setMenu(null);
              const label = window.prompt("欄位名稱：", menuCol.label);
              if (label?.trim() && label.trim() !== menuCol.label) saveCols(allCols.map((x) => (x.key === menuCol.key ? { ...x, label: label.trim() } : x)));
            },
            mask: () => { saveCols(allCols.map((x) => (x.key === menuCol.key ? { ...x, masked: !x.masked } : x))); setMenu(null); },
            hide: () => {
              setMenu(null);
              if (window.confirm(`隱藏「${menuCol.label}」？資料會保留，可以在「⚙ 欄位」打開。`)) saveCols(allCols.map((x) => (x.key === menuCol.key ? { ...x, hidden: true } : x)));
            },
          }}
        />
      )}

      {toast && (
        <div className="fixed bottom-24 left-1/2 z-[70] flex -translate-x-1/2 items-center gap-3 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white shadow-xl md:bottom-8">
          {toast.text}
          {toast.undo && (
            <button
              onClick={async () => {
                const u = toast.undo;
                setToast(null);
                try {
                  await u();
                } catch {
                  window.alert("復原失敗");
                }
              }}
              className="rounded-md bg-white/15 px-2 py-0.5 text-xs hover:bg-white/25"
            >
              復原
            </button>
          )}
        </div>
      )}
    </div>
  );
}
