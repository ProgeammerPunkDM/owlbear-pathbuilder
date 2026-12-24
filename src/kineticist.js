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
  teleportation: "телепортация",
  fire: "огонь", air: "воздух", earth: "земля", water: "вода", metal: "металл", wood: "дерево", cantrip: "чары",
  consumable: "расходуемое", magical: "магическое", potion: "зелье", elixir: "эликсир", alchemical: "алхимическое",
  flourish: "росчерк", press: "нажим", open: "открывающее", move: "перемещение", focus: "фокус", general: "общая",
  skill: "навык", fortune: "удача", misfortune: "неудача", divine: "божественное", arcane: "арканное", occult: "оккультное",
  primal: "природное", invested: "вкладываемое", scroll: "свиток", talisman: "талисман", bomb: "бомба", splash: "брызги",
  dedication: "посвящение", archetype: "архетип", reaction: "реакция", uncommon: "необычное", rare: "редкое", detection: "обнаружение", force: "сила", extradimensional: "внепространственный",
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

/** Для сравнения названий: без регистра, апострофов, дефисов, пробелов и уточнений в скобках */
const norm = (s) => String(s || "").toLowerCase().replace(/\([^)]*\)/g, "").replace(/[^a-z0-9]/g, "");

/**
 * Импульсы персонажа:
 *  — классовые (cf): их дают особенности класса, а не черты (Base Kinesis с 1 ур., Extract Element с 3 ур.);
 *  — выбранные чертами: ищем и в названии черты, и в её выборе («Gate's Threshold» → импульс), и в особенностях;
 *  — добавленные вручную (manual).
 */
export function characterImpulses(c, table, manual = []) {
  const index = new Map(Object.keys(table).map((k) => [norm(k), k]));
  const out = [];
  const seen = new Set();
  const add = (n, more) => {
    const key = index.get(norm(n));
    if (key && !seen.has(key)) { seen.add(key); out.push({ name: key, ...table[key], ...more }); }
  };
  if (isKineticist(c)) for (const [k, v] of Object.entries(table)) if (v.cf && c.level >= v.l) add(k);
  for (const f of c.feats || []) { add(f.name); add(f.extra); }
  for (const x of c.specials || []) add(x);
  for (const n of manual) add(n, { manual: true });
  return out.sort((a, b) => (b.cf || 0) - (a.cf || 0) || a.l - b.l || a.name.localeCompare(b.name));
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
export function evalFormula(expr, L, ctx = {}) {
  let s = String(expr)
    .replace(/@actor\.level/g, String(L))
    .replace(/@item\.(rank|level)/g, String(ctx.rank ?? ctx.itemLevel ?? L))
    .replace(/@actor\.(?:system\.)?abilities\.(\w+)\.mod/g, (_, a) => String(ctx.abil?.[a] ?? 0))
    .replace(/\s+/g, "");
  if (/@/.test(s)) throw new Error("ref");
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

// ---------- узлы врат (gate junctions) ----------
export const JUNCTION_KINDS = [
  ["impulse", "Импульс"], ["critical", "Крит. выстрел"], ["aura", "Аура"], ["resist", "Сопротивление"], ["skill", "Навык"],
];
export const JUNCTIONS = {
  air: {
    critical: "Толкните цель на 10 футов.",
    resist: ["воздух", "электричество"],
    impulse: "До или после эффектов импульса: Шаг или Перемещение на половину Скорости (или Полёт на половину скорости полёта).",
    aura: "Вы и союзники, начинающие ход в ауре, получают +10 фт статусного бонуса к Скорости (и к полёту) до конца хода.",
    skill: ["stealth", "Experienced Smuggler"],
  },
  earth: {
    critical: "Цель на земле сбита с ног (Лежит ничком); если не на земле — опускается до 20 футов.",
    resist: ["земля", "яд"],
    impulse: "+1 обстоятельства к КБ до начала вашего следующего хода.",
    aura: "Клетки ауры — труднопроходимая местность для врагов, если движение отдаляет их от вас.",
    skill: ["athletics", "Hefty Hauler"],
  },
  fire: {
    critical: "Цель получает 1d6 продолжительного урона огнём{att}.",
    resist: ["холод", "огонь"],
    impulse: "Кость урона огнём этого импульса больше на шаг (учтено в бросках).",
    aura: "Враги в ауре получают слабость к огню от ваших огненных импульсов, равную половине уровня (мин. 1).",
    skill: ["intimidation", "Intimidating Glare"],
  },
  metal: {
    critical: "Цель получает 1d6 продолжительного кровотечения{att}; металлическая цель — 1d6 продолжительного урона без типа (ржавчина).",
    resist: ["электричество", "металл"],
    impulse: "Выберите кислоту, электричество или колющий: до начала вашего хода тот, кто касается вас или бьёт безоружной атакой / оружием без досягаемости, получает урон этого типа, равный половине уровня (мин. 1).",
    aura: "Враги в ауре: −1 статус к атакам металлическими предметами и −1 статус к КБ, если на них металлическая броня или они металлические.",
    skill: ["crafting", "Quick Repair"],
  },
  water: {
    critical: "Выстрел наносит {splash} урона брызгами того же типа (2 за кость).",
    resist: ["огонь", "вода"],
    impulse: "После эффектов: сдвиньте одну цель импульса на 5 футов (10 в воде) — согласную, провалившую спасбросок или поражённую атакой импульсом.",
    aura: "Немагический огонь в ауре гаснет; существа в ауре получают сопротивление огню, равное половине уровня.",
    skill: ["athletics", "Underwater Marauder"],
  },
  wood: {
    critical: "Если цель рядом с поверхностью — корни: Обездвижен; освободиться — действие Взаимодействие и проверка Атлетики КС 10.",
    resist: ["яд", "дерево"],
    impulse: "Вы получаете временные ОЗ, равные уровню, до начала следующего хода.",
    aura: "Союзник, начинающий ход в ауре, получает 1 временное ОЗ до начала следующего хода (2 с 10 ур., 3 с 15 ур.).",
    skill: ["survival", "Terrain Expertise (forest)"],
  },
};

/** Узлы персонажа: { fire: ["impulse", ...] }. По умолчанию одиночные врата дают узел импульса. */
export function junctionsOf(rec, els) {
  if (rec?.st?.junc) return rec.st.junc;
  return els.length === 1 ? { [els[0]]: ["impulse"] } : {};
}
export const hasJunction = (j, el, kind) => !!j?.[el]?.includes(kind);
export const skillJunctionBonus = (level) => (level >= 17 ? 3 : level >= 10 ? 2 : 1);

const DIE_STEPS = ["d4", "d6", "d8", "d10", "d12"];
/** Увеличить кость на шаг: "3d6" → "3d8" (только кости, без модификаторов) */
export const dieUp = (f) => String(f).replace(/(\d+)d(\d+)/g, (m, n, d) => {
  const i = DIE_STEPS.indexOf("d" + d);
  return i >= 0 && i < DIE_STEPS.length - 1 ? `${n}${DIE_STEPS[i + 1]}` : m;
});

/** Черта «Versatile Blasts»: дополнительные типы урона */
export const VERSATILE_BLASTS = { air: "cold", earth: "poison", fire: "cold", metal: "electricity", water: "acid", wood: "poison" };
