import client from "./client";

const B = "/api/travel";
const d = (p) => p.then((r) => r.data);

// 旅程
export const listTrips = () => d(client.get(`${B}/trips`));
export const getTrip = (id) => d(client.get(`${B}/trips/${id}`));
export const createTrip = (body) => d(client.post(`${B}/trips`, body));
export const updateTrip = (id, body) => d(client.put(`${B}/trips/${id}`, body));
export const deleteTrip = (id, deleteEvent = false) => d(client.delete(`${B}/trips/${id}`, { params: { delete_event: deleteEvent ? 1 : 0 } }));
export const resyncTrip = (id) => d(client.post(`${B}/trips/${id}/sync`));
export const ensureNotebook = (id) => d(client.post(`${B}/trips/${id}/notebook`));

// 方案
export const createPlan = (tripId, body) => d(client.post(`${B}/trips/${tripId}/plans`, body));
export const updatePlan = (id, body) => d(client.put(`${B}/plans/${id}`, body));
export const activatePlan = (id) => d(client.post(`${B}/plans/${id}/activate`));
export const deletePlan = (id) => d(client.delete(`${B}/plans/${id}`));

// 行程細項
export const createItem = (tripId, body) => d(client.post(`${B}/trips/${tripId}/items`, body));
export const updateItem = (id, body) => d(client.put(`${B}/items/${id}`, body));
export const patchItem = (id, body) => d(client.patch(`${B}/items/${id}`, body));
export const deleteItem = (id) => d(client.delete(`${B}/items/${id}`));
export const swapBackup = (id) => d(client.post(`${B}/items/${id}/swap`));
export const reorderItems = (tripId, body) => d(client.post(`${B}/trips/${tripId}/items/reorder`, body));

// 想去的地方
export const createPlace = (tripId, body) => d(client.post(`${B}/trips/${tripId}/places`, body));
export const createPlacesBulk = (tripId, places) => d(client.post(`${B}/trips/${tripId}/places/bulk`, { places }));
export const updatePlace = (id, body) => d(client.put(`${B}/places/${id}`, body));
export const deletePlace = (id) => d(client.delete(`${B}/places/${id}`));
export const schedulePlace = (id, body) => d(client.post(`${B}/places/${id}/schedule`, body));

// 住宿
export const createStay = (tripId, body) => d(client.post(`${B}/trips/${tripId}/stays`, body));
export const updateStay = (id, body) => d(client.put(`${B}/stays/${id}`, body));
export const patchStay = (id, body) => d(client.patch(`${B}/stays/${id}`, body));
export const deleteStay = (id) => d(client.delete(`${B}/stays/${id}`));

// 清單
export const createCheck = (tripId, body) => d(client.post(`${B}/trips/${tripId}/checks`, body));
export const updateCheck = (id, body) => d(client.put(`${B}/checks/${id}`, body));
export const deleteCheck = (id) => d(client.delete(`${B}/checks/${id}`));
export const applyTemplate = (tripId, kind) => d(client.post(`${B}/trips/${tripId}/checks/template`, { kind }));
export const resetChecks = (tripId) => d(client.post(`${B}/trips/${tripId}/checks/reset`));

// 記帳
export const linkTxs = (tripId, txIds, unlink = false) => d(client.post(`${B}/trips/${tripId}/link-txs`, { tx_ids: txIds, unlink }));
export const linkCandidates = (tripId) => d(client.get(`${B}/trips/${tripId}/link-candidates`));

// 檔案（照片先在瀏覽器壓小）
export async function uploadTripFile(tripId, file, owner = "trip", ownerId = null, onProgress) {
  const fd = new FormData();
  fd.append("file", file, file.name || "file");
  fd.append("owner", owner);
  if (ownerId) fd.append("owner_id", String(ownerId));
  return d(
    client.post(`${B}/trips/${tripId}/files`, fd, {
      headers: { "Content-Type": "multipart/form-data" },
      onUploadProgress: (e) => onProgress && e.total && onProgress(e.loaded / e.total),
    })
  );
}
export const deleteTripFile = (id) => d(client.delete(`${B}/files/${id}`));

// 其他畫面
export const travelEventMap = () => d(client.get(`${B}/event-map`));
export const fxRate = (base, quote = "TWD") => d(client.get(`${B}/fx`, { params: { base, quote } }));

// AI（背景工作：開工拿 job_id，再輪詢）
export const aiPlaces = (tripId, { provider, prompt = "", count = 12, file = null }) => {
  const fd = new FormData();
  fd.append("provider", provider);
  fd.append("prompt", prompt);
  fd.append("count", String(count));
  if (file) fd.append("file", file, file.name || "image.png");
  return d(client.post(`${B}/trips/${tripId}/ai/places`, fd, { headers: { "Content-Type": "multipart/form-data" } }));
};
export const aiItinerary = (tripId, body) => d(client.post(`${B}/trips/${tripId}/ai/itinerary`, body));
export const aiChecklist = (tripId, body) => d(client.post(`${B}/trips/${tripId}/ai/checklist`, body));
export const aiStay = (tripId, { provider, text = "", file = null }) => {
  const fd = new FormData();
  fd.append("provider", provider);
  fd.append("text", text);
  if (file) fd.append("file", file, file.name || "image.png");
  return d(client.post(`${B}/trips/${tripId}/ai/stay`, fd, { headers: { "Content-Type": "multipart/form-data" } }));
};
export const aiAdvice = (tripId, body) => d(client.post(`${B}/trips/${tripId}/ai/advice`, body));
export const aiJob = (jobId) => d(client.get(`${B}/ai/jobs/${jobId}`));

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
export const geocodeTrip = (tripId) => d(client.post(`${B}/trips/${tripId}/geocode`));
export const setCoords = (tripId, body) => d(client.put(`${B}/trips/${tripId}/coords`, body));

// 貼網址新增地點（背景工作）：回傳 {place, read}
export const placeFromUrl = (tripId, body) => d(client.post(`${B}/trips/${tripId}/places/from-url`, body));

// 幫沒有照片的地點自動找一張（背景工作）
export const autoPlacePhotos = (tripId) => d(client.post(`${B}/trips/${tripId}/places/auto-photos`));
