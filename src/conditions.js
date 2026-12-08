// Состояния Pathfinder 2e Remaster (Player Core) и их влияние на броски.
//
// Состояния персонажа хранятся как { ключ: значение }:
//   числовые (Испуган 2) — число, без значения (Лежит ничком) — 1,
//   продолжительный урон — строка вида "1d6 огонь, 2 кровотечение".

export const CONDITIONS = {
  // ---- со значением ----
  frightened: { name: "Испуган", valued: true, group: "num",
    desc: "Штраф статуса −N ко всем проверкам и КС. В конце каждого вашего хода значение уменьшается на 1." },
  sickened: { name: "Тошнота", valued: true, group: "num",
    desc: "Штраф статуса −N ко всем проверкам и КС. Нельзя добровольно что-либо проглотить. Можно потратить действие на попытку избавиться (Стойкость)." },
  clumsy: { name: "Неуклюжесть", valued: true, group: "num",
    desc: "Штраф статуса −N к проверкам и КС на основе Ловкости: КБ, Реакция, атаки Ловкостью, Акробатика, Скрытность, Воровство." },
  enfeebled: { name: "Ослабление", valued: true, group: "num",
    desc: "Штраф статуса −N к броскам и КС на основе Силы: атаки и урон Силой, Атлетика." },
  stupefied: { name: "Отупение", valued: true, group: "num",
    desc: "Штраф статуса −N к проверкам и КС на основе Интеллекта, Мудрости и Харизмы (Воля, Восприятие, атаки и КС заклинаний). При сотворении заклинания — проверка (КС 5 + N), иначе заклинание теряется." },
  drained: { name: "Истощение", valued: true, group: "num",
    desc: "Штраф статуса −N к проверкам на основе Телосложения (Стойкость). Теряете ОЗ, равные уровню × N, и максимум ОЗ уменьшается на столько же." },
  slowed: { name: "Замедлен", valued: true, group: "num",
    desc: "В начале хода получаете на N действий меньше." },
  stunned: { name: "Ошеломлён", valued: true, group: "num",
    desc: "Нельзя действовать. Теряете N действий (значение уменьшается на потраченные действия). Перекрывает «Замедлен»." },
  dying: { name: "При смерти", valued: true, group: "death",
    desc: "Без сознания. В начале хода — проверка восстановления (КС 10 + значение). При значении 4 (минус «Обречён») персонаж умирает." },
  wounded: { name: "Ранен", valued: true, group: "death",
    desc: "При получении «При смерти» его значение увеличивается на N. Снимается после 10 минут отдыха с полными ОЗ или лечением Медицина." },
  doomed: { name: "Обречён", valued: true, group: "death",
    desc: "Персонаж умирает при значении «При смерти», равном 4 − N. Уменьшается на 1 после полноценного отдыха." },

  // ---- без значения ----
  offGuard: { name: "Застигнут врасплох", group: "flag",
    desc: "Штраф обстоятельства −2 к КБ." },
  prone: { name: "Лежит ничком", group: "flag", implies: ["offGuard"],
    desc: "Застигнут врасплох, штраф обстоятельства −2 к атакам. Передвигаться можно только Ползком. Встать — 1 действие." },
  grabbed: { name: "Схвачен", group: "flag", implies: ["offGuard", "immobilized"],
    desc: "Застигнут врасплох и обездвижен. Действия с признаком «воздействие» требуют проверки (КС 5), иначе теряются." },
  restrained: { name: "Опутан", group: "flag", implies: ["offGuard", "immobilized"],
    desc: "Застигнут врасплох и обездвижен. Нельзя использовать действия с признаками «атака» и «воздействие», кроме Вырваться и Сбежать." },
  immobilized: { name: "Обездвижен", group: "flag",
    desc: "Нельзя использовать действия с признаком «передвижение»." },
  paralyzed: { name: "Парализован", group: "flag", implies: ["offGuard"],
    desc: "Застигнут врасплох. Нельзя действовать, кроме Вспоминания знаний и чисто ментальных действий." },
  unconscious: { name: "Без сознания", group: "flag", implies: ["offGuard", "blinded", "prone"],
    desc: "Штраф статуса −4 к КБ, Восприятию и Реакции. Ослеплён, застигнут врасплох, лежит ничком. Нельзя действовать." },
  blinded: { name: "Ослеплён", group: "flag",
    desc: "Ничего не видно: всё вокруг — труднопроходимая местность, автоматический критический провал проверок Восприятия, требующих зрения. Невосприимчив к визуальным эффектам." },
  dazzled: { name: "Ослеплён светом", group: "flag",
    desc: "Всё, что вы видите, для вас скрыто (проверка КС 5 при выборе цели)." },
  deafened: { name: "Глухота", group: "flag",
    desc: "Автоматический критический провал проверок Восприятия на слух. При действиях с признаком «слуховой» — проверка (КС 5)." },
  fatigued: { name: "Утомление", group: "flag",
    desc: "Штраф статуса −1 к КБ и спасброскам. В режиме исследования нельзя выбрать занятие. Снимается полноценным отдыхом." },
  confused: { name: "Замешательство", group: "flag", implies: ["offGuard"],
    desc: "Застигнут врасплох, не отличаете друзей от врагов, атакуете случайные цели. Можно выйти: при получении урона — проверка (КС 11)." },
  fascinated: { name: "Очарован", group: "flag",
    desc: "Штраф статуса −2 к Восприятию и навыкам. Нельзя использовать действия с признаком «концентрация», не связанные с объектом очарования." },
  fleeing: { name: "Бегство", group: "flag",
    desc: "Тратите действия на то, чтобы убегать от источника. Нельзя Медлить и использовать реакции." },
  quickened: { name: "Ускорен", group: "flag",
    desc: "Одно дополнительное действие в начале хода (для того, что указал эффект)." },
  invisible: { name: "Невидим", group: "flag",
    desc: "Вас не видят; для врагов вы незамечены, пока вас не обнаружат." },
  encumbered: { name: "Перегружен", group: "flag", implies: ["clumsy:1"],
    desc: "Неуклюжесть 1, скорость −10 футов." },
  controlled: { name: "Под контролем", group: "flag",
    desc: "Действиями персонажа управляет другое существо." },
  petrified: { name: "Окаменение", group: "flag",
    desc: "Персонаж превращён в камень и ничего не может делать." },

  // ---- особое ----
  persistent: { name: "Продолжительный урон", group: "persistent",
    desc: "Урон в конце каждого вашего хода, затем чистая проверка КС 15 — при успехе эффект заканчивается." },
};

export const ORDER = Object.keys(CONDITIONS);

/** Состояния с учётом подразумеваемых (Схвачен → Застигнут врасплох + Обездвижен и т. д.) */
export function expand(conds) {
  const out = { ...(conds || {}) };
  if (out.dying) out.unconscious = 1;
  let changed = true;
  while (changed) {
    changed = false;
    for (const k of Object.keys(out)) {
      for (const imp of CONDITIONS[k]?.implies || []) {
        const [key, v] = imp.split(":");
        const val = v ? Number(v) : 1;
        if (!out[key] || (CONDITIONS[key]?.valued && out[key] < val)) {
          out[key] = Math.max(out[key] || 0, val);
          changed = true;
        }
      }
    }
  }
  return out;
}

/**
 * Штрафы от состояний для броска или КС.
 * target: { kind, ability }
 *   kind: "attack" | "damage" | "skill" | "perception" | "save" | "ac" | "spell" | "classdc"
 *   ability: "str" | "dex" | "con" | "int" | "wis" | "cha"
 * Возвращает { total, parts: [{ name, value, type }] } — со сложением по PF2:
 * из штрафов одного типа учитывается только худший.
 */
export function penalties(conds, target) {
  const c = expand(conds);
  const { kind, ability } = target;
  const all = [];
  const add = (key, value, type = "status") => all.push({ key, name: label(key, c[key]), value, type });
  const isCheckOrDC = kind !== "damage";
  const mental = ["int", "wis", "cha"].includes(ability);

  if (c.frightened && isCheckOrDC) add("frightened", -c.frightened);
  if (c.sickened && isCheckOrDC) add("sickened", -c.sickened);
  if (c.clumsy && ability === "dex" && isCheckOrDC) add("clumsy", -c.clumsy);
  if (c.enfeebled && ability === "str" && ["attack", "damage", "skill", "classdc"].includes(kind)) add("enfeebled", -c.enfeebled);
  if (c.drained && ability === "con" && isCheckOrDC) add("drained", -c.drained);
  if (c.stupefied && mental && isCheckOrDC) add("stupefied", -c.stupefied);
  if (c.fatigued && (kind === "ac" || kind === "save")) add("fatigued", -1);
  if (c.unconscious && (kind === "ac" || kind === "perception" || (kind === "save" && ability === "dex"))) add("unconscious", -4);
  if (c.fascinated && (kind === "perception" || kind === "skill")) add("fascinated", -2);
  if (c.offGuard && kind === "ac") add("offGuard", -2, "circumstance");
  if (c.prone && kind === "attack") add("prone", -2, "circumstance");

  // По одному худшему штрафу каждого типа
  const worst = {};
  for (const p of all) if (!worst[p.type] || p.value < worst[p.type].value) worst[p.type] = p;
  const parts = Object.values(worst);
  return { total: parts.reduce((s, p) => s + p.value, 0), parts, ignored: all.filter((p) => !parts.includes(p)) };
}

export function label(key, value) {
  const def = CONDITIONS[key];
  if (!def) return key;
  if (key === "persistent") return `${def.name}: ${value}`;
  return def.valued ? `${def.name} ${value}` : def.name;
}

/** "−2 Испуган 2, −2 Застигнут врасплох" */
export const describe = (parts) =>
  parts.map((p) => `${p.value < 0 ? "−" + Math.abs(p.value) : "+" + p.value} ${p.name}`).join(", ");

/**
 * Персонаж с учётом состояний: все числа на листе уже со штрафами,
 * notes[метка броска] — расшифровка для текста броска.
 */
export function applyConditions(c, conds) {
  if (!c || !conds || !Object.keys(conds).length) return c;
  const notes = {};
  const adj = (value, kind, ability, ...labels) => {
    const p = penalties(conds, { kind, ability });
    if (p.parts.length) for (const l of labels) notes[l] = describe(p.parts);
    return value + p.total;
  };
  const out = { ...c, notes };
  out.ac = adj(c.ac, "ac", "dex", "КБ");
  out.perception = { ...c.perception, value: adj(c.perception.value, "perception", "wis", "Восприятие", "Инициатива (Восприятие)") };
  const saveAb = { fortitude: "con", reflex: "dex", will: "wis" };
  out.saves = Object.fromEntries(Object.entries(c.saves).map(([k, s]) => [k, { ...s, value: adj(s.value, "save", saveAb[k], s.label) }]));
  out.skills = c.skills.map((s) => ({ ...s, value: adj(s.value, "skill", s.ability, s.label) }));
  out.classDC = adj(c.classDC, "classdc", c.keyAbility, "КС класса");
  out.weapons = c.weapons.map((w) => {
    const labels = [`${w.name}: атака`, `${w.name}: атака (2-я)`, `${w.name}: атака (3-я)`];
    const attack = adj(w.attack, "attack", w.ability, ...labels);
    const dp = penalties(conds, { kind: "damage", ability: w.ability });
    let damage = w.damage;
    const b = (w.dmgBonus || 0) + dp.total;
    if (dp.total) {
      damage = w.dice + (b ? (b > 0 ? "+" : "") + b : "");
      notes[`урон ${w.name}`] = describe(dp.parts);
    }
    return { ...w, attack, damage, dmgBonus: b };
  });
  out.casters = c.casters.map((cs) => ({
    ...cs,
    attack: adj(cs.attack, "spell", cs.ability, `${cs.name}: атака заклинанием`),
    dc: adj(cs.dc, "spell", cs.ability),
  }));
  out.focus = c.focus.map((f) => ({ ...f, attack: adj(f.attack, "spell", f.ability, "Фокусное: атака"), dc: adj(f.dc, "spell", f.ability) }));
  const drained = Number(expand(conds).drained) || 0;
  if (drained) out.hpMax = Math.max(1, c.hpMax - c.level * drained);
  if (expand(conds).encumbered) out.speed = Math.max(5, c.speed - 10);
  return out;
}
