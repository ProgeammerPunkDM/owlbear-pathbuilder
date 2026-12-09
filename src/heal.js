// Лечащие расходники (зелья лечения, эликсиры жизни и т. п.): формулы из данных PF2e для Foundry (public/ref/heal.json).
import { BASE } from "./shared.js";
import { normName } from "./ref.js";

let table = null; // norm → [название, формула]
export function loadHeal(onReady) {
  if (table) return;
  table = {};
  fetch(`${BASE}ref/heal.json`).then((r) => (r.ok ? r.json() : {})).catch(() => ({}))
    .then((t) => { table = t; onReady?.(); });
}

/** Формула лечения предмета или null: «Healing Potion (Minor)» → «1d8» */
export function healFormula(name) {
  if (!table || !name) return null;
  return table[normName(name)]?.[1] || null;
}
