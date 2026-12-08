// Баффы и дебаффы, которые игрок добавляет вручную, и их сложение по правилам PF2.
//
// Эффект: { id, name, value, type, target, on, once }
//   value  — число (для урона можно формулу кубов: "1d6", "2d6+1")
//   type   — "circumstance" | "status" | "item" | "untyped"
//   target — "attack" (атаки), "damage" (урон), "checks" (все проверки, включая атаки)
//   on     — включён ли сейчас
//   once   — снять после первого подходящего броска

export const TYPES = {
  circumstance: "обстоятельство",
  status: "статус",
  item: "предмет",
  untyped: "без типа",
};
export const TARGETS = {
  attack: "к атаке",
  damage: "к урону",
  checks: "ко всем проверкам",
};

export const PRESETS = [
  { name: "Благословение", value: 1, type: "status", target: "attack" },
  { name: "Гимн отваги", value: 1, type: "status", target: "attack", pair: { value: 1, type: "status", target: "damage" } },
  { name: "Героизм", value: 1, type: "status", target: "checks" },
  { name: "Помощь", value: 1, type: "circumstance", target: "checks", once: true },
  { name: "Испуг", value: -1, type: "status", target: "checks" },
  { name: "Тошнота", value: -1, type: "status", target: "checks" },
];

const isFormula = (v) => typeof v === "string" && /d/i.test(v);
export const fmtVal = (v) => (isFormula(v) ? "+" + v : Number(v) >= 0 ? "+" + Number(v) : "−" + Math.abs(Number(v)));

/** Эффекты, которые действуют на бросок данного вида ("attack" | "check" | "damage") */
export function applicable(mods, kind) {
  return (mods || []).filter((m) => {
    if (!m.on) return false;
    if (kind === "damage") return m.target === "damage";
    if (kind === "attack") return m.target === "attack" || m.target === "checks";
    return m.target === "checks";
  });
}

/**
 * Сложение по PF2: из бонусов одного типа берётся наибольший, из штрафов одного типа — наихудший;
 * бонусы и штрафы без типа складываются. Формулы кубов (только для урона) добавляются все.
 * Возвращает { total, used: [эффекты, которые реально учтены], formulas: ["1d6", ...] }.
 */
export function stack(mods) {
  const used = [];
  const formulas = [];
  const best = {}; // type -> лучший бонус
  const worst = {}; // type -> худший штраф
  for (const m of mods) {
    if (isFormula(m.value)) {
      formulas.push(String(m.value));
      used.push(m);
      continue;
    }
    const v = Number(m.value) || 0;
    if (!v) continue;
    if (m.type === "untyped") {
      used.push(m);
      continue;
    }
    if (v > 0 && (!best[m.type] || v > Number(best[m.type].value))) best[m.type] = m;
    if (v < 0 && (!worst[m.type] || v < Number(worst[m.type].value))) worst[m.type] = m;
  }
  used.push(...Object.values(best), ...Object.values(worst));
  const total = used.reduce((s, m) => s + (isFormula(m.value) ? 0 : Number(m.value) || 0), 0);
  return { total, used, formulas };
}

/** Текст вида "+1 Благословение, −1 Испуг" */
export function describe(used) {
  return used.map((m) => `${fmtVal(m.value)} ${m.name}`).join(", ");
}
