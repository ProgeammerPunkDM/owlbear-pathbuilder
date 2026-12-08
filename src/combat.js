// Бой: порядок инициативы, действия в начале хода, короткий текст состояний для токенов.
import { expand, ORDER, CONDITIONS, label as condLabel } from "./conditions.js";

/**
 * Участники боя в порядке хода.
 * combat: { id, round, turn, npcs: [{ id, name, init, hidden }] }
 * Персонаж участвует, если rec.st.init.enc === combat.id (значение — rec.st.init.v).
 * При равенстве инициативы противники (NPC) ходят раньше персонажей.
 */
export function combatants(combat, roster) {
  if (!combat) return [];
  const list = [];
  for (const rec of Object.values(roster || {})) {
    const ini = rec.st?.init;
    if (ini?.enc === combat.id) list.push({ key: "c:" + rec.id, name: rec.name, init: ini.v ?? null, pc: true, rec });
  }
  for (const n of combat.npcs || []) {
    list.push({ key: "n:" + n.id, name: n.name, init: n.init ?? null, pc: false, npc: n, hidden: !!n.hidden });
  }
  const has = (x) => typeof x.init === "number";
  return list.sort((a, b) =>
    has(b) - has(a) || (b.init ?? 0) - (a.init ?? 0) || a.pc - b.pc || a.name.localeCompare(b.name));
}

/**
 * Сколько действий персонаж получает в начале хода (Player Core, «Ошеломлён» / «Замедлен» / «Ускорен»).
 * Ошеломлённость снимает действия первой и уменьшается на число потерянных; потерянные из-за неё
 * действия засчитываются в «Замедлен».
 */
export function startTurnActions(conds = {}) {
  const all = expand(conds);
  const stunned = Number(conds.stunned) || 0;
  if (all.unconscious || all.paralyzed || all.petrified) return { max: 0, stunned };
  const base = 3 + (all.quickened ? 1 : 0);
  const lostStun = Math.min(stunned, base);
  const lostSlow = Math.max(0, (Number(all.slowed) || 0) - lostStun);
  return { max: Math.max(0, base - lostStun - lostSlow), stunned: stunned - lostStun };
}

/** Короткая подпись состояний над токеном */
export function condText(rec) {
  const conds = rec?.st?.conds || {};
  const parts = [];
  for (const k of ORDER) {
    if (conds[k] === undefined) continue;
    if (k === "persistent") parts.push("🔥 " + conds[k]);
    else parts.push((k === "dying" ? "☠ " : "") + condLabel(k, CONDITIONS[k].valued ? conds[k] : undefined));
  }
  return parts.join(" · ");
}
