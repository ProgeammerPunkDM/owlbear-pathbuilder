// Нагрузка (Вес, Bulk): веса предметов из данных PF2e для Foundry (public/ref/bulk.json).
import { BASE } from "./shared.js";
import { normName } from "./ref.js";

let table = null; // norm → вес (0.1 = L)
export function loadBulk(onReady) {
  if (table) return;
  table = {};
  fetch(`${BASE}ref/bulk.json`).then((r) => (r.ok ? r.json() : {})).catch(() => ({}))
    .then((t) => { table = t; table.__ready = 1; onReady?.(); });
}
export const bulkReady = () => !!table?.__ready;

const AMMO = /^(arrows?|bolts?|sling bullets?|blowgun darts?|rounds?)\b/i;

function bulkOfName(name) {
  const s = String(name || "").replace(/^\+\d+\s*/, "").replace(/\b(major |greater )?striking\s*/i, "").replace(/\b(major |greater )?resilient\s*/i, "").trim();
  const v = table[normName(s)] ?? table[normName(s.replace(/\s*\([^)]*\)\s*/g, " "))];
  return v === undefined ? null : v;
}

/**
 * Итог нагрузки: { bulk, light, limit, max, state: "ok"|"enc"|"over", unknown: [...], rows: [...] }
 * gear — снаряжение с учётом изменений ({ name, qty }).
 */
export function bulkSummary(c, gear) {
  if (!bulkReady()) return null;
  let tenths = 0; // в десятых: L = 1, 1 Вес = 10
  const unknown = [];
  const rows = [];
  const add = (name, qty, kind) => {
    if (!qty) return;
    let v = bulkOfName(name);
    if (v === null) { unknown.push(name); return; }
    let n = qty;
    if (AMMO.test(name)) n = Math.ceil(qty / 10); // боеприпасы: 10 штук = указанный вес
    const t = Math.round(v * 10) * n;
    tenths += t;
    rows.push({ name, qty, kind, t, each: Math.round(v * 10), ammo: AMMO.test(name) });
  };
  for (const it of gear) add(it.name, it.qty, "вещь");
  for (const w of c.weapons) if (!w.auto) add(w.baseName, w.qty || 1, "оружие");
  for (const a of c.armor) add(a.baseName || a.name, 1, a.prof === "shield" ? "щит" : "доспех");
  const coins = ["pp", "gp", "sp", "cp"].reduce((a, k) => a + (Number(c.money?.[k]) || 0), 0);
  if (coins >= 1000) { const t = Math.floor(coins / 1000) * 10; tenths += t; rows.push({ name: "Монеты", qty: coins, kind: "монеты", t }); }
  // Целые единицы Веса + лёгкие предметы (каждые 10 L = 1 Вес)
  const whole = rows.reduce((a, r) => a + Math.floor(r.t / 10), 0);
  const light = rows.reduce((a, r) => a + (r.t % 10), 0);
  const bulk = whole + Math.floor(light / 10);
  const str = c.abil?.str || 0;
  const limit = 5 + str, max = 10 + str;
  return { bulk, light: light % 10, limit, max, state: bulk > max ? "over" : bulk > limit ? "enc" : "ok", unknown, rows, total10: tenths };
}

/** Вес в десятых → «0.1», «1», «2.3» — как в Pathbuilder */
export const fmtBulk = (t) => (t === 0 ? "0" : String(Math.round(t) / 10).replace(".", ","));
