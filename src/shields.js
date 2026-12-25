// Щиты: характеристики (public/ref/shields.json из данных PF2e для Foundry), руны укрепления, поломка.
//
// Состояние щита — rec.st.shield:
//   { pick: название, dmg: полученный урон, raised: поднят, cover: укрылся за башенным щитом,
//     cfg: { ac, h, hp, bt } — ручная правка характеристик }
import { BASE } from "./shared.js";
import { normName } from "./ref.js";

let table = null; // norm → [название, бонус КБ, твёрдость, ОЗ, ПП]
let loading = null;
export function loadShields(onReady) {
  if (table || loading) return;
  loading = fetch(`${BASE}ref/shields.json`).then((r) => (r.ok ? r.json() : {})).catch(() => ({}))
    .then((t) => { table = t; onReady?.(); });
}

/** Обычные щиты на выбор, если в билде не нашлось */
export const COMMON = ["Wooden Shield", "Steel Shield", "Buckler", "Tower Shield", "Fortress Shield", "Heavy Rondache", "Hide Shield", "Meteor Shield"];
export const SHIELD_RU = {
  "Wooden Shield": "Деревянный", "Steel Shield": "Стальной", Buckler: "Баклер", "Tower Shield": "Башенный",
  "Fortress Shield": "Крепостной", "Heavy Rondache": "Тяжёлая рондаш", "Hide Shield": "Кожаный", "Meteor Shield": "Метеор",
};

// Руны укрепления: [+твёрдость, +ОЗ, +ПП, макс. твёрдость, макс. ОЗ, макс. ПП]
const REINFORCING = {
  minor: [3, 44, 22, 8, 64, 32], lesser: [3, 52, 26, 10, 80, 40], moderate: [3, 64, 32, 13, 104, 52],
  greater: [5, 80, 40, 15, 120, 60], major: [5, 84, 42, 17, 136, 68], supreme: [7, 108, 54, 20, 160, 80],
};
export const RU_GRADE = { minor: "низшая", lesser: "малая", moderate: "средняя", greater: "большая", major: "высшая", supreme: "превосходная" };

const find = (name) => {
  if (!table || !name) return null;
  const s = String(name).replace(/^\+\d+\s*/, "");
  return table[normName(s)] || table[normName(s.replace(/\s*\([^)]*\)\s*/g, " "))] || null;
};
/** Название щита в справочнике */
export const shieldBase = (name) => find(name)?.[0] || null;
export const shieldKnown = (name) => !!find(name);

function reinforcing(strings) {
  for (const s of strings) {
    if (!/reinforcing/i.test(s)) continue;
    const g = /(minor|lesser|moderate|greater|major|supreme)/i.exec(s);
    if (g) return g[1].toLowerCase();
  }
  return null;
}

/** Все строки билда, где может найтись щит */
const candidates = (c) => [
  ...(c.shields || []), ...(c.armor || []).flatMap((a) => [a.baseName, a.name]),
  ...(c.equipment || []).map((e) => e.name), ...(c.weapons || []).map((w) => w.baseName),
].filter(Boolean).map(String);

/** Строки, где может быть указана руна укрепления */
const runeStrings = (c, name) => [
  ...candidates(c).filter((s) => !find(s) || find(s)[0] === name), // руна другого щита не считается
  ...(c.armor || []).filter((a) => !find(a.baseName) || find(a.baseName)[0] === name).flatMap((a) => (a.prof === "shield" || find(a.baseName) ? (a.runeText || []).map((t) => (/reinforcing/i.test(t) ? t : `reinforcing ${t}`)) : [])),
  ...(c.weapons || []).filter((w) => find(w.baseName)?.[0] === name).flatMap((w) => (w.runes || []).map((t) => `reinforcing ${t}`)),
];

/** Щиты, найденные в билде */
export const detectShields = (c) => [...new Set(candidates(c).map((n) => find(n)?.[0]).filter(Boolean))];

/** Итоговые характеристики выбранного щита или null */
export function shieldStats(c, st) {
  if (!table || !c) return null;
  const found = detectShields(c);
  const name = st?.pick || found[0] || null;
  const row = find(name);
  const cfg = st?.cfg || {};
  if (!row && !Object.keys(cfg).length) return null;
  let [n, ac, h, hp, bt, sp = 0] = row || [name || "Щит", c.shield || 2, 0, 0, 0, 0];
  // У щитов нет руны мощи — число в «pot» у щита считаем степенью руны укрепления
  const GRADES = Object.keys(REINFORCING);
  const potShield = (c.armor || []).find((a) => a.pot > 0 && a.pot <= 6 && (find(a.baseName) ? find(a.baseName)[0] === row?.[0] : a.prof === "shield"));
  const auto = row ? reinforcing(runeStrings(c, row[0])) || (potShield ? GRADES[potShield.pot - 1] : null) : null;
  const g = st?.rune === "none" ? null : st?.rune && REINFORCING[st.rune] ? st.rune : auto;
  if (g) {
    const [dh, dhp, dbt, mh, mhp, mbt] = REINFORCING[g];
    h = Math.max(h, Math.min(h + dh, mh)); hp = Math.max(hp, Math.min(hp + dhp, mhp)); bt = Math.max(bt, Math.min(bt + dbt, mbt));
  }
  if (cfg.ac != null) ac = cfg.ac;
  if (cfg.h != null) h = cfg.h;
  if (cfg.hp != null) hp = cfg.hp;
  if (cfg.bt != null) bt = cfg.bt;
  const cur = Math.max(0, hp - (st?.dmg || 0));
  return {
    name: n, ac, h, hp, bt, cur, rune: g ? `руна укрепления (${RU_GRADE[g]})` : "",
    broken: hp > 0 && cur <= bt, destroyed: hp > 0 && cur === 0,
    speed: sp || 0, // штраф к скорости (башенный −5, крепостной −10)
    cover: /tower shield/i.test(n), // Укрыться за поднятым башенным щитом: +4
    edited: !!Object.keys(cfg).length, runeGrade: g, runeAuto: auto, runeManual: !!st?.rune,
  };
}

/** Бонус КБ от поднятого щита (0, если не поднят или сломан) */
export function shieldAcBonus(sh, st) {
  if (!sh || !st?.raised || sh.broken) return 0;
  return st.cover && sh.cover ? 4 : sh.ac;
}

/** Блок щитом: сколько урона получают персонаж и щит */
export function blockSplit(sh, dmg) {
  const blocked = Math.min(sh.h, dmg);
  const rest = dmg - blocked;
  return { blocked, toChar: rest, toShield: rest };
}

export const hasShieldBlock = (c) =>
  [...(c.specials || []), ...(c.feats || []).map((f) => f.name)].some((n) => /^shield block$/i.test(String(n).trim()));

/** Надетый доспех из билда и его строка в справочнике: [скорость, Сила, проверки, признаки] */
function wornArmor(c) {
  const armorT = table?.__armor || {};
  const worn = (c.armor || []).find((a) => a.worn && a.prof !== "shield" && !find(a.baseName));
  if (!worn) return null;
  const base = String(worn.baseName).replace(/^\+\d+\s*/, "");
  const row = armorT[normName(base)] || armorT[normName(base.replace(/\s*\([^)]*\)\s*/g, " "))];
  return row ? { worn, speed: row[0], str: row[1], check: row[2], traits: row[3] || [] } : null;
}

/**
 * Штрафы от доспеха и щита (Pathbuilder их не экспортирует).
 * Скорость: штраф доспеха меньше на 5 фт, если Сила не ниже требования; щит — пока в руках.
 * Проверки: штраф доспеха к навыкам Силы и Ловкости, если Сила ниже требования;
 * «гибкий» — не к Акробатике и Атлетике; «шумный» — к Скрытности всегда.
 * Возвращает { total, parts, check: { pen, name, skip, stealthAlways }, bulwark }.
 */
export function armorEffects(c, st) {
  const out = { total: 0, parts: [], items: [], check: null, bulwark: false };
  if (!table || !c) return out;
  const a = wornArmor(c);
  if (a) {
    const met = (c.abil?.str ?? -9) >= a.str;
    const p = Math.min(0, a.speed + (met && a.speed ? 5 : 0));
    if (p) out.total += p;
    if (a.speed) out.items.push({ t: `Доспех ${a.worn.name}${met ? ` (Сила +${a.str} есть — штраф снижен на 5)` : ` (Сила ниже +${a.str})`}`, v: p });
    if (a.speed) out.parts.push(p ? `−${-p} фт доспех ${a.worn.name}${met ? ` (Сила +${a.str} есть — штраф снижен на 5)` : ` (Сила ниже +${a.str})`}`
      : `доспех ${a.worn.name}: Сила +${a.str} снимает штраф скорости`);
    if (a.check && (!met || a.traits.includes("noisy"))) {
      out.check = { pen: a.check, name: a.worn.name, onlyStealth: met, skip: a.traits.includes("flexible") ? ["acrobatics", "athletics"] : [] };
    }
    out.bulwark = a.traits.includes("bulwark");
  }
  const sh = shieldStats(c, st);
  if (sh?.speed && st?.inHand !== false) { out.total += sh.speed; out.parts.push(`−${-sh.speed} фт щит ${sh.name}`); out.items.push({ t: `Щит ${sh.name} в руках`, v: sh.speed }); }
  return out;
}
export const speedPenalties = armorEffects;
