// Справочник: описания из открытых данных системы PF2e для Foundry VTT (public/ref/*.json, собираются scripts/build_ref.py).
// Файлы маленькие (по первым трём буквам названия) и грузятся только по требованию.
import { BASE } from "./shared.js";

const shards = new Map(); // ключ -> Promise<данные>
export const normName = (n) => String(n || "").toLowerCase().replace(/[’]/g, "'").replace(/[^a-z0-9]/g, "");
const shardKey = (n) => (n.slice(0, 3) || "_").padEnd(3, "_");

function loadShard(key) {
  if (!shards.has(key)) {
    shards.set(key, fetch(`${BASE}ref/${key}.json`).then((r) => (r.ok ? r.json() : {})).catch(() => {
      shards.delete(key); // попробовать ещё раз в следующий раз
      return {};
    }));
  }
  return shards.get(key);
}

/** Варианты названия: точное, без скобок, без «(легаси)» и т. п. */
function variants(name) {
  const s = String(name || "").trim();
  const out = [s];
  const noParen = s.replace(/\s*\([^)]*\)\s*/g, " ").trim();
  if (noParen && noParen !== s) out.push(noParen);
  const m = /^(.*?)\s*\(([^)]*)\)$/.exec(s); // "Lore (Sailing)" → "Sailing Lore"
  if (m) out.push(`${m[2]} ${m[1]}`);
  return [...new Set(out.map(normName).filter(Boolean))];
}

/** Старые названия (Pathbuilder в режиме до ремастера) → названия Player Core / ремастера */
const LEGACY = {
  "Power Attack": "Vicious Swing",
  "Attack of Opportunity": "Reactive Strike",
  "Point-Blank Shot": "Point-Blank Stance",
  "Wild Shape": "Untamed Form",
  "Ki Strike": "Inner Upheaval",
  "Ki Rush": "Qi Rush",
  "Ki Blast": "Qi Blast",
  "Magic Missile": "Force Barrage",
  "Burning Hands": "Breathe Fire",
  "Produce Flame": "Ignition",
  "Ray of Frost": "Frostbite",
  "Acid Splash": "Caustic Blast",
  "Magic Weapon": "Runic Weapon",
  "Mage Armor": "Mystic Armor",
  "True Strike": "Sure Strike",
  "Disrupt Undead": "Vitality Lash",
  "Chill Touch": "Void Warp",
  "Mage Hand": "Telekinetic Hand",
  "Tanglefoot": "Tangle Vine",
  "Color Spray": "Dizzying Colors",
  "Magic Fang": "Runic Body",
  "Ghost Sound": "Figment",
  "Comprehend Language": "Translate",
  "Ray of Enfeeblement": "Enfeeble",
  "Faerie Fire": "Revealing Light",
  "Calm Emotions": "Calm",
  "Hideous Laughter": "Laughing Fit",
  "Flaming Sphere": "Floating Flame",
  "Spiritual Weapon": "Spiritual Armament",
  "Know Direction": "Know the Way",
  "Endure Elements": "Environmental Endurance",
  "Entangle": "Entangling Flora",
  "Obscuring Mist": "Mist",
  "See Invisibility": "See the Unseen",
  "Magic Aura": "Disguise Magic",
  "Floating Disk": "Carryall",
  "Animate Dead": "Summon Undead",
  "Inspire Courage": "Courageous Anthem",
  "Inspire Heroics": "Fortissimo Composition",
  "Inspire Defense": "Rallying Anthem",
  "Glitterdust": "Revealing Light",
  "Tongues": "Truespeech",
  "Wild Empathy": "Voice of Nature",
  "Remove Fear": "Clear Mind",
  "Dancing Lights": "Light"
};
const LEGACY_N = new Map(Object.entries(LEGACY).map(([a, b]) => [normName(a), b]));

/** Все записи с таким названием (могут быть разных видов: черта и действие и т. д.).
 *  Если нашлось только под новым названием ремастера — в каждой записи будет alias. */
export async function lookup(name) {
  for (const n of variants(name)) {
    const data = await loadShard(shardKey(n));
    if (data[n]?.length) return data[n];
  }
  const alias = LEGACY_N.get(normName(name));
  if (alias) {
    const n = normName(alias);
    const data = await loadShard(shardKey(n));
    if (data[n]?.length) return data[n].map((e) => ({ ...e, alias }));
  }
  return [];
}

/** Выбор записи: сначала нужного вида, потом любая */
export function pick(entries, kind) {
  if (!entries?.length) return null;
  const order = { feat: ["feat", "feature", "action"], spell: ["spell"], item: ["item"], feature: ["feature", "feat", "action"], action: ["action", "feat", "feature"] }[kind] || [];
  for (const k of order) { const e = entries.find((x) => x.k === k); if (e) return e; }
  return entries[0];
}

/** Урон заклинания с усилением: "6d6" + "2d6" за каждый круг выше 3-го */
export function heighten(formula, inc, times) {
  if (!inc || times <= 0) return formula;
  const a = /^(\d+)d(\d+)(.*)$/.exec(formula), b = /^(\d+)d(\d+)$/.exec(inc);
  if (a && b && a[2] === b[2]) return `${Number(a[1]) + Number(b[1]) * times}d${a[2]}${a[3]}`;
  const c = /^(\d+)$/.exec(inc), d = /^(.*?)([+-]\d+)?$/.exec(formula);
  if (c && d) return `${d[1]}+${Number(c[1]) * times + Number(d[2] || 0)}`.replace("++", "+");
  return `${formula}+${Array(times).fill(inc).join("+")}`;
}
