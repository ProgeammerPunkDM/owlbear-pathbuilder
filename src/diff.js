// Сравнение двух версий билда Pathbuilder: список изменений по-русски.
import { computeCharacter, ABILITIES, PROF_NAMES } from "./pathbuilder.js";

const fmt = (n) => (n >= 0 ? "+" + n : "−" + Math.abs(n));

function listDiff(label, before, after, out) {
  const count = (arr) => arr.reduce((m, x) => m.set(x, (m.get(x) || 0) + 1), new Map());
  const a = count(before), b = count(after);
  const added = [], removed = [];
  for (const [k, n] of b) if (n > (a.get(k) || 0)) added.push(k);
  for (const [k, n] of a) if (n > (b.get(k) || 0)) removed.push(k);
  if (added.length) out.push(`${label}: добавлено — ${added.join(", ")}`);
  if (removed.length) out.push(`${label}: убрано — ${removed.join(", ")}`);
}

export function diffBuilds(oldBuild, newBuild) {
  const a = computeCharacter(oldBuild), b = computeCharacter(newBuild);
  const out = [];
  if (a.level !== b.level) out.push(`Уровень: ${a.level} → ${b.level}`);
  if (a.className !== b.className) out.push(`Класс: ${a.className} → ${b.className}`);
  for (const [k, short] of ABILITIES) if (a.abil[k] !== b.abil[k]) out.push(`${short}: ${fmt(a.abil[k])} → ${fmt(b.abil[k])}`);
  if (a.hpMax !== b.hpMax) out.push(`Макс. ОЗ: ${a.hpMax} → ${b.hpMax}`);
  if (a.ac !== b.ac) out.push(`КБ: ${a.ac} → ${b.ac}`);
  if (a.perception.value !== b.perception.value) out.push(`Восприятие: ${fmt(a.perception.value)} → ${fmt(b.perception.value)}`);
  for (const k of ["fortitude", "reflex", "will"]) {
    if (a.saves[k].value !== b.saves[k].value) out.push(`${b.saves[k].label}: ${fmt(a.saves[k].value)} → ${fmt(b.saves[k].value)}`);
  }
  const skillsA = new Map(a.skills.map((s) => [s.key, s]));
  for (const s of b.skills) {
    const o = skillsA.get(s.key);
    if (!o) out.push(`Новый навык: ${s.label} (${PROF_NAMES[s.rank]})`);
    else if (o.rank !== s.rank) out.push(`${s.label}: ${PROF_NAMES[o.rank]} → ${PROF_NAMES[s.rank]}`);
  }
  listDiff("Черты", a.feats.map((f) => f.name), b.feats.map((f) => f.name), out);
  listDiff("Особенности", a.specials, b.specials, out);
  const spells = (c) => c.casters.flatMap((cs) => cs.ranks.flatMap((r) => r.spells)).concat(c.focus.flatMap((f) => [...f.cantrips, ...f.spells]));
  listDiff("Заклинания", spells(a), spells(b), out);
  listDiff("Оружие", a.weapons.map((w) => w.name), b.weapons.map((w) => w.name), out);
  listDiff("Броня", a.armor.map((x) => x.name), b.armor.map((x) => x.name), out);
  const items = (c) => c.equipment.map((e) => (e.qty > 1 ? `${e.name} ×${e.qty}` : e.name));
  listDiff("Снаряжение", items(a), items(b), out);
  const gp = (m) => (m.pp || 0) * 10 + (m.gp || 0) + (m.sp || 0) / 10 + (m.cp || 0) / 100;
  if (gp(a.money) !== gp(b.money)) out.push(`Деньги: ${+gp(a.money).toFixed(2)} зм → ${+gp(b.money).toFixed(2)} зм`);
  return out;
}
