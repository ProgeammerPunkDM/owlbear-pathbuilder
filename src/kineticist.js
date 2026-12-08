// Кинетик (Rage of Elements / Player Core 2): стихийный выстрел и импульсы.
// Данные импульсов — из открытого набора данных системы PF2e для Foundry VTT (impulses.json).

export const ELEMENTS = {
  air: { ru: "Воздух", die: 6, types: ["electricity", "slashing"], range: 60 },
  earth: { ru: "Земля", die: 8, types: ["bludgeoning", "piercing"], range: 30 },
  fire: { ru: "Огонь", die: 6, types: ["fire"], range: 60 },
  metal: { ru: "Металл", die: 8, types: ["piercing", "slashing"], range: 30 },
  water: { ru: "Вода", die: 8, types: ["bludgeoning", "cold"], range: 30 },
  wood: { ru: "Дерево", die: 8, types: ["bludgeoning", "vitality"], range: 30 },
};

export const DMG_RU = {
  fire: "огонь", cold: "холод", electricity: "электричество", acid: "кислота", sonic: "звук",
  bludgeoning: "дробящий", piercing: "колющий", slashing: "рубящий", bleed: "кровотечение",
  vitality: "жизненная сила", void: "пустота", healing: "лечение", untyped: "без типа", poison: "яд",
  mental: "ментальный", force: "сила", spirit: "дух", persistent: "продолжительный", splash: "брызги",
  precision: "точный",
};
export const dmgRu = (t) => String(t).split(",").map((x) => DMG_RU[x.trim()] || x.trim()).join(" ");

export const TRAIT_RU = {
  overflow: "перегрузка", composite: "составной", stance: "стойка", infusion: "наполнение", aura: "аура",
  manipulate: "манипуляция", concentrate: "концентрация", healing: "лечение", morph: "морф", polymorph: "полиморф",
  attack: "атака", light: "свет", visual: "визуальный", sonic: "звук", incapacitation: "недееспособность",
  emotion: "эмоция", fear: "страх", mental: "ментальный", vitality: "жизненная сила", void: "пустота",
  electricity: "электричество", cold: "холод", acid: "кислота", poison: "яд", plant: "растение",
  teleportation: "телепортация", detection: "обнаружение", force: "сила", extradimensional: "внепространственный",
};

export const isKineticist = (c) => /kineticist/i.test(c?.className || "");

/** Количество костей стихийного выстрела: 1, +1 на 5, 9, 13, 17 уровне */
export const blastDice = (level) => Math.max(1, 1 + Math.floor((level - 1) / 4));

/** Аттенюатор врат: +1 предмета к атаке импульсом (+2 — улучшенный и высший) */
export function attenuator(c) {
  const it = (c.equipment || []).find((e) => /gate attenuator/i.test(e.name));
  if (!it) return 0;
  return /greater|major/i.test(it.name) ? 2 : 1;
}

const norm = (s) => String(s || "").toLowerCase().replace(/[’`]/g, "'").trim();

/** Импульсы персонажа: черты из билда, найденные в таблице */
export function characterImpulses(c, table) {
  const index = new Map(Object.keys(table).map((k) => [norm(k), k]));
  const out = [];
  const seen = new Set();
  for (const f of c.feats || []) {
    const key = index.get(norm(f.name));
    if (key && !seen.has(key)) { seen.add(key); out.push({ name: key, ...table[key] }); }
  }
  return out.sort((a, b) => a.l - b.l || a.name.localeCompare(b.name));
}

/** Стихии кинетика: из названий особенностей/черт («Fire Gate» и т. п.) и из стихий импульсов */
export function detectElements(c, impulses) {
  const found = new Set();
  const re = /\b(air|earth|fire|metal|water|wood)\b/gi;
  const texts = [...(c.specials || []), ...(c.feats || []).flatMap((f) => [f.name, f.extra])];
  for (const t of texts) {
    if (!/gate|kinetic|element/i.test(String(t))) continue;
    for (const m of String(t).matchAll(re)) found.add(m[1].toLowerCase());
  }
  for (const imp of impulses) if (imp.e.length === 1) found.add(imp.e[0]);
  return Object.keys(ELEMENTS).filter((e) => found.has(e));
}

/** Вычисляет формулу урона Foundry ("(floor((@actor.level -1)/2)+1)d6") для уровня L → "3d6" */
export function evalFormula(expr, L) {
  let s = String(expr).replace(/@(actor|item)\.level/g, String(L)).replace(/\s+/g, "");
  const num = (x) => {
    if (!/^[\d+\-*/.]+$/.test(x)) throw new Error("bad");
    return Function(`"use strict";return (${x});`)();
  };
  const fn = {
    floor: Math.floor, ceil: Math.ceil, max: Math.max, min: Math.min, "": (x) => x,
    ternary: (c, a, b) => (c ? a : b), gte: (a, b) => +(a >= b), gt: (a, b) => +(a > b), lte: (a, b) => +(a <= b), lt: (a, b) => +(a < b),
  };
  for (let guard = 0; guard < 50; guard++) {
    const m = /(floor|ceil|max|min|ternary|gte|gt|lte|lt)?\(([^()d]*)\)/.exec(s);
    if (!m) break;
    const args = m[2].split(",").map(num);
    const v = fn[m[1] || ""](...args);
    s = s.slice(0, m.index) + String(v) + s.slice(m.index + m[0].length);
  }
  s = s.replace(/[()]/g, "");
  // дробное число костей округляется вниз; чисто арифметика — считаем
  s = s.replace(/(\d+(?:\.\d+)?)d(\d+)/g, (_, n, d) => `${Math.floor(Number(n))}d${d}`);
  if (!/d/.test(s)) s = String(Math.floor(num(s)));
  else s = s.replace(/(^|[+-])([\d.*/]+(?:[*/][\d.]+)+)(?=$|[+-])/g, (_, sign, x) => sign + Math.floor(num(x)));
  return s;
}

export const SAVE_RU = { fortitude: "Стойкости", reflex: "Реакции", will: "Воли" };
export const actionsGlyph = (a) =>
  typeof a === "number" ? "◆".repeat(a) : a === "reaction" ? "⟲" : a === "free" ? "◇" : a === "passive" ? "пассивно" : "";
