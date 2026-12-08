import client from "./client";

// 分享連結模式：同一套畫面，API 前綴換成 /api/share/{token}（後端只讓它碰那一趟）
let SHARE_TOKEN = null;
export function setShareToken(t) {
  SHARE_TOKEN = t || null;
}
export const isShareMode = () => !!SHARE_TOKEN;
const base = () => (SHARE_TOKEN ? `/api/share/${SHARE_TOKEN}` : "/api/travel");
const d = (p) => p.then((r) => r.data);

// 分享連結（我這邊管理）
export const listShares = (tripId) => d(client.get(`/api/travel/trips/${tripId}/shares`));
export const createShare = (tripId, body) => d(client.post(`/api/travel/trips/${tripId}/shares`, body));
export const updateShare = (id, body) => d(client.put(`/api/travel/shares/${id}`, body));
export const deleteShare = (id) => d(client.delete(`/api/travel/shares/${id}`));
// 對方用連結打開
export const getSharedTrip = (token) => d(client.get(`/api/share/${token}`));

// 旅程
export const listTrips = () => d(client.get(`${base()}/trips`));
export const getTrip = (id) => d(client.get(`${base()}/trips/${id}`));
export const createTrip = (body) => d(client.post(`${base()}/trips`, body));
export const updateTrip = (id, body) => d(client.put(`${base()}/trips/${id}`, body));
export const deleteTrip = (id, deleteEvent = false) => d(client.delete(`${base()}/trips/${id}`, { params: { delete_event: deleteEvent ? 1 : 0 } }));
export const resyncTrip = (id) => d(client.post(`${base()}/trips/${id}/sync`));
export const ensureNotebook = (id) => d(client.post(`${base()}/trips/${id}/notebook`));

// 方案
export const createPlan = (tripId, body) => d(client.post(`${base()}/trips/${tripId}/plans`, body));
export const updatePlan = (id, body) => d(client.put(`${base()}/plans/${id}`, body));
export const activatePlan = (id) => d(client.post(`${base()}/plans/${id}/activate`));
export const deletePlan = (id) => d(client.delete(`${base()}/plans/${id}`));

// 行程細項
export const createItem = (tripId, body) => d(client.post(`${base()}/trips/${tripId}/items`, body));
export const updateItem = (id, body) => d(client.put(`${base()}/items/${id}`, body));
export const patchItem = (id, body) => d(client.patch(`${base()}/items/${id}`, body));
export const deleteItem = (id) => d(client.delete(`${base()}/items/${id}`));
export const swapBackup = (id) => d(client.post(`${base()}/items/${id}/swap`));
export const reorderItems = (tripId, body) => d(client.post(`${base()}/trips/${tripId}/items/reorder`, body));

// 想去的地方
export const createPlace = (tripId, body) => d(client.post(`${base()}/trips/${tripId}/places`, body));
export const createPlacesBulk = (tripId, places) => d(client.post(`${base()}/trips/${tripId}/places/bulk`, { places }));
export const updatePlace = (id, body) => d(client.put(`${base()}/places/${id}`, body));
export const deletePlace = (id) => d(client.delete(`${base()}/places/${id}`));
export const schedulePlace = (id, body) => d(client.post(`${base()}/places/${id}/schedule`, body));

// 住宿
export const createStay = (tripId, body) => d(client.post(`${base()}/trips/${tripId}/stays`, body));
export const updateStay = (id, body) => d(client.put(`${base()}/stays/${id}`, body));
export const patchStay = (id, body) => d(client.patch(`${base()}/stays/${id}`, body));
export const deleteStay = (id) => d(client.delete(`${base()}/stays/${id}`));

// 清單
export const createCheck = (tripId, body) => d(client.post(`${base()}/trips/${tripId}/checks`, body));
export const updateCheck = (id, body) => d(client.put(`${base()}/checks/${id}`, body));
export const deleteCheck = (id) => d(client.delete(`${base()}/checks/${id}`));
export const applyTemplate = (tripId, kind) => d(client.post(`${base()}/trips/${tripId}/checks/template`, { kind }));
export const resetChecks = (tripId) => d(client.post(`${base()}/trips/${tripId}/checks/reset`));

// 記帳
export const linkTxs = (tripId, txIds, unlink = false) => d(client.post(`${base()}/trips/${tripId}/link-txs`, { tx_ids: txIds, unlink }));
export const linkCandidates = (tripId) => d(client.get(`${base()}/trips/${tripId}/link-candidates`));

// 檔案（照片先在瀏覽器壓小）
export async function uploadTripFile(tripId, file, owner = "trip", ownerId = null, onProgress) {
  const fd = new FormData();
  fd.append("file", file, file.name || "file");
  fd.append("owner", owner);
  if (ownerId) fd.append("owner_id", String(ownerId));
  return d(
    client.post(`${base()}/trips/${tripId}/files`, fd, {
      headers: { "Content-Type": "multipart/form-data" },
      onUploadProgress: (e) => onProgress && e.total && onProgress(e.loaded / e.total),
    })
  );
}
export const deleteTripFile = (id) => d(client.delete(`${base()}/files/${id}`));

// 其他畫面
export const travelEventMap = () => d(client.get(`${base()}/event-map`));
// 外幣錢包：換匯（direction: in）／剩的換回台幣（out）
export const setWalletOpening = (tripId, body) => d(client.put(`${base()}/trips/${tripId}/wallet-opening`, body));
export const exchangeFx = (tripId, body) => d(client.post(`${base()}/trips/${tripId}/exchange`, body));
export const fxRate = (base, quote = "TWD") => d(client.get(`${base()}/fx`, { params: { base, quote } }));

// AI（背景工作：開工拿 job_id，再輪詢）
export const aiPlaces = (tripId, { provider, prompt = "", count = 12, file = null }) => {
  const fd = new FormData();
  fd.append("provider", provider);
  fd.append("prompt", prompt);
  fd.append("count", String(count));
  if (file) fd.append("file", file, file.name || "image.png");
  return d(client.post(`${base()}/trips/${tripId}/ai/places`, fd, { headers: { "Content-Type": "multipart/form-data" } }));
};
export const aiItinerary = (tripId, body) => d(client.post(`${base()}/trips/${tripId}/ai/itinerary`, body));
export const aiChecklist = (tripId, body) => d(client.post(`${base()}/trips/${tripId}/ai/checklist`, body));
export const aiStay = (tripId, { provider, text = "", file = null }) => {
  const fd = new FormData();
  fd.append("provider", provider);
  fd.append("text", text);
  if (file) fd.append("file", file, file.name || "image.png");
  return d(client.post(`${base()}/trips/${tripId}/ai/stay`, fd, { headers: { "Content-Type": "multipart/form-data" } }));
};
export const aiAdvice = (tripId, body) => d(client.post(`${base()}/trips/${tripId}/ai/advice`, body));
export const aiJob = (jobId) => d(client.get(`${base()}/ai/jobs/${jobId}`));

// 輪詢 AI 工作到完成（onTick 回報已經過幾秒）
export async function waitJob(start, onTick) {
  const { job_id } = await start;
  for (;;) {
    await new Promise((r) => setTimeout(r, 2500));
    const j = await aiJob(job_id);
    onTick?.(j.elapsed);
    if (j.status === "done") return j.result;
    if (j.status === "error") throw new Error(j.error || "AI 失敗");
  }
}

// 地圖：用地址查座標（背景工作）、手動修正座標
export const geocodeTrip = (tripId) => d(client.post(`${base()}/trips/${tripId}/geocode`));
export const setCoords = (tripId, body) => d(client.put(`${base()}/trips/${tripId}/coords`, body));

// 貼網址新增地點（背景工作）：回傳 {place, read}
export const placeFromUrl = (tripId, body) => d(client.post(`${base()}/trips/${tripId}/places/from-url`, body));

// 幫沒有照片的地點自動找一張（背景工作）
export const autoPlacePhotos = (tripId) => d(client.post(`${base()}/trips/${tripId}/places/auto-photos`));
