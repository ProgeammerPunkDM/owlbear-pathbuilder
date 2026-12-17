// Зона вокруг точки на карте Owlbear по клеткам сетки — любой: квадраты, гексы, изометрия.
// Центры клеток находим привязкой к сетке (snapPosition), так что вид разметки не важен.
import OBR from "@owlbear-rodeo/sdk";

const key = (p) => `${Math.round(p.x)}:${Math.round(p.y)}`;
const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y });
const len = (v) => Math.hypot(v.x, v.y);

/** Решётка сетки около точки: центр ближайшей клетки и два базисных вектора к соседям */
async function lattice(at) {
  const dpi = await OBR.scene.grid.getDpi();
  const snapC = (p) => OBR.scene.grid.snapPosition(p, 1, false, true);
  const c0 = await snapC(at);
  const probes = await Promise.all(Array.from({ length: 12 }, (_, k) => {
    const t = (k * Math.PI) / 6;
    return snapC({ x: c0.x + Math.cos(t) * dpi, y: c0.y + Math.sin(t) * dpi });
  }));
  const seen = new Set([key(c0)]);
  const vecs = [];
  for (const p of probes) { if (seen.has(key(p))) continue; seen.add(key(p)); vecs.push(sub(p, c0)); }
  vecs.sort((a, b) => len(a) - len(b));
  const a = vecs[0];
  // второй базис — ближайший не сонаправленный с первым
  const b = vecs.find((v) => Math.abs(a.x * v.y - a.y * v.x) > 1e-3 * len(a) * len(v));
  if (!a || !b) throw new Error("Не удалось определить сетку сцены");
  return { c0, a, b, step: len(a) };
}

/** Многоугольник клетки (относительно её центра) */
function cellShape(type, a, b) {
  if (/^HEX/i.test(type)) {
    const R = len(a) / Math.sqrt(3);
    const t0 = Math.atan2(a.y, a.x) + Math.PI / 6;
    return Array.from({ length: 6 }, (_, k) => ({ x: R * Math.cos(t0 + (k * Math.PI) / 3), y: R * Math.sin(t0 + (k * Math.PI) / 3) }));
  }
  const h = (u, v, s1, s2) => ({ x: (s1 * u.x + s2 * v.x) / 2, y: (s1 * u.y + s2 * v.y) / 2 });
  return [h(a, b, 1, 1), h(a, b, 1, -1), h(a, b, -1, -1), h(a, b, -1, 1)];
}

/**
 * Клетки, центры которых не дальше radiusFt от точки origin.
 * Возвращает { cells: [центры], commands: контур для buildPath относительно origin, pxPerFt }.
 */
export async function zoneCells(origin, radiusFt, extraCells = 0) {
  const scale = await OBR.scene.grid.getScale();
  const type = await OBR.scene.grid.getType();
  const ft = scale.parsed?.multiplier || 5;
  const { c0, a, b, step } = await lattice(origin);
  const pxPerFt = step / ft;
  const R = radiusFt * pxPerFt + extraCells * step; // extraCells — для больших существ (эманация от края)
  const n = Math.ceil(R / Math.min(len(a), len(b)) * 2) + 2;
  const shape = cellShape(type, a, b);
  const cells = [];
  for (let i = -n; i <= n; i++) {
    for (let j = -n; j <= n; j++) {
      const c = { x: c0.x + i * a.x + j * b.x, y: c0.y + i * a.y + j * b.y };
      if (len(sub(c, origin)) <= R + 0.5) cells.push(c);
    }
  }
  const commands = outline(cells, shape, origin);
  return { cells, commands, pxPerFt, R, step };
}

/**
 * Общий контур объединения клеток: общие стороны соседних клеток взаимно сокращаются,
 * остаётся только граница зоны — путь короткий, Owlbear его спокойно принимает.
 */
function outline(cells, shape, origin) {
  // ориентация многоугольника клетки — одинаковая у всех, общие рёбра идут навстречу друг другу
  const verts = [];
  const vid = (p) => {
    for (let k = 0; k < verts.length; k++) if (Math.abs(verts[k].x - p.x) < 1 && Math.abs(verts[k].y - p.y) < 1) return k;
    verts.push(p); return verts.length - 1;
  };
  const edges = new Map();
  for (const c of cells) {
    const ids = shape.map((v) => vid({ x: c.x + v.x, y: c.y + v.y }));
    ids.forEach((u, k) => {
      const w = ids[(k + 1) % ids.length];
      const back = `${w}>${u}`;
      if (edges.has(back)) edges.delete(back); else edges.set(`${u}>${w}`, [u, w]);
    });
  }
  const next = new Map();
  for (const [u, w] of edges.values()) next.set(u, w);
  const commands = [];
  const r = (x) => Math.round(x * 10) / 10;
  while (next.size) {
    const start = next.keys().next().value;
    let u = start, guard = 0;
    commands.push([0, r(verts[u].x - origin.x), r(verts[u].y - origin.y)]);
    do {
      const w = next.get(u); next.delete(u); u = w;
      if (u === start) break;
      commands.push([1, r(verts[u].x - origin.x), r(verts[u].y - origin.y)]);
    } while (next.has(u) && ++guard < 100000);
    commands.push([5]);
  }
  return commands;
}

/** Попадает ли точка (токен) в одну из клеток зоны */
export function inZone(zone, p) {
  if (zone.circle) return len(sub(zone.circle.center, p)) <= zone.circle.r + zone.step / 2;
  const s = zone.step * 0.6; // чуть больше половины клетки
  return zone.cells.some((c) => len(sub(c, p)) <= s);
}
