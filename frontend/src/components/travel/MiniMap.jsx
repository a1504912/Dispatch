// 沒照片時的替代：那個位置的小地圖（3×3 張地圖磚，把地點放在正中間＋圖釘）
const Z = 16;
const TILE = (x, y) => `https://tile.openstreetmap.org/${Z}/${x}/${y}.png`;

export default function MiniMap({ lat, lon, emoji = "📍" }) {
  const n = 2 ** Z;
  const fx = ((lon + 180) / 360) * n;
  const r = (lat * Math.PI) / 180;
  const fy = ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n;
  const tx = Math.floor(fx);
  const ty = Math.floor(fy);
  const px = (fx - tx) * 256;
  const py = (fy - ty) * 256;
  const tiles = [];
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) tiles.push([dx, dy]);
  return (
    <div className="absolute inset-0 overflow-hidden bg-slate-100">
      <div className="absolute" style={{ width: 768, height: 768, left: `calc(50% - ${256 + px}px)`, top: `calc(50% - ${256 + py}px)` }}>
        {tiles.map(([dx, dy]) => (
          <img key={`${dx}${dy}`} src={TILE(tx + dx, ty + dy)} alt="" loading="lazy" draggable={false} className="absolute h-64 w-64 max-w-none select-none" style={{ left: (dx + 1) * 256, top: (dy + 1) * 256 }} />
        ))}
      </div>
      <span className="absolute left-1/2 top-1/2 flex h-8 w-8 -translate-x-1/2 -translate-y-full items-center justify-center rounded-full rounded-bl-none bg-rose-500 text-base shadow-lg ring-2 ring-white" style={{ transform: "translate(-50%, -100%) rotate(-45deg)" }}>
        <span style={{ transform: "rotate(45deg)" }}>{emoji}</span>
      </span>
    </div>
  );
}
