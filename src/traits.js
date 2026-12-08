// Признаки оружия PF2 (Player Core / Remaster). В экспорте Pathbuilder их нет,
// поэтому берём из таблицы по названию базового оружия; игрок может поправить вручную.

export const TRAITS = {
  agile: { ru: "Ловкое", desc: "Штраф за множественные атаки −4/−8 вместо −5/−10." },
  finesse: { ru: "Фехтовальное", desc: "Для атаки можно использовать Ловкость вместо Силы (Pathbuilder уже учёл)." },
  deadly: { ru: "Смертоносное", desc: "При крите — дополнительная кость урона этого размера (2 кости с великой руной разящего удара, 3 — с высшей). Не удваивается." },
  fatal: { ru: "Фатальное", desc: "При крите кость урона оружия становится указанной, и добавляется ещё одна такая кость." },
  forceful: { ru: "Мощное", desc: "+1 урона за кость урона на второй атаке за ход, +2 за кость — на третьей и следующих." },
  sweep: { ru: "Размашистое", desc: "+1 обстоятельства к атаке, если в этот ход вы уже атаковали другую цель." },
  backswing: { ru: "Замах", desc: "+1 обстоятельства к следующим атакам в этот ход после промаха этим оружием." },
  backstabber: { ru: "Удар в спину", desc: "+1 точного урона по застигнутой врасплох цели (+2 у оружия +3)." },
  "two-hand": { ru: "Двуручное", desc: "Если держать двумя руками, кость урона становится указанной." },
  versatile: { ru: "Универсальное", desc: "Можно наносить урон указанного типа вместо обычного." },
  volley: { ru: "Залповое", desc: "−2 к атаке по целям ближе указанной дистанции." },
  twin: { ru: "Парное", desc: "+1 обстоятельства к урону за кость, если в этот ход вы уже атаковали другим оружием того же типа." },
  thrown: { ru: "Метательное", desc: "Можно метнуть; указан шаг дистанции." },
  reach: { ru: "Досягаемость", desc: "Досягаемость 10 футов (или больше)." },
  propulsive: { ru: "Толкающее", desc: "К урону добавляется половина модификатора Силы (если положительный)." },
  trip: { ru: "Подсечка", desc: "Можно делать Подсечку этим оружием." },
  shove: { ru: "Толчок", desc: "Можно Толкать этим оружием." },
  disarm: { ru: "Обезоруживание", desc: "Можно Обезоруживать этим оружием." },
  grapple: { ru: "Захват", desc: "Можно делать Захват этим оружием." },
  parry: { ru: "Парирование", desc: "Действие: +1 обстоятельства к КБ до начала следующего хода." },
  nonlethal: { ru: "Несмертельное", desc: "Атаки не убивают, а оглушают." },
  monk: { ru: "Монашеское", desc: "Можно использовать с ударами без оружия монаха." },
  "free-hand": { ru: "Свободная рука", desc: "Не занимает руку." },
  unarmed: { ru: "Без оружия", desc: "Безоружная атака." },
  jousting: { ru: "Турнирное", desc: "Верхом при атаке после Перемещения кость урона больше." },
  reload: { ru: "Перезарядка", desc: "Сколько действий нужно на перезарядку." },
  concussive: { ru: "Контузящее", desc: "Цель применяет к урону худшее из сопротивлений/иммунитетов к колющему или дробящему." },
  kickback: { ru: "Отдача", desc: "−2 к атаке, если Сила ниже +2 (без опоры)." },
  scatter: { ru: "Разлёт", desc: "Урон разлетается в радиусе." },
  attached: { ru: "Прикреплённое", desc: "Крепится к щиту или броне." },
  "ranged-trip": { ru: "Подсечка издалека", desc: "Можно делать Подсечку на дистанции первого шага." },
  tethered: { ru: "На привязи", desc: "Привязано к вам — можно вернуть действием." },
};

// Таблица: базовое оружие (как в Pathbuilder) → признаки
const W = {
  // простое ближнего боя
  "Club": "thrown 10",
  "Dagger": "agile, finesse, thrown 10, versatile S",
  "Gauntlet": "agile, free-hand",
  "Light Mace": "agile, finesse, shove",
  "Longspear": "reach",
  "Mace": "shove",
  "Morningstar": "versatile P",
  "Sickle": "agile, finesse, trip",
  "Spear": "thrown 20",
  "Spiked Gauntlet": "agile, free-hand",
  "Staff": "monk, two-hand d8",
  "Clan Dagger": "agile, parry, versatile B",
  "Katar": "agile, deadly d6, monk",
  "Fist": "agile, finesse, nonlethal, unarmed",
  // простое дальнего боя
  "Blowgun": "agile, nonlethal",
  "Crossbow": "reload 1",
  "Dart": "agile, thrown 20",
  "Hand Crossbow": "reload 1",
  "Heavy Crossbow": "reload 2",
  "Javelin": "thrown 30",
  "Sling": "propulsive, reload 1",
  // воинское ближнего боя
  "Bastard Sword": "two-hand d12",
  "Battle Axe": "sweep",
  "Bo Staff": "monk, parry, reach, trip",
  "Falchion": "forceful, sweep",
  "Flail": "disarm, sweep, trip",
  "Glaive": "deadly d8, forceful, reach",
  "Greataxe": "sweep",
  "Greatclub": "backswing, shove",
  "Greatpick": "fatal d12",
  "Greatsword": "versatile P",
  "Guisarme": "reach, trip",
  "Halberd": "reach, versatile S",
  "Hatchet": "agile, sweep, thrown 10",
  "Lance": "deadly d8, jousting d6, reach",
  "Light Hammer": "agile, thrown 20",
  "Light Pick": "agile, fatal d8",
  "Longsword": "versatile P",
  "Main-Gauche": "agile, disarm, finesse, parry, versatile S",
  "Maul": "shove",
  "Pick": "fatal d10",
  "Ranseur": "disarm, reach",
  "Rapier": "deadly d8, disarm, finesse",
  "Sap": "agile, nonlethal",
  "Scimitar": "forceful, sweep",
  "Scythe": "deadly d10, trip",
  "Shortsword": "agile, finesse, versatile S",
  "Spiked Chain": "disarm, finesse, trip",
  "Starknife": "agile, deadly d6, finesse, thrown 20",
  "Trident": "thrown 20",
  "War Flail": "disarm, sweep, trip",
  "Warhammer": "shove",
  "Whip": "disarm, finesse, nonlethal, reach, trip",
  "Shield Boss": "attached",
  "Shield Spikes": "attached",
  "Dogslicer": "agile, backstabber, finesse",
  "Elven Curve Blade": "finesse, forceful",
  "Filcher's Fork": "agile, backstabber, finesse, thrown 20",
  "Gnome Hooked Hammer": "trip, two-hand d10, versatile P",
  "Horsechopper": "reach, trip, versatile P",
  "Kama": "agile, monk, trip",
  "Katana": "deadly d8, two-hand d10, versatile P",
  "Kukri": "agile, finesse, trip",
  "Nunchaku": "backswing, disarm, finesse, monk",
  "Orc Knuckle Dagger": "agile, disarm",
  "Sai": "agile, disarm, finesse, monk, versatile B",
  "Temple Sword": "monk, trip",
  "Tengu Gale Blade": "agile, disarm, finesse",
  "Wakizashi": "agile, deadly d8, finesse, versatile P",
  "Aklys": "ranged-trip, tethered, thrown 10, trip",
  // воинское дальнего боя
  "Composite Longbow": "deadly d10, propulsive, volley 30",
  "Composite Shortbow": "deadly d10, propulsive",
  "Longbow": "deadly d10, volley 30",
  "Shortbow": "deadly d10",
  "Halfling Sling Staff": "propulsive, reload 1",
  "Shuriken": "agile, monk, thrown 20",
  // сложное
  "Dwarven Waraxe": "sweep, two-hand d12",
  "Gnome Flickmace": "reach",
  "Orc Necksplitter": "forceful, sweep",
  "Sawtooth Saber": "agile, finesse, twin",
};
const LOOKUP = new Map(Object.entries(W).map(([k, v]) => [k.toLowerCase(), v]));

export const defaultTraits = (baseName) => LOOKUP.get(String(baseName || "").toLowerCase().trim()) || "";

const RU = new Map(Object.entries(TRAITS).map(([k, t]) => [t.ru.toLowerCase(), k]));

/** "agile, deadly d8, thrown 20" → [{ k: "agile" }, { k: "deadly", v: "d8" }, ...] (понимает и русские названия) */
export function parseTraits(str) {
  const out = [];
  for (const raw of String(str || "").split(/[,;]/)) {
    const t = raw.trim().toLowerCase().replace(/\s+/g, " ");
    if (!t) continue;
    const m = /^(.+?)(?:\s+(d\d+|\d+(?:\s*фт| ft)?|[a-zа-я]))?$/i.exec(t);
    let k = m[1].replace(/\s+/g, "-");
    const v = m[2] ? m[2].replace(/\s*(фт|ft)$/, "") : undefined;
    if (!TRAITS[k] && RU.has(m[1])) k = RU.get(m[1]);
    if (k === "two-handed") k = "two-hand";
    out.push({ k, v });
  }
  return out;
}

/** Удобный объект: { agile: true, deadly: "d8", "two-hand": "d10", ... } */
export function traitMap(list) {
  const o = {};
  for (const { k, v } of list) o[k] = v ?? true;
  return o;
}

export function traitLabel({ k, v }) {
  const t = TRAITS[k];
  const name = t ? t.ru : k;
  if (!v) return name;
  if (k === "versatile") return `${name} ${({ s: "Р", p: "К", b: "Д" })[v.toLowerCase()] || v.toUpperCase()}`;
  return `${name} ${v}`;
}
