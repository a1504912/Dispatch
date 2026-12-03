import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { deleteTripFile, ensureNotebook, uploadTripFile } from "../../api/travel";
import { authUrl } from "../../api/client";
import { Empty, btnSoft, card, errMsg, fileUrl, pastedImages, prepImage, useGuest } from "./ui";

const size = (n) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

export default function Files({ trip, onChange }) {
  const navigate = useNavigate();
  const guest = useGuest();
  const [busy, setBusy] = useState("");
  const [drag, setDrag] = useState(false);
  const images = trip.files.filter((f) => f.mime.startsWith("image/"));
  const docs = trip.files.filter((f) => !f.mime.startsWith("image/"));

  async function upload(list) {
    const files = [...list];
    if (!files.length) return;
    let out = null;
    try {
      for (let i = 0; i < files.length; i++) {
        setBusy(`上傳中 ${i + 1}/${files.length}…`);
        out = await uploadTripFile(trip.id, await prepImage(files[i]), "trip");
      }
      if (out) onChange(out);
    } catch (e) {
      window.alert(errMsg(e));
    } finally {
      setBusy("");
    }
  }
  async function remove(f) {
    if (!window.confirm(`刪除「${f.name}」？`)) return;
    onChange(await deleteTripFile(f.id));
  }

  return (
    <div className="space-y-4" onPaste={(e) => upload(pastedImages(e))}>
      <label
        onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => { e.preventDefault(); setDrag(false); upload(e.dataTransfer.files); }}
        className={`flex cursor-pointer flex-col items-center justify-center gap-1 rounded-2xl border-2 border-dashed px-4 py-8 text-center transition ${drag ? "border-indigo-400 bg-indigo-50" : "border-slate-200 bg-white hover:border-indigo-300"}`}
      >
        <span className="text-3xl">📎</span>
        <span className="text-sm font-semibold text-slate-600">{busy || "機票、訂房確認、保險單、截圖…拖進來、Ctrl+V 貼上，或點這裡選檔"}</span>
        <span className="text-xs text-slate-400">第一張照片會當旅程封面</span>
        <input type="file" multiple className="hidden" onChange={(e) => { upload(e.target.files); e.target.value = ""; }} />
      </label>

      {!guest && <div className={`${card} flex flex-wrap items-center gap-2`}>
        <span className="text-sm text-slate-600">📒 訂房信、聊天截圖這類也可以丟進這趟的記事本（可以加密）</span>
        <div className="flex-1" />
        {trip.notebook_exists ? (
          <button onClick={() => navigate(`/notes?nb=${trip.notebook_id}`)} className={`${btnSoft} px-3 py-1.5 text-xs`}>打開記事本</button>
        ) : (
          <button onClick={async () => onChange(await ensureNotebook(trip.id))} className={`${btnSoft} px-3 py-1.5 text-xs`}>建立記事本</button>
        )}
      </div>}

      {trip.files.length === 0 ? (
        <Empty icon="🗂️" title="還沒有檔案">訂好機票、飯店後把確認信截圖丟進來，出國時打開就有，不用翻信箱。</Empty>
      ) : (
        <>
          {images.length > 0 && (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {images.map((f) => (
                <div key={f.id} className="group relative overflow-hidden rounded-xl bg-slate-100 ring-1 ring-slate-100">
                  <a href={fileUrl(f)} target="_blank" rel="noreferrer"><img src={fileUrl(f)} alt="" loading="lazy" className="aspect-[4/3] w-full object-cover" /></a>
                  <p className="truncate px-2 py-1 text-[11px] text-slate-500">{f.name}</p>
                  <button onClick={() => remove(f)} className="absolute right-1.5 top-1.5 rounded bg-black/50 px-1.5 text-xs text-white sm:opacity-0 sm:group-hover:opacity-100">✕</button>
                </div>
              ))}
            </div>
          )}
          {docs.length > 0 && (
            <div className={`${card} divide-y divide-slate-50 p-0`}>
              {docs.map((f) => (
                <div key={f.id} className="flex items-center gap-3 px-4 py-2.5">
                  <span className="text-2xl">{f.mime.includes("pdf") ? "📄" : "📎"}</span>
                  <a href={fileUrl(f)} target="_blank" rel="noreferrer" className="min-w-0 flex-1 truncate text-sm font-semibold text-slate-700 hover:text-indigo-600">{f.name}</a>
                  <span className="shrink-0 text-xs text-slate-400">{size(f.size)}</span>
                  <a href={authUrl(`${f.url}?download=1`)} className="shrink-0 text-xs text-indigo-600">下載</a>
                  <button onClick={() => remove(f)} className="shrink-0 text-xs text-slate-300 hover:text-rose-500">✕</button>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
