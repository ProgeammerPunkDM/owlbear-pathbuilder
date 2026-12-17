// Командир (Battlecry!): фолиант тактик, подготовленные тактики, отрядные, знамя.
// Таблица тактик — public/ref/tactics.json: название → [действия, уровень доступа, частота, признаки].
//
// Состояние — rec.st.tac: { folio: [добавлены], drop: [убраны из найденных в билде], prep: [...], squad: [id], banner: false = знамя убрано }
// rec.st.tacUsed: { название: 1 } — тактики «раз в день», сбрасываются длительным отдыхом.
import { BASE } from "./shared.js";

let table = null;
export function loadTactics(onReady) {
  if (table) return;
  table = {};
  fetch(`${BASE}ref/tactics.json`).then((r) => (r.ok ? r.json() : {})).catch(() => ({}))
    .then((t) => { table = t; onReady?.(); });
}
export const allTactics = () => Object.entries(table || {}).map(([name, [a, tier, freq, traits, ru, en, ruD]]) => ({ name, a, tier, freq, traits, ru: ru || "", en: en || "", ruD: ruD || "" }));
export const tacticInfo = (name) => allTactics().find((t) => t.name === name) || null;

export const TIER_RU = { mobility: "манёвр", offensive: "атака", expert: "эксперт", master: "мастер", legendary: "легенда" };
const TIER_LVL = { mobility: 1, offensive: 1, expert: 7, master: 15, legendary: 19 };
export const tierOpen = (c, tier) => c.level >= (TIER_LVL[tier] || 1);

export const FREQ_RU = (f) => {
  if (!f) return "";
  const [n, per] = f.split("/");
  const p = { day: "в день", PT10M: "за 10 минут", PT1M: "в минуту", PT1H: "в час", round: "за раунд", turn: "за ход" }[per] || per;
  return `${n === "1" ? "раз" : n + " раза"} ${p}`;
};

export const isCommander = (c) => /commander/i.test(c?.className || "");

/** Сколько тактик можно подготовить: 3, на 7 ур. 4, на 15 ур. 5, на 19 ур. 6 */
export const prepMax = (c) => 3 + [7, 15, 19].filter((l) => c.level >= l).length;
/** Отрядных: 2 + Интеллект (сам командир не в счёт) */
export const squadMax = (c) => Math.max(0, 2 + (c.abil?.int || 0));

/** Фолиант: найденные в билде + добавленные вручную − убранные */
export function folioOf(c, st) {
  const names = new Set(allTactics().map((t) => t.name.toLowerCase()));
  const fromBuild = [...(c.specials || []), ...(c.feats || []).map((f) => f.name)]
    .map((n) => String(n).trim()).filter((n) => names.has(n.toLowerCase()))
    .map((n) => allTactics().find((t) => t.name.toLowerCase() === n.toLowerCase()).name);
  const drop = new Set(st?.tac?.drop || []);
  const out = [...new Set([...fromBuild.filter((n) => !drop.has(n)), ...(st?.tac?.folio || [])])];
  return { list: out, fromBuild: new Set(fromBuild) };
}

export const TAC_TRAIT_RU = { brandish: "взмах знаменем", incapacitation: "недееспособность", visual: "визуальный", auditory: "слуховой" };
