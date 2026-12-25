// Разбор JSON-экспорта Pathbuilder 2e и расчёт производных характеристик.

export const ABILITIES = [
  ["str", "СИЛ", "Сила"],
  ["dex", "ЛОВ", "Ловкость"],
  ["con", "ТЕЛ", "Телосложение"],
  ["int", "ИНТ", "Интеллект"],
  ["wis", "МДР", "Мудрость"],
  ["cha", "ХАР", "Харизма"],
];

export const SKILLS = [
  ["acrobatics", "Acrobatics", "Акробатика", "dex"],
  ["arcana", "Arcana", "Аркана", "int"],
  ["athletics", "Athletics", "Атлетика", "str"],
  ["crafting", "Crafting", "Ремесло", "int"],
  ["deception", "Deception", "Обман", "cha"],
  ["diplomacy", "Diplomacy", "Дипломатия", "cha"],
  ["intimidation", "Intimidation", "Запугивание", "cha"],
  ["medicine", "Medicine", "Медицина", "wis"],
  ["nature", "Nature", "Природа", "wis"],
  ["occultism", "Occultism", "Оккультизм", "int"],
  ["performance", "Performance", "Выступление", "cha"],
  ["religion", "Religion", "Религия", "wis"],
  ["society", "Society", "Общество", "int"],
  ["stealth", "Stealth", "Скрытность", "dex"],
  ["survival", "Survival", "Выживание", "wis"],
  ["thievery", "Thievery", "Воровство", "dex"],
];

export const PROF_RANKS = { 0: "Н", 2: "О", 4: "Э", 6: "М", 8: "Л" };
export const PROF_NAMES = { 0: "Нетренирован", 2: "Обучен", 4: "Эксперт", 6: "Мастер", 8: "Легенда" };

const STRIKING = { striking: 1, greaterStriking: 2, majorStriking: 3 };

const num = (v, d = 0) => (typeof v === "number" && isFinite(v) ? v : Number(v) || d);

/** Ссылка "https://pathbuilder2e.com/json.php?id=123456" или просто "123456" -> "123456" */
export function extractPathbuilderId(input) {
  const s = String(input || "").trim();
  const m = s.match(/id=(\d+)/) || s.match(/^(\d{3,})$/);
  return m ? m[1] : null;
}

/** Принимает объект {success, build} или сам build. Возвращает build либо бросает ошибку. */
export function parseBuild(raw) {
  let data = raw;
  if (typeof data === "string") data = JSON.parse(data);
  if (data && data.build) {
    if (data.success === false) throw new Error("Pathbuilder вернул success: false — проверьте ID экспорта.");
    data = data.build;
  }
  if (!data || typeof data !== "object" || !data.name || !data.abilities) {
    throw new Error("Это не похоже на JSON-экспорт Pathbuilder 2e.");
  }
  return data;
}

export const abilityMod = (score) => Math.floor((num(score, 10) - 10) / 2);

export function computeCharacter(b) {
  const level = num(b.level, 1);
  const P = b.proficiencies || {};
  const mods = b.mods || {};
  const attr = b.attributes || {};

  const abil = {};
  for (const [k] of ABILITIES) abil[k] = abilityMod(b.abilities?.[k]);

  const profBonus = (rank) => (num(rank) > 0 ? num(rank) + level : 0);
  // В Pathbuilder "mods" выглядят как { "Athletics": { "Item Bonus": 1 } }
  const bonus = (...names) => {
    let total = 0;
    for (const n of names) {
      const m = mods[n];
      if (m && typeof m === "object") for (const v of Object.values(m)) total += num(v);
    }
    return total;
  };
  const stat = (rank, abilityKey, ...modNames) => ({
    rank: num(rank),
    value: abil[abilityKey] + profBonus(rank) + bonus(...modNames),
  });

  const hpMax =
    num(attr.ancestryhp) +
    num(attr.bonushp) +
    (num(attr.classhp) + num(attr.bonushpPerLevel) + abil.con) * level;

  const perception = stat(P.perception, "wis", "Perception");
  const saves = {
    fortitude: { label: "Стойкость", ...stat(P.fortitude, "con", "Fortitude", "Saving Throws", "All Saves") },
    reflex: { label: "Реакция", ...stat(P.reflex, "dex", "Reflex", "Saving Throws", "All Saves") },
    will: { label: "Воля", ...stat(P.will, "wis", "Will", "Saving Throws", "All Saves") },
  };

  const skills = SKILLS.map(([key, en, ru, ab]) => ({
    key, en, label: ru, ability: ab, ...stat(P[key], ab, en),
  }));
  const lores = (b.lores || []).map((l) => (Array.isArray(l) ? [l[0], num(l[1])] : [l?.name, num(l?.prof)])).filter(([n]) => n);
  // Командир: Знание военного дела растёт само (обучен; эксперт с 3 ур., мастер с 7, легенда с 15)
  if (/commander/i.test([b.class, b.dualClass].join(" "))) {
    const min = level >= 15 ? 8 : level >= 7 ? 6 : level >= 3 ? 4 : 2;
    const war = lores.find(([n]) => /^warfare( lore)?$/i.test(String(n).trim()));
    if (war) war[1] = Math.max(war[1], min); else lores.unshift(["Warfare", min]);
  }
  for (const [name, rank] of lores) {
    skills.push({
      key: "lore:" + name, en: name + " Lore", label: "Знание: " + name, ability: "int", lore: true,
      ...stat(rank, "int", name + " Lore", "Lore"),
    });
  }

  const key = b.keyability || "str";
  const classDC = 10 + (abil[key] ?? 0) + profBonus(P.classDC);

  let ac = num(b.acTotal?.acTotal, 0);
  if (!ac) ac = 10 + abil.dex + profBonus(P.unarmored);
  // Доспех, надетый (или снятый) в моде, а не в Pathbuilder: КБ считаем сами
  const wear = b.wear;
  if (wear) {
    const t = b.acTotal || {};
    const misc = num(t.acTotal) ? Math.max(0, num(t.acTotal) - 10 - num(t.acProfBonus) - num(t.acAbilityBonus) - num(t.acItemBonus)) : 0;
    ac = 10 + Math.min(abil.dex, wear.d ?? 99) + profBonus(P[wear.c || "unarmored"]) + num(wear.a) + num(wear.p) + misc;
    // Руна стойкости: новая вместо той, что Pathbuilder уже учёл в спасбросках
    const tier = (r) => (/resilient/i.test(r || "") ? (/major/i.test(r) ? 3 : /greater/i.test(r) ? 2 : 1) : 0);
    const old = tier((b.armor || []).find((a) => a.worn && !a.recv && a.prof !== "shield")?.res);
    for (const [k, en] of [["fortitude", "Fortitude"], ["reflex", "Reflex"], ["will", "Will"]]) {
      const counted = [en, "Saving Throws", "All Saves"].some((n) => num(mods[n]?.["Item Bonus"]) > 0);
      saves[k].value += num(wear.r) - (counted ? old : 0);
    }
  }

  const specOf = (rank) => {
    const sp = (b.specials || []).join("|");
    return /greater weapon specialization/i.test(sp) ? ({ 4: 4, 6: 6, 8: 8 }[rank] || 0)
      : /weapon specialization/i.test(sp) ? ({ 4: 2, 6: 3, 8: 4 }[rank] || 0) : 0;
  };
  // Оружие, добавленное в моде: характеристика и урон — по признакам, владение — по категории и по названию
  const isThief = [...(b.specials || []), ...(b.feats || []).map((f) => (Array.isArray(f) ? f[0] : f?.name))].some((s) => /^thief( racket)?$/i.test(String(s)));
  const calcWeapon = (w) => {
    const has = (t) => new RegExp(`(^|, )${t}`, "i").test(w.tr || "");
    const ranged = num(w.rg) > 0, dexBetter = abil.dex > abil.str;
    const ability = ranged ? (has("brutal") ? "str" : "dex") : has("finesse") && dexBetter ? "dex" : "str";
    let rank = num(P[w.prof]);
    for (const [k, r] of [["trained", 2], ["expert", 4], ["master", 6], ["legendary", 8]]) {
      if ((b.specificProficiencies?.[k] || []).some((n) => String(n).toLowerCase() === String(w.name).toLowerCase())) rank = Math.max(rank, r);
    }
    const mod = !ranged ? (isThief && has("finesse") && dexBetter ? abil.dex : abil.str)
      : has("thrown") ? abil.str : has("propulsive") ? (abil.str > 0 ? Math.floor(abil.str / 2) : abil.str) : 0;
    return { ability, rank, attack: abil[ability], dmg: mod + (has("kickback") ? 1 : 0) + specOf(rank) };
  };
  const weapons = (b.weapons || []).map((w) => {
    const dice = 1 + (STRIKING[w.str] || 0) + (w.increasedDice ? 1 : 0);
    // Оружие, переданное другим персонажем: атаку и урон считаем по характеристикам и владению получателя
    const calc = w.calc ? calcWeapon(w) : null;
    const recv = calc || (w.recv ? { attack: abil[w.ab] ?? abil.str, dmg: (w.sd ? abil.str : 0) + specOf(num(P[w.prof])) } : null);
    const attack = recv ? recv.attack + profBonus(calc ? calc.rank : P[w.prof]) + num(w.pot)
      : typeof w.attack === "number"
        ? w.attack
        : abil.str + profBonus(P[w.prof]) + num(w.pot);
    const dmgBonus = recv ? recv.dmg : num(w.damageBonus);
    // Какой характеристикой атакует оружие (в экспорте этого нет — выводим из бонуса атаки)
    const usedMod = attack - profBonus(P[w.prof]) - num(w.pot);
    const ability = calc ? calc.ability : usedMod === abil.dex && abil.dex !== abil.str ? "dex" : "str";
    const die = w.die || "d4";
    let damage = `${dice}${die}`;
    if (dmgBonus) damage += (dmgBonus > 0 ? "+" : "") + dmgBonus;
    const extra = (w.extraDamage || []).filter(Boolean).map(String);
    return {
      name: w.display || w.name,
      baseName: w.name,
      attack,
      damage,
      damageType: w.damageType || "",
      extra,
      runes: [w.pot ? `+${w.pot}` : "", w.str || "", ...(w.runes || [])].filter(Boolean),
      ability,
      dmgBonus,
      dice: `${dice}${die}`,
      pot: num(w.pot),
      strTier: STRIKING[w.str] || 0,
      qty: num(w.qty, 1),
      ...(w.recv ? { recv: true, from: w.from || "", own: !!w.own } : {}),
      ...(w.calc ? { traits: w.tr || "", ranged: !!w.rg } : {}),
    };
  });

  // Безоружная атака (кулак): Pathbuilder её часто не экспортирует
  if (!weapons.some((w) => /\b(fist|кулак)\b/i.test(`${w.name} ${w.baseName}`))) {
    const wraps = (b.equipment || []).map((e) => String(Array.isArray(e) ? e[0] : e?.name || ""))
      .find((n) => /handwraps of mighty blows/i.test(n)) || "";
    const pot = num(/\+(\d)/.exec(wraps)?.[1]);
    const strTier = /major striking/i.test(wraps) ? 3 : /greater striking/i.test(wraps) ? 2 : /striking/i.test(wraps) ? 1 : 0;
    const rank = num(P.unarmed);
    const ability = abil.dex > abil.str ? "dex" : "str"; // кулак — точное оружие
    const spec = specOf(rank);
    const dmgBonus = abil.str + spec;
    const dice = `${1 + strTier}d4`;
    weapons.push({
      name: "Fist", baseName: "Fist", attack: abil[ability] + profBonus(rank) + pot + bonus("Unarmed Attacks", "Attacks"),
      damage: dice + (dmgBonus ? (dmgBonus > 0 ? "+" : "") + dmgBonus : ""), damageType: "B", extra: [],
      runes: [pot ? `+${pot}` : "", ["", "striking", "greaterStriking", "majorStriking"][strTier]].filter(Boolean),
      ability, dmgBonus, dice, pot, strTier, qty: 1, unarmed: true, auto: true,
    });
  }

  const casters = (b.spellCasters || []).map((c) => {
    const ab = c.ability || "cha";
    const prof = profBonus(c.proficiency);
    const ranks = [];
    for (const s of c.spells || []) {
      const rank = num(s.spellLevel);
      ranks[rank] = ranks[rank] || { rank, spells: [], slots: num(c.perDay?.[rank]) };
      ranks[rank].spells.push(...(s.list || []));
    }
    // Подготовленные заклинания (если есть) показываем вместо полного списка
    for (const s of c.prepared || []) {
      const rank = num(s.spellLevel);
      if (!s.list?.length) continue;
      ranks[rank] = ranks[rank] || { rank, spells: [], slots: num(c.perDay?.[rank]) };
      ranks[rank].prepared = s.list;
    }
    (c.perDay || []).forEach((n, rank) => {
      if (num(n) > 0 && !ranks[rank]) ranks[rank] = { rank, spells: [], slots: num(n) };
    });
    return {
      name: c.name,
      ability: ab,
      tradition: c.magicTradition,
      type: c.spellcastingType,
      innate: !!c.innate,
      attack: abil[ab] + prof,
      dc: 10 + abil[ab] + prof,
      focusPoints: num(c.focusPoints),
      ranks: ranks.filter(Boolean),
    };
  });

  const focus = [];
  for (const [tradition, byAbility] of Object.entries(b.focus || {})) {
    for (const [ab, f] of Object.entries(byAbility || {})) {
      const prof = profBonus(f.proficiency);
      const mod = num(f.abilityBonus, abil[ab] ?? 0);
      focus.push({
        tradition,
        ability: ab,
        attack: mod + prof + num(f.itemBonus),
        dc: 10 + mod + prof + num(f.itemBonus),
        cantrips: f.focusCantrips || [],
        spells: f.focusSpells || [],
      });
    }
  }

  const feats = (b.feats || []).map((f) => {
    const [name, extra, type, lvl] = Array.isArray(f) ? f : [f?.name, f?.extra, f?.type, f?.level];
    return { name, extra: extra || "", type: type || "", level: lvl ?? "" };
  });

  const equipment = (b.equipment || []).map((e) => {
    const [name, qty, , invested] = Array.isArray(e) ? e : [e?.name, e?.qty, null, e?.invested];
    return { name, qty: num(qty, 1), invested: invested === "Invested" || invested === true };
  });

  return {
    name: b.name,
    level,
    className: [b.class, b.dualClass].filter(Boolean).join(" / "),
    ancestry: b.ancestry || "",
    heritage: b.heritage || "",
    background: b.background || "",
    deity: b.deity || "",
    size: b.sizeName || "",
    languages: b.languages || [],
    keyAbility: key,
    abil,
    scores: b.abilities,
    hpMax,
    ac,
    shield: num(b.acTotal?.shieldBonus),
    speed: num(attr.speed) + num(attr.speedBonus),
    speedBase: num(attr.speed), speedBonus: num(attr.speedBonus),
    perception,
    saves,
    skills,
    classDC,
    weapons,
    armor: (b.armor || []).map((a) => ({
      name: a.display || a.name, baseName: a.name, worn: wear && a.prof !== "shield" ? (a.display || a.name) === wear.n : !!a.worn, pbWorn: !!a.worn && !a.recv, ...(a.recv ? { recv: true, from: a.from || "", own: !!a.own } : {}), prof: a.prof || "", pot: num(a.pot),
      // Всё, где Pathbuilder может указать руну (у щитов — руна укрепления)
      runeText: [a.display, a.res, a.pot, ...(Array.isArray(a.runes) ? a.runes : [])].filter((x) => x !== undefined && x !== null && x !== "" && x !== 0).map(String),
      res: a.res || "", runes: (Array.isArray(a.runes) ? a.runes : []).filter(Boolean).map(String),
      raw: JSON.stringify(a),
    })),
    casters,
    focus,
    focusPoints: num(b.focusPoints),
    feats,
    specials: b.specials || [],
    pets: Array.isArray(b.pets) ? b.pets : [],
    familiars: Array.isArray(b.familiars) ? b.familiars : [],
    shields: (Array.isArray(b.shields) ? b.shields : []).map((x) => (typeof x === "string" ? x : x?.display || x?.name)).filter(Boolean),
    equipment,
    money: b.money || {},
    resistances: b.resistances || [],
  };
}

/** Чётные уровни, на которых даётся черта свободного архетипа */
export const faLevels = (level) => Array.from({ length: Math.floor(level / 2) }, (_, i) => (i + 1) * 2);

/**
 * Применяет ручные дополнения к билду (вариант «Свободный архетип»):
 * fa.feats  — { "2": "Champion Dedication", ... }
 * fa.skills — { religion: 2, ... } — владение навыками, полученное от архетипа (не понижает).
 */
export function withExtras(build, fa) {
  if (!fa) return build;
  const b = { ...build, proficiencies: { ...(build.proficiencies || {}) } };
  for (const [k, rank] of Object.entries(fa.skills || {})) {
    if (k.startsWith("lore:")) {
      const name = k.slice(5);
      const lores = (b.lores || []).map((l) => (Array.isArray(l) ? [...l] : l));
      const hit = lores.find((l) => Array.isArray(l) && l[0] === name);
      if (hit) hit[1] = Math.max(hit[1] || 0, rank);
      else lores.push([name, rank]);
      b.lores = lores;
    } else {
      b.proficiencies[k] = Math.max(b.proficiencies[k] || 0, rank);
    }
  }
  const lvl = Number(build.level) || 1;
  const extra = Object.entries(fa.feats || {})
    .filter(([l, name]) => name && Number(l) <= lvl)
    .map(([l, name]) => [name, null, "Свободный архетип", Number(l)]);
  if (extra.length) b.feats = [...(build.feats || []), ...extra];
  return b;
}
