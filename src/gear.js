// Оружие, доспехи и щиты, добавленные вручную на вкладке «Вещи».
// Характеристики — из public/ref/gear.json (scripts/build_gear.py, данные PF2e для Foundry VTT).
// Добавленное хранится в rec.st.recv (как полученное от других персонажей) с пометкой own,
// надетый вручную доспех — в rec.st.wear.
import { BASE } from "./shared.js";
import { normName } from "./ref.js";

let table = null, loading = null;
export function loadGear(onReady) {
  if (table || loading) return;
  loading = fetch(`${BASE}ref/gear.json`).then((r) => { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
    .then((t) => { table = t; onReady?.(); }).catch(() => { loading = null; });
}
export const gearReady = () => !!table;

const STR_KEYS = ["", "striking", "greaterStriking", "majorStriking"];
const STR_EN = ["", "Striking", "Greater Striking", "Major Striking"];
const RES_KEYS = ["", "resilient", "greaterResilient", "majorResilient"];
const RES_EN = ["", "Resilient", "Greater Resilient", "Major Resilient"];
/** Руны свойств, которые просто добавляют кость урона */
const PROP_DMG = { flaming: "1d6 Fire", frost: "1d6 Cold", shock: "1d6 Electricity", corrosive: "1d6 Acid", thundering: "1d6 Sonic" };
const gradeOf = (s) => (/major/i.test(s) ? 3 : /greater/i.test(s) ? 2 : 1);
/** Степень руны стойкости: «greaterResilient», «Greater Resilient», 2 → 2 */
export const resTier = (r) => (typeof r === "number" ? r : /resilient/i.test(r || "") ? gradeOf(r) : 0);

function lookup(name) {
  const k = normName(name), low = String(name).toLowerCase().replace(/ё/g, "е").trim();
  for (const kind of ["w", "a", "s"]) if (k && table[kind][k]) return { kind, row: table[kind][k] };
  if (/[а-я]/.test(low)) {
    for (const kind of ["w", "a", "s"]) {
      const row = Object.values(table[kind]).find((r) => r[1] && r[1].toLowerCase().replace(/ё/g, "е") === low);
      if (row) return { kind, row };
    }
  }
  return null;
}

/**
 * «+1 Striking Flaming Longsword», «Длинный меч», «Steel Shield (Minor Reinforcing)» →
 * { kind: "w"|"a"|"s", row, pot, grade, props, reinf } или null
 */
export function findGear(text) {
  if (!table) return null;
  const full = String(text || "").trim();
  if (!full) return null;
  const exact = lookup(full);
  if (exact) return { ...exact, pot: 0, grade: 0, props: [], reinf: "" };
  let s = full, pot = 0, grade = 0, reinf = "";
  const props = [];
  s = s.replace(/^\+([1-3])\s*/, (_, n) => { pot = +n; return ""; });
  s = s.replace(/\(?\b(minor|lesser|moderate|greater|major|supreme)\s+reinforcing\b[^)]*\)?/i, (_, g) => { reinf = g; return " "; });
  s = s.replace(/\b(?:(greater|major)\s+)?(striking|resilient)\b/i, (_, g) => { grade = gradeOf(g || ""); return " "; });
  s = s.replace(/\b(?:greater\s+)?(flaming|frost|shock|corrosive|thundering)\b/gi, (_, p) => { props.push(p.toLowerCase()); return " "; });
  const hit = lookup(s.replace(/\s+/g, " ").trim());
  return hit ? { ...hit, pot, grade, props, reinf } : null;
}

const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/** Запись для st.recv.weapons; бонус атаки и урон посчитает computeCharacter (calc) */
export function makeWeapon(g, pot, grade, qty) {
  const [name, , die, type, prof, range, traits, p0, s0, props0] = g.row;
  const p = Math.max(p0, g.pot, pot || 0), s = Math.max(s0, g.grade, grade || 0);
  const special = p0 > 0; // именное магическое оружие: руны уже в названии
  const extra = props0.map((x) => x.replace(/^greater/i, "").toLowerCase()).filter((x) => PROP_DMG[x]);
  const all = [...new Set([...extra, ...g.props])];
  const display = special ? name : [p ? `+${p}` : "", STR_EN[s], ...g.props.map(cap), name].filter(Boolean).join(" ");
  return {
    name, display, qty, prof, die, damageType: type, tr: traits, recv: 1, own: 1, calc: 1,
    ...(range ? { rg: range } : {}), ...(p ? { pot: p } : {}), ...(s ? { str: STR_KEYS[s] } : {}),
    ...(all.length ? { runes: all.map(cap), extraDamage: all.map((x) => PROP_DMG[x]) } : {}),
  };
}

export function makeArmor(g, pot, grade) {
  const [name, , cat, , , p0, r0] = g.row;
  const p = Math.max(p0, g.pot, pot || 0), r = Math.max(r0, g.grade, grade || 0);
  const display = p0 > 0 ? name : [p ? `+${p}` : "", RES_EN[r], name].filter(Boolean).join(" ");
  return { name, display, prof: cat.replace("-barding", ""), recv: 1, own: 1, ...(p ? { pot: p } : {}), ...(r ? { res: RES_KEYS[r] } : {}) };
}

export function makeShield(g) {
  const name = g.row[0];
  return { name, display: name + (g.reinf ? ` (${cap(g.reinf.toLowerCase())} Reinforcing)` : ""), prof: "shield", recv: 1, own: 1 };
}

/** Данные надетого доспеха для расчёта КБ (st.wear) или null, если доспех не найден в таблице */
export function wearOf(a) {
  const g = findGear(a.baseName) || findGear(a.name);
  if (!g || g.kind !== "a") return null;
  const [name, , cat, ac, dex, p0, r0] = g.row;
  return { n: a.name, b: name, c: cat.replace("-barding", ""), a: ac, d: dex, p: Math.max(p0, a.pot || 0), r: Math.max(r0, resTier(a.res)) };
}

/** Подсказки: обычные предметы без вшитых рун [название, подпись] */
export function gearOptions() {
  if (!table) return [];
  const W = { simple: "простое", martial: "воинское", advanced: "продвинутое", unarmed: "безоружное" };
  const A = { unarmored: "одежда", light: "лёгкий доспех", medium: "средний доспех", heavy: "тяжёлый доспех" };
  return [
    ...Object.values(table.w).filter((r) => !r[7]).map((r) => [r[0], [r[1], `${W[r[4]] || "оружие"} ${r[2]}`]]),
    ...Object.values(table.a).filter((r) => !r[5] && A[r[2]]).map((r) => [r[0], [r[1], `${A[r[2]]}, КБ +${r[3]}`]]),
    ...Object.values(table.s).map((r) => [r[0], [r[1], "щит"]]),
  ].map(([n, l]) => [n, l.filter(Boolean).join(" · ")]).sort((a, b) => a[0].localeCompare(b[0]));
}

// ---------- деньги ----------
export const COINS = [["pp", "пм", 1000], ["gp", "зм", 100], ["sp", "см", 10], ["cp", "мм", 1]];
/** Прибавить или потратить монеты; при нехватке нужных разменивает остальные. null — денег не хватает */
export function moneyChange(m, coin, delta) {
  const cur = Object.fromEntries(COINS.map(([k]) => [k, Number(m?.[k]) || 0]));
  if (cur[coin] + delta >= 0) return { ...cur, [coin]: cur[coin] + delta };
  const val = Object.fromEntries(COINS.map(([k, , v]) => [k, v]));
  let left = COINS.reduce((a, [k, , v]) => a + cur[k] * v, 0) + delta * val[coin];
  if (left < 0) return null;
  // Платину без нужды не трогаем, остальное — золотом, серебром и медью
  const pp = Math.min(cur.pp, Math.floor(left / 1000));
  left -= pp * 1000;
  return { pp, gp: Math.floor(left / 100), sp: Math.floor((left % 100) / 10), cp: left % 10 };
}
