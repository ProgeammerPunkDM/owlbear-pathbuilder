// Точный урон (precision) и ситуации атаки: Скрытая атака плута, Точность следопыта,
// Стратегический удар сыщика, Точный удар фехтовальщика.

const has = (c, re) =>
  [...(c.specials || []), ...(c.feats || []).map((f) => f.name)].some((n) => re.test(String(n).trim()));
const cls = (c, re) => re.test(c.className || "");
const step = (level, at) => at.filter((l) => level >= l).length; // сколько порогов пройдено

/**
 * Источники точного урона персонажа.
 * need — какой переключатель ситуации нужен; weapons — к каким атакам применяется:
 *   "finesse" — быстрое/точное ближнее, безоружное быстрое/точное или дальнобойное;
 *   "melee-finesse" — только быстрое/точное ближнее или безоружное.
 */
export function precisionSources(c) {
  const out = [];
  const L = c.level;
  if (cls(c, /rogue/i) || has(c, /^sneak attack$/i)) {
    out.push({ key: "sneak", ru: "Скрытая атака", need: "offGuard", weapons: "finesse", f: `${1 + step(L, [5, 11, 17])}d6` });
  } else if (has(c, /^sneak attacker$/i)) {
    out.push({ key: "sneak", ru: "Скрытая атака", need: "offGuard", weapons: "finesse", f: L >= 6 ? "1d6" : "1d4" });
  }
  if (cls(c, /ranger/i) && has(c, /precision/i)) {
    out.push({ key: "precision", ru: "Точность (добыча)", need: "prey", weapons: "any", f: `${1 + step(L, [11, 19])}d8`, once: "первое попадание за раунд" });
  }
  if (cls(c, /investigator/i)) {
    out.push({ key: "strat", ru: "Стратегический удар", need: "strat", weapons: "finesse", f: `${1 + step(L, [5, 9, 13, 17])}d6` });
  }
  if (cls(c, /swashbuckler/i)) {
    const n = 2 + step(L, [5, 9, 13, 17]);
    out.push({ key: "finisher", ru: "Точный удар (добивание)", need: "finisher", weapons: "melee-finesse", f: `${n}d6` });
    out.push({ key: "panache", ru: "Точный удар (кураж)", need: "panache", weapons: "melee-finesse", f: String(n), unless: "finisher" });
  }
  return out;
}

/** Переключатели ситуации, нужные этому персонажу */
export function situationToggles(c) {
  const t = [["offGuard", "Цель врасплох / во фланге", "Цель застигнута врасплох (в т. ч. во фланге): Скрытая атака, удар в спину"]];
  const src = precisionSources(c);
  if (src.some((s) => s.need === "prey")) t.push(["prey", "Это добыча (1-е попадание за раунд)", "Цель — ваша добыча, и это первое попадание в этом раунде"]);
  if (src.some((s) => s.need === "strat")) t.push(["strat", "Стратагема", "Удар после «Продумать стратагему»"]);
  if (src.some((s) => s.need === "panache")) t.push(["panache", "Кураж", "У вас есть кураж"]);
  if (src.some((s) => s.need === "finisher")) t.push(["finisher", "Добивание", "Атака с признаком «добивание»"]);
  return t;
}

/** Подходит ли атака под ограничение источника */
export function weaponFits(kind, { ranged, unarmed, agile, finesse }) {
  if (kind === "any") return true;
  if (kind === "melee-finesse") return !ranged && (agile || finesse);
  return ranged || agile || finesse || (unarmed && (agile || finesse));
}

/** Точный урон для этой атаки при текущей ситуации: [{ f, ru }] */
export function precisionFor(c, sit, w) {
  const out = [];
  for (const s of precisionSources(c)) {
    if (!sit?.[s.need]) continue;
    if (s.unless && sit[s.unless]) continue;
    if (!weaponFits(s.weapons, w)) continue;
    out.push({ f: s.f, ru: s.ru });
  }
  return out;
}

/** Свой бонус к урону: «+1d6 огонь», «-2», «2 яд» → { flat, dice: ["1d6 огонь"] } */
export function parseCustom(list) {
  let flat = 0;
  const dice = [];
  for (const raw of list || []) {
    const s = String(raw).trim();
    const m = /^([+\-−]?)\s*(\d+(?:d\d+)?)\s*(.*)$/i.exec(s.replace("−", "-"));
    if (!m) continue;
    const sign = m[1] === "-" ? -1 : 1;
    if (/d/i.test(m[2]) || m[3]) dice.push(`${sign < 0 ? "-" : ""}${m[2]}${m[3] ? " " + m[3] : " свой"}`);
    else flat += sign * Number(m[2]);
  }
  return { flat, dice };
}
