// Варвар: Ярость (Player Core 2, ремастер) и инстинкты.
//
// Состояние ярости хранится в rec.st.rage:
//   { enc, round, opt, temp } — бой, раунд начала, выбран ли усиленный режим инстинкта,
//   сколько временных ОЗ дала ярость.
// После окончания ярости rec.st.rageCd = { enc, round } — 1 минуту нельзя снова получить врем. ОЗ.

/**
 * d — доп. урон ярости [обычный, специализация (7), высшая специализация (15)].
 * opt — у инстинкта есть режим «по выбору» (тогда без него урон 2).
 */
export const INSTINCTS = {
  fury: { ru: "Ярость (fury)", d: [3, 7, 13] },
  superstition: { ru: "Суеверие", d: [3, 7, 13], note: "+2 статуса к спасброскам против магии" },
  spirit: { ru: "Дух", d: [3, 7, 13], opt: "Духовная ярость", type: "духовный", note: "оружие действует как с руной «Призрачное касание»" },
  dragon: { ru: "Дракон", d: [4, 8, 16], opt: "Драконья ярость", type: "тип дыхания дракона" },
  elemental: { ru: "Стихия", d: [4, 6, 12], always: true, type: "тип стихии", note: "скрыт от дальнобойных атак" },
  giant: { ru: "Великан", d: [6, 10, 18], opt: "Оружие великана", note: "с большим оружием: Неуклюжесть 1" },
  animal: { ru: "Зверь", d: [2, 5, 12], opt: "Атаки зверя", note: "только безоружные атаки зверя, оружием пользоваться нельзя" },
  decay: { ru: "Гниение", d: [6, 10, 18], opt: "Гниющая ярость", type: "яд", self: [1, 5, 10] },
  ligneous: { ru: "Древесина", d: [6, 10, 18], opt: "Древесная ярость", speed: -10 },
};

const hasName = (c, re) =>
  (c.specials || []).some((s) => re.test(String(s))) || (c.feats || []).some((f) => re.test(String(f.name)));

export const isBarbarian = (c) => /barbarian/i.test(c?.className || "");
/** Яростная поступь: варвар с 3 ур. (у доремастерного вместо неё «Deny Advantage») */
export const hasFootfalls = (c) => hasName(c, /^furious footfalls$/i) || (isBarbarian(c) && c.level >= 3 && !hasName(c, /^deny advantage$/i));
export const canRage = (c) => !!c && (isBarbarian(c) || hasName(c, /^(rage|barbarian dedication)$/i));

/** Инстинкт из билда: «Fury Instinct», «Dragon Instinct (Red)» и т. п. */
export function detectInstinct(c) {
  for (const s of [...(c.specials || []), ...(c.feats || []).map((f) => f.name)]) {
    const m = /^(\w+) instinct/i.exec(String(s).trim());
    if (m && INSTINCTS[m[1].toLowerCase()]) return m[1].toLowerCase();
  }
  return null;
}

const tier = (c) => (!isBarbarian(c) ? 0 : c.level >= 15 ? 2 : c.level >= 7 ? 1 : 0);

/** Доп. урон ярости с учётом инстинкта, режима и уровня */
export function rageDamage(c, instinct, opt) {
  const I = INSTINCTS[instinct];
  if (!I) return { n: 2, type: null };
  if (I.opt && !opt) return { n: 2, type: null };
  return { n: I.d[tier(c)], type: I.type || null };
}

export const rageTemp = (c) => Math.max(0, c.level + (c.abil?.con || 0));
export const rageSelfDamage = (c, instinct) => INSTINCTS[instinct]?.self?.[tier(c)] || 0;

const RANGED = /bow|crossbow|sling|blowgun|dart|shuriken|javelin|bola|musket|pistol|arquebus|rifle|firearm|blunderbuss|pepperbox|harmona|lancer|dueling pistol/i;
export const isRangedWeapon = (w, traits) =>
  typeof w.ranged === "boolean" ? w.ranged : RANGED.test(w.baseName || w.name) || /\b(reload|volley|propulsive)\b/i.test(traits || "");

/** Особенности класса, которые работают в ярости */
export function rageFeatures(c, instinct) {
  const out = [];
  const I = INSTINCTS[instinct];
  if (I?.note) out.push(I.note);
  if (hasName(c, /^raging resistance$/i) || (isBarbarian(c) && c.level >= 9)) out.push(`сопротивление ${3 + (c.abil?.con || 0)} (по инстинкту)`);
  if (hasName(c, /^brutality$/i) || (isBarbarian(c) && c.level >= 5)) out.push("эффекты крит. специализации для оружия ближнего боя и безоружных атак");
  if (hasFootfalls(c)) out.push("скорость +10 фт вместо +5");
  return out;
}
