// Спутники: фамильяр (считается от хозяина) и спутник-животное и прочие (характеристики вписываются вручную:
// Pathbuilder их не экспортирует).
//
// Состояние — rec.st.comp: { added: [{ name, kind }], <ключ>: { dmg, cfg: { ac, hp, per, fort, ref, will, speed, attacks, skills } } }

const str = (v) => (v === undefined || v === null ? "" : String(v));

/** Спутники из экспорта Pathbuilder (поля pets и familiars) и добавленные вручную */
export function companionsOf(build, st) {
  const out = [];
  const push = (x, fromFam) => {
    if (!x) return;
    if (typeof x === "string") x = { name: x };
    const type = str(x.type);
    const kind = fromFam || /familiar/i.test(type) ? "familiar" : /animal|companion/i.test(type) || x.animal ? "animal" : "other";
    const name = str(x.name || x.animal || x.specific || type || "Спутник");
    out.push({
      key: `${kind}:${name}`, kind, name, from: "pb",
      detail: [x.animal, x.specific, x.mature ? "взрослый" : "", x.incredible ? `невероятный${x.incredibleType ? " " + x.incredibleType : ""}` : ""].filter(Boolean).join(", "),
      abilities: [...(x.abilities || []), ...(x.specializations || [])].map(str).filter(Boolean),
    });
  };
  for (const p of build?.pets || []) push(p, false);
  for (const f of build?.familiars || []) push(f, true);
  for (const a of st?.comp?.added || []) out.push({ key: `${a.kind}:${a.name}`, kind: a.kind, name: a.name, from: "manual", detail: "", abilities: [] });
  const seen = new Set();
  return out.filter((x) => !seen.has(x.key) && seen.add(x.key));
}

export const KIND_RU = { familiar: "фамильяр", animal: "спутник-животное", other: "спутник" };

/** Характеристики фамильяра по правилам: ОЗ 5 × уровень, КБ и спасброски хозяина, Восприятие/Акробатика/Скрытность = уровень + атрибут заклинаний */
export function familiarStats(c) {
  const ab = c.casters?.[0]?.ability || "cha";
  const m = c.level + (c.abil?.[ab] || 0);
  return {
    hp: 5 * c.level, ac: c.ac, per: m, fort: c.saves.fortitude.value, ref: c.saves.reflex.value, will: c.saves.will.value,
    speed: 25, skills: `Акробатика +${m}; Скрытность +${m}`, attacks: "",
  };
}

/** «Челюсти +9 1d8+4 колющий, agile; Коготь +9 1d6+4» → [{ name, atk, dmg, agile }] */
export function parseAttacks(text) {
  return str(text).split(/[;\n]/).map((l) => l.trim()).filter(Boolean).map((l) => {
    const m = /^(.*?)\s*([+\-−]\d+)\s*(\d+d\d+(?:\s*[+\-]\s*\d+)?)?\s*(.*)$/i.exec(l.replace("−", "-"));
    if (!m) return { name: l, atk: null, dmg: null, rest: "" };
    return { name: m[1] || "Атака", atk: Number(m[2]), dmg: m[3] ? m[3].replace(/\s+/g, "") : null, rest: m[4], agile: /agile|быстр/i.test(m[4]) };
  });
}

/** Навыки «Атлетика +7; Скрытность +9» → [{ name, mod }] */
export function parseSkills(text) {
  return str(text).split(/[;,\n]/).map((l) => /^(.*?)\s*([+\-−]\d+)$/.exec(l.trim().replace("−", "-"))).filter(Boolean)
    .map((m) => ({ name: m[1], mod: Number(m[2]) }));
}
