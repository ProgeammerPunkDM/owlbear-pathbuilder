import OBR, { buildImage, buildPath, buildShape } from "@owlbear-rodeo/sdk";
import { zoneCells, inZone } from "./zone.js";
import "./style.css";
import {
  ABILITIES, SKILLS, PROF_RANKS, PROF_NAMES, parseBuild, computeCharacter, extractPathbuilderId, withExtras, faLevels,
} from "./pathbuilder.js";
import { diffBuilds } from "./diff.js";
import { CONDITIONS, ORDER, expand, penalties, applyConditions, label as condLabel, describe as condDescribe } from "./conditions.js";
import {
  configure, cloudOn, campaign, testCloud, saveRecCloud, saveBuildCloud, addVersionCloud, addEventCloud,
  listEventsCloud, listRollsCloud, listSessionEventsCloud, listCharsCloud, getBuildCloud, exportCloud, adminStatus, adminVerify, adminSetPassword, deleteCharCloud, clearHistoryCloud,
} from "./cloud.js";
import {
  ELEMENTS, dmgRu, TRAIT_RU, JUNCTIONS, JUNCTION_KINDS, junctionsOf, hasJunction, skillJunctionBonus, dieUp, VERSATILE_BLASTS, isKineticist, blastDice, attenuator, characterImpulses, detectElements, evalFormula, SAVE_RU, actionsGlyph,
} from "./kineticist.js";
import { lookup, pick, heighten } from "./ref.js";
import { TRAITS, defaultTraits, parseTraits, traitMap, traitLabel } from "./traits.js";
import { rollDie, rollFormula, leadingFormula, fmtMod } from "./dice.js";
import {
  NS, LINK_KEY, ROLL_CHANNEL, CHAR_PREFIX, OLD_PARTY_PREFIX, OLD_STORE_KEY,
  getBuild, setBuild, removeBuild, getActive, setActive, legacyChars, rosterFrom, hpState,
  SETTINGS_KEY, SESSION_KEY, STATS_PREFIX, newId, COMBAT_KEY, ROOM_LIMIT, byteSize, mergedMeta, statsCleanup,
} from "./shared.js";
import { combatants, startTurnActions, condText } from "./combat.js";
import { loadShields, shieldBase, COMMON as COMMON_SHIELDS, SHIELD_RU, RU_GRADE, shieldStats, shieldAcBonus, blockSplit, hasShieldBlock, detectShields, shieldKnown, speedPenalties } from "./shields.js";
import { loadHeal, healFormula } from "./heal.js";
import { loadGear, gearReady, findGear, makeWeapon, makeArmor, makeShield, wearOf, gearOptions, COINS, moneyChange } from "./gear.js";
import { loadBulk, bulkSummary, fmtBulk } from "./bulk.js";
import { companionsOf, KIND_RU as COMP_KIND_RU, familiarStats, parseAttacks, parseSkills } from "./companions.js";
import { loadTactics, allTactics, tacticInfo, TAC_TRAIT_RU, TIER_RU, tierOpen, FREQ_RU, isCommander, prepMax, squadMax, folioOf } from "./commander.js";
import { situationToggles, precisionFor, parseCustom } from "./precision.js";
import { initFactions, renderFactions, factionClick, factionChange, factionImport } from "./factions.js";
import { INSTINCTS, canRage, hasFootfalls, detectInstinct, rageDamage, rageTemp, rageSelfDamage, isRangedWeapon, rageFeatures } from "./barbarian.js";

// ?token=<id> — окно открыто из контекстного меню токена
const TOKEN_ID = new URLSearchParams(location.search).get("token");

const app = document.getElementById("app");
const inOBR = OBR.isAvailable;

// ---------- состояние ----------
// Вне Owlbear (локальная отладка) считаем себя ГМ.
const debugRole = new URLSearchParams(location.search).get("as") === "player" ? "PLAYER" : "GM";
const ctx = { playerId: "local", playerName: "Игрок", role: inOBR ? "PLAYER" : debugRole, players: [] };
let roster = {}; // id -> запись персонажа в комнате
let ui = { tab: "main", hidden: false, skillFilter: "", log: [], status: "", busy: false };
let settings = {}; // { freeArchetype, cloud: { url, key, campaign } }
let session = { n: 1 };
let graves = {}; // charId -> запись кладбища (ключи NS/grave/…)
const GRAVE_PREFIX = NS + "/grave/";
let stats = {}; // charId -> удача за текущую сессию (сумма счётчиков всех окон)
// Счётчики удачи: у каждого окна расширения свой ключ в комнате (STATS_PREFIX + charId + "~" + окно),
// чтобы броски игрока и ГМ за одного персонажа не затирали друг друга. Показываем сумму.
const PAGE = Math.random().toString(36).slice(2, 8);
let statShards = {}; // charId -> { окно: счётчик }
const shardSeen = new Set(); // чьи счётчики этого окна уже видели в комнате
const myStats = {}; // charId -> счётчик этого окна (он главный, в комнату только пишем)
const emptyStats = () => ({ s: session.n, n: 0, sum: 0, n20: 0, n1: 0, ds: 0, de: 0 });
function sumStats(charId) {
  const parts = Object.entries(statShards[charId] || {}).map(([w, v]) => (w === PAGE && myStats[charId] ? myStats[charId] : v));
  if (myStats[charId] && !statShards[charId]?.[PAGE]) parts.push(myStats[charId]);
  const cur = parts.filter((v) => v && v.s === session.n);
  if (!cur.length) return null;
  const out = emptyStats();
  for (const v of cur) for (const k of ["n", "sum", "n20", "n1", "ds", "de"]) out[k] += v[k] || 0;
  return out;
}
/** Ключи комнаты со счётчиками удачи этих персонажей — чтобы удалить */
const statKeys = (ids) => Object.fromEntries(ids.flatMap((id) => [
  [STATS_PREFIX + id, undefined], ...Object.keys(statShards[id] || {}).filter(Boolean).map((w) => [`${STATS_PREFIX}${id}~${w}`, undefined]),
  [`${STATS_PREFIX}${id}~${PAGE}`, undefined]]));
let combat = null; // текущий бой: { id, round, turn, npcs }
let foreign = null; // окно токена чужого персонажа: { charId, name }
const computed = new Map();

const isGM = () => ctx.role === "GM";
const canSee = (rec) => !!rec && (isGM() || rec.owner === ctx.playerId);
const byName = (a, b) => a.name.localeCompare(b.name);
const visible = () => Object.values(roster).filter(canSee).sort(byName);

function activeRec() {
  let id = getActive();
  // Запасной вариант не сохраняем: иначе два открытых окна в одном браузере
  // перезаписывают друг другу выбор через событие storage.
  if (!canSee(roster[id])) id = visible()[0]?.id || null;
  return id ? roster[id] : null;
}
function charOf(rec) {
  const b = rec && getBuild(rec.id);
  if (!b) return null;
  const gone = rec.st?.gone || {};
  const recv = rec.st?.recv || {};
  const key = b.v + (rec.alias || "") + JSON.stringify(rec.fa || {}) + JSON.stringify(gone) + JSON.stringify(recv) + JSON.stringify(rec.st?.wqty || {}) + JSON.stringify([rec.st?.wear, rec.st?.money]);
  const hit = computed.get(rec.id);
  if (hit && hit.key === key) return hit.c;
  // Полученные от других персонажей оружие и доспехи — как будто они есть в билде
  const build = (recv.weapons?.length || recv.armor?.length)
    ? { ...b.build, weapons: [...(b.build.weapons || []), ...(recv.weapons || [])], armor: [...(b.build.armor || []), ...(recv.armor || [])] }
    : b.build;
  const wear = rec.st?.wear;
  const full = computeCharacter(withExtras(wear ? { ...build, wear } : build, rec.fa));
  let c = withoutGone(full, gone, rec.st?.wqty);
  // Как было в Pathbuilder: по этому доспеху и щиту он посчитал свою прибавку к скорости
  c = { ...c, pbArmor: full.armor.filter((a) => !a.recv).map((a) => ({ ...a, worn: a.pbWorn })), pbMoney: b.build.money || {} };
  if (rec.st?.money) c.money = rec.st.money;
  if (rec.alias) c = { ...c, name: rec.alias }; // имя, заданное в листе, важнее имени из Pathbuilder
  computed.set(rec.id, { key, c });
  return c;
}
/** Убранные игроком вещи (st.gone: { gear, armor, weapon } — списки названий) не попадают в лист */
function withoutGone(c, gone, wqty = {}) {
  const g = (k) => new Set(gone[k] || []);
  const gear = g("gear"), armor = g("armor"), weapon = g("weapon");
  if (!gear.size && !armor.size && !weapon.size && !Object.keys(wqty).length) return c;
  const keep = (k, set) => (c[k] || []).filter((x) => !set.has(x.name));
  const weapons = (c.weapons || []).filter((w) => w.auto || w.recv || !weapon.has(w.name))
    .map((w) => (!w.recv && wqty[w.name] != null ? { ...w, qty: wqty[w.name] } : w)); // часть одинакового оружия отдали
  return { ...c, equipment: keep("equipment", gear), armor: keep("armor", armor), weapons };
}
/** Убрать / вернуть вещь из билда */
function goneToggle(id, kind, name, back) {
  updateRec(id, (s) => {
    const l = new Set(s.gone?.[kind] || []);
    if (back) l.delete(name); else l.add(name);
    s.gone = { ...s.gone, [kind]: [...l] };
    if (!l.size) delete s.gone[kind];
  }, `${back ? "Возвращено" : "Убрано"}: ${name}`);
}
const GONE_RU = { gear: "снаряжение", armor: "доспех/щит", weapon: "оружие" };

/** Лист с учётом состояний (все числа уже со штрафами) */
const sheetOf = (rec) => speedFinal(shieldAdjust(rageAdjust(kinAdjust(gearSpeed(applyConditions(charOf(rec), condsOf(rec)), rec), rec), rec), rec), rec);

/** Плитка скорости на листе: итог, сдвиг от базы, нажатие — разбивка */
function speedBox(c) {
  const si = c.speedInfo;
  const diff = si ? c.speed - si.base : 0;
  const cls = si?.stop.length || diff < 0 ? "down" : diff > 0 ? "up" : "";
  const sub = si?.stop.length ? "не может двигаться" : si?.prone ? "лежит: ползком 5 фт" : diff ? `база ${si.base}, ${diff > 0 ? "+" : "−"}${Math.abs(diff)}` : "";
  return `<button class="big speed-box ${cls} ${ui.speedOpen ? "on" : ""}" data-action="speed-open" title="Откуда такая скорость">
    <div class="v">${c.speed}</div><div class="l">Скорость, фт ▾</div>${sub ? `<div class="small">${esc(sub)}</div>` : ""}</button>`;
}

function renderSpeed(c, rec) {
  const si = c.speedInfo;
  if (!si || !rec) return "";
  const can = canEditConds(rec);
  const dis = can ? "" : "disabled";
  const sign = (v) => (v > 0 ? "+" : "−") + Math.abs(v);
  const rows = si.parts.map((p) => `<div class="sp-row ${p.v < 0 ? "down" : "up"}"><span>${esc(p.t)}</span>
      <span class="sp-v">${sign(p.v)}</span>${p.kind.startsWith("fx:") ? `<button class="mini tac-x" data-speed-fx-del="${p.kind.slice(3)}" ${dis} title="Убрать эффект">✕</button>` : ""}</div>`).join("");
  const flags = [
    si.stop.length ? `<div class="sp-row down"><span>${esc(si.stop.join(", "))}: передвигаться нельзя</span><span class="sp-v">0</span></div>` : "",
    si.prone ? `<div class="sp-row down"><span>Лежит ничком: только Ползти на 5 фт (или Встать ◆)</span><span class="sp-v">5</span></div>` : "",
  ].join("");
  return `<div class="card speed-card"><div class="wname">🦶 Скорость</div>
    <div class="sp-row"><span>Базовая (родословная)</span><span class="sp-v">${si.base}</span></div>
    ${rows}
    <div class="sp-row total"><span>Итого${si.final === 5 && si.base + si.parts.reduce((a, p) => a + p.v, 0) < 5 ? " (не меньше 5)" : ""}</span><span class="sp-v">${si.final} фт</span></div>
    ${flags}
    <div class="custom sp-add"><input id="speedFxName" placeholder="Свой эффект" title="Например: Попутный ветер +10" ${dis}>
      <input id="speedFxVal" type="number" step="5" placeholder="±фт" ${dis}>
      <button data-action="speed-fx-add" ${dis}>Добавить</button></div>
    <div class="muted small">Учитываются: доспех и Сила, щит в руках, Перегружен, ярость, состояния (Обездвижен, Схвачен, Опутан, Парализован, Окаменение, Без сознания, Лежит ничком). Заклинания и прочие эффекты добавляйте строкой выше — они сохраняются до удаления.</div></div>`;
}

/** Состояния, при которых нельзя передвигаться (действия передвижения недоступны) */
const STOP_CONDS = ["immobilized", "grabbed", "restrained", "paralyzed", "petrified", "unconscious"];
/** Итоговая скорость с разбивкой по источникам: база, черты, доспех, щит, нагрузка, ярость, свои эффекты, состояния */
function speedFinal(c, rec) {
  if (!c || !rec) return c;
  const base = charOf(rec);
  const parts = [];
  const add = (t, v, kind) => v && parts.push({ t, v, kind });
  const b0 = base.speedBase ?? base.speed;
  // Pathbuilder уже вычел штрафы доспеха и щита из своей прибавки к скорости — убираем их,
  // оставляя только настоящие бонусы (черты, предметы); штрафы снаряжения мод считает сам ниже
  const pbGear = speedPenalties({ ...base, armor: base.pbArmor || base.armor }, { inHand: true }).items.reduce((a, it) => a + it.v, 0);
  const bonus = (base.speedBonus || 0) - pbGear;
  if (bonus > 0) add("Черты и предметы (Pathbuilder)", bonus, "build");
  // Если Pathbuilder не прибавил +5 за Яростную поступь (варвар с 3 ур.) — прибавляем сами
  else if (hasFootfalls(base)) add("Яростная поступь", 5, "build");
  for (const it of speedPenalties(base, rec.st?.shield).items) add(it.t, it.v, "gear");
  const cx = expand(condsOf(rec) || {});
  if (cx.encumbered) add("Перегружен", -10, "cond");
  if (rec.st?.rage && canRage(base)) {
    if (hasFootfalls(base)) add("Ярость: Яростная поступь", 5, "rage");
    const inst = instinctOf(base, rec);
    if (rec.st.rage.opt && INSTINCTS[inst]?.speed) add(`Ярость: ${INSTINCTS[inst].opt || INSTINCTS[inst].ru}`, INSTINCTS[inst].speed, "rage");
  }
  (rec.st?.speedFx || []).forEach((f, i) => add(f.n || "Эффект", Number(f.v) || 0, "fx:" + i));
  let final = Math.max(5, b0 + parts.reduce((a, p) => a + p.v, 0));
  const stop = STOP_CONDS.filter((k) => cx[k]).map((k) => CONDITIONS[k]?.name || k);
  const prone = !!cx.prone && !stop.length;
  const shown = stop.length ? 0 : final;
  const notes = { ...c.notes };
  if (stop.length) notes.Скорость = [notes.Скорость, `не может передвигаться: ${stop.join(", ")}`].filter(Boolean).join(", ");
  return { ...c, speed: shown, notes, speedInfo: { base: b0, parts, final, stop, prone } };
}
/** Скорость с учётом штрафов доспеха и щита */
const ARMOR_SKILLS = ["acrobatics", "athletics", "stealth", "thievery"]; // навыки Силы и Ловкости
function gearSpeed(c, rec) {
  if (!c) return c;
  const p = speedPenalties(c, rec?.st?.shield);
  if (!p.parts.length && !p.check && !p.bulwark) return c;
  const notes = { ...c.notes };
  const add = (k, t) => { notes[k] = [notes[k], t].filter(Boolean).join(", "); };
  for (const t of p.parts) add("Скорость", t);
  let skills = c.skills;
  if (p.check) {
    const hit = (s) => ARMOR_SKILLS.includes(s.key) && !p.check.skip.includes(s.key) && (!p.check.onlyStealth || s.key === "stealth");
    skills = c.skills.map((s) => {
      if (!hit(s)) return s;
      const t = `−${-p.check.pen} доспех ${p.check.name}${p.check.onlyStealth ? " (шумный)" : ""}`;
      add(s.label, t);
      return { ...s, value: s.value + p.check.pen, armorPen: p.check.pen };
    });
  }
  if (p.bulwark) add(c.saves.reflex.label, "бастион: против урона +3 вместо Ловкости");
  return { ...c, speed: Math.max(5, c.speed + p.total), skills, notes };
}
/** Состояния персонажа + «Перегружен» от нагрузки (не сохраняется, считается на лету) */
function condsOf(rec) {
  const conds = rec?.st?.conds;
  if (!rec || rec.st?.bulkOff) return conds;
  const c = charOf(rec);
  const b = c && bulkSummary(c, gearList(c, rec));
  if (!b || b.state === "ok" || conds?.encumbered) return conds;
  return { ...conds, encumbered: 1 };
}
const activeChar = () => sheetOf(activeRec());

// ---------- метаданные комнаты ----------
function readMeta(meta) {
  roster = rosterFrom(meta);
  settings = meta?.[SETTINGS_KEY] || {};
  session = meta?.[SESSION_KEY] || { n: 1 };
  combat = meta?.[COMBAT_KEY] || null;
  graves = {};
  for (const [k, v] of Object.entries(meta || {})) if (k.startsWith(GRAVE_PREFIX) && v) graves[k.slice(GRAVE_PREFIX.length)] = v;
  statShards = {};
  for (const [k, v] of Object.entries(meta || {})) {
    if (!k.startsWith(STATS_PREFIX) || !v) continue;
    const [id, w = ""] = k.slice(STATS_PREFIX.length).split("~"); // "" — старый общий счётчик
    (statShards[id] ||= {})[w] = v;
  }
  // Наш счётчик исчез из комнаты — его сложили в общий или сбросили: дальше считаем с нуля, чтобы не задвоить
  for (const id of Object.keys(myStats)) {
    if (statShards[id]?.[PAGE]) shardSeen.add(id);
    else if (shardSeen.has(id)) { delete myStats[id]; shardSeen.delete(id); }
  }
  stats = {};
  for (const id of new Set([...Object.keys(statShards), ...Object.keys(myStats)])) { const v = sumStats(id); if (v) stats[id] = v; }
  configure(settings.cloud);
}
const localMeta = {}; // вне Owlbear — имитация метаданных комнаты
// Свои недавние записи: пока сервер не подтвердил их, устаревшие события
// onMetadataChange не должны откатывать локальное состояние (иначе ход «прыгает» назад).
const pending = new Map(); // key -> { v: JSON, t }
function withPending(meta) {
  const now = Date.now();
  let out = meta;
  for (const [k, p] of pending) {
    const cur = JSON.stringify(meta?.[k] ?? null);
    if (cur === p.v || now - p.t > 4000) { pending.delete(k); continue; }
    if (out === meta) out = { ...meta };
    out[k] = p.v === "null" ? undefined : JSON.parse(p.v);
  }
  return out;
}
/** Текст ошибки Owlbear: у неё бывает и message, и вложенное error.message */
const errText = (e) => e?.error?.message || e?.message || e?.error?.name || String(e);
let rawMeta = {}; // последние известные метаданные комнаты целиком (включая другие расширения)
const kb = (n) => (n / 1024).toFixed(1).replace(".", ",");
async function pushMeta(update) {
  if (inOBR) return OBR.room.setMetadata(update);
  const next = mergedMeta(localMeta, update);
  if (byteSize(next) > (window.__metaLimit || Infinity)) throw new Error("Room metadata is over the limit");
  Object.assign(localMeta, update);
}
/** Записать в комнату; если не помещается — убрать лишние счётчики, при сбое повторить */
async function writeRoom(update) {
  const limit = window.__metaLimit || ROOM_LIMIT;
  const clean = (u) => ({ ...statsCleanup(mergedMeta(rawMeta, u), (k) => !k.endsWith("~" + PAGE), true), ...u });
  let send = update;
  if (byteSize(mergedMeta(rawMeta, update)) > limit * 0.95) send = clean(update);
  try {
    await pushMeta(send);
  } catch (first) {
    // сеть или ограничение частоты записей — перечитать комнату и попробовать ещё раз
    await new Promise((r) => setTimeout(r, 700));
    try {
      rawMeta = inOBR ? await OBR.room.getMetadata() : { ...localMeta };
      // пока ждали, эти же ключи могли записать заново — старое значение поверх нового не пишем
      const fresh = Object.fromEntries(Object.entries(update).filter(([k, v]) => { const p = pending.get(k); return !p || p.v === JSON.stringify(v ?? null); }));
      send = clean(fresh);
      await pushMeta(send);
    } catch (e) {
      const size = byteSize(mergedMeta(rawMeta, send));
      throw new Error(size > limit * 0.97
        ? `в комнате кончилось место (${kb(size)} из ${kb(limit)} КБ). Что его занимает — вкладка ⚙, «Память комнаты»`
        : errText(e) || errText(first));
    }
  }
  rawMeta = mergedMeta(rawMeta, send);
}
let batch = null; // во время пакетной записи saveRec копит изменения сюда
async function setMeta(update) {
  const t = Date.now();
  for (const [k, v] of Object.entries(update)) pending.set(k, { v: JSON.stringify(v ?? null), t });
  if (inOBR) {
    // после окна защиты перечитать, чтобы не пропустить чужие изменения тех же ключей
    clearTimeout(setMeta.recheck);
    setMeta.recheck = setTimeout(() => OBR.room.getMetadata().then((m) => { rawMeta = m; readMeta(withPending(m)); renderSoon(); }), 4200);
  }
  try {
    await writeRoom(update);
  } catch (e) {
    // не сохранилось: вернуть на экран то, что на самом деле в комнате, и сказать об этом
    for (const k of Object.keys(update)) if (pending.get(k)?.t === t) pending.delete(k);
    for (const k of Object.keys(update)) if (k.startsWith(STATS_PREFIX)) shardSeen.delete(k.slice(STATS_PREFIX.length).split("~")[0]);
    readMeta(withPending(inOBR ? rawMeta : localMeta));
    renderSoon();
    console.error("PF2: запись в комнату", e);
    throw e;
  }
  if (!inOBR) { rawMeta = { ...localMeta }; readMeta(localMeta); }
}

/** Записать и сообщить, если не вышло */
const saveMeta = (update) => setMeta(update).catch((e) => notify("Не удалось сохранить в комнату: " + e.message, "ERROR"));

/** Память комнаты: сколько из 16 КБ занято и чем */
function renderRoomMemory() {
  if (!isGM()) return "";
  const limit = window.__metaLimit || ROOM_LIMIT;
  const total = byteSize(rawMeta);
  const groups = { "Персонажи": 0, "Кладбище": 0, "Счётчики бросков": 0, "Прочее в моде": 0, "Другие расширения Owlbear": 0 };
  const chars = [];
  for (const [k, v] of Object.entries(rawMeta)) {
    const n = byteSize({ [k]: v });
    if (k.startsWith(CHAR_PREFIX)) { groups["Персонажи"] += n; if (v) chars.push([v.name, n]); }
    else if (k.startsWith(GRAVE_PREFIX)) groups["Кладбище"] += n;
    else if (k.startsWith(STATS_PREFIX)) groups["Счётчики бросков"] += n;
    else groups[k.startsWith(NS) ? "Прочее в моде" : "Другие расширения Owlbear"] += n;
  }
  const pct = Math.min(100, (total / limit) * 100);
  const line = (t, n) => `<div class="feat"><span>${esc(t)}</span><span class="sp"></span>${kb(n)} КБ</div>`;
  return `<details class="card" ${pct > 85 || ui.memOpen ? "open" : ""}><summary class="wname">Память комнаты: ${kb(total)} из ${kb(limit)} КБ</summary>
    <div class="hpbar small bulkbar ${pct > 95 ? "over" : pct > 85 ? "enc" : ""}"><div class="fill" style="width:${pct}%"></div><span>${Math.round(pct)}%</span></div>
    ${Object.entries(groups).filter(([, n]) => n).map(([t, n]) => line(t, n)).join("")}
    <div class="muted small">Персонажи: ${chars.sort((a, b) => b[1] - a[1]).map(([t, n]) => `${esc(t)} ${kb(n)}`).join(", ") || "нет"}.</div>
    <div class="row-actions"><button data-action="room-clean" title="Сложить счётчики бросков в один на персонажа и удалить счётчики прошлых сессий">Очистить лишнее</button></div>
    <div class="muted small">Owlbear даёт 16 КБ на всю комнату, включая другие расширения. Когда место кончается, бой и изменения не сохраняются.
      Больше всего места освободит удаление ненужных персонажей из комнаты и могил с кладбища.</div></details>`;
}

// ---------- облако ----------
const cloudTimers = {};
function cloudError(err) {
  console.error(err);
  if (!ui.cloudErr) notify("Облачная база: " + err.message, "ERROR");
  ui.cloudErr = Date.now();
  setTimeout(() => (ui.cloudErr = 0), 60000);
}
function syncRecCloud(rec) {
  if (!cloudOn()) return;
  clearTimeout(cloudTimers[rec.id]);
  cloudTimers[rec.id] = setTimeout(() => saveRecCloud(rec).catch(cloudError), 1500);
}

/** Запись в журнал персонажа (облако) */
function logEvent(kind, text, data, rec = activeRec()) {
  if (!cloudOn() || !rec) return;
  addEventCloud({ id: newId(), t: Date.now(), charId: rec.id, kind, by: ctx.playerName, session: String(session.n), text, data })
    .then(() => { if (ui.hist?.charId === rec.id && ui.tab === "history") loadHistory(rec, true); })
    .catch(cloudError);
}

// ---------- запись персонажа ----------
async function saveRec(rec) {
  roster[rec.id] = rec;
  render();
  syncRecCloud(rec);
  if (batch) { batch[CHAR_PREFIX + rec.id] = rec; return; }
  try {
    await setMeta({ [CHAR_PREFIX + rec.id]: rec });
  } catch (err) {
    notify("Не удалось сохранить в комнату: " + err.message, "ERROR");
  }
}
function updateState(fn, text, data) {
  return updateRec(activeRec()?.id, fn, text, data);
}
/** Изменить прогресс любого персонажа комнаты (для ГМ — и чужого) */
function updateRec(id, fn, text, data) {
  if (!roster[id]) return;
  const rec = structuredClone(roster[id]);
  fn(rec.st, rec);
  saveRec(rec);
  if (typeof text === "function") text = text(rec.st, rec);
  if (text) logEvent("state", text, data, rec);
  return rec;
}

// ---------- удача за сессию ----------
function addStats(charId, fn) {
  const cur = myStats[charId];
  const s = cur && cur.s === session.n ? { ...cur } : emptyStats();
  fn(s);
  myStats[charId] = s;
  stats[charId] = sumStats(charId);
  // заодно убираем из комнаты счётчики прошлых сессий этого персонажа
  const stale = Object.entries(statShards[charId] || {}).filter(([w, v]) => w !== PAGE && v?.s !== session.n)
    .map(([w]) => [w ? `${STATS_PREFIX}${charId}~${w}` : STATS_PREFIX + charId, undefined]);
  const write = { ...Object.fromEntries(stale), [`${STATS_PREFIX}${charId}~${PAGE}`]: s };
  if (batch) { Object.assign(batch, write); return; }
  setMeta(write).catch(() => {});
}
/** Учесть броски d20 (и кубы урона/лечения) в личной статистике; вернуть поля для истории */
function statD20(rec, d20s, luck) {
  if (!rec) return {};
  const ds = d20s.filter((d) => typeof d === "number");
  if (!ds.length && !luck?.exp) return {};
  addStats(rec.id, (s) => {
    for (const d of ds) { s.n++; s.sum += d; if (d === 20) s.n20++; if (d === 1) s.n1++; }
    if (luck?.exp) { s.ds += luck.sum; s.de += luck.exp; }
  });
  return { ...(ds.length === 1 ? { d20: ds[0] } : ds.length ? { d20s: ds } : {}), ...(luck?.exp ? { diceSum: luck.sum, diceExp: luck.exp } : {}) };
}
/** Несколько изменений комнаты — одной записью (чтобы второе не потерялось) */
function oneWrite(fn) {
  if (batch) return fn();
  batch = {};
  let update;
  try { fn(); } finally { update = batch; batch = null; }
  if (Object.keys(update).length) setMeta(update).catch((e) => notify("Не удалось сохранить в комнату: " + e.message, "ERROR"));
}
/** Сумма кубов броска и её среднее ожидаемое (для «удачи на кубах») */
function diceLuck(r) {
  let sum = 0, exp = 0;
  for (const p of r?.parts || []) {
    if (!p.dice) continue;
    const sides = Number(p.dice.split("d")[1]);
    sum += p.rolls.reduce((a, b) => a + b, 0);
    exp += (p.rolls.length * (sides + 1)) / 2;
  }
  return { sum, exp };
}
function luckHtml(charId) {
  const s = stats[charId];
  if (!s || s.s !== session.n || (!s.n && !s.de)) return `<div class="luck muted small">🎲 в этой сессии бросков ещё не было</div>`;
  const avg = s.n ? (s.sum / s.n).toFixed(1) : "—";
  const dmg = s.de ? Math.round((s.ds / s.de) * 100) + "%" : "—";
  return `<div class="luck small" title="Средний результат d20 (без модификаторов); кубы — сумма кубов урона и лечения относительно среднего ожидаемого">
    🎲 d20 ср. <b>${avg}</b> (${s.n}) · нат.20 ×${s.n20} · нат.1 ×${s.n1} · кубы урона/лечения ${dmg}</div>`;
}

// ---------- утилиты ----------
const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const aon = (q) => `https://2e.aonprd.com/Search.aspx?q=${encodeURIComponent(q)}`;
const rankBadge = (r) => `<span class="rank r${r}" title="${PROF_NAMES[r] || ""}">${PROF_RANKS[r] ?? "?"}</span>`;

async function notify(text, variant = "DEFAULT") {
  if (inOBR) await OBR.notification.show(text, variant);
  else console.log("[notify]", text);
}

// ---------- броски ----------
async function sendRoll(text, variant, data) {
  const rec = activeRec();
  if (rec) logEvent("roll", text, data || null, rec);
  ui.log.unshift({ text, hidden: ui.hidden });
  ui.log = ui.log.slice(0, 30);
  render();
  await notify(ui.hidden ? "🔒 " + text : text, variant);
  if (inOBR) await OBR.broadcast.sendMessage(ROLL_CHANNEL, { text, hidden: ui.hidden, variant }, { destination: "REMOTE" });
}

function rollCheck(label, mod, extra) {
  const note = [activeChar()?.notes?.[label], extra].filter(Boolean).join(", ");
  const c = activeChar();
  const d = rollDie(20);
  let tag = "", variant = "DEFAULT";
  if (d === 20) { tag = " — НАТ. 20!"; variant = "SUCCESS"; }
  if (d === 1) { tag = " — нат. 1"; variant = "ERROR"; }
  const rec = activeRec();
  if (rec) addStats(rec.id, (s) => { s.n++; s.sum += d; if (d === 20) s.n20++; if (d === 1) s.n1++; });
  sendRoll(`${c?.name ?? ctx.playerName}: ${label} — 🎲${d} ${fmtMod(mod)} = ${d + mod}${tag}${note ? ` (с учётом: ${note})` : ""}`, variant,
    { label, d20: d, mod, total: d + mod });
  return d + mod;
}

function rollDamage(label, formula, extras = [], crit = false, opts = {}) {
  const c = activeChar();
  const main = rollFormula(formula);
  if (!main) return notify(`Не понял формулу: ${formula}`, "ERROR");
  const bits = [`${main.total} (${main.text})`];
  let total = main.total;
  let diceSum = 0, diceExp = 0;
  const countDice = (r) => r.parts.forEach((p) => {
    if (!p.dice) return;
    const sides = Number(p.dice.split("d")[1]);
    diceSum += p.rolls.reduce((a, b) => a + b, 0);
    diceExp += (p.rolls.length * (sides + 1)) / 2;
  });
  countDice(main);
  for (const ex of extras) {
    const f = leadingFormula(ex);
    const r = f && rollFormula(f);
    if (r) { total += r.total; countDice(r); bits.push(`${r.total} ${ex.replace(f, "").trim()} (${r.text})`); }
    else bits.push(ex);
  }
  if (crit) total *= 2;
  // Не удваиваются при крите: смертоносное, фатальное
  const postBits = [];
  for (const p of opts.post || []) {
    const r = rollFormula(p.f);
    if (!r) continue;
    total += r.total; countDice(r);
    postBits.push(`${r.total} ${p.label} (${r.text})`);
  }
  const rec = activeRec();
  if (rec && diceExp) addStats(rec.id, (s) => { s.ds += diceSum; s.de += diceExp; });
  const dnote = c?.notes?.[`урон ${label}`];
  const typeRu = opts.type ? " " + dtypeRu(opts.type) : "";
  const extraNote = [dnote, ...(opts.notes || [])].filter(Boolean).join(", ");
  sendRoll(`${c?.name ?? ctx.playerName}: урон ${label}${crit ? " (КРИТ ×2)" : ""} — ${total}${typeRu}  [${bits.join(" + ")}]${crit ? " ×2" : ""}${postBits.length ? " + " + postBits.join(" + ") : ""}${extraNote ? ` (с учётом: ${extraNote})` : ""}`,
    crit ? "WARNING" : "DEFAULT", { label: "урон " + label, total, crit, diceSum, diceExp });
}

// ---------- импорт ----------
/** Пересчитать сводку (КБ, спасброски) для группы — после смены доспеха */
function resum(rec) { const c = charOf(rec); if (c) rec.sum = summaryOf(c); }
function summaryOf(c) {
  return {
    hpMax: c.hpMax, ac: c.ac, perception: c.perception.value, fort: c.saves.fortitude.value,
    ref: c.saves.reflex.value, will: c.saves.will.value, classDC: c.classDC, speed: c.speed,
  };
}

function addCharacter(raw, pbId, carry, forceId) {
  const build = parseBuild(raw);
  const c = computeCharacter(build);
  let id = forceId || (pbId ? "pb" + pbId : carry?.id);
  if (!forceId) {
    // Тот же номер экспорта Pathbuilder, но другой персонаж — заводим нового, а не заменяем
    if (pbId && roster[id] && (roster[id].pbName || roster[id].name) !== c.name) id = `pb${pbId}-${Date.now().toString(36)}`;
    // Персонажа с этим номером ещё нет (или под номером теперь другой персонаж), а персонаж с таким именем уже есть —
    // спрашиваем, обновить его или добавить ещё одного, чтобы прокачка не плодила двойников
    if (pbId && !roster[id]) {
      const same = Object.values(roster).find((r) => (r.pbName || r.name) === c.name && canSee(r));
      if (same) {
        return askConfirm(
          `В комнате уже есть «${same.name}» (${same.level} ур.). Обновить его до ${c.level} ур. (прогресс и история сохранятся) или добавить ещё одного?`,
          "Обновить", () => addCharacter(build, pbId, carry, same.id),
          "Добавить нового", () => addCharacter(build, pbId, carry, roster["pb" + pbId] ? `pb${pbId}-${Date.now().toString(36)}` : "pb" + pbId)
        );
      }
    }
    if (!id) {
      // Импорт файлом/текстом: персонаж с таким именем уже есть — спрашиваем, обновить или добавить
      const same = Object.values(roster).find((r) => (r.pbName || r.name) === c.name && canSee(r));
      if (same) {
        return askConfirm(
          `В комнате уже есть «${same.name}». Обновить его (прогресс и история сохранятся) или добавить ещё одного?`,
          "Обновить", () => addCharacter(build, null, carry, same.id),
          "Добавить нового", () => addCharacter(build, null, carry, "c" + Date.now())
        );
      }
      id = "c" + Date.now();
    }
  }
  const prev = roster[id];
  const old = getBuild(id);
  const v = Date.now();
  setBuild(id, v, build);
  const mineByDefault = !isGM();
  const st = prev?.st || carry?.st || { hp: c.hpMax, temp: 0, hero: 1, slotsUsed: {}, focusUsed: 0 };
  const rec = {
    id, v, pbId: pbId || null,
    name: prev?.alias || c.name, pbName: c.name, ...(prev?.alias ? { alias: prev.alias } : {}),
    level: c.level, className: c.className, ancestry: c.ancestry,
    owner: prev ? prev.owner : mineByDefault ? ctx.playerId : null,
    ownerName: prev ? prev.ownerName : mineByDefault ? ctx.playerName : "",
    createdBy: prev?.createdBy || ctx.playerId,
    sum: summaryOf(c),
    // Выросли максимальные ОЗ (новый уровень, Телосложение, черта) — текущие ОЗ растут на ту же величину
    st: { ...st, hp: Math.min(c.hpMax, st.hp + (prev?.sum?.hpMax && c.hpMax > prev.sum.hpMax ? c.hpMax - prev.sum.hpMax : 0)) },
  };
  if (prev?.fa) rec.fa = prev.fa;
  if (rec.st.wear) resum(rec); // доспех, надетый в моде, важнее доспеха из билда
  setActive(id);
  ui.tab = "main";
  ui.status = "";
  saveRec(rec);
  notify(`Персонаж «${rec.name}» ${prev ? "обновлён" : "добавлен в комнату"}`, "SUCCESS");
  if (cloudOn()) {
    saveBuildCloud(rec, build).catch(cloudError);
    addVersionCloud(id, v, build, ctx.playerName).catch(cloudError);
    if (old?.build) {
      const lines = diffBuilds(old.build, build);
      logEvent("build", lines.length ? `Обновление из Pathbuilder: ${lines.length} изм.` : "Обновление из Pathbuilder: без изменений", { lines, v }, rec);
    } else {
      logEvent("build", `Персонаж добавлен: ${c.ancestry} ${c.className}, ${c.level} ур.`, { v }, rec);
    }
  }
}

async function importById(input, forRec) {
  const id = extractPathbuilderId(input);
  if (!id) {
    ui.status = "Не нашёл ID. Вставьте ссылку вида pathbuilder2e.com/json.php?id=123456 или само число.";
    return render();
  }
  ui.busy = true; ui.status = "Загружаю…"; render();
  try {
    const res = await fetch(`https://pathbuilder2e.com/json.php?id=${id}`, { cache: "no-store" });
    if (!res.ok) throw new Error("HTTP " + res.status);
    const raw = await res.json();
    // Под одним номером Pathbuilder могут по очереди лежать разные персонажи (последний экспортированный).
    // «⟳» обновляет только своего персонажа, иначе предупреждаем
    if (forRec) {
      const got = parseBuild(raw).name;
      const want = forRec.pbName || forRec.name;
      if (got === want) { addCharacter(raw, id, null, forRec.id); return; }
      ui.status = `Под номером ${id} сейчас «${got}», а не «${want}». Откройте «${want}» в Pathbuilder, сделайте Export JSON и нажмите ⟳ ещё раз.`;
      notify(ui.status, "WARNING");
      return;
    }
    addCharacter(raw, id);
  } catch (err) {
    ui.status = `Не получилось скачать напрямую (${err.message}). Откройте ссылку в браузере, сохраните страницу как .json ` +
      `(или скопируйте весь текст) и загрузите файлом / вставьте ниже.`;
  } finally {
    ui.busy = false; render();
  }
}

function migrateLegacy(id) {
  const all = JSON.parse(localStorage.getItem(OLD_STORE_KEY) || "{}");
  const old = all.chars?.[id];
  if (!old) return;
  addCharacter(old.build, old.pbId, {
    id, st: { hp: old.hp, temp: old.temp || 0, hero: old.hero ?? 1, slotsUsed: old.slotsUsed || {}, focusUsed: old.focusUsed || 0 },
  });
  delete all.chars[id];
  localStorage.setItem(OLD_STORE_KEY, JSON.stringify(all));
}

function removeFromRoom(id, dropLocal) {
  delete roster[id];
  if (dropLocal) removeBuild(id);
  delete myStats[id];
  saveMeta({ [CHAR_PREFIX + id]: undefined, ...statKeys([id]) });
  render();
}

function deleteChar(id) {
  const rec = roster[id];
  if (!cloudOn()) {
    return askConfirm(`Удалить «${rec?.name}» из комнаты? Прогресс будет потерян.`, "Удалить", () => removeFromRoom(id, true));
  }
  const choices = [{ label: "Убрать из комнаты", fn: () => removeFromRoom(id, false), kind: "primary" }];
  if (isGM()) choices.push({ label: "Удалить навсегда", kind: "danger", fn: () => deleteForever(id, rec?.name) });
  askChoice(
    `Что сделать с «${rec?.name}»? «Убрать из комнаты» — персонаж останется в базе, его можно вернуть из библиотеки.` +
      (isGM() ? " «Удалить навсегда» — стереть из базы персонажа, все его версии и всю историю." : ""),
    choices
  );
}

// ---------- пароль ГМ и удаление из базы ----------
const ADMIN_KEY = `${NS}/admin-pass`;
const adminPass = () => localStorage.getItem(ADMIN_KEY);

function needAdmin() {
  if (adminPass()) return false;
  ui.tab = "chars";
  ui.adminMsg = "Для удаления из базы сначала укажите пароль ГМ (раздел «Пароль ГМ» ниже).";
  render();
  return true;
}

function deleteForever(id, name) {
  if (needAdmin()) return;
  askChoice(`Точно удалить «${name}» навсегда? Это нельзя отменить.`, [
    { label: "Да, удалить навсегда", kind: "danger", fn: async () => {
      try {
        await deleteCharCloud(adminPass(), id);
        if (roster[id]) removeFromRoom(id, true);
        else removeBuild(id);
        if (ui.library?.items) ui.library.items = ui.library.items.filter((r) => r.id !== id);
        notify(`«${name}» удалён из базы`, "SUCCESS");
        render();
      } catch (err) {
        adminError(err);
      }
    } },
  ]);
}

function adminError(err) {
  if (/пароль/i.test(err.message)) {
    localStorage.removeItem(ADMIN_KEY);
    ui.adminMsg = "Пароль ГМ не подошёл — введите его заново.";
    ui.tab = "chars";
    render();
  }
  notify(err.message, "ERROR");
}

async function loadAdminStatus() {
  ui.admin = { loading: true };
  try {
    ui.admin = { set: await adminStatus() };
  } catch (err) {
    ui.admin = { error: err.message };
  }
  render();
}

async function saveAdminPass() {
  const pass = document.getElementById("adminPass").value;
  if (!pass) return;
  try {
    if (ui.admin?.set) {
      if (!(await adminVerify(pass))) throw new Error("Неверный пароль ГМ");
      ui.adminMsg = "Пароль принят и запомнен в этом браузере.";
    } else {
      await adminSetPassword(pass, null);
      ui.admin = { set: true };
      ui.adminMsg = "Пароль ГМ задан и запомнен в этом браузере. Запишите его где-нибудь.";
    }
    localStorage.setItem(ADMIN_KEY, pass);
  } catch (err) {
    ui.adminMsg = err.message.replace(/^база ответила \d+: /, "");
  }
  render();
}

function renderAdmin() {
  if (!cloudOn()) return "";
  if (!ui.admin) loadAdminStatus();
  const a = ui.admin || { loading: true };
  const remembered = !!adminPass();
  let body;
  if (a.loading) body = `<p class="muted small">Проверяю…</p>`;
  else if (a.error) body = `<div class="status">${esc(a.error)}</div>`;
  else if (remembered) body = `<div class="small"><span class="ok">● пароль запомнен</span> — удаление из базы доступно.</div>
      <button class="mini" data-action="admin-forget">Забыть пароль в этом браузере</button>`;
  else body = `<div class="muted small">${a.set ? "Пароль уже задан. Введите его, чтобы удалять из этого браузера."
      : "Пароль ещё не задан. Придумайте его (минимум 4 символа) — дальше удалять сможет только тот, кто его знает."}</div>
      <div class="custom"><input id="adminPass" type="password" placeholder="Пароль ГМ"/>
      <button data-action="admin-save">${a.set ? "Войти" : "Задать пароль"}</button></div>`;
  return `<details class="card" ${ui.adminMsg ? "open" : ""}><summary class="wname">Пароль ГМ (удаление из базы)</summary>
    ${body}${ui.adminMsg ? `<div class="status">${esc(ui.adminMsg)}</div>` : ""}</details>`;
}

// ---------- очистка истории ----------
function clearHistory() {
  if (needAdmin()) return;
  const rec = activeRec();
  const sessionVal = document.getElementById("clrSession").value || null;
  const kind = document.getElementById("clrKind").value || null;
  const all = document.getElementById("clrAll").checked;
  const kindName = { roll: "броски", state: "записи прогресса", build: "записи об изменениях билда" }[kind] || "все записи";
  const scope = `${sessionVal ? `сессии №${sessionVal}` : "всех сессий"}`;
  const who = all ? "у ВСЕХ персонажей кампании" : `у «${rec.name}»`;
  askChoice(`Удалить ${kindName} ${scope} ${who}? Это нельзя отменить.`, [
    { label: "Удалить", kind: "danger", fn: async () => {
      try {
        const n = await clearHistoryCloud(adminPass(), { charId: all ? null : rec.id, session: sessionVal, kind });
        // счётчики удачи текущей сессии тоже обнуляем, если чистили её броски
        if ((!kind || kind === "roll") && (!sessionVal || Number(sessionVal) === session.n)) {
          const ids = all ? [...new Set([...Object.keys(statShards), ...Object.keys(myStats)])] : [rec.id];
          for (const id of ids) delete myStats[id];
          saveMeta(statKeys(ids));
        }
        notify(`Удалено записей: ${n ?? 0}`, "SUCCESS");
        loadHistory(rec, true);
      } catch (err) {
        adminError(err);
      }
    } },
  ]);
}

function renderClear(items) {
  if (!isGM()) return "";
  const sessions = [...new Set(items.map((e) => e.session).filter(Boolean))].sort((a, b) => Number(b) - Number(a));
  return `<details class="card"><summary class="wname">Очистить историю</summary>
    <div class="custom">
      <select id="clrSession"><option value="">Все сессии</option>${sessions.map((x) => `<option value="${esc(x)}">Сессия №${esc(x)}</option>`).join("")}</select>
      <select id="clrKind"><option value="">Все записи</option><option value="roll">Только броски</option>
        <option value="state">Только прогресс</option><option value="build">Только билд</option></select>
    </div>
    <label class="toggle small"><input type="checkbox" id="clrAll"/> для всех персонажей кампании</label>
    <button class="danger" data-action="hist-clear">Удалить записи</button>
  </details>`;
}

// ---------- подтверждение внутри окна (системные окна в Owlbear могут быть заблокированы) ----------
/** choices: [{ label, fn, kind: "primary" | "danger" }]; «Отмена» добавляется сама, если её нет */
function askChoice(text, choices, cancel = "Отмена") {
  ui.ask = { text, choices: cancel ? [...choices, { label: cancel }] : choices };
  render();
  document.querySelector(".content")?.scrollTo(0, 0);
}
function askConfirm(text, yes, onYes, no = "Отмена", onNo = null) {
  askChoice(text, [{ label: yes, fn: onYes, kind: "primary" }, { label: no, fn: onNo }], null);
}
function renderAsk() {
  if (!ui.ask) return "";
  return `<div class="card ask"><div>${esc(ui.ask.text)}</div>
    <div class="row-actions wrap">${ui.ask.choices
      .map((c, i) => `<button class="${c.kind || ""}" data-ask="${i}">${esc(c.label)}</button>`).join("")}</div></div>`;
}

// ---------- отрисовка ----------
const TABS = [
  ["main", "Лист"], ["skills", "Навыки"], ["attacks", "Атаки"], ["kin", "Импульсы"], ["spells", "Магия"],
  ["tac", "Тактики"], ["feats", "Черты"], ["gear", "Вещи"], ["comp", "Спутники"], ["history", "История"], ["combat", "Бой"], ["party", "Группа"], ["world", "Фракции"], ["grave", "🪦"], ["chars", "⚙"],
];

function render() {
  if (foreign) return renderForeign();
  const rec = activeRec();
  const c = sheetOf(rec);
  const scroll = document.querySelector(".content")?.scrollTop || 0;
  const refScroll = document.querySelector(".ref-body")?.scrollTop || 0;
  const sheetTabs = new Set(["main", "skills", "attacks", "kin", "tac", "spells", "feats", "gear", "comp", "history"]);
  if (sheetTabs.has(ui.tab) && !c) ui.tab = rec ? "main" : "chars";
  const tabs = TABS.filter(([k]) => c || !sheetTabs.has(k))
    .filter(([k]) => k !== "world" || isGM())
    .filter(([k]) => k !== "kin" || (c && isKineticist(c)))
    .filter(([k]) => k !== "spells" || (c && (c.casters.length || c.focus.length)))
    .filter(([k]) => k !== "tac" || (c && (isCommander(c) || folioOf(c, rec.st).list.length)))
    .filter(([k]) => k !== "grave" || Object.keys(graves).length || ui.bury || ui.tab === "grave")
    .filter(([k]) => k !== "comp" || (c && (companionsOf(c, rec.st).length || hasFeat(c, /familiar|companion|eidolon/i) || ui.tab === "comp")))
    .map(([k, l]) => `<button class="tab ${ui.tab === k ? "on" : ""}" data-tab="${k}" ${k === "chars" ? `title="Персонажи"` : k === "grave" ? `title="Кладбище персонажей"` : ""}>${l}</button>`)
    .join("");

  let body;
  if (ui.tab === "world" && !isGM()) ui.tab = rec ? "main" : "chars";
  if (ui.tab === "chars") body = renderChars();
  else if (ui.tab === "world") body = renderFactions();
  else if (ui.tab === "party") body = renderParty();
  else if (ui.tab === "combat") body = renderCombat();
  else if (ui.tab === "grave") body = renderGrave();
  else if (!c) body = renderWaiting(rec);
  else if (ui.tab === "skills") body = renderSkills(c);
  else if (ui.tab === "attacks") body = renderSituation(c, rec) + renderAttacks(c, rec);
  else if (ui.tab === "kin") body = renderKin(c, rec);
  else if (ui.tab === "spells") body = renderSpells(c, rec.st, rec);
  else if (ui.tab === "feats") body = renderFeats(c, rec);
  else if (ui.tab === "history") body = renderHistory(rec);
  else if (ui.tab === "gear") body = renderGear(c, rec);
  else if (ui.tab === "comp") body = renderCompanions(c, rec);
  else if (ui.tab === "tac") body = renderTactics(c, rec);
  else body = deathBanner(rec) + renderMain(c, rec.st);

  app.innerHTML = `
    ${c ? renderHeader(c, rec.st) : `<div class="header"><div class="title">Pathfinder 2e · Pathbuilder</div>
      <div class="sub">${isGM() ? "Вы ГМ" : esc(ctx.playerName)}</div></div>`}
    ${c && sheetTabs.has(ui.tab) ? renderActions(rec, true) + renderCondBar(rec, "sheet") + renderRage(c, rec) : ""}
    <nav class="tabs">${tabs}</nav>
    <div class="content">${renderAsk()}${body}</div>
    ${renderLog()}${renderRefSheet()}${renderCast()}`;
  restoreDrafts();
  const content = document.querySelector(".content");
  if (content) content.scrollTop = scroll;
  const rb = document.querySelector(".ref-body");
  if (rb) rb.scrollTop = ui.refScrollTop ? 0 : refScroll;
  ui.refScrollTop = false;
}

function renderWaiting(rec) {
  if (!rec) return `<p class="muted">Нет персонажа.</p>`;
  return `<div class="card"><div class="wname">${esc(rec.name)}</div>
    <p class="muted">Получаю лист персонажа… Он передаётся из браузера ГМ, поэтому ГМ должен быть в комнате.
    После первой загрузки лист сохранится у вас.</p></div>`;
}

/** Здоровье для выбора цели: свои ОЗ — числом, чужие — только словами («Слегка ранен») */
function hpLabel(r) {
  const max = effSummary(r).hpMax;
  return canSee(r) ? `ОЗ ${r.st.hp}/${max}` : hpState(r.st.hp, max).label;
}
/** Для общего чата: без чисел, только состояние */
const hpWord = (hp, max) => hpState(hp, max).label.toLowerCase();

function healthHtml(rec) {
  const max = effSummary(rec).hpMax;
  if (canSee(rec)) {
    const pct = Math.max(0, Math.min(100, (rec.st.hp / max) * 100));
    return `<div class="hpbar small"><div class="fill" style="width:${pct}%"></div>
      <span>ОЗ ${rec.st.hp}/${max}${rec.st.temp ? ` +${rec.st.temp}` : ""} · ${hpState(rec.st.hp, max).label}</span></div>`;
  }
  const s = hpState(rec.st.hp, max);
  return `<div class="state ${s.cls}">${s.label}</div>`;
}

/** Сводка персонажа с учётом состояний (для группы) */
function effSummary(rec) {
  let base = effSummaryConds(rec);
  // Скорость — с доспехом, щитом, яростью и состояниями, если лист посчитан (как на вкладке «Лист»)
  const sh = charOf(rec) && sheetOf(rec);
  if (sh) base = { ...base, speed: sh.speed };
  else if (condsOf(rec)?.encumbered) base = { ...base, speed: Math.max(5, base.speed - 10) };
  const sb = rec.st?.shield?.raised ? shieldAcBonus(shieldStats(charOf(rec), rec.st.shield), rec.st.shield) : 0;
  return sb ? { ...base, ac: base.ac + sb } : base;
}
function effSummaryConds(rec) {
  const s = rec.sum, conds = condsOf(rec);
  if (!conds || !Object.keys(conds).length) return s;
  const pen = (kind, ability) => penalties(conds, { kind, ability }).total;
  const drained = Number(expand(conds).drained) || 0;
  return {
    ...s,
    hpMax: Math.max(1, s.hpMax - rec.level * drained),
    ac: s.ac + pen("ac", "dex"), perception: s.perception + pen("perception", "wis"),
    fort: s.fort + pen("save", "con"), ref: s.ref + pen("save", "dex"), will: s.will + pen("save", "wis"),
    classDC: s.classDC + pen("classdc", null),
  };
}

function partyCard(rec) {
  const p = effSummary(rec);
  const who = rec.owner ? esc(rec.ownerName || "игрок") : `<i>не выдан</i>`;
  return `<div class="card party">
    <div class="title-row"><div><b>${esc(rec.name)}</b>
      <span class="muted small">${esc(rec.ancestry)} ${esc(rec.className)} ${rec.level} · ${who}</span></div>
      ${canSee(rec) && !foreign ? `<button class="mini" data-select="${esc(rec.id)}" title="Открыть лист персонажа">Лист</button>` : ""}</div>
    ${healthHtml(rec)}
    <div class="pills">
      <span class="pill">КБ ${p.ac}</span><span class="pill">Восп ${fmtMod(p.perception)}</span>
      <span class="pill">Стк ${fmtMod(p.fort)}</span><span class="pill">Реа ${fmtMod(p.ref)}</span><span class="pill">Вол ${fmtMod(p.will)}</span>
      <span class="pill">КС ${p.classDC}</span><span class="pill">${p.speed} фт</span><span class="pill">Героя: ${rec.st.hero ?? 1}</span>
      ${rec.st.rage ? `<span class="pill rage-pill">🔥 ярость</span>` : ""}
      ${rec.st.shield?.raised ? `<span class="pill">🛡 щит поднят</span>` : ""}
      ${isCommander(charOf(rec)) && rec.st.tac?.banner !== false ? `<span class="pill" title="Аура 30 фт: +1 статуса к Воле и КС против страха">🚩 знамя</span>` : ""}
      ${exploreOf(rec) ? `<span class="pill">🧭 ${esc(EXPLORE[exploreOf(rec)].ru)}</span>` : ""}
    </div>${renderCondBar(rec, "party")}${luckHtml(rec.id)}</div>`;
}

function renderParty() {
  if (!inOBR && !Object.keys(roster).length) return `<p class="muted">Группа видна внутри Owlbear Rodeo.</p>`;
  const list = Object.values(roster).filter((r) => isGM() || r.owner).sort(byName);
  if (!list.length) return `<p class="muted">В комнате пока нет персонажей.</p>`;
  const head = `<div class="session-row"><b>Сессия №${session.n}</b>
    ${isGM() ? `<button class="mini" data-action="new-session" title="Обнулить счётчики удачи">Начать новую</button>${session.n > 1 ? ` <button class="mini" data-action="undo-session" title="Вернуть предыдущий номер сессии">↶ №${session.n - 1}</button>` : ""}` : ""}</div>`;
  const views = isGM()
    ? `<div class="chips"><button class="chip ${ui.partyView !== "table" ? "on" : ""}" data-party-view="cards">Карточки</button>
        <button class="chip ${ui.partyView === "table" ? "on" : ""}" data-party-view="table">Таблица</button>
        <button class="mini" data-action="party-report" title="Итоги текущей сессии текстом">📋 Отчёт о сессии</button></div>`
    : "";
  const report = ui.report ? renderReport() : "";
  return head + views + report + renderPartyLuck() + (isGM() && ui.partyView === "table" ? renderPartyTable(list) : list.map(partyCard).join(""));
}

/** Общая статистика бросков группы: по каждому персонажу и итог. Текущая сессия — из счётчиков, все сессии — из облака */
function renderPartyLuck() {
  const all = ui.luckAll; // null — текущая сессия; { loading } | { rows: Map } — все сессии
  const recs = Object.values(roster).sort(byName);
  const rowsData = all?.rows ? recs.map((r) => [r, all.rows.get(r.id)]) : recs.map((r) => [r, stats[r.id]?.s === session.n ? stats[r.id] : null]);
  const used = rowsData.filter(([, v]) => v && (v.n || v.de));
  const tot = { n: 0, sum: 0, n20: 0, n1: 0, ds: 0, de: 0 };
  for (const [, v] of used) for (const k of Object.keys(tot)) tot[k] += v[k] || 0;
  const cell = (v) => `<td>${v.n ? (v.sum / v.n).toFixed(1) : "—"}</td><td>${v.n}</td><td>${v.n20}</td><td>${v.n1}</td><td>${v.de ? Math.round((v.ds / v.de) * 100) + "%" : "—"}</td>`;
  const best = used.filter(([, v]) => v.n).sort((a, b) => b[1].sum / b[1].n - a[1].sum / a[1].n)[0];
  const open = ui.luckOpen !== false;
  const body = all?.loading ? `<p class="muted small">Загружаю историю бросков…</p>` : all?.error ? `<div class="status small">${esc(all.error)}</div>`
    : used.length ? `<table class="tbl"><tr><th></th><th>ср. d20</th><th>d20</th><th>20</th><th>1</th><th>кубы</th></tr>
        ${used.map(([r, v]) => `<tr><td>${esc(r.name)}${best && best[0] === r ? " 🍀" : ""}</td>${cell(v)}</tr>`).join("")}
        <tr class="tot"><td><b>Вся группа</b></td>${cell(tot)}</tr></table>
        <div class="muted small">ср. d20 — средний результат кубика без модификаторов (норма 10,5); кубы — сумма кубов урона и лечения относительно среднего.</div>`
    : `<p class="muted small">${all ? "В истории бросков нет." : "В этой сессии бросков ещё не было."}</p>`;
  return `<div class="card luck-card"><div class="title-row"><div class="wname">🎲 Броски группы</div>
      <span><button class="chip ${all ? "" : "on"}" data-action="luck-cur">Сессия №${session.n}</button>
      ${cloudOn() ? `<button class="chip ${all ? "on" : ""}" data-action="luck-all" title="Из облачной истории">Все сессии</button>` : ""}
      <button class="mini" data-action="luck-toggle">${open ? "▴" : "▾"}</button></span></div>
    ${open ? body : ""}</div>`;
}

async function loadLuckAll() {
  ui.luckAll = { loading: true }; render();
  try {
    const rows = new Map();
    await Promise.all(Object.keys(roster).map(async (id) => {
      const v = { n: 0, sum: 0, n20: 0, n1: 0, ds: 0, de: 0 };
      for (const e of await listRollsCloud(id)) {
        if (!e.data) continue;
        const ds = Array.isArray(e.data.d20s) ? e.data.d20s : typeof e.data.d20 === "number" ? [e.data.d20] : [];
        for (const d of ds) { v.n++; v.sum += d; if (d === 20) v.n20++; if (d === 1) v.n1++; }
        if (e.data.diceExp) { v.ds += e.data.diceSum; v.de += e.data.diceExp; }
      }
      rows.set(id, v);
    }));
    ui.luckAll = { rows };
  } catch (e) { ui.luckAll = { error: "Не удалось загрузить историю: " + e.message }; }
  render();
}

function renderForeign() {
  const rec = roster[foreign.charId];
  app.innerHTML = `<div class="header"><div class="title">${esc(rec?.name || foreign.name || "Персонаж")}</div>
    <div class="sub">Привязан к токену${rec?.owner ? " · " + esc(rec.ownerName) : ""}</div></div>
    <div class="content">${rec ? partyCard(rec) : `<p class="muted">Этого персонажа нет в комнате (его удалили или он из старой версии).</p>`}</div>`;
}

function ownerSelect(rec) {
  const opts = [`<option value="">— никому —</option>`];
  const seen = new Set();
  for (const p of ctx.players) {
    if (p.role === "GM" || seen.has(p.id)) continue;
    seen.add(p.id);
    opts.push(`<option value="${esc(p.id)}" ${rec.owner === p.id ? "selected" : ""}>${esc(p.name)}</option>`);
  }
  if (rec.owner && !seen.has(rec.owner)) {
    opts.push(`<option value="${esc(rec.owner)}" selected>${esc(rec.ownerName || "игрок")} (не в сети)</option>`);
  }
  return `<select data-owner="${esc(rec.id)}" title="Кто из игроков может открыть этого персонажа">${opts.join("")}</select>`;
}

function renderChars() {
  const list = visible();
  const active = activeRec()?.id;
  const rows = list.map((rec) => {
    const has = !!getBuild(rec.id);
    const canDelete = isGM() || rec.createdBy === ctx.playerId;
    return `<div class="char-row ${rec.id === active ? "active" : ""}">
      <div class="char-main">
        <button class="link" data-select="${esc(rec.id)}">${esc(rec.name)}</button>
        <span class="muted small">${esc(rec.className)} ${rec.level}${has ? "" : " · лист загружается…"}</span>
      </div>
      <div class="char-tools">
        ${isGM() ? ownerSelect(rec) : ""}
        ${isGM() || rec.owner === ctx.playerId ? `<button class="mini" data-action="bury-ask" data-rec="${esc(rec.id)}" title="Похоронить: перенести на кладбище">⚰</button>` : ""}
        ${rec.pbId && (isGM() || rec.createdBy === ctx.playerId) ? `<button class="mini" data-refresh="${esc(rec.pbId)}" data-rec="${esc(rec.id)}" title="Обновить из Pathbuilder (прогресс сохранится)">⟳</button>` : ""}
        ${canDelete ? `<button class="mini" data-delete="${esc(rec.id)}" title="Удалить из комнаты">🗑</button>` : ""}
      </div></div>`;
  }).join("");

  const legacy = Object.entries(legacyChars()).filter(([id]) => !roster[id]);
  const legacyHtml = legacy.length
    ? `<div class="card"><div class="wname">Персонажи из прошлой версии (только в этом браузере)</div>
        ${legacy.map(([id, ch]) => `<div class="feat"><span class="name">${esc(ch.build?.name)}</span>
          <button class="mini" data-migrate="${esc(id)}">Добавить в комнату</button></div>`).join("")}</div>`
    : "";

  const intro = isGM()
    ? `<p class="muted small">Загрузите персонажей заранее и выдайте каждого игроку в списке справа.
       Персонажи и их прогресс хранятся в комнате и не пропадают при смене сцены.</p>`
    : list.length ? "" : `<div class="card"><b>ГМ ещё не выдал вам персонажа.</b>
       <span class="muted small">Когда выдаст, он появится здесь. Можно и загрузить своего ниже.</span></div>`;

  return `${intro}
    ${isGM() ? renderGMSettings() : ""}
    ${list.length ? `<div class="card"><div class="wname">${isGM() ? "Персонажи комнаты" : "Мои персонажи"}</div>${rows}</div>` : ""}
    ${legacyHtml}
    <details class="card" ${isGM() && !list.length ? "open" : ""}>
      <summary class="wname">Добавить из Pathbuilder 2e</summary>
      <ol class="small muted howto">
        <li>В Pathbuilder: меню → <b>Export</b> → <b>Export JSON</b>.</li>
        <li>Скопируйте ссылку (или 6-значный ID) и вставьте сюда.</li>
        <li>Если номер у персонажей одинаковый — под ним лежит <b>последний экспортированный</b>. Экспортируйте и загружайте по одному.</li>
      </ol>
      <div class="custom">
        <input id="pbId" placeholder="https://pathbuilder2e.com/json.php?id=123456"/>
        <button data-action="import-id" ${ui.busy ? "disabled" : ""}>Загрузить</button>
      </div>
      <div class="or">или файлом .json</div>
      <input type="file" id="pbFile" accept=".json,application/json,text/plain"/>
      <div class="or">или вставьте текст JSON</div>
      <textarea id="pbText" rows="3" placeholder='{"success":true,"build":{...}}'></textarea>
      <button data-action="import-text">Импортировать текст</button>
      ${ui.status ? `<div class="status">${esc(ui.status)}</div>` : ""}
    </details>
    <p class="muted small">Привязка к токену: выберите персонажа, затем правый клик по токену → «Привязать персонажа PF2».</p>`;
}

/** Имя в шапке: переключатель персонажей и ✎ переименование (ГМ, владелец, кто добавил) */
function renderNameEdit(c) {
  const rec = activeRec();
  const can = rec && (isGM() || rec.owner === ctx.playerId || rec.createdBy === ctx.playerId);
  if (ui.rename === rec?.id) {
    return `<div class="rename"><input id="renameInput" value="${esc(rec.name)}" maxlength="60"/>
      <button class="mini" data-action="rename-save" title="Сохранить">✓</button>
      <button class="mini" data-action="rename-cancel" title="Отмена">✕</button>
      ${rec.alias ? `<button class="mini" data-action="rename-reset" title="Вернуть имя из Pathbuilder: ${esc(rec.pbName || "")}">↺</button>` : ""}</div>`;
  }
  return `<div class="name-row">${renderSwitcher(c)}${can ? `<button class="mini name-edit" data-action="rename" title="Переименовать персонажа">✎</button>` : ""}</div>`;
}

function renameChar(id, name) {
  const rec = roster[id];
  if (!rec) return;
  const pb = rec.pbName || charOf({ ...rec, alias: undefined })?.name || rec.name;
  const next = String(name || "").trim().slice(0, 60) || pb;
  ui.rename = null;
  if (next === rec.name) return render();
  const old = rec.name;
  computed.delete(id);
  updateRec(id, (s, r) => {
    r.name = next;
    r.pbName ||= pb;
    if (next === pb) delete r.alias; else r.alias = next;
  }, `Переименован: ${old} → ${next}`);
  notify(`«${old}» теперь «${next}»`, "SUCCESS");
}

/** Переключатель персонажей в шапке (если их больше одного) */
function renderSwitcher(c) {
  const list = visible();
  const cur = activeRec()?.id;
  if (list.length < 2) return `<div class="title">${esc(c.name)}</div>`;
  return `<select class="switcher title" data-switch title="Переключить персонажа">${list
    .map((r) => `<option value="${esc(r.id)}" ${r.id === cur ? "selected" : ""}>${esc(r.name)}${isGM() && r.owner ? ` · ${esc(r.ownerName || "игрок")}` : ""}</option>`)
    .join("")}</select>`;
}

function renderHeader(c, e) {
  const pct = Math.max(0, Math.min(100, (e.hp / c.hpMax) * 100));
  return `
  <div class="header">
    <div class="title-row">
      <div>
        ${renderNameEdit(c)}
        <div class="sub">${esc(c.ancestry)} ${esc(c.className)} ${c.level} ур.</div>
      </div>
      <label class="secret" title="Броски будут видны только ГМ">
        <input type="checkbox" data-action="hidden" ${ui.hidden ? "checked" : ""}/> 🔒 скрытно
      </label>
    </div>
    <div class="hp">
      <div class="hpbar"><div class="fill" style="width:${pct}%"></div>
        <span>ОЗ ${e.hp} / ${c.hpMax}${e.temp ? ` (+${e.temp} врем.)` : ""}</span></div>
      <input type="number" class="hpinput" id="hpDelta" placeholder="±" title="Число, затем «Урон» или «Лечение»"/>
      <button data-action="dmg" title="Урон">−</button>
      <button data-action="heal" title="Лечение">+</button>
      <button data-action="temp" title="Временные ОЗ">⛨</button>
      ${e.shield?.raised && hasShieldBlock(c) ? `<button data-action="sh-block" data-rec="${esc(activeRec()?.id || "")}" title="Блок щитом: урон из поля «±» сначала гасит щит">🛡</button>` : ""}
    </div>
  </div>`;
}

function stat(label, value, action, title = "") {
  return `<button class="stat" data-roll="${esc(label)}" data-mod="${value}" ${title ? `title="${esc(title)}"` : ""}>
    <div class="v">${fmtMod(value)}</div><div class="l">${esc(label)}</div></button>`;
}

/** Погиб ли персонаж: «При смерти» дошло до предела (4 − Обречён) */
/** Предел «При смерти»: 4, с чертой Diehard — 5 (страж получает её на 3 ур.: Tough to Kill), минус «Обречён» */
function deathLimit(rec, conds) {
  const c = charOf(rec);
  const hard = c && (hasFeat(c, /^(diehard|tough to kill)$/i) || (/guardian/i.test(c.className) && c.level >= 3));
  return (hard ? 5 : 4) - (conds?.doomed || 0);
}
const isDead = (rec) => { const k = rec?.st?.conds || {}; return !!k.dying && k.dying >= deathLimit(rec, k); };

function deathBanner(rec) {
  if (!isDead(rec)) return "";
  const can = isGM() || rec.owner === ctx.playerId;
  return `<div class="card dead-card">☠ <b>${esc(rec.name)} погиб.</b>
    ${can ? `<button data-action="bury-ask" data-rec="${esc(rec.id)}">⚰ Похоронить</button>` : `<span class="muted small">ГМ может перенести персонажа на кладбище.</span>`}</div>`;
}

// ---------- кладбище ----------
const fmtDate = (t) => new Date(t).toLocaleDateString("ru", { day: "numeric", month: "long", year: "numeric" });

function renderGrave() {
  const form = ui.bury && roster[ui.bury] ? (() => {
    const rec = roster[ui.bury];
    const k = rec.st?.conds || {};
    const guess = isDead(rec) ? `При смерти ${k.dying}` : "";
    return `<div class="card bury-form"><div class="wname">⚰ Похоронить ${esc(rec.name)}</div>
      <label class="small muted">Причина смерти</label>
      <input id="buryCause" placeholder="Пал от когтей мантикоры" value="${esc(guess)}"/>
      <label class="small muted">Эпитафия</label>
      <textarea id="buryEpi" rows="2" placeholder="Он хотя бы попытался открыть тот сундук"></textarea>
      <div class="row-actions"><button class="danger" data-action="bury-do" data-rec="${esc(rec.id)}">Похоронить</button>
        <button data-action="bury-cancel">Отмена</button></div>
      <div class="muted small">Персонаж уйдёт из комнаты на кладбище. ГМ сможет его воскресить — с 1 ОЗ и всем прогрессом.</div></div>`;
  })() : "";
  const list = Object.values(graves).sort((a, b) => b.died - a.died);
  const stones = list.map((g) => {
    const can = isGM() || g.owner === ctx.playerId;
    const editing = ui.graveEdit === g.id;
    const L = g.luck && g.luck.n ? `🎲 последняя сессия: ср. d20 ${(g.luck.sum / g.luck.n).toFixed(1)} · нат.20 ×${g.luck.n20} · нат.1 ×${g.luck.n1}` : "";
    return `<div class="card tomb">
      <div class="tomb-cross">✝</div>
      <div class="tomb-name">${esc(g.name)}</div>
      <div class="muted small">${esc([g.ancestry, g.className].filter(Boolean).join(" "))}, ${g.level} ур.${g.ownerName ? ` · игрок ${esc(g.ownerName)}` : ""}</div>
      <div class="small">Пал ${fmtDate(g.died)} · сессия №${esc(g.session)}</div>
      ${g.cause ? `<div class="tomb-cause">${esc(g.cause)}</div>` : ""}
      ${editing ? `<textarea id="graveEpi" rows="2">${esc(g.epitaph || "")}</textarea>
          <div class="row-actions"><button data-action="grave-epi-save" data-rec="${esc(g.id)}">Сохранить</button><button data-action="grave-epi-cancel">Отмена</button></div>`
        : g.epitaph ? `<div class="tomb-epi">«${esc(g.epitaph)}»</div>` : ""}
      ${L ? `<div class="muted small">${L}</div>` : ""}
      ${can && !editing ? `<div class="row-actions tomb-tools">
        <button class="mini" data-action="grave-epi" data-rec="${esc(g.id)}">✎ Эпитафия</button>
        ${isGM() ? `<button class="mini" data-action="grave-revive" data-rec="${esc(g.id)}" ${g.rec ? "" : "disabled"}>✨ Воскресить</button>
        <button class="mini" data-action="grave-forget" data-rec="${esc(g.id)}">Убрать</button>` : ""}</div>` : ""}
    </div>`;
  }).join("");
  return form + (stones || (form ? "" : `<p class="muted">Кладбище пусто. Пусть так и остаётся.</p>`));
}

function bury(id) {
  const rec = roster[id];
  if (!rec) return;
  const cause = document.getElementById("buryCause")?.value.trim() || "";
  const epitaph = document.getElementById("buryEpi")?.value.trim() || "";
  const entry = {
    id, name: rec.name, ancestry: rec.ancestry || "", className: rec.className || "", level: rec.level,
    owner: rec.owner || null, ownerName: rec.ownerName || "", died: Date.now(), session: session.n, cause, epitaph,
    luck: stats[id]?.s === session.n ? stats[id] : null, rec,
  };
  logEvent("state", `⚰ Похоронен${cause ? ": " + cause : ""}`, null, rec);
  delete roster[id];
  graves[id] = entry;
  ui.bury = null; ui.tab = "grave";
  if (activeRec()?.id === id) setActive(Object.keys(roster)[0] || null);
  saveMeta({ [GRAVE_PREFIX + id]: entry, [CHAR_PREFIX + id]: undefined });
  sendRollFor(null, `🪦 ${entry.name} покоится на кладбище${cause ? ` — ${cause}` : ""}${epitaph ? `. «${epitaph}»` : ""}`, "ERROR");
  render();
}

function revive(id) {
  const g = graves[id];
  if (!g?.rec) return;
  askConfirm(`Воскресить ${g.name}? Персонаж вернётся в комнату с 1 ОЗ, без «При смерти» и «Без сознания».`, "Воскресить", () => {
    const rec = structuredClone(g.rec);
    rec.st ||= {};
    rec.st.hp = 1; rec.st.temp = 0;
    const k = { ...(rec.st.conds || {}) };
    delete k.dying; delete k.unconscious;
    rec.st.conds = k;
    delete graves[id];
    roster[id] = rec;
    saveMeta({ [CHAR_PREFIX + id]: rec, [GRAVE_PREFIX + id]: undefined });
    logEvent("state", "✨ Воскрешён", null, rec);
    sendRollFor(rec, `✨ ${rec.name} возвращается из мёртвых!`, "SUCCESS");
    render();
  });
}

function renderMain(c, e) {
  const abil = ABILITIES.map(
    ([k, short, full]) =>
      `<button class="ab ${k === c.keyAbility ? "key" : ""}" data-roll="${full}" data-mod="${c.abil[k]}" title="${full}${k === c.keyAbility ? " (ключевая)" : ""}">
        <div class="l">${short}</div><div class="v">${fmtMod(c.abil[k])}</div></button>`
  ).join("");
  const saves = Object.values(c.saves)
    .map((s) => stat(s.label, s.value, null, PROF_NAMES[s.rank]))
    .join("");
  const hero = e.hero ?? 1;
  return `
    <div class="grid6">${abil}</div>
    <div class="row3">
      <div class="big ${e.shield?.raised ? "raised" : ""}" title="${esc(c.notes?.КБ || "")}"><div class="v">${c.ac}${c.shield && !e.shield?.raised ? `<small>+${c.shield}</small>` : ""}</div><div class="l">КБ${e.shield?.raised ? " 🛡" : ""}</div></div>
      ${stat("Восприятие", c.perception.value, null, PROF_NAMES[c.perception.rank])}
      ${speedBox(c)}
    </div>
    ${ui.speedOpen ? renderSpeed(c, activeRec()) : ""}
    <div class="row3">${saves}</div>
    ${renderShield(c, activeRec())}
    ${renderMedicine(c, activeRec())}
    ${renderExplore(activeRec())}
    <div class="row3">
      <div class="big"><div class="v">${c.classDC}</div><div class="l">КС класса</div></div>
      <button class="big" data-action="init-sheet"><div class="v">⚔</div><div class="l">Инициатива</div></button>
      <div class="big"><div class="v hero">
        <button class="mini" data-action="hero-" >−</button>${hero}<button class="mini" data-action="hero+">+</button>
      </div><div class="l">Очки героя</div></div>
    </div>
    <div class="card">
      ${c.heritage ? `<div><b>Наследие:</b> ${esc(c.heritage)}</div>` : ""}
      ${c.background ? `<div><b>Предыстория:</b> ${esc(c.background)}</div>` : ""}
      ${c.deity ? `<div><b>Божество:</b> ${esc(c.deity)}</div>` : ""}
      ${c.size ? `<div><b>Размер:</b> ${esc(c.size)}</div>` : ""}
      ${c.languages.length ? `<div><b>Языки:</b> ${esc(c.languages.join(", "))}</div>` : ""}
      ${c.resistances.length ? `<div><b>Сопротивления:</b> ${esc(c.resistances.join(", "))}</div>` : ""}
      ${c.armor.length ? `<div><b>Броня:</b> ${esc(c.armor.map((a) => a.name + (a.worn ? " (надета)" : "")).join(", "))}</div>` : ""}
    </div>
    <div class="row-actions">
      <button data-action="rest" title="ОЗ до максимума, ячейки и очки фокуса восстановлены">🌙 Длительный отдых</button>
      <button data-action="refocus">🔁 Перефокусировка</button>
    </div>
    <div class="custom">
      <input id="customFormula" placeholder="Свой бросок, напр. 2d6+3"/>
      <button data-action="custom">Бросить</button>
    </div>`;
}

function renderSkills(c) {
  const f = ui.skillFilter.toLowerCase();
  const rows = c.skills
    .filter((s) => !f || s.label.toLowerCase().includes(f) || s.en.toLowerCase().includes(f))
    .map(
      (s) => `<button class="line ${s.rank ? "" : "dim"}" data-roll="${esc(s.label)}" data-mod="${s.value}" title="${esc(s.en + (c.notes?.[s.label] ? " — учтено: " + c.notes[s.label] : ""))}">
        ${rankBadge(s.rank)}<span class="name">${esc(s.label)}${s.armorPen ? ` <span class="pen small" title="Штраф доспеха к проверкам">−${-s.armorPen}🛡</span>` : ""}</span>
        <span class="ab-tag">${ABILITIES.find((a) => a[0] === s.ability)[1]}</span>
        <span class="mod">${fmtMod(s.value)}</span></button>`
    )
    .join("");
  return `<input class="filter" id="skillFilter" placeholder="Поиск навыка…" value="${esc(ui.skillFilter)}"/>${rows}`;
}

// ---------- кинетик: стихийный выстрел и импульсы ----------
let impulseTable = null;
let impulseLoading = null;
function impulseData() {
  if (!impulseTable && !impulseLoading) {
    impulseLoading = import("./impulses.json").then((m) => { impulseTable = m.default; render(); })
      .catch((e) => notify("Не удалось загрузить импульсы: " + e.message, "ERROR"));
  }
  return impulseTable;
}

function kinInfo(rec, c) {
  const list = characterImpulses(c, impulseData() || {}, rec.st.imps);
  const auto = detectElements(c, list);
  const els = rec.st.kinEl?.length ? rec.st.kinEl : auto;
  const base = charOf(rec);
  const pen = penalties(rec.st.conds, { kind: "attack", ability: "con" });
  const att = attenuator(base);
  const featNames = new Set((c.feats || []).map((f) => String(f.name).toLowerCase().replace(/[’`]/g, "'").trim()));
  const has = (n) => featNames.has(n.toLowerCase());
  const versatile = (c.feats || []).some((f) => /^versatile blasts$/i.test(String(f.name).trim()));
  return {
    list, auto, els, att, versatile, junc: junctionsOf(rec, els),
    infusions: ["Weapon Infusion", "Two-Element Infusion", "Chain Infusion"].filter(has),
    atk: base.classDC - 10 + att + pen.total, penNote: pen.total ? condDescribe(pen.parts) : "", dc: c.classDC,
  };
}

// ---------- командир: тактики ----------
function renderTactics(c, rec) {
  const st = rec.st;
  const tac = st.tac || {};
  const rid = esc(rec.id);
  const can = canEditConds(rec);
  const dis = can ? "" : "disabled";
  const folio = folioOf(c, st);
  const prep = (tac.prep || []).filter((n) => folio.list.includes(n));
  const pmax = prepMax(c), smax = squadMax(c);
  const squad = (tac.squad || []).filter((id) => roster[id] && id !== rec.id);
  const banner = tac.banner !== false;
  const myTurn = combat && inCombat(rec) && combat.turn === "c:" + rec.id && st.act?.enc === combat.id;
  const usedRound = st.tacRound && combat && st.tacRound.enc === combat.id && st.tacRound.round === combat.round;

  const bannerCard = `<div class="card tac-banner"><div class="title-row"><div>${refBtn("Commander's Banner", { kind: "feature", label: "🚩 Знамя командира" })}
      <span class="muted small">${banner ? "аура 30 фт: вы и союзники +1 статуса к Воле и КС против страха" : "убрано — аура не действует"}</span></div>
      <div class="rage-btns"><button class="mini ${tac.auraShown ? "on" : ""}" data-action="tac-aura" data-rec="${rid}" ${dis}
        title="Подсветить на карте клетки ауры 30 фт вокруг токена командира">🗺 ${tac.auraShown ? "Аура на карте" : "Показать ауру"}</button>
      <button class="mini ${banner ? "on" : ""}" data-action="tac-banner" data-rec="${rid}" ${dis}>${banner ? "Поднято" : "Убрано"}</button></div></div>
    ${hasFeat(c, /^plant banner$/i) ? `<div class="wrow">
      ${tac.planted
        ? `<button data-action="banner-temp" data-rec="${rid}" ${dis} title="Выдать временные ОЗ союзникам, чьи токены сейчас во взрыве (в начале их хода)">🛡 Врем. ОЗ ${plantTemp(c)} в зоне</button>
           <button class="mini" data-action="banner-take" data-rec="${rid}" ${dis}>Забрать знамя</button>`
        : `<button data-action="banner-plant" data-rec="${rid}" ${dis} title="◆ Установить знамя в угол своей клетки: взрыв 40 фт на карте, союзникам ${plantTemp(c)} врем. ОЗ">📍 Установить знамя</button> ${refBtn("Plant Banner", { kind: "feat", label: "ℹ", title: "Описание черты" })}`}
      </div>${tac.planted ? `<div class="muted small">Знамя на карте, клетки взрыва подсвечены. Если передвинули знамя — нажмите «Врем. ОЗ в зоне», подсветка перестроится по клеткам на новом месте. Пока оно установлено, тактики подаются только голосом.</div>` : ""}` : ""}
    <div class="muted small">КС класса ${c.classDC} · ${refBtn("Drilled Reactions", { kind: "feature", label: "Тренированные реакции" })}: раз в раунд одному отрядному — доп. реакция на эту тактику</div></div>`;

  const others = Object.values(roster).filter((r) => r.id !== rec.id && r.sum);
  const squadCard = `<div class="card"><div class="wname">Отряд <span class="muted small">${squad.length} / ${smax} (2 + Интеллект; вы — всегда)</span></div>
    <div class="chips">${others.map((r) => `<button class="chip ${squad.includes(r.id) ? "on" : ""}" data-tac-squad="${rid}|${esc(r.id)}" ${dis || (!squad.includes(r.id) && squad.length >= smax ? "disabled" : "")}>${esc(r.name)}</button>`).join("") || `<span class="muted small">В комнате нет других персонажей</span>`}</div>
    <div class="muted small">Один персонаж может откликнуться только на одну тактику за раунд.</div></div>`;

  const lang = localStorage.getItem("pf2-tac-lang") || "ru"; // ru | en | off
  const descOn = lang !== "off";
  const row = (n) => {
    const t = tacticInfo(n) || { name: n, a: null, tier: "", freq: "", traits: [] };
    const daily = /day/.test(t.freq);
    const spent = daily && st.tacUsed?.[n];
    const need = typeof t.a === "number" ? t.a : 0;
    const left = myTurn ? st.act.max - st.act.used : null;
    return `<div class="feat tac-row ${spent ? "dim" : ""}">
      <span class="act-g">${actionsGlyph(t.a)}</span> ${refBtn(n, { kind: "action", label: tacName(n), title: "Описание на английском и русском" })}
      ${t.traits.map((x) => `<span class="trait small">${esc(TAC_TRAIT_RU[x] || TRAIT_RU?.[x] || x)}</span>`).join("")}
      ${t.freq ? `<span class="pill small">${esc(FREQ_RU(t.freq))}${spent ? " · использовано" : ""}</span>` : ""}
      <span class="sp"></span>
      <button class="mini tac-x" data-tac-prep="${rid}|${esc(n)}" ${dis} title="Снять с подготовки (останется в фолианте)">✕</button>
      <button class="mini" data-tac-use="${rid}|${esc(n)}" ${dis || (spent ? "disabled" : "")}
        title="${myTurn && left < need ? `Не хватает действий (${left} из ${need})` : "Подать сигнал отряду"}">Сигнал</button>
      ${descOn ? `<div class="tac-desc ref-text">${renderRich(lang === "en" ? t.en : (t.ruD || t.en), { level: c.level, name: n, dc: c.classDC, ru: lang !== "en" && !!t.ruD })}</div>` : ""}</div>`;
  };
  const prepCard = `<div class="card"><div class="wname">Подготовленные тактики <span class="muted small">${prep.length} / ${pmax}</span>
      ${usedRound ? `<span class="pill small">в этом раунде: ${esc(st.tacRound.name)}</span>` : ""}
      <span class="tac-lang">${[["ru", "RU"], ["en", "EN"], ["off", "скрыть"]].map(([k, l]) => `<button class="mini ${lang === k ? "on" : ""}" data-action="tac-lang" data-lang="${k}" title="Описание тактик">${l}</button>`).join("")}</span></div>
    ${prep.map(row).join("") || `<span class="muted small">Отметьте тактики в фолианте ниже (меняются за 10 минут тренировки).</span>`}</div>`;

  const open = ui.folioOpen === rec.id;
  const byTier = ["mobility", "offensive", "expert", "master", "legendary"].map((tier) => {
    const list = allTactics().filter((t) => t.tier === tier && (tierOpen(c, tier) || folio.list.includes(t.name)));
    if (!list.length) return "";
    return `<div class="muted small">${esc(TIER_RU[tier])}</div><div class="chips">${list.map((t) => {
      const inF = folio.list.includes(t.name), isP = prep.includes(t.name);
      // Нажатие на название — описание; изменения — только отдельными кнопками
      return `<span class="tac-pick">
        ${refBtn(t.name, { kind: "action", cls: `chip ${inF ? "on" : ""}${isP ? " prepd" : ""}`, label: tacName(t.name) + (folio.fromBuild.has(t.name) ? " •" : ""),
          title: `${t.ru ? t.ru + " — " : ""}${t.name}. Нажмите, чтобы прочитать описание` })}
        ${inF
          ? `<button class="mini ${isP ? "on" : ""}" data-tac-prep="${rid}|${esc(t.name)}" ${dis} title="${isP ? "Подготовлена — нажмите, чтобы снять" : prep.length >= pmax ? "Подготовить вместо одной из подготовленных" : "Подготовить на сегодня"}">${isP ? "✓" : "+"}</button>
             <button class="mini tac-x" data-tac-folio="${rid}|${esc(t.name)}" ${dis} title="Убрать из фолианта">✕</button>`
          : `<button class="mini" data-tac-folio="${rid}|${esc(t.name)}" ${dis} title="Добавить в фолиант">＋📖</button>`}</span>`;
    }).join("")}</div>`;
  }).join("");
  const folioCard = `<div class="card"><div class="title-row"><div class="wname">📖 Фолиант <span class="muted small">${folio.list.length} тактик</span></div>
      <button class="mini" data-action="tac-folio-open" data-rec="${rid}">${open ? "Скрыть" : "Изменить"}</button></div>
    ${open ? `${byTier}<div class="muted small">Нажмите на тактику — откроется описание. + / ✓ — подготовить или снять, ✕ — убрать из фолианта, ＋📖 — добавить в фолиант. • — найдено в билде. Фолиант: 5 тактик на 1 ур., +2 на 7, 15 и 19 ур. Подготовить: 3 / 4 / 5 / 6.</div>`
      : `<div class="chips">${folio.list.map((n) => `<span class="pill small">${esc(tacName(n))}</span>`).join("") || `<span class="muted small">Пусто — нажмите «Изменить».</span>`}</div>`}</div>`;
  return bannerCard + prepCard + squadCard + folioCard;
}

/** Название тактики «English / Русский» */
function tacName(n) { const ru = tacticInfo(n)?.ru; return ru && ru !== n ? `${n} / ${ru}` : n; }

// ---------- знамя на карте: «Установить знамя» (Plant Banner) ----------
const BANNER_KEY = NS + "/banner";
const plantTemp = (c) => 4 * (1 + Math.floor(c.level / 4)); // 4 + 4 на 4-м, 8-м… уровнях

async function gridInfo() {
  const dpi = await OBR.scene.grid.getDpi();
  const scale = await OBR.scene.grid.getScale();
  return { dpi, ft: scale.parsed?.multiplier || 5 };
}
/** Токен персонажа на сцене (привязанный к листу) */
async function tokenOf(id) {
  const items = await OBR.scene.items.getItems((i) => i.metadata?.[LINK_KEY]?.charId === id);
  return items[0] || null;
}

async function plantBanner(id) {
  const rec = roster[id];
  const c = sheetOf(rec);
  if (!inOBR || !(await OBR.scene.isReady())) return notify("Знамя ставится на карту только в Owlbear, когда открыта сцена", "WARNING");
  if (rec.st.tac?.planted) await removePlanted(id, true);
  const sel = await OBR.player.getSelection();
  const selItem = sel?.length ? (await OBR.scene.items.getItems(sel))[0] : null;
  const tok = (selItem && selItem.metadata?.[LINK_KEY]?.charId === id ? selItem : null) || (await tokenOf(id)) || selItem;
  if (!tok) return notify("Привяжите токен к персонажу или выделите место на карте", "WARNING");
  const { dpi, ft } = await gridInfo();
  // В угол клетки командира
  const corner = await OBR.scene.grid.snapPosition({ x: tok.position.x + dpi / 2, y: tok.position.y + dpi / 2 }, 1, true, false);
  const banner = buildImage({ url: new URL("banner.svg", location.href).href, width: 256, height: 256, mime: "image/svg+xml" },
    { dpi: 256, offset: { x: 64, y: 250 } })
    .position(corner).layer("PROP").name(`Знамя: ${rec.name}`)
    .metadata({ [BANNER_KEY]: { charId: id } }).build();
  await OBR.scene.items.addItems([banner]);
  await drawZone(id, banner);
  updateRec(id, (s) => { s.tac = { ...s.tac, planted: { id: banner.id } }; }, "Знамя установлено");
  await drawCarried(id); // пока знамя установлено, аура у командира не действует
  sendRollFor(rec, `🚩 ${rec.name} устанавливает знамя: взрыв 40 фт. Союзники в нём получают ${plantTemp(c)} временных ОЗ на 1 раунд (обновляются в начале их хода в зоне). Тактики — только голосом.`, "WARNING");
  await bannerTemp(id, true);
}

async function removePlanted(id, silent) {
  const p = roster[id]?.st?.tac?.planted;
  if (inOBR && (await OBR.scene.isReady())) {
    const ours = await OBR.scene.items.getItems((i) => i.metadata?.[BANNER_KEY]?.charId === id && !i.metadata[BANNER_KEY].carried);
    if (ours.length) await OBR.scene.items.deleteItems(ours.map((i) => i.id)).catch(() => {});
  }
  if (p) updateRec(id, (s) => { const t = { ...s.tac }; delete t.planted; s.tac = t; }, "Знамя забрано");
  if (!silent) sendRollFor(roster[id], `🚩 ${roster[id].name} забирает знамя`);
  if (!silent) await drawCarried(id);
}

/**
 * Положить подсветку зоны на карту. Сначала — клетки сетки; если не вышло (ошибка или Owlbear не принял фигуру),
 * рисуем круг радиуса зоны, чтобы на карте было хоть что-то, и сообщаем причину.
 */
async function addZoneItem(center, radiusFt, extraCells, style, common) {
  const finish = (b) => b.layer("DRAWING").locked(true).disableHit(true).attachedTo(common.attach).name(common.name).metadata(common.meta).build();
  let zone = null, why = "";
  try {
    zone = await zoneCells(center, radiusFt, extraCells);
    if (!zone.commands.length) throw new Error("пустая зона");
    const path = finish(buildPath().commands(zone.commands).position(center).fillRule("nonzero")
      .fillColor(style.color).fillOpacity(style.fill).strokeColor(style.color).strokeOpacity(0.95).strokeWidth(style.width).strokeDash(style.dash || []));
    await OBR.scene.items.addItems([path]);
    const [got] = await OBR.scene.items.getItems([path.id]);
    if (got) return zone;
    why = "Owlbear не принял фигуру";
  } catch (e) { why = e.message; }
  const { dpi, ft } = await gridInfo();
  const r = (radiusFt / ft + (extraCells || 0)) * dpi;
  await OBR.scene.items.addItems([finish(buildShape().shapeType("CIRCLE").width(r * 2).height(r * 2).position(center)
    .fillColor(style.color).fillOpacity(style.fill).strokeColor(style.color).strokeOpacity(0.95).strokeWidth(style.width).strokeDash([24, 12]))]);
  notify(`Клетки зоны не построены (${why}) — показан круг`, "WARNING");
  return zone || { cells: [], step: dpi, circle: { center, r } };
}

/** Аура знамени в руках командира: эманация 30 фт от его токена, клетки по сетке, ходит вместе с токеном */
async function drawCarried(id) {
  if (!inOBR || !(await OBR.scene.isReady())) return;
  const rec = roster[id];
  const old = await OBR.scene.items.getItems((i) => i.metadata?.[BANNER_KEY]?.charId === id && i.metadata[BANNER_KEY].carried);
  if (old.length) await OBR.scene.items.deleteItems(old.map((i) => i.id));
  const t = rec?.st?.tac || {};
  if (!t.auraShown || t.banner === false || t.planted) return;
  const tok = await tokenOf(id);
  if (!tok) return notify("Чтобы показать ауру, привяжите токен к персонажу (меню токена)", "WARNING");
  const dpi = await OBR.scene.grid.getDpi();
  const b = await OBR.scene.items.getItemBounds([tok.id]);
  const extra = Math.max(0, (Math.max(b.width, b.height) / dpi - 1) / 2); // Большие и крупнее — от края
  await addZoneItem(tok.position, 30, extra, { color: "#f2c230", fill: 0.25, width: 3, dash: [16, 8] },
    { attach: tok.id, name: `Аура знамени 30 фт: ${rec.name}`, meta: { [BANNER_KEY]: { charId: id, carried: true } } });
  notify("Аура знамени 30 фт показана вокруг токена", "INFO");
}

/** Подсветка клеток взрыва 40 фт вокруг знамени (по клеткам сетки сцены, любой формы) */
async function drawZone(id, banner) {
  const old = await OBR.scene.items.getItems((i) => i.metadata?.[BANNER_KEY]?.charId === id && i.metadata[BANNER_KEY].aura);
  if (old.length) await OBR.scene.items.deleteItems(old.map((i) => i.id));
  return addZoneItem(banner.position, 40, 0, { color: "#f2c230", fill: 0.35, width: 4 },
    { attach: banner.id, name: `Взрыв знамени 40 фт: ${roster[id].name}`, meta: { [BANNER_KEY]: { charId: id, aura: true } } });
}

/** Временные ОЗ союзникам, чьи токены внутри взрыва знамени */
async function bannerTemp(id, onPlant) {
  const rec = roster[id];
  const c = sheetOf(rec);
  if (!inOBR || !(await OBR.scene.isReady())) return;
  const [banner] = await OBR.scene.items.getItems((i) => i.metadata?.[BANNER_KEY]?.charId === id && !i.metadata[BANNER_KEY].aura);
  if (!banner) return notify("Знамя на карте не найдено", "WARNING");
  // Знамя могли передвинуть — перестраиваем подсветку по клеткам на новом месте
  const zone = await drawZone(id, banner);
  const tokens = await OBR.scene.items.getItems((i) => i.metadata?.[LINK_KEY]?.charId && i.metadata[LINK_KEY].charId !== id);
  const inside = tokens.filter((t) => inZone(zone, t.position))
    .map((t) => t.metadata[LINK_KEY].charId).filter((x, i, a) => roster[x] && a.indexOf(x) === i);
  const n = plantTemp(c);
  if (!inside.length) return notify(onPlant ? "Знамя установлено; союзников во взрыве нет" : "Во взрыве знамени нет союзников", "INFO");
  oneWrite(() => { for (const x of inside) updateRec(x, (s) => { s.temp = Math.max(s.temp || 0, n); }, `Знамя ${rec.name}: ${n} врем. ОЗ`); });
  sendRollFor(rec, `🚩 Знамя ${rec.name}: ${n} временных ОЗ — ${inside.map((x) => roster[x].name).join(", ")}`, "SUCCESS");
}

function useTactic(id, name) {
  const rec = roster[id];
  const c = sheetOf(rec);
  const t = tacticInfo(name) || { a: null, freq: "", traits: [] };
  const need = typeof t.a === "number" ? t.a : 0;
  const myTurn = combat && inCombat(rec) && combat.turn === "c:" + rec.id && rec.st.act?.enc === combat.id;
  if (myTurn && rec.st.act.max - rec.st.act.used < need) return notify(`Не хватает действий: нужно ${need}`, "WARNING");
  const squad = (rec.st.tac?.squad || []).filter((x) => roster[x]);
  oneWrite(() => {
    updateRec(id, (s) => {
      if (myTurn && need) s.act = { ...s.act, used: Math.min(s.act.max, s.act.used + need) };
      if (/day/.test(t.freq)) s.tacUsed = { ...s.tacUsed, [name]: 1 };
      if (combat) s.tacRound = { enc: combat.id, round: combat.round, name };
    }, `Тактика: ${name}`);
  });
  const names = [rec.name + " (сам)", ...squad.map((x) => roster[x].name)];
  const brandish = t.traits.includes("brandish");
  sendRollFor(rec, `🚩 ${rec.name}: тактика «${t.ru ? `${t.ru} (${name})` : name}»${need ? ` (${need} д.)` : ""} — сигнал отряду: ${names.join(", ")}.${brandish ? " Взмах знаменем: нужно держать знамя." : ""} Каждый откликается не больше чем на одну тактику за раунд; одному можно дать доп. реакцию (Тренированные реакции). КС класса ${c.classDC}`, "WARNING");
}

// ---------- спутники ----------
const COMP_FIELDS = [["ac", "КБ"], ["hp", "ОЗ"], ["per", "Восприятие"], ["fort", "Стойкость"], ["ref", "Реакция"], ["will", "Воля"], ["speed", "Скорость"]];

function compStats(c, rec, x) {
  const cfg = rec.st.comp?.[x.key]?.cfg || {};
  const base = x.kind === "familiar" ? familiarStats(c) : {};
  const out = { ...base };
  for (const [k, v] of Object.entries(cfg)) if (v !== "" && v !== null && v !== undefined) out[k] = v;
  return out;
}

function renderCompanions(c, rec) {
  const list = companionsOf(c, rec.st);
  const can = canEditConds(rec);
  const rid = esc(rec.id);
  const dis = can ? "" : "disabled";
  const cards = list.map((x, i) => {
    const st = compStats(c, rec, x);
    const state = rec.st.comp?.[x.key] || {};
    const hpMax = Number(st.hp) || 0;
    const cur = Math.max(0, hpMax - (state.dmg || 0));
    const pct = hpMax ? (cur / hpMax) * 100 : 0;
    const ck = esc(x.key);
    const nm = esc(x.name);
    const has = (k) => st[k] !== undefined && st[k] !== "";
    const rollBtn = (label, v) => has(v) ? `<button class="stat" data-roll="${nm}: ${esc(label)}" data-mod="${Number(st[v])}"><div class="v">${fmtMod(Number(st[v]))}</div><div class="l">${esc(label)}</div></button>` : "";
    const atks = parseAttacks(st.attacks).map((a) => {
      if (a.atk === null) return `<div class="muted small">${esc(a.name)}</div>`;
      const map = a.agile ? [0, -4, -8] : [0, -5, -10];
      return `<div class="wrow"><b class="small">${esc(a.name)}</b>
        ${map.map((p, k) => `<button data-roll="${nm}: ${esc(a.name)}${k ? ` (${k + 1}-я)` : ""}" data-mod="${a.atk + p}">${fmtMod(a.atk + p)}</button>`).join("")}
        ${a.dmg ? `<button class="dmg" data-kroll="${esc(a.dmg)}" data-kname="${nm}: ${esc(a.name)}">${esc(a.dmg)}</button>
          <button class="dmg crit" data-kroll="${esc(a.dmg)}" data-kname="${nm}: ${esc(a.name)}" data-crit="1">×2</button>` : ""}
        ${a.rest ? `<span class="muted small">${esc(a.rest)}</span>` : ""}</div>`;
    }).join("");
    const skills = parseSkills(st.skills).map((k) => `<button class="mini" data-roll="${nm}: ${esc(k.name)}" data-mod="${k.mod}">${esc(k.name)} ${fmtMod(k.mod)}</button>`).join(" ");
    const empty = x.kind !== "familiar" && !hpMax && !has("ac");
    const editing = ui.compEdit === x.key || (empty && can);
    const cfg = state.cfg || {};
    const edit = editing && can ? `<div class="comp-edit">
        ${COMP_FIELDS.map(([k, l]) => `<label>${l}<input type="number" id="cf-${i}-${k}" value="${esc(cfg[k] ?? "")}" placeholder="${esc(x.kind === "familiar" ? st[k] ?? "" : "")}"></label>`).join("")}
        <label class="wide">Атаки<input id="cf-${i}-attacks" value="${esc(cfg.attacks ?? "")}" placeholder="Челюсти +9 1d8+4 колющий, agile; Коготь +9 1d6+4"></label>
        <label class="wide">Навыки<input id="cf-${i}-skills" value="${esc(cfg.skills ?? "")}" placeholder="Атлетика +7; Скрытность +9"></label>
        <button data-action="comp-save" data-comp="${ck}" data-i="${i}" data-rec="${rid}">Сохранить</button>
        ${empty ? `<div class="muted small">Pathbuilder не передаёт характеристики спутника — перепишите их один раз из Pathbuilder (вкладка Pets / Companions).</div>` : ""}
      </div>` : "";
    return `<div class="card comp">
      <div class="title-row"><div><b>${x.kind === "familiar" ? "🐈‍⬛" : x.kind === "animal" ? "🐺" : "✦"} ${nm}</b>
        <span class="muted small">${esc(COMP_KIND_RU[x.kind])}${x.detail ? ` · ${esc(x.detail)}` : ""}${x.kind === "familiar" ? " · считается от хозяина" : ""}</span></div>
        <div>${can ? `<button class="mini" data-action="comp-edit" data-comp="${ck}" title="Характеристики">✎</button>` : ""}
          ${can && x.from === "manual" ? `<button class="mini" data-action="comp-del" data-comp="${ck}" data-rec="${rid}" title="Убрать">×</button>` : ""}</div></div>
      ${edit}
      ${hpMax ? `<div class="hp"><div class="hpbar small"><div class="fill" style="width:${pct}%"></div><span>ОЗ ${cur} / ${hpMax}</span></div>
        <input type="number" class="hpinput" id="cd-${i}" placeholder="±">
        <button data-action="comp-dmg" data-comp="${ck}" data-i="${i}" data-rec="${rid}" ${dis} title="Урон">−</button>
        <button data-action="comp-heal" data-comp="${ck}" data-i="${i}" data-rec="${rid}" ${dis} title="Лечение">+</button></div>` : ""}
      <div class="row3">${has("ac") ? `<div class="big"><div class="v">${Number(st.ac)}</div><div class="l">КБ</div></div>` : ""}
        ${rollBtn("Восприятие", "per")}${has("speed") ? `<div class="big"><div class="v">${Number(st.speed)}</div><div class="l">Скорость, фт</div></div>` : ""}</div>
      <div class="row3">${rollBtn("Стойкость", "fort")}${rollBtn("Реакция", "ref")}${rollBtn("Воля", "will")}</div>
      ${skills ? `<div class="wrow">${skills}</div>` : ""}
      ${atks}
      ${x.abilities.length ? `<div class="traits">${x.abilities.map((a) => refBtn(a, { kind: "feat", cls: "trait" })).join("")}</div>` : ""}
    </div>`;
  }).join("");
  const add = can ? `<div class="card"><div class="custom"><input id="compName" placeholder="Имя спутника"/>
      <select id="compKind"><option value="animal">Спутник-животное</option><option value="familiar">Фамильяр</option><option value="other">Другой</option></select>
      <button data-action="comp-add" data-rec="${rid}">Добавить</button></div></div>` : "";
  return (cards || `<p class="muted">В экспорте Pathbuilder спутников нет — добавьте вручную.</p>`) + add;
}

function compHp(id, key, i, sign) {
  const n = Math.abs(parseInt(document.getElementById("cd-" + i)?.value, 10));
  const rec = roster[id];
  const c = sheetOf(rec);
  const x = companionsOf(c, rec.st).find((y) => y.key === key);
  if (!n || !x) return;
  const max = Number(compStats(c, rec, x).hp) || 0;
  let before, after;
  updateRec(id, (s) => {
    s.comp = { ...s.comp };
    const cur = { ...(s.comp[key] || {}) };
    before = max - (cur.dmg || 0);
    cur.dmg = Math.max(0, Math.min(max, (cur.dmg || 0) + sign * n));
    after = max - cur.dmg;
    s.comp[key] = cur;
  }, () => `${x.name}: ${sign > 0 ? "урон" : "лечение"} ${n}, ОЗ ${before} → ${after}`);
  sendRollFor(rec, `${x.name} (${rec.name}): ${sign > 0 ? "урон" : "лечение"} ${n} · ОЗ ${before} → ${after}/${max}${after === 0 ? " — без сознания" : ""}`);
}

// ---------- медицина: Лечение ран, Боевая медицина ----------
// [КС, бонус к лечению, нужный ранг владения Медициной]
const MED_DC = [[15, 0, 2], [20, 10, 4], [30, 30, 6], [40, 50, 8]];
const hasFeat = (c, re) => [...(c.specials || []), ...(c.feats || []).map((f) => f.name)].some((n) => re.test(String(n).trim()));
const DEGREE_RU = ["критический провал", "провал", "успех", "критический успех"];
function degreeOf(d20, total, dc) {
  let g = total >= dc + 10 ? 3 : total >= dc ? 2 : total <= dc - 10 ? 0 : 1;
  if (d20 === 20) g = Math.min(3, g + 1);
  if (d20 === 1) g = Math.max(0, g - 1);
  return g;
}

function renderMedicine(c, rec) {
  const med = c.skills.find((x) => x.key === "medicine");
  if (!med || med.rank < 2) return "";
  const rid = esc(rec.id);
  const can = canEditConds(rec);
  const dis = can ? "" : "disabled";
  const dc = ui.medDc?.[rec.id] || 15;
  const target = roster[ui.medTarget?.[rec.id]] ? ui.medTarget[rec.id] : rec.id;
  const bm = hasFeat(c, /^battle medicine$/i);
  const dcChips = MED_DC.filter(([, , r]) => med.rank >= r).map(([d, b]) =>
    `<button class="chip ${dc === d ? "on" : ""}" data-med-dc="${rid}|${d}" ${dis} title="${b ? `+${b} к лечению` : "обучен"}">КС ${d}</button>`).join("");
  const targets = Object.values(roster).filter((r) => r.sum).map((r) =>
    `<option value="${esc(r.id)}" ${r.id === target ? "selected" : ""}>${esc(r.name)}${r.id === rec.id ? " (сам)" : ""} — ${esc(hpLabel(r))}</option>`).join("");
  const imm = (roster[target]?.st?.bmImm || []).includes(rec.id);
  return `<div class="card med"><div class="wname">⚕ Медицина <span class="muted small">${fmtMod(med.value)}</span></div>
    <div class="chips">${dcChips}</div>
    <div class="custom"><select data-med-target="${rid}" ${dis}>${targets}</select></div>
    <div class="wrow">
      <button data-action="med-tw" data-rec="${rid}" ${dis} title="10 минут, нужны инструменты целителя. Успех 2d8, крит. успех 4d8 (+ бонус КС), крит. провал — 1d8 урона. После — иммунитет на 1 час.">🩹 Лечение ран</button>
      ${bm ? `<button data-action="med-bm" data-rec="${rid}" ${dis || (imm ? "disabled" : "")} title="◆◆ Боевая медицина: то же лечение, но цель получает иммунитет к вашей Боевой медицине на день">◆◆ Боевая медицина${imm ? " (иммунитет)" : ""}</button>` : ""}
    </div></div>`;
}

function medicine(id, kind) {
  const rec = roster[id];
  const c = sheetOf(rec);
  const med = c?.skills.find((x) => x.key === "medicine");
  if (!med) return;
  const dc = ui.medDc?.[id] || 15;
  const bonus = MED_DC.find(([d]) => d === dc)?.[1] || 0;
  const tid = roster[ui.medTarget?.[id]] ? ui.medTarget[id] : id;
  const target = roster[tid];
  const name = kind === "bm" ? "Боевая медицина" : "Лечение ран";
  if (kind === "bm" && (target.st.bmImm || []).includes(id)) return notify(`${target.name} уже получал вашу Боевую медицину сегодня`, "WARNING");
  const d20 = rollDie(20);
  const total = d20 + med.value;
  const g = degreeOf(d20, total, dc);
  const f = g === 3 ? `4d8${bonus ? "+" + bonus : ""}` : g === 2 ? `2d8${bonus ? "+" + bonus : ""}` : g === 0 ? "1d8" : null;
  const r = f && rollFormula(f);
  const luck = diceLuck(r);
  const max = effSummary(target).hpMax;
  const before = target.st.hp;
  let after = before;
  oneWrite(() => {
  addStats(id, (s) => { s.n++; s.sum += d20; if (d20 === 20) s.n20++; if (d20 === 1) s.n1++; s.ds += luck.sum; s.de += luck.exp; });
  updateRec(tid, (s) => {
    if (r && g >= 2) { s.hp = Math.min(max, s.hp + r.total); afterHeal(s); }
    if (r && g === 0) applyDamage(s, target, r.total);
    if (kind === "bm") s.bmImm = [...new Set([...(s.bmImm || []), id])];
    after = s.hp;
  }, `${name} от ${rec.name}: ${DEGREE_RU[g]}${r ? `, ${g === 0 ? "урон" : "лечение"} ${r.total}` : ""} (ОЗ ${before} → ${after})`,
  r ? { kind: g === 0 ? "dmg" : "heal", n: r.total } : undefined);
  });
  logEvent("roll", `${rec.name}: ${name} (Медицина) — 🎲${d20} ${fmtMod(med.value)} = ${total} против КС ${dc}: ${DEGREE_RU[g]}`,
    { label: name, d20, mod: med.value, total, diceSum: luck.sum, diceExp: luck.exp }, rec);
  const res = g >= 2 ? `лечение 🎲 ${f} = ${r.total} (${r.text})` : g === 0 ? `урон 🎲 1d8 = ${r.total}` : "без эффекта";
  sendRollFor(rec, `⚕ ${rec.name}: ${name} → ${target.name} — Медицина 🎲${d20} ${fmtMod(med.value)} = ${total} против КС ${dc}: ${DEGREE_RU[g]}; ${res} · ${target.name}: ${hpWord(after, max)}${kind === "tw" ? " · иммунитет к Лечению ран на 1 час" : " · иммунитет к вашей Боевой медицине на день"}`,
    g === 3 ? "SUCCESS" : g === 0 ? "ERROR" : "DEFAULT");
}

// ---------- щит ----------
loadShields(() => { try { render(); } catch { /* интерфейс ещё не готов */ } });
loadBulk(() => { try { render(); } catch { /* интерфейс ещё не готов */ } });
loadTactics(() => { try { render(); } catch { /* интерфейс ещё не готов */ } });
loadHeal(() => { try { render(); } catch { /* интерфейс ещё не готов */ } });

/** Поднятый щит: обстоятельственный бонус к КБ */
function shieldAdjust(c, rec) {
  const st = rec?.st?.shield;
  if (!c || !st?.raised) return c;
  const sh = shieldStats(c, st);
  const b = shieldAcBonus(sh, st);
  if (!b) return c;
  return { ...c, ac: c.ac + b, notes: { ...c.notes, КБ: [c.notes?.КБ, `+${b} поднятый щит`].filter(Boolean).join(", ") } };
}

const shieldVisible = (c, rec) => !!(rec.st.shield || c.shield || detectShields(c).length || hasShieldBlock(c));

function renderShield(c, rec) {
  if (!shieldVisible(c, rec)) return "";
  const st = rec.st.shield || {};
  const sh = shieldStats(charOf(rec), st);
  const can = canEditConds(rec);
  const rid = esc(rec.id);
  const dis = can ? "" : "disabled";
  const found = detectShields(charOf(rec));
  const pickChips = (found.length > 1 || !sh || st.pick)
    ? `<div class="chips">${[...new Set([...found, ...COMMON_SHIELDS])].map((n) =>
        `<button class="chip ${sh?.name === n ? "on" : ""}" data-sh-pick="${esc(n)}" data-rec="${rid}" ${dis}>${esc(SHIELD_RU[n] || n)}</button>`).join("")}</div>`
    : "";
  if (!sh) {
    return `<div class="card shield"><div class="wname">🛡 Щит</div>
      <div class="muted small">${c.shield ? `В билде есть щит (+${c.shield} к КБ), но не удалось понять какой.` : "Щит в билде не найден."} Выберите:</div>${pickChips}</div>`;
  }
  const pct = sh.hp ? Math.max(0, Math.min(100, (sh.cur / sh.hp) * 100)) : 0;
  const state = sh.destroyed ? `<b class="bad">уничтожен</b>` : sh.broken ? `<b class="bad">сломан</b>` : "";
  const bonus = shieldAcBonus(sh, st);
  const edit = ui.shEdit === rec.id
    ? `<div class="custom shcfg">
        <label>КБ <input id="sh-ac" type="number" value="${sh.ac}"></label><label>Тв <input id="sh-h" type="number" value="${sh.h}"></label>
        <label>ОЗ <input id="sh-hp" type="number" value="${sh.hp}"></label><label>ПП <input id="sh-bt" type="number" value="${sh.bt}"></label>
        <button data-action="sh-cfg" data-rec="${rid}">OK</button>
        <button class="mini" data-action="sh-cfg-reset" data-rec="${rid}" title="Вернуть характеристики по справочнику">↺</button></div>`
    : "";
  return `<div class="card shield ${st.raised && !sh.broken ? "on" : ""}">
    <div class="title-row"><div>${refBtn(sh.name, { kind: "item", label: "🛡 " + sh.name })}
      <span class="muted small">+${sh.ac} КБ · твёрдость ${sh.h}${sh.speed ? ` · скорость ${sh.speed} фт` : ""}${sh.rune ? ` · ${esc(sh.rune)}` : ""}${sh.edited ? " · ✎ вручную" : ""}</span> ${state}</div>
      ${can ? `<button class="mini" data-action="sh-edit" data-rec="${rid}" title="Изменить характеристики щита">✎</button>` : ""}</div>
    ${edit}
    ${ui.shEdit === rec.id ? `<div class="chips"><span class="muted small">Руна укрепления:</span>
      ${[["none", "нет"], ...Object.entries(RU_GRADE)].map(([k, l]) =>
        `<button class="chip ${(sh.runeGrade || "none") === k ? "on" : ""}" data-sh-rune="${k}" data-rec="${rid}">${esc(l)}</button>`).join("")}
      ${sh.runeManual ? `<button class="mini" data-sh-rune="" data-rec="${rid}" title="Определять по билду">↺</button>` : ""}</div>` : ""}
    <div class="hpbar small"><div class="fill" style="width:${pct}%"></div><span>ОЗ щита ${sh.cur} / ${sh.hp} · ПП ${sh.bt}</span></div>
    <div class="wrow">
      <button class="${st.raised ? "on" : ""}" data-action="sh-raise" data-rec="${rid}" ${dis || (sh.broken && !st.raised ? "disabled" : "")}
        title="◆ Поднять щит: +${sh.ac} обстоятельств. к КБ до начала вашего следующего хода">${st.raised ? `Щит поднят (+${bonus})` : "◆ Поднять щит"}</button>
      ${sh.speed ? `<button class="chip ${st.inHand !== false ? "on" : ""}" data-action="sh-hand" data-rec="${rid}" ${dis}
        title="Пока щит в руках, скорость ${sh.speed} фт. Убрали за спину / бросили — отожмите">${st.inHand !== false ? "в руках" : "убран"}</button>` : ""}
      ${sh.cover && st.raised ? `<button class="chip ${st.cover ? "on" : ""}" data-action="sh-cover" data-rec="${rid}" ${dis} title="Укрыться за поднятым башенным щитом: КБ +4">Укрыться (+4)</button>` : ""}
      ${hasShieldBlock(c) ? `<button data-action="sh-block" data-rec="${rid}" ${dis || (!st.raised || sh.broken ? "disabled" : "")}
        title="⟲ Блок щитом: впишите урон в поле «±» вверху. Щит поглощает до ${sh.h}, остаток получаете вы и щит.">⟲ Блок щитом</button>` : ""}
    </div>
    <div class="wrow">
      <input type="number" class="hpinput" id="shDelta-${rid}" placeholder="±" title="Урон щиту или починка">
      <button class="mini" data-action="sh-dmg" data-rec="${rid}" ${dis} title="Урон щиту (твёрдость не вычитается)">− щиту</button>
      <button class="mini" data-action="sh-fix" data-rec="${rid}" ${dis} title="Починить щит на это число ОЗ">+ починка</button>
      ${st.dmg ? `<button class="mini" data-action="sh-full" data-rec="${rid}" ${dis} title="Полностью восстановить">⟳ целый</button>` : ""}
    </div>
    ${sh.broken ? `<div class="muted small">Сломанный щит нельзя поднять и им нельзя блокировать, пока его не починят (ОЗ выше ПП).</div>` : ""}
    ${pickChips}
  </div>`;
}

function shieldBlock(id) {
  const rec = roster[id];
  const c = charOf(rec);
  const sh = shieldStats(c, rec?.st?.shield);
  const n = Math.abs(parseInt(document.getElementById("hpDelta")?.value, 10));
  if (!sh) return;
  if (!n) return notify("Впишите урон атаки в поле «±» вверху, затем «Блок щитом»", "WARNING");
  const { blocked, toChar, toShield } = blockSplit(sh, n);
  let after;
  updateRec(id, (s) => {
    s.shield = { ...s.shield, dmg: Math.min(sh.hp, (s.shield.dmg || 0) + toShield) };
    if (toChar) applyDamage(s, rec, toChar);
    if (s.act && inCombat(rec)) s.act.r = true;
    after = shieldStats(c, s.shield);
    if (after.broken) s.shield.raised = false;
  }, () => `Блок щитом: урон ${n}, щит поглотил ${blocked}, персонажу ${toChar}, щиту ${toShield}`, { kind: "dmg", n: toChar });
  const hp = document.getElementById("hpDelta"); if (hp) hp.value = "";
  sendRollFor(rec, `🛡 ${rec.name}: Блок щитом — урон ${n}, твёрдость ${sh.h} поглотила ${blocked}; персонажу ${toChar}, щиту ${toShield} (ОЗ щита ${after.cur}/${after.hp})${after.destroyed ? " — ЩИТ УНИЧТОЖЕН" : after.broken ? " — щит сломан" : ""}`,
    after.broken ? "WARNING" : "DEFAULT");
}

function shieldHp(id, kind) {
  const rec = roster[id];
  const c = charOf(rec);
  const sh = shieldStats(c, rec?.st?.shield);
  if (!sh) return;
  let n = kind === "full" ? sh.hp : Math.abs(parseInt(document.getElementById("shDelta-" + id)?.value, 10));
  if (!n) return;
  let after;
  updateRec(id, (s) => {
    const dmg = s.shield?.dmg || 0;
    s.shield = { ...s.shield, dmg: kind === "dmg" ? Math.min(sh.hp, dmg + n) : Math.max(0, dmg - n) };
    after = shieldStats(c, s.shield);
    if (after.broken) s.shield.raised = false;
  }, () => `${kind === "dmg" ? `Урон щиту ${n}` : "Починка щита"}: ОЗ щита ${sh.cur} → ${after.cur}${after.destroyed ? " (уничтожен)" : after.broken ? " (сломан)" : ""}`);
}

// ---------- варвар: ярость ----------
const instinctOf = (c, rec) => rec?.st?.instinct || detectInstinct(c);
const RAGE_ROUNDS = 10; // 1 минута

/** Пока персонаж в ярости: доп. урон ближних Ударов, скорость */
function rageAdjust(c, rec) {
  const r = rec?.st?.rage;
  if (!c || !r || !canRage(c)) return c;
  const inst = instinctOf(c, rec);
  const { n, type } = rageDamage(c, inst, r.opt);
  const notes = { ...c.notes };
  const weapons = c.weapons.map((w) => {
    const tr = weaponTraits(rec, w);
    if (isRangedWeapon(w, tr)) return w;
    const agile = !!traitMap(parseTraits(tr)).agile;
    const x = agile ? Math.floor(n / 2) : n;
    if (!x) return w;
    return { ...w, extra: [...w.extra, `${x} ярость${type ? ` (${type})` : ""}`] };
  });
  let speed = c.speed;
  if (hasFootfalls(c)) speed += 5;
  if (r.opt && INSTINCTS[inst]?.speed) speed += INSTINCTS[inst].speed;
  return { ...c, weapons, speed, notes, raging: true };
}

function startRage(id) {
  const rec = roster[id];
  const c = charOf(rec);
  if (!rec || !c) return;
  if (rec.st.rage) return notify("Уже в ярости", "WARNING");
  if (expand(rec.st.conds || {}).fatigued) return notify("Нельзя впасть в ярость: персонаж утомлён", "ERROR");
  const inst = instinctOf(c, rec);
  const cd = rec.st.rageCd;
  const lock = cd && combat && cd.enc === combat.id && (combat.round || 0) - cd.round < RAGE_ROUNDS;
  const n = lock ? 0 : rageTemp(c);
  const opt = !!INSTINCTS[inst]?.opt && !!ui.rageOpt?.[id];
  let gained = 0;
  updateRec(id, (s) => {
    if (n > (s.temp || 0)) { gained = n; s.temp = n; }
    s.rage = { enc: combat?.id || null, round: combat?.round || 0, opt, temp: gained };
  }, () => `Ярость${gained ? `: +${gained} временных ОЗ` : lock ? " (врем. ОЗ ещё недоступны — прошло меньше минуты)" : ""}`);
  const { n: dmg, type } = rageDamage(c, inst, opt);
  const optName = opt ? ` — ${INSTINCTS[inst].opt}` : "";
  sendRollFor(rec, `🔥 ${rec.name} впадает в ярость${optName}! ${gained ? `+${gained} врем. ОЗ, ` : lock ? "без врем. ОЗ (не прошла минута), " : ""}+${dmg} урона ближним Ударам${type ? ` (${type})` : ""}, нельзя действия «концентрация» (кроме ярости и Поиска)`, "WARNING");
}

function endRage(id, why) {
  const rec = roster[id];
  if (!rec?.st?.rage) return;
  updateRec(id, (s) => {
    if (s.rage.temp && s.temp) s.temp = 0;
    s.rageCd = { enc: s.rage.enc, round: combat?.round || 0 };
    delete s.rage;
  }, `Ярость закончилась${why ? ` (${why})` : ""}`);
  sendRollFor(rec, `${rec.name}: ярость закончилась${why ? ` — ${why}` : ""}. Временные ОЗ ярости потеряны, новые можно получить через 1 минуту`);
}

// Свёрнута ли карточка ярости (запоминается в этом браузере; по умолчанию свёрнута)
const rageMin = () => localStorage.getItem("pf2-rage-min") !== "0";

function renderRage(c, rec) {
  if (!canRage(c)) return "";
  const can = canEditConds(rec);
  const rid = esc(rec.id);
  const dis = can ? "" : "disabled";
  const r = rec.st.rage;
  const inst = instinctOf(c, rec);
  const I = INSTINCTS[inst];
  const detected = detectInstinct(c);
  const optOn = r ? r.opt : !!ui.rageOpt?.[rec.id];
  const { n, type } = rageDamage(c, inst, optOn);
  const instChips = !detected
    ? `<div class="chips"><span class="muted small">Инстинкт:</span>${Object.entries(INSTINCTS).map(([k, v]) =>
        `<button class="chip ${inst === k ? "on" : ""}" data-rage-inst="${k}" data-rec="${rid}" ${dis}>${esc(v.ru)}</button>`).join("")}</div>`
    : "";
  const optChip = I?.opt
    ? `<button class="chip ${optOn ? "on" : ""}" data-action="rage-opt" data-rec="${rid}" ${dis || (r ? "disabled" : "")}
        title="Выбирается в момент Ярости">${esc(I.opt)}</button>` : "";
  const left = r && combat && r.enc === combat.id && combat.round ? Math.max(0, RAGE_ROUNDS - (combat.round - r.round)) : null;
  const feats = rageFeatures(c, inst);
  const self = r?.opt ? rageSelfDamage(c, inst) : 0;
  const cd = rec.st.rageCd;
  const lock = !r && cd && combat && cd.enc === combat.id && (combat.round || 0) - cd.round < RAGE_ROUNDS;
  const min = rageMin();
  const toggle = `<button class="mini rage-fold" data-action="rage-fold" title="${min ? "Развернуть" : "Свернуть"}">${min ? "▾" : "▴"}</button>`;
  return `<div class="card rage ${r ? "on" : ""} ${min ? "min" : ""}">
    <div class="title-row"><div>
      ${r
        ? `<b>🔥 В ярости</b>${left !== null ? ` <span class="muted small">· осталось раундов: ${left}</span>` : ""}`
        : `${refBtn("Rage", { kind: "action", label: "Ярость" })} <span class="muted small">◆ · врем. ОЗ ${lock ? "через минуту" : rageTemp(c)}</span>`}
      ${detected && !min ? ` <span class="muted small">· инстинкт: ${esc(I?.ru || detected)}</span>` : ""}
    </div>
    <div class="rage-btns">${r
      ? `<button class="mini" data-action="rage-end" data-rec="${rid}" ${dis} title="Ярость заканчивается сама: через 1 минуту, при потере сознания или в конце боя. Добровольно прекратить её нельзя.">Закончилась</button>`
      : `<button class="danger" data-action="rage-start" data-rec="${rid}" ${dis} title="Требование: не утомлены и не в ярости">🔥 Ярость</button>`}${toggle}</div>
    </div>
    ${min ? "" : `${instChips}${optChip ? `<div class="chips">${optChip}</div>` : ""}
    <div class="muted small">+${n} урона ближним Ударам${type ? ` (${type})` : ""} (½ с быстрым оружием)${self ? ` · в конце хода ${self} урона себе` : ""}
      · нельзя действия с признаком «концентрация», кроме ярости и Поиска${feats.length ? ` · ${esc(feats.join(" · "))}` : ""}</div>`}
  </div>`;
}

/** Узел навыка: пока аура активна, +1/+2/+3 статуса к навыку */
function kinAdjust(c, rec) {
  if (!c || !rec?.st?.aura || !isKineticist(c)) return c;
  const j = rec.st.junc || {};
  const bonus = skillJunctionBonus(c.level);
  const add = new Set(Object.entries(j).filter(([, kinds]) => kinds.includes("skill")).map(([el]) => JUNCTIONS[el]?.skill?.[0]).filter(Boolean));
  if (!add.size) return c;
  const notes = { ...c.notes };
  const skills = c.skills.map((s) => {
    if (!add.has(s.key)) return s;
    notes[s.label] = [notes[s.label], `+${bonus} узел навыка`].filter(Boolean).join(", ");
    return { ...s, value: s.value + bonus };
  });
  return { ...c, skills, notes };
}

/** Всё, что нужно для стихийного выстрела с учётом узлов и наполнений */
function blastCalc(rec, c, k) {
  const b = { el: k.els[0], type: null, melee: false, two: false, inf: null, ...ui.blast?.[rec.id] };
  if (!k.els.includes(b.el)) b.el = k.els[0];
  const E = ELEMENTS[b.el];
  if (!E) return null;
  if (!k.infusions.includes({ weapon: "Weapon Infusion", two: "Two-Element Infusion", chain: "Chain Infusion" }[b.inf])) b.inf = null;
  const typesOf = (el) => [...ELEMENTS[el].types, ...(k.versatile ? [VERSATILE_BLASTS[el]] : [])];
  let types = typesOf(b.el);
  let die = E.die;
  let range = E.range;
  const el2 = b.inf === "two" ? (k.els.includes(b.el2) && b.el2 !== b.el ? b.el2 : k.els.find((e) => e !== b.el)) : null;
  if (el2) { die = Math.max(die, ELEMENTS[el2].die); range = Math.max(range, ELEMENTS[el2].range); }
  if (b.inf === "weapon") types = [...new Set([...types, "bludgeoning", "piercing", "slashing"])];
  if (!types.includes(b.type)) b.type = types[0];
  const types2 = el2 ? typesOf(el2) : [];
  const type2 = el2 ? (types2.includes(b.type2) ? b.type2 : types2[0]) : null;
  const dice = blastDice(c.level);
  const notes = [];
  let bonus = 0;
  // Узел импульса огня: 2 действия → кость огня на шаг больше
  let dieStr = `d${die}`;
  if (b.two && (b.el === "fire" || el2 === "fire") && hasJunction(k.junc, "fire", "impulse") && (b.type === "fire" || type2 === "fire")) {
    dieStr = dieUp("1" + dieStr).slice(1);
    notes.push(`узел огня: ${dieStr}`);
  }
  const str = c.abil.str;
  const strPen = penalties(rec.st.conds, { kind: "damage", ability: "str" }).total;
  // Наполнение оружием
  let map = [0, -5, -10];
  let atkMod = 0;
  const wt = b.wt || "agile", wr = b.wr || "volley";
  if (b.inf === "weapon") {
    if (b.melee) {
      if (wt === "agile") map = [0, -4, -8];
      if ((wt === "backswing" || wt === "sweep") && b.sit) { atkMod += 1; notes.push(`+1 ${wt === "sweep" ? "размашистое" : "замах"}`); }
      if (wt === "reach") notes.push("досягаемость");
    } else {
      range = wr === "volley" ? 100 : wr === "propulsive" ? 50 : 20;
      if (wr === "volley" && b.sit) { atkMod -= 2; notes.push("−2 залповое"); }
    }
  }
  if (b.melee) { bonus += str + strPen; notes.push(`Сила ${fmtMod(str)}`); }
  else if (b.inf === "weapon" && wr === "thrown") { bonus += str + strPen; notes.push(`метательное: Сила ${fmtMod(str)}`); }
  else if (b.inf === "weapon" && wr === "propulsive") {
    const p = str < 0 ? str : Math.floor(str / 2);
    if (p) { bonus += p; notes.push(`толкающее ${fmtMod(p)}`); }
  }
  if (b.two) { bonus += c.abil.con; notes.push(`2 действия: Телосложение ${fmtMod(c.abil.con)}`); }
  const lastKey = rec.id + ":blast";
  const last = ui.lastAtk?.[lastKey] || 0;
  if (b.inf === "weapon" && b.melee && wt === "forceful" && last) { const f = dice * Math.min(last, 2); bonus += f; notes.push(`мощное +${f}`); }
  const formula = `${dice}${dieStr}${bonus ? (bonus > 0 ? "+" : "") + bonus : ""}`;
  const elName = el2 ? `${E.ru}+${ELEMENTS[el2].ru}` : E.ru;
  const label = `Стихийный выстрел (${elName}${b.melee ? ", ближний" : ""})`;
  const typeText = el2 && type2 !== b.type ? `${dmgRu(b.type)} / ${dmgRu(type2)}` : dmgRu(b.type);
  if (el2 && type2 !== b.type) notes.push(`половина — ${dmgRu(b.type)}, половина — ${dmgRu(type2)}`);
  if (b.inf === "chain") notes.push("цепь: при попадании — новый дальний выстрел от цели по другому существу (до 5), урон тот же");
  // Узел критического выстрела
  const critNotes = [];
  for (const el of [b.el, el2].filter(Boolean)) {
    if (!hasJunction(k.junc, el, "critical")) continue;
    critNotes.push(`узел (${ELEMENTS[el].ru}): ` + JUNCTIONS[el].critical
      .replace("{att}", k.att ? ` +${k.att}` : "")
      .replace("{splash}", String(2 * dice)));
  }
  // Узел импульса для выстрела в 2 действия (кроме огня — он уже в кости)
  const juncNotes = b.two
    ? [b.el, el2].filter((el) => el && el !== "fire" && hasJunction(k.junc, el, "impulse")).map((el) => `узел (${ELEMENTS[el].ru}): ${JUNCTIONS[el].impulse}`)
    : [];
  return { b, E, el2, types, types2, type2, range, map, atkMod, formula, label, typeText, notes, critNotes, juncNotes, lastKey, last, wt, wr, dice };
}

function renderKin(c, rec) {
  const k = kinInfo(rec, c);
  const rid = esc(rec.id);
  const can = canEditConds(rec);
  const aura = !!rec.st.aura;
  const elChips = Object.entries(ELEMENTS).map(([key, e]) =>
    `<button class="chip ${k.els.includes(key) ? "on" : ""}" data-kin-el="${key}" data-rec="${rid}" ${can ? "" : "disabled"}>${e.ru}</button>`).join("");
  // узлы врат
  const juncRows = k.els.map((el) => `<div class="junc-row"><span class="junc-el">${ELEMENTS[el].ru}</span>${JUNCTION_KINDS.map(([kind, l]) =>
    `<button class="chip ${hasJunction(k.junc, el, kind) ? "on" : ""}" data-junc="${el}|${kind}" data-rec="${rid}" ${can ? "" : "disabled"}
      title="${esc(kind === "resist" ? "Сопротивление " + JUNCTIONS[el].resist.join(", ") + " = уровню, пока аура активна" : kind === "skill" ? `Обучен ${skillLabel(JUNCTIONS[el].skill[0])}, черта ${JUNCTIONS[el].skill[1]}; +${skillJunctionBonus(c.level)} статуса, пока аура активна` : JUNCTIONS[el][kind])}">${l}</button>`).join("")}</div>`).join("");
  const active = [];
  for (const [el, kinds] of Object.entries(k.junc)) {
    if (!ELEMENTS[el]) continue;
    if (kinds.includes("aura")) active.push(`${ELEMENTS[el].ru}, аура: ${JUNCTIONS[el].aura}`);
    if (kinds.includes("resist")) active.push(`${ELEMENTS[el].ru}: сопротивление ${JUNCTIONS[el].resist.join(", ")} ${c.level}${c.level >= 17 ? " (иммунитет к эффектам с этими признаками)" : ""}`);
    if (kinds.includes("skill")) active.push(`${ELEMENTS[el].ru}: +${skillJunctionBonus(c.level)} статуса к ${skillLabel(JUNCTIONS[el].skill[0])} (учтено в навыках)`);
  }
  const head = `<div class="card">
    <div class="title-row"><b>Кинетическая аура</b>
      <button class="mini ${aura ? "on" : ""}" data-action="kin-aura" data-rec="${rid}" ${can ? "" : "disabled"}
        title="«Направить стихии» включает ауру; перегрузка, потеря сознания или «Отпустить» — выключают">${aura ? "● активна" : "○ неактивна — Направить стихии"}</button></div>
    <div class="pills"><span class="pill" title="Телосложение + владение КС класса${k.att ? ` + ${k.att} аттенюатор врат` : ""}">Атака импульсом ${fmtMod(k.atk)}</span>
      <span class="pill">КС импульсов ${k.dc}</span>${k.att ? `<span class="pill">аттенюатор +${k.att}</span>` : ""}</div>
    ${aura && active.length ? `<ul class="junc-active">${active.map((a) => `<li>${esc(a)}</li>`).join("")}</ul>` : ""}
    <div class="chips">${elChips}${rec.st.kinEl?.length && can ? `<button class="mini" data-action="kin-el-reset" data-rec="${rid}" title="Определить по билду">↺</button>` : ""}</div>
    <div class="muted small">${rec.st.kinEl?.length ? "Стихии заданы вручную." : k.auto.length ? "Стихии определены по билду — нажмите, чтобы поправить." : "Не удалось определить стихии по билду — отметьте их."}</div>
    ${k.els.length ? `<details class="junc" ${ui.juncOpen ? "open" : ""}><summary class="small">Узлы врат${rec.st.junc ? "" : " (по умолчанию: узел импульса у одиночных врат)"}</summary>${juncRows}
      <div class="muted small">Отметьте узлы, выбранные на 1, 5, 9, 13, 17 ур. Наведите — увидите правило.</div></details>` : ""}
  </div>`;
  const bc = blastCalc(rec, c, k);
  let blast = "";
  if (bc) {
    const { b } = bc;
    const opt = (o, v, label, on, title = "") => `<button class="chip ${on ? "on" : ""}" data-blast="${rid}|${o}|${v}" ${title ? `title="${esc(title)}"` : ""}>${label}</button>`;
    const infChips = k.infusions.length
      ? `<div class="chips"><span class="muted small">Наполнение:</span>${opt("inf", "", "нет", !b.inf)}${
        k.infusions.map((n) => { const v = { "Weapon Infusion": "weapon", "Two-Element Infusion": "two", "Chain Infusion": "chain" }[n];
          return opt("inf", v, { weapon: "оружием", two: "двух стихий", chain: "цепью" }[v], b.inf === v, INFUSION_DESC[v]); }).join("")}</div>`
      : "";
    let infOpts = "";
    if (b.inf === "weapon") {
      infOpts = b.melee
        ? `<div class="chips">${[["agile", "ловкое"], ["backswing", "замах"], ["forceful", "мощное"], ["reach", "досягаемость"], ["sweep", "размашистое"]]
            .map(([v, l]) => opt("wt", v, l, bc.wt === v, TRAITS[v]?.desc)).join("")}
            ${bc.wt === "backswing" || bc.wt === "sweep" ? opt("sit", b.sit ? "0" : "1", bc.wt === "sweep" ? "другая цель (+1)" : "после промаха (+1)", b.sit) : ""}</div>`
        : `<div class="chips">${[["volley", "100 фт, залповое 30"], ["propulsive", "50 фт, толкающее"], ["thrown", "20 фт, метательное"]]
            .map(([v, l]) => opt("wr", v, l, bc.wr === v)).join("")}
            ${bc.wr === "volley" ? opt("sit", b.sit ? "0" : "1", "ближе 30 фт (−2)", b.sit) : ""}</div>`;
    }
    if (bc.el2) infOpts += `<div class="chips"><span class="muted small">Вторая стихия:</span>${k.els.filter((e) => e !== b.el).map((e) => opt("el2", e, ELEMENTS[e].ru, e === bc.el2)).join("")}
      ${bc.types2.map((t) => opt("type2", t, dmgRu(t), t === bc.type2)).join("")}</div>`;
    const knote = esc(bc.notes.join(", "));
    const critNote = esc([...bc.notes, ...bc.critNotes].join("; "));
    blast = `<div class="card weapon"><div class="wname">Стихийный выстрел <span class="muted">${b.two ? "◆◆" : "◆"}</span></div>
      <div class="chips">${k.els.map((e) => opt("el", e, ELEMENTS[e].ru, e === b.el)).join("")}</div>
      <div class="chips">${bc.types.map((t) => opt("type", t, dmgRu(t), t === b.type)).join("")}
        ${opt("melee", "0", `Дальний (${bc.range} фт)`, !b.melee)}${opt("melee", "1", "Ближний", b.melee)}
        ${opt("two", "0", "1 действие", !b.two)}${opt("two", "1", "2 действия", b.two)}</div>
      ${infChips}${infOpts}
      <div class="wrow">
        ${bc.map.map((p, n) => `<button data-roll="${esc(bc.label)}: атака${n ? ` (${n + 1}-я)` : ""}" data-mod="${k.atk + p + bc.atkMod}"
          data-atk="${esc(bc.lastKey)}|${n}" class="${bc.wt === "forceful" && b.inf === "weapon" && b.melee && n === bc.last ? "last" : ""}"
          ${k.penNote ? `data-xnote="${esc(k.penNote)}"` : ""}>${fmtMod(k.atk + p + bc.atkMod)}</button>`).join("")}
        <button class="dmg" data-kroll="${esc(bc.formula)}" data-kname="${esc(bc.label)}" data-ktype="${esc(b.type)}" data-ktype-ru="${esc(bc.typeText)}" data-knote="${knote}">${esc(bc.formula)} ${esc(bc.typeText)}</button>
        <button class="dmg crit" data-kroll="${esc(bc.formula)}" data-kname="${esc(bc.label)}" data-ktype="${esc(b.type)}" data-ktype-ru="${esc(bc.typeText)}" data-knote="${critNote}" data-crit="1" title="Критическое попадание">×2</button>
      </div>
      <div class="muted small">${bc.dice}d (растёт на 5, 9, 13, 17 ур.)${bc.notes.length ? " · " + esc(bc.notes.join(", ")) : ""}${aura ? "" : " · ⚠ аура неактивна: сначала «Направить стихии» (можно с выстрелом в 1 действие)"}</div>
      ${bc.critNotes.length ? `<div class="muted small">При крите: ${esc(bc.critNotes.join("; "))}</div>` : ""}
      ${bc.juncNotes.length ? `<div class="muted small">${esc(bc.juncNotes.join("; "))}</div>` : ""}
      ${b.two ? juncButtons(rec, c, k, [b.el, bc.el2]) : ""}
    </div>`;
  }
  if (!impulseTable) return head + blast + `<p class="muted">Загружаю импульсы…</p>`;
  const imps = k.list.map((imp) => renderImpulse(imp, c, rec, k)).join("")
    || `<p class="muted">Импульсы в билде не найдены.</p>`;
  const have = new Set(k.list.map((i) => i.name));
  const addRow = can ? `<div class="wrow"><input id="impAdd" list="impAddList" placeholder="Добавить импульс вручную…" autocomplete="off"/>
      <datalist id="impAddList">${Object.entries(impulseTable).filter(([n, v]) => !have.has(n) && v.l <= c.level).map(([n, v]) => `<option value="${esc(n)}">${esc(v.rn || "")} · ${v.l} ур.</option>`).join("")}</datalist>
      <button class="mini" data-action="imp-add" data-rec="${rid}">＋ Добавить</button></div>` : "";
  return head + blast + `<div class="wname" style="margin:8px 2px">Импульсы</div>` + imps + addRow +
    `<p class="muted small">Описания — из открытых данных системы PF2e для Foundry VTT (на английском); урон уже посчитан для ${c.level} уровня.</p>`;
}

const INFUSION_DESC = {
  weapon: "Weapon Infusion: тип урона можно сменить на дробящий/колющий/рубящий. Ближний — признак на выбор: ловкое, замах, мощное, досягаемость, размашистое. Дальний — 100 фт и залповое 30, 50 фт и толкающее, или 20 фт и метательное.",
  two: "Two-Element Infusion: две стихии сразу — лучшие кость и дальность; половина урона одного типа, половина — другого.",
  chain: "Chain Infusion: при попадании — новый дальний выстрел от цели по другому существу в пределах дальности (всего до 5, штраф за множественные атаки действует), урон бросается один раз.",
};

/** Кнопки узлов импульса, которые меняют состояние персонажа (дерево — временные ОЗ) */
function juncButtons(rec, c, k, els) {
  if (!canEditConds(rec)) return "";
  if (!els.includes("wood") || !hasJunction(k.junc, "wood", "impulse")) return "";
  return `<div class="row-actions"><button class="mini" data-action="kin-wood-temp" data-rec="${esc(rec.id)}" title="Узел импульса дерева">🌿 Временные ОЗ ${c.level}</button></div>`;
}

function renderImpulseText(d, imp, c, k, ru) {
  return d.split(/(\{\{[DCT]:[^}]*\}\})/).map((part) => {
    const m = /^\{\{([DCT]):([^}]*)\}\}$/.exec(part);
    if (!m) return esc(part).replace(/\n/g, "<br>");
    const [, kind, body] = m;
    if (kind === "D") {
      return body.split(";").map((p) => {
        const [expr, type = "untyped"] = p.split("#");
        let f;
        try { f = evalFormula(expr, c.level); } catch { return esc(expr); }
        // Узел импульса огня: импульс огня в 2+ действия — кость урона огнём на шаг больше
        if (/fire/.test(type) && imp.e?.includes("fire") && typeof imp.a === "number" && imp.a >= 2 && hasJunction(k.junc, "fire", "impulse")) f = dieUp(f);
        return `<button class="mini dmgtok" data-kroll="${esc(f)}" data-kname="${esc(imp.name)}" data-ktype="${esc(type)}">🎲 ${esc(f)} ${esc(dmgRu(type))}</button>`;
      }).join(" + ");
    }
    if (kind === "C") {
      const [save, basic, dc] = body.split(":");
      if (save === "impulse") return `<b>атака импульсом ${fmtMod(k.atk)}</b>`;
      if (!SAVE_RU[save]) return `<b>${save === "flat" ? "чистая проверка" : `проверка: ${esc(skillLabel(save))}`}${dc ? ` (КС ${esc(dc)})` : ""}</b>`;
      const isBasic = basic === "basic";
      const fixed = isBasic ? dc : basic;
      return `<b>${isBasic ? "базовый " : ""}спасбросок ${SAVE_RU[save] || esc(save)} (КС ${esc(fixed || k.dc)})</b>`;
    }
    const [shape, dist] = body.split(":");
    return ru ? `<b>${esc(SHAPE_RU[shape] || shape)} ${esc(dist)} фт.</b>` : `<b>${esc(dist)}-foot ${esc(shape)}</b>`;
  }).join("");
}

function renderImpulse(imp, c, rec, k) {
  const els = imp.e.map((e) => ELEMENTS[e]?.ru || e).join(", ");
  const traits = imp.t.map((t) => `<span class="trait" ${t === "overflow" ? `title="После использования кинетическая аура гаснет"` : ""}>${esc(TRAIT_RU[t] || t)}</span>`).join("");
  const attack = /impulse attack/i.test(imp.d)
    ? `<div class="wrow">${[0, -5, -10].map((p, n) => `<button data-roll="${esc(imp.name)}: атака импульсом${n ? ` (${n + 1}-я)` : ""}" data-mod="${k.atk + p}"
        ${k.penNote ? `data-xnote="${esc(k.penNote)}"` : ""}>${fmtMod(k.atk + p)}</button>`).join("")}</div>`
    : "";
  const over = imp.t.includes("overflow") && canEditConds(rec)
    ? `<button class="mini" data-overflow="${esc(imp.name)}" data-rec="${esc(rec.id)}" title="Отметить использование: аура гаснет">Использовать (аура гаснет)</button>`
    : "";
  const open = ui.kinOpen?.[imp.name];
  const jn = typeof imp.a === "number" && imp.a >= 2
    ? imp.e.filter((el) => hasJunction(k.junc, el, "impulse")).map((el) => `узел (${ELEMENTS[el].ru}): ${JUNCTIONS[el].impulse}`)
    : [];
  // Кратко, пока описание свёрнуто: все броски урона и спасброски из текста
  const quick = (imp.d.match(/\{\{[DC]:[^}]*\}\}/g) || []).map((t) => renderImpulseText(t, imp, c, k)).join(" ");
  const lang = localStorage.getItem("pf2-imp-lang") || "ru";
  const useRu = lang === "ru" && !!imp.ru;
  return `<div class="card impulse">
    <div class="title-row"><div>${refBtn(imp.name, { kind: imp.cf ? "action" : "feat", dc: k.dc, atk: k.atk, html: `<b>${esc(imp.name)}</b>${imp.rn ? ` / ${esc(imp.rn)}` : ""}` })}
      <span class="act-g">${actionsGlyph(imp.a)}</span></div><span class="muted small">${esc(imp.cf ? "классовый" : els || "любая стихия")} · ${imp.l} ур.${imp.manual && canEditConds(rec) ? ` <button class="mini" data-imp-del="${esc(imp.name)}" data-rec="${esc(rec.id)}" title="Убрать импульс, добавленный вручную">✕</button>` : ""}</span></div>
    <div class="traits">${traits}</div>
    ${attack}
    ${open ? "" : quick ? `<div class="imp-quick">${quick}</div>` : ""}
    <div class="imp-text ${open ? "open" : ""}">${renderImpulseText(useRu ? imp.ru : imp.d, imp, c, k, useRu).replace(/\{\{R:([^}|]+)(?:\|([^}]*))?\}\}/g, (_, n, l) => esc(l || n))}</div>
    ${jn.length ? `<div class="muted small">${esc(jn.join("; "))}</div>${juncButtons(rec, c, k, imp.e)}` : ""}
    <div class="row-actions"><button class="mini" data-kin-open="${esc(imp.name)}">${open ? "Свернуть" : "Подробнее"}</button>
      ${imp.ru ? `<button class="mini" data-action="imp-lang" title="Язык описаний импульсов">${useRu ? "EN" : "RU"}</button>` : ""}${over}</div>
  </div>`;
}

// ---------- справочник внутри окна (вместо перехода на сторонний сайт) ----------
const refCache = new Map(); // название -> записи (null — загружается)
const KIND_RU = { feat: "Черта", item: "Предмет", feature: "Особенность", action: "Действие", heritage: "Наследие",
  background: "Предыстория", condition: "Состояние", deity: "Божество" };

function refBtn(name, opts = {}) {
  if (!name) return "";
  const data = { ref: name, "ref-kind": opts.kind, "ref-rank": opts.rank, "ref-dc": opts.dc, "ref-atk": opts.atk, "ref-push": opts.push ? 1 : undefined };
  const attrs = Object.entries(data).filter(([, v]) => v !== undefined && v !== null && v !== "")
    .map(([k, v]) => `data-${k}="${esc(v)}"`).join(" ");
  return `<button class="ref ${opts.cls || ""}" ${attrs} ${opts.title ? `title="${esc(opts.title)}"` : ""}>${opts.html ?? esc(opts.label ?? name)}</button>`;
}

function openRef(item, push) {
  ui.refStack = push ? [...(ui.refStack || []), item] : [item];
  ui.refScrollTop = true;
  if (!refCache.has(item.name)) {
    refCache.set(item.name, null);
    lookup(item.name).then((e) => { refCache.set(item.name, e); render(); });
  }
  render();
}

const SHAPE_RU = { burst: "взрыв", cone: "конус", line: "линия", emanation: "эманация", cube: "куб", square: "квадрат", cylinder: "цилиндр", rect: "прямоугольник" };

function renderRich(d, ctx) {
  return String(d || "").split(/(\{\{[DCTR]:[^}]*\}\})/).map((part) => {
    const m = /^\{\{([DCTR]):([^}]*)\}\}$/.exec(part);
    if (!m) return esc(part).replace(/\n/g, "<br>");
    const [, kind, body] = m;
    if (kind === "D") {
      return body.split(";").map((p) => {
        const [expr, type = ""] = p.split("#");
        let f;
        try { f = evalFormula(expr, ctx.level, ctx); } catch { return `<b>${esc(expr.replace(/@[\w.]+/g, "…"))} ${esc(dmgRu(type))}</b>`; }
        return `<button class="mini dmgtok" data-kroll="${esc(f)}" data-kname="${esc(ctx.name)}" data-ktype="${esc(type)}">🎲 ${esc(f)} ${esc(dmgRu(type))}</button>`;
      }).join(" + ");
    }
    if (kind === "C") {
      const [what, basic, dc] = body.split(":");
      if (what === "impulse") return `<b>атака импульсом${ctx.atk !== undefined && ctx.atk !== "" ? " " + fmtMod(Number(ctx.atk)) : ""}</b>`;
      const isSave = SAVE_RU[what];
      const dcv = dc || ctx.dc;
      const name = isSave ? `${basic === "basic" ? "базовый " : ""}спасбросок ${SAVE_RU[what]}`
        : what === "flat" ? "чистая проверка" : what === "perception" ? "проверка Восприятия" : `проверка: ${skillLabel(what)}`;
      return `<b>${esc(name)}${dcv ? ` (КС ${esc(dcv)})` : ""}</b>`;
    }
    if (kind === "T") {
      const [shape, dist] = body.split(":");
      return ctx.ru ? `<b>${esc(SHAPE_RU[shape] || shape)} ${esc(dist)} фт.</b>` : `<b>${esc(dist)}-foot ${esc(shape)}</b>`;
    }
    const [rn, rl] = body.split("|");
    return refBtn(rn, { push: true, label: rl || rn });
  }).join("");
}

function renderRefEntry(e, top, c) {
  const L = c?.level || 1;
  const isSpell = e.k === "spell";
  const rank = isSpell ? (top.rank || (e.ct || e.fo ? Math.max(e.l || 1, Math.ceil(L / 2)) : e.l)) : undefined;
  const ctx = { name: e.n, level: L, rank, itemLevel: e.l, abil: c?.abil, dc: top.dc || (isSpell ? "" : c?.classDC), atk: top.atk };
  const kind = isSpell ? (e.ct ? "Чары" : e.fo ? "Фокусное заклинание" : "Заклинание") : KIND_RU[e.k] || e.k;
  const lvl = e.l == null ? "" : isSpell && !e.ct ? `${e.l} круг` : `${e.l} ур.`;
  const traits = (e.t || []).map((t) => `<span class="trait">${esc(TRAIT_RU[t] || TRAITS[t]?.ru || t)}</span>`).join("");
  const rows = [];
  const row = (k, v) => v && rows.push(`<div><b>${k}:</b> ${esc(v)}</div>`);
  row("Требования", e.p);
  if (isSpell) {
    row("Традиции", (e.tr || []).join(", "));
    row("Дистанция", e.rg); row("Область", e.ar); row("Цели", e.tg);
    if (e.sv) row("Защита", e.sv === "ac" ? "КБ (атака заклинанием)" : `${e.sv.endsWith(":basic") ? "базовый " : ""}спасбросок ${SAVE_RU[e.sv.split(":")[0]] || e.sv}${top.dc ? ` против КС ${top.dc}` : ""}`);
    row("Длительность", [e.su ? "поддерживаемое" : "", e.du].filter(Boolean).join(", "));
  }
  if (e.k === "item") { row("Цена", e.pr); row("Вес", e.bk === 0 ? "—" : e.bk); row("Использование", e.us); }
  // Урон заклинания с усилением
  let dmg = "";
  if (isSpell && e.dm?.length) {
    const times = e.hi ? Math.floor((rank - e.l) / e.hi.i) : 0;
    dmg = e.dm.map((x, i) => {
      let f = heighten(x.f, e.hi?.d?.[i], times);
      try { f = evalFormula(f, L, ctx); } catch { return ""; }
      return `<button class="dmg" data-kroll="${esc(f)}" data-kname="${esc(e.n)}" data-ktype="${esc(x.y)}">🎲 ${esc(f)} ${esc(dmgRu(x.y))}</button>`;
    }).join(" ");
    if (dmg && rank !== e.l) dmg += ` <span class="muted small">(усилено до ${rank} круга)</span>`;
  }
  const atk = isSpell && e.sv === "ac" && top.atk !== undefined && top.atk !== ""
    ? [0, -5, -10].map((p, n) => `<button data-roll="${esc(e.n)}: атака заклинанием${n ? ` (${n + 1}-я)` : ""}" data-mod="${Number(top.atk) + p}">${fmtMod(Number(top.atk) + p)}</button>`).join("")
    : "";
  return `${e.alias ? `<div class="status">В ремастере называется «${esc(e.alias)}» — описание по новой версии.</div>` : ""}
    <div class="muted small">${esc(kind)} ${esc(lvl)} <span class="act-g">${actionsGlyph(e.a)}</span>${e.r ? ` · ${esc(e.r)}` : ""}</div>
    ${traits ? `<div class="traits">${traits}</div>` : ""}
    ${rows.length ? `<div class="ref-rows">${rows.join("")}</div>` : ""}
    ${atk || dmg ? `<div class="wrow">${atk}${dmg}</div>` : ""}
    ${isSpell ? `<div class="wrow"><button class="primary" data-cast="any|${esc(top.ci ?? "")}|${rank || 0}|0|${esc(e.n)}" title="Выбрать действия и цели; ячейка тратится после подтверждения">✦ Сотворить${rank && !e.ct ? ` (${rank} круг)` : ""}</button></div>` : ""}
    <div class="ref-text">${renderRich(e.d, ctx)}</div>
    ${e.ru ? `<div class="ref-ru"><div class="ref-ru-h">Перевод${e.rn ? ` · ${esc(e.rn)}` : ""}</div><div class="ref-text">${renderRich(e.ru, { ...ctx, ru: true })}</div></div>` : ""}`;
}

// ---------- сотворение заклинания: круг → действия → цели → подтверждение ----------
/** Варианты числа действий: 2 → [2]; «1 to 3» → [1,2,3]; «1 or 2» → [1,2]; реакция и т. п. → null */
function spellActions(e) {
  const a = e?.a;
  if (typeof a === "number") return [a];
  const m = /^(\d)\s*(to|or)\s*(\d)$/.exec(String(a || "").trim());
  if (!m) return null;
  const x = +m[1], y = +m[3];
  return m[2] === "to" ? Array.from({ length: y - x + 1 }, (_, i) => x + i) : [x, y];
}
/** Что даёт каждое число действий — строки «1 …», «2 (концентрация) …» из описания */
function actionNotes(e) {
  const out = {};
  for (const line of String(e?.ru || "").split("\n")) {
    const m = /^([123]) действи[а-я]*(?: \(([^)]*)\))?:\s*(.+)$/.exec(line.trim());
    if (m) out[m[1]] = m[3];
  }
  if (Object.keys(out).length) return out;
  for (const line of String(e?.d || "").split("\n")) {
    const m = /^([123]) (?:\(([^)]*)\) )?(.+)$/.exec(line.trim());
    if (m) out[m[1]] = m[3];
  }
  return out;
}
/** Заклинание обычно творят на союзников: лечение, «согласное существо», без спасброска и атаки */
const allyTargeted = (e) => !!e && ((e.t || []).includes("healing") || /willing|ally|allies/i.test(e.tg || "")
  || (!e.sv && !(e.t || []).includes("attack") && /creature/i.test(e.tg || "")));
function castMaxTargets() {
  const k = ui.cast, e = castEntry(k);
  if (!e) return 1;
  if (/^heal$|^harm$/i.test(e.n) && k.actions === 3) return 99;
  const m = /up to (\d+)|(\d+) (?:willing |living |willing living )*creatures/i.exec(e.tg || "");
  if (m) return +(m[1] || m[2]);
  return /creatures/i.test(e.tg || "") ? 99 : 1;
}
const castEntry = (k) => { const en = k && refCache.get(k.name); return en ? pick(en, "spell") : null; };

/** Источник заклинания: ячейка подготовки, ячейка круга (спонтанный), очко фокуса или чары */
function findCastSource(c, st, name, rank) {
  for (const [ci, cs] of c.casters.entries()) {
    for (const r of cs.ranks.filter(Boolean)) {
      if (isPrepared(cs)) {
        const { list } = prepOf(cs, ci, r, st);
        const cast = st.pcast?.[`${ci}:${r.rank}`] || [];
        const i = list.findIndex((n, j) => n === name && !cast[j] && (!rank || r.rank === rank));
        if (i >= 0) return { src: r.rank ? "prep" : "cantrip", ci, rank: r.rank, i };
      } else if ([...(r.spells || [])].includes(name) && (!rank || r.rank === rank)) return { src: r.rank ? "spont" : "cantrip", ci, rank: r.rank, i: 0 };
    }
  }
  for (const [fi, f] of c.focus.entries()) {
    if (f.spells.includes(name)) return { src: "focus", ci: "f" + fi, rank: 0, i: 0 };
    if (f.cantrips.includes(name)) return { src: "cantrip", ci: "f" + fi, rank: 0, i: 0 };
  }
  return null;
}

function openCast(spec) {
  const [src0, ci0, rank0, i0, ...nm] = spec.split("|");
  const name = nm.join("|");
  const rec = activeRec(), c = activeChar();
  if (!rec || !c) return;
  let k = { src: src0, ci: ci0, rank: Number(rank0), i: Number(i0), name, targets: null, actions: null, free: false };
  if (src0 === "any") {
    const f = findCastSource(c, rec.st, name, Number(rank0)) || findCastSource(c, rec.st, name, 0);
    k = f ? { ...k, ...f } : { ...k, src: "free", free: true };
  }
  ui.cast = k;
  ui.refStack = null;
  if (!refCache.has(name)) {
    refCache.set(name, null);
    lookup(name).then((e) => { refCache.set(name, e); render(); });
  }
  render();
}

function castCaster(c, k) {
  if (String(k.ci).startsWith("f")) { const f = c.focus[Number(String(k.ci).slice(1))]; return f ? { dc: f.dc, attack: f.attack, name: "Фокусное" } : null; }
  return c.casters[Number(k.ci)] || null;
}
/** Сколько осталось ресурса под это сотворение */
function castResource(c, st, k) {
  if (k.free) return { ok: true, text: "без траты ячейки (свиток, палочка, предмет)" };
  if (k.src === "cantrip") return { ok: true, text: "чары — ячейка не нужна" };
  if (k.src === "focus") { const left = c.focusPoints - (st.focusUsed || 0); return { ok: left > 0, text: `очко фокуса: осталось ${left} из ${c.focusPoints}` }; }
  const cs = c.casters[Number(k.ci)];
  const r = cs?.ranks.find((x) => x && x.rank === k.rank);
  if (!r) return { ok: false, text: "нет такого круга" };
  if (k.src === "prep") { const used = !!st.pcast?.[`${k.ci}:${k.rank}`]?.[k.i]; return { ok: !used, text: used ? "эта ячейка уже потрачена" : `ячейка ${k.rank} круга (подготовлено)` }; }
  const left = (r.slots || 0) - (st.slotsUsed?.[`${k.ci}:${k.rank}`] || 0);
  return { ok: left > 0, text: `ячейки ${k.rank} круга: осталось ${left} из ${r.slots || 0}` };
}
/** Формула лечения для круга и числа действий («Исцеление» в 2 действия: +8 за круг) */
function healFormulaOf(e, rank, actions, L) {
  if (!(e.t || []).includes("healing")) return null;
  if (!e.dm?.length) {
    // В данных нет формулы (как у «Возложения рук») — берём из текста: «regains 6 Hit Points», «Heightened (+1) … increases by 6»
    const m = /regains (\d+d\d+(?:\s*\+\s*\d+)?|\d+) Hit Points/i.exec(e.d || "");
    if (!m) return null;
    const h = /Heightened \(\+(\d+)\)[^.]*?healing increases by (\d+d\d+|\d+)/i.exec(e.d || "");
    const times = h ? Math.floor((rank - (e.l || 1)) / Number(h[1])) : 0;
    const base = m[1].replace(/\s/g, "");
    if (!times) return base;
    if (/^\d+$/.test(base) && /^\d+$/.test(h[2])) return String(Number(base) + times * Number(h[2]));
    return `${base}+${Array(times).fill(h[2]).join("+")}`;
  }
  const times = e.hi ? Math.floor((rank - e.l) / e.hi.i) : 0;
  let f;
  try { f = evalFormula(heighten(e.dm[0].f, e.hi?.d?.[0], times), L, { level: L, rank }); } catch { return null; }
  if (/^heal$/i.test(e.n) && actions === 2) f += `+${8 * rank}`;
  return f;
}

function renderCast() {
  const k = ui.cast;
  if (!k) return "";
  const rec = activeRec(), c = activeChar();
  if (!rec || !c) return "";
  const e = castEntry(k);
  const loading = refCache.get(k.name) === null;
  const cs = castCaster(c, k);
  // круг: для спонтанного — круги, где есть это заклинание
  let rankRow = "";
  if (k.src === "spont") {
    const ranks = c.casters[Number(k.ci)].ranks.filter((r) => r && r.rank > 0 && (r.spells || []).includes(k.name));
    if (ranks.length > 1) rankRow = `<div class="muted small">Круг</div><div class="chips">${ranks.map((r) => {
      const left = (r.slots || 0) - (rec.st.slotsUsed?.[`${k.ci}:${r.rank}`] || 0);
      return `<button class="chip ${k.rank === r.rank ? "on" : ""}" data-cast-r="${r.rank}" ${left > 0 ? "" : "disabled"}>${r.rank} круг · ${left}</button>`;
    }).join("")}</div>`;
  }
  const rank = k.src === "cantrip" || k.src === "focus" ? Math.max(e?.l || 1, Math.ceil(c.level / 2)) : k.rank || e?.l || 1;
  const acts = e ? spellActions(e) : null;
  if (acts && (!k.actions || !acts.includes(k.actions))) k.actions = acts.length > 1 ? acts[Math.min(1, acts.length - 1)] : acts[0];
  const notes = e ? actionNotes(e) : {};
  const actRow = acts && acts.length > 1 ? `<div class="muted small">Сколько действий</div><div class="cast-acts">${acts.map((n) =>
    `<button class="chip ${k.actions === n ? "on" : ""}" data-cast-a="${n}"><span class="act-g">${actionsGlyph(n)}</span> ${notes[n] ? esc(notes[n]) : `${n} д.`}</button>`).join("")}</div>` : "";
  // цели
  const ally = allyTargeted(e);
  if (ally && !k.targets) k.targets = [rec.id];
  const max = e ? castMaxTargets() : 1;
  const people = Object.values(roster).filter((r) => r.sum && (isGM() || r.owner || canSee(r))).sort(byName);
  const tgtRow = ally ? `<div class="muted small">${max > 1 ? `Цели (до ${max === 99 ? "всех в области" : max})` : "Цель"}${e?.tg ? ` · ${esc(e.tg)}` : ""}</div>
    <div class="chips">${people.map((r) => `<button class="chip ${k.targets.includes(r.id) ? "on" : ""}" data-cast-t="${esc(r.id)}">${esc(r.name)} <span class="muted small">${esc(hpLabel(r))}</span></button>`).join("")}</div>` : "";
  const heal = e && ally ? healFormulaOf(e, rank, k.actions, c.level) : null;
  const res = castResource(c, rec.st, k);
  const canFree = k.src !== "cantrip";
  return `<button class="ref-backdrop" data-action="cast-cancel" aria-label="Закрыть"></button>
    <div class="ref-sheet cast-sheet">
      <div class="ref-head"><b>✦ ${esc(k.name)}${e?.rn ? ` / ${esc(e.rn)}` : ""}</b><button class="mini" data-action="cast-cancel">×</button></div>
      <div class="ref-body">
        ${loading ? `<p class="muted">Загружаю описание…</p>` : ""}
        <div class="muted small">${esc(k.src === "cantrip" ? "Чары" : k.src === "focus" ? "Фокусное заклинание" : `${rank} круг`)}${cs ? ` · КС ${cs.dc} · атака ${fmtMod(cs.attack)}` : ""}${acts && acts.length === 1 ? ` · <span class="act-g">${actionsGlyph(acts[0])}</span>` : e?.a && !acts ? ` · ${esc(String(e.a))}` : ""}</div>
        ${rankRow}${actRow}${tgtRow}
        ${heal ? `<div class="pill">💚 Лечение ${esc(heal)}${k.targets?.length > 1 ? ` каждой цели (один бросок)` : ""}</div>` : ""}
        <div class="small ${res.ok ? "muted" : "status"}">${esc(res.text)}</div>
        ${canFree ? `<label class="small"><input type="checkbox" data-action="cast-free" ${k.free ? "checked" : ""}/> без траты ячейки (свиток, палочка)</label>` : ""}
        <div class="row-actions"><button class="primary" data-action="cast-do" ${res.ok && (!ally || k.targets.length) ? "" : "disabled"}>✦ Сотворить${heal ? " и вылечить" : ""}</button>
          <button data-action="cast-cancel">Отмена</button></div>
      </div></div>`;
}

function doCast() {
  const k = ui.cast, rec = activeRec(), c = activeChar();
  if (!k || !rec || !c) return;
  const e = castEntry(k);
  const res = castResource(c, rec.st, k);
  if (!res.ok) return notify(res.text, "WARNING");
  const cs = castCaster(c, k);
  const rank = k.src === "cantrip" || k.src === "focus" ? Math.max(e?.l || 1, Math.ceil(c.level / 2)) : k.rank || e?.l || 1;
  const ally = allyTargeted(e);
  const ids = ally ? (k.targets || []).filter((id) => roster[id]) : [];
  const heal = e && ally ? healFormulaOf(e, rank, k.actions, c.level) : null;
  const label = `${k.name}${e?.rn ? ` (${e.rn})` : ""}`;
  oneWrite(() => {
    if (!k.free) updateRec(rec.id, (s) => {
      if (k.src === "prep") { s.pcast ||= {}; const key = `${k.ci}:${k.rank}`; const a = [...(s.pcast[key] || [])]; a[k.i] = true; s.pcast[key] = a; }
      else if (k.src === "spont") { s.slotsUsed ||= {}; const key = `${k.ci}:${k.rank}`; s.slotsUsed[key] = (s.slotsUsed[key] || 0) + 1; }
      else if (k.src === "focus") s.focusUsed = (s.focusUsed || 0) + 1;
    }, `Сотворено «${label}»${k.src === "prep" || k.src === "spont" ? ` (${k.rank} круг)` : ""}`);
  });
  const what = [k.src === "cantrip" ? "чары" : k.src === "focus" ? "фокусное" : `${rank} круг`, k.actions ? actionsGlyph(k.actions) : "", k.free ? "без ячейки" : ""].filter(Boolean).join(", ");
  const tnames = ids.map((id) => roster[id].name);
  ui.cast = null;
  if (heal && ids.length) {
    ui.healT = ids;
    castHeal(null, heal, label, `✨ ${rec.name} сотворяет «${label}» (${what}) → ${tnames.join(", ")}`);
  } else {
    sendRollFor(rec, `✨ ${rec.name} сотворяет «${label}» (${what})${tnames.length ? ` → ${tnames.join(", ")}` : ""}${cs ? ` · КС ${cs.dc}` : ""}`);
    // урон и атака — в описании, сразу на нужном круге
    if (e && (e.dm?.length || e.sv === "ac")) openRef({ name: k.name, kind: "spell", rank: k.src === "prep" || k.src === "spont" ? rank : undefined, dc: cs?.dc, atk: cs?.attack });
    else render();
  }
}

function castHeal(_, f, name, prefix) {
  const rec = activeRec();
  const ids = (ui.healT || [rec.id]).filter((id) => roster[id]);
  if (!ids.length) return notify("Выберите, кого лечить", "WARNING");
  const r = rollFormula(f);
  if (!r) return notify(`Не понял формулу: ${f}`, "ERROR");
  const luck = diceLuck(r);
  const res = [];
  oneWrite(() => {
    addStats(rec.id, (s) => { s.ds += luck.sum; s.de += luck.exp; });
    for (const id of ids) {
      const t = roster[id];
      const max = effSummary(t).hpMax;
      const before = t.st.hp;
      let after = before;
      updateRec(id, (s) => { s.hp = Math.min(max, s.hp + r.total); afterHeal(s); after = s.hp; },
        `${name} от ${rec.name}: лечение ${r.total} (ОЗ ${before} → ${after})`, { kind: "heal", n: r.total });
      res.push(`${t.name}: ${hpWord(after, max)}`);
    }
  });
  logEvent("roll", `${rec.name}: ${name} — лечение ${r.total}`, { label: name, total: r.total, diceSum: luck.sum, diceExp: luck.exp }, rec);
  sendRollFor(rec, `${prefix ? prefix + " — " : `💚 ${rec.name}: «${name}» — `}лечение 🎲 ${f} = ${r.total} (${r.text}) · ${res.join("; ")}`, "SUCCESS");
  ui.healT = null;
  render();
}

function renderRefSheet() {
  const top = ui.refStack?.at(-1);
  if (!top) return "";
  const entries = refCache.get(top.name);
  let body;
  if (!entries) body = `<p class="muted">Загружаю…</p>`;
  else {
    const e = pick(entries, top.kind);
    body = e ? renderRefEntry(e, top, activeChar()) : `<p class="muted">В справочнике нет описания «${esc(top.name)}».</p>`;
  }
  return `<button class="ref-backdrop" data-action="ref-close" aria-label="Закрыть"></button>
    <div class="ref-sheet">
      <div class="ref-head">${ui.refStack.length > 1 ? `<button class="mini" data-action="ref-back" title="Назад">←</button>` : ""}
        <b>${esc(top.name)}</b><button class="mini" data-action="ref-close" title="Закрыть">×</button></div>
      <div class="ref-body">${body}
        <div class="muted small ref-src">Описание из открытых данных PF2e для Foundry VTT (на английском).
          <a href="${aon(top.name)}" target="_blank" rel="noopener">Archives of Nethys ↗</a></div></div>
    </div>`;
}

// ---------- оружие и признаки ----------
const weaponTraits = (rec, w) => rec?.st?.wt?.[w.baseName] ?? (w.traits || defaultTraits(w.baseName));
const wkey = (rec, i) => `${rec.id}:${i}`;
const DTYPE = { S: "рубящий", P: "колющий", B: "дробящий" };
const dtypeRu = (t) => DTYPE[String(t).toUpperCase()] || t;

/** Ситуативные модификаторы атаки от признаков и переключателей */
function weaponSituational(T, o) {
  let mod = 0;
  const notes = [];
  if (T.sweep && o.sweep) { mod += 1; notes.push("+1 размашистое"); }
  if (T.backswing && o.backswing) { mod += 1; notes.push("+1 замах"); }
  if (T.volley && o.volley) { mod -= 2; notes.push("−2 залповое"); }
  return { mod, notes };
}

const sitOf = (rec) => ui.sit?.[rec?.id] || {};
const customOf = (rec, w) => rec?.st?.wb?.[w.baseName] || [];
const weaponFlags = (rec, w, T) => ({ ranged: isRangedWeapon(w, weaponTraits(rec, w)), unarmed: !!T.unarmed || !!w.unarmed, agile: !!T.agile, finesse: !!T.finesse });

function renderSituation(c, rec) {
  const sit = sitOf(rec);
  const chips = situationToggles(c).map(([k, l, t]) =>
    `<button class="chip ${sit[k] ? "on" : ""}" data-sit="${esc(rec.id)}|${k}" title="${esc(t)}">${esc(l)}</button>`).join("");
  return `<div class="card sit"><div class="muted small">Ситуация атаки (учитывается в уроне):</div><div class="chips">${chips}</div></div>`;
}

function renderAttacks(c, rec) {
  if (!c.weapons.length) return `<p class="muted">Оружия в экспорте нет.</p>`;
  const can = canEditConds(rec);
  const sitNow = sitOf(rec);
  return c.weapons
    .map((w, i) => {
      const key = wkey(rec, i);
      const tstr = weaponTraits(rec, w);
      const list = parseTraits(tstr);
      const T = traitMap(list);
      const o = ui.wopt?.[key] || {};
      const map = T.agile ? [0, -4, -8] : [0, -5, -10];
      const sit = weaponSituational(T, o);
      const [n, sides] = w.dice.split("d");
      const die = o.twoHand && T["two-hand"] ? T["two-hand"] : "d" + sides;
      const cust = parseCustom(customOf(rec, w));
      const bonus = (w.dmgBonus || 0) + cust.flat + (T.backstabber && sitNow.offGuard ? (w.pot >= 3 ? 2 : 1) : 0);
      const prec = precisionFor(c, sitNow, weaponFlags(rec, w, T));
      const extraShow = [...w.extra, ...cust.dice, ...prec.map((p) => `${p.f} точный (${p.ru})`)];
      const dmgText = `${n}${die}${bonus ? (bonus > 0 ? "+" : "") + bonus : ""}`;
      const type = (T.versatile && o.vt) || w.damageType;
      const chips = list.map((t) => `<span class="trait" title="${esc(TRAITS[t.k]?.desc || "Нет описания")}">${esc(traitLabel(t))}</span>`).join("")
        || `<span class="muted small">признаки не указаны</span>`;
      const tog = (opt, label, title) =>
        `<button class="chip ${o[opt] ? "on" : ""}" data-wopt="${esc(key)}|${opt}" title="${esc(title)}">${esc(label)}</button>`;
      const toggles = [];
      if (T["two-hand"]) toggles.push(tog("twoHand", `Двумя руками (${T["two-hand"]})`, TRAITS["two-hand"].desc));
      if (T.versatile && T.versatile !== true) {
        for (const t of [w.damageType, T.versatile.toUpperCase()]) {
          toggles.push(`<button class="chip ${type === t ? "on" : ""}" data-wvt="${esc(key)}|${esc(t === w.damageType ? "" : t)}" title="Тип урона">${esc(dtypeRu(t))}</button>`);
        }
      }
      if (T.sweep) toggles.push(tog("sweep", "Другая цель (+1)", TRAITS.sweep.desc));
      if (T.backswing) toggles.push(tog("backswing", "После промаха (+1)", TRAITS.backswing.desc));
      if (T.volley) toggles.push(tog("volley", `Ближе ${T.volley} фт (−2)`, TRAITS.volley.desc));
      if (T.twin) toggles.push(tog("twin", "Уже бил парным (+1/кость)", TRAITS.twin.desc));
      const last = ui.lastAtk?.[key] || 0;
      const hints = [];
      if (T.forceful) hints.push(`Мощное: к урону +${n * Math.min(last, 2)} (по последней атаке — ${last + 1}-я)`);
      if (T.deadly && T.deadly !== true) hints.push(`Крит: +${Math.max(1, w.strTier)}${T.deadly} (смертоносное)`);
      if (T.fatal && T.fatal !== true) hints.push(`Крит: кости ${T.fatal} и ещё 1${T.fatal} (фатальное)`);
      const edit = ui.wtEdit === key
        ? `<div class="custom"><input id="wt-${i}" value="${esc(tstr)}" placeholder="agile, deadly d8, versatile P"/>
            <button data-action="wt-save" data-w="${i}">Сохранить</button>
            <button class="mini" data-action="wt-reset" data-w="${i}" title="Вернуть признаки из таблицы">↺</button></div>
           <div class="muted small">Через запятую, по-английски или по-русски: agile, finesse, deadly d8, fatal d10, forceful, sweep, backswing,
             backstabber, two-hand d10, versatile P, volley 30, twin, thrown 20, reach…</div>`
        : "";
      return `<div class="card weapon">
        <div class="wname">${refBtn(w.baseName, { kind: "item", label: w.name })}${w.auto ? ` <span class="muted small">(безоружная атака, добавлена модом)</span>` : ""}
          ${w.runes.length ? `<span class="muted"> · ${esc(w.runes.join(", "))}</span>` : ""}</div>
        <div class="traits">${chips}${can ? `<button class="mini" data-wt-edit="${esc(key)}" title="Изменить признаки">✎</button>` : ""}</div>
        ${edit}
        ${toggles.length ? `<div class="chips wopts">${toggles.join("")}</div>` : ""}
        <div class="wrow">
          ${map.map((p, k) => `<button data-roll="${esc(w.name)}: атака${k ? ` (${k + 1}-я)` : ""}" data-mod="${w.attack + p + sit.mod}"
              data-atk="${esc(key)}|${k}" ${sit.notes.length ? `data-xnote="${esc(sit.notes.join(", "))}"` : ""}
              class="${k === last && T.forceful ? "last" : ""}">${fmtMod(w.attack + p + sit.mod)}</button>`).join("")}
          <button class="dmg" data-dmg="${i}" title="${esc(dtypeRu(type))}">${esc(dmgText)} ${esc(({ S: "Р", P: "К", B: "Д" })[String(type).toUpperCase()] || type)}</button>
          <button class="dmg crit" data-dmg="${i}" data-crit="1" title="Критическое попадание">×2</button>
          ${can ? `<button class="mini" data-wb-edit="${esc(key)}" title="Свой бонус или штраф к урону">±</button>` : ""}
        </div>
        ${extraShow.length ? `<div class="muted small">+ ${esc(extraShow.join(", "))}</div>` : ""}
        ${customOf(rec, w).length ? `<div class="chips">${customOf(rec, w).map((x, k) => `<span class="pill">${esc(x)}${can ? `<button class="x" data-wb-del="${esc(w.baseName)}|${k}" title="Убрать">×</button>` : ""}</span>`).join("")}</div>` : ""}
        ${ui.wbEdit === key ? `<div class="custom"><input id="wb-${i}" placeholder="+1d6 огонь, −2, +2 или −1d4"/>
            <button data-action="wb-add" data-w="${i}">Добавить</button></div>
            <div class="muted small">Свой бонус или штраф к урону этого оружия: кубы или число, можно с типом урона. Число без типа прибавляется к основному урону.</div>` : ""}
        ${hints.length ? `<div class="muted small">${esc(hints.join(" · "))}</div>` : ""}
      </div>`;
    })
    .join("");
}

function rollWeaponDamage(i, crit) {
  const rec = activeRec();
  const c = activeChar();
  const w = c?.weapons[i];
  if (!w) return;
  const key = wkey(rec, i);
  const T = traitMap(parseTraits(weaponTraits(rec, w)));
  const o = ui.wopt?.[key] || {};
  const [ns, sides] = w.dice.split("d");
  const n = Number(ns);
  let die = "d" + sides;
  if (o.twoHand && T["two-hand"]) die = T["two-hand"];
  if (crit && T.fatal && T.fatal !== true) die = T.fatal;
  let bonus = w.dmgBonus || 0;
  const notes = [];
  const last = ui.lastAtk?.[key] || 0;
  if (T.forceful && last) { const f = n * Math.min(last, 2); bonus += f; notes.push(`мощное +${f}`); }
  if (T.twin && o.twin) { bonus += n; notes.push(`парное +${n}`); }
  const sit = sitOf(rec);
  if (T.backstabber && sit.offGuard) { const p = w.pot >= 3 ? 2 : 1; bonus += p; notes.push(`удар в спину +${p}`); }
  const cust = parseCustom(customOf(rec, w));
  if (cust.flat) { bonus += cust.flat; notes.push(`свой ${cust.flat > 0 ? "+" : ""}${cust.flat}`); }
  const prec = precisionFor(c, sit, weaponFlags(rec, w, T));
  if (o.twoHand && T["two-hand"]) notes.push(`двумя руками ${die}`);
  const formula = `${n}${die}${bonus ? (bonus > 0 ? "+" : "") + bonus : ""}`;
  const post = [];
  if (crit && T.deadly && T.deadly !== true) post.push({ f: `${Math.max(1, w.strTier)}${T.deadly}`, label: "смертоносное" });
  if (crit && T.fatal && T.fatal !== true) post.push({ f: `1${T.fatal}`, label: "фатальное" });
  rollDamage(w.name, formula, [...w.extra, ...cust.dice, ...prec.map((p) => `${p.f} точный (${p.ru})`)], crit, { post, type: (T.versatile && o.vt) || w.damageType, notes });
}

/** Подготовка заклинателя: что лежит в каждой ячейке круга (своя правка или из Pathbuilder) */
function prepOf(cs, ci, r, st) {
  const key = `${ci}:${r.rank}`;
  const list = st.prepSpells?.[key] || r.prepared || [];
  const n = Math.max(r.slots || 0, list.length);
  return { key, n, list: Array.from({ length: n }, (_, i) => list[i] || "") };
}
/** Кандидаты для подготовки в ячейку круга: известные заклинания этого и меньших кругов */
function prepCandidates(cs, rank) {
  const out = new Set();
  for (const r of cs.ranks) {
    if (!r) continue;
    if (rank === 0 ? r.rank !== 0 : r.rank === 0 || r.rank > rank) continue;
    for (const n of [...(r.spells || []), ...(r.prepared || [])]) out.add(n);
  }
  return [...out].sort();
}
const isPrepared = (cs) => /prepared/i.test(cs.type || "") && !cs.innate;

function renderPrepared(c, cs, ci, st, rec) {
  const can = rec && canEditConds(rec);
  const dis = can ? "" : "disabled";
  const editing = ui.prepEdit === `${rec?.id}|${ci}`;
  return cs.ranks.filter(Boolean).map((r) => {
    const { key, list } = prepOf(cs, ci, r, st);
    const cast = st.pcast?.[key] || [];
    const left = list.filter((n, i) => n && !cast[i]).length;
    const head = `<div class="rank-h"><b>${r.rank === 0 ? "Чары" : r.rank + " круг"}</b>
      <span class="muted small">${r.rank === 0 ? "без ограничений" : `осталось ${left} из ${list.length}`}</span></div>`;
    if (editing) {
      const dl = `pl-${ci}-${r.rank}`;
      return `<div class="rank-row">${head}<datalist id="${dl}">${prepCandidates(cs, r.rank).map((n) => `<option value="${esc(n)}">`).join("")}</datalist>
        <div class="prep-edit">${list.map((n, i) => `<input list="${dl}" data-pprep="${key}|${i}" value="${esc(n)}" placeholder="пустая ячейка" ${dis}>`).join("")}</div></div>`;
    }
    const rows = list.map((n, i) => {
      if (r.rank === 0) return n ? `<span class="spell-cast">${refBtn(n, { kind: "spell", dc: cs.dc, atk: cs.attack })}<button class="mini" data-cast="cantrip|${ci}|0|0|${esc(n)}" ${dis} title="Сотворить">✦</button></span>` : "";
      const used = !!cast[i];
      return `<div class="pslot ${used ? "used" : ""}">${n ? refBtn(n, { kind: "spell", rank: r.rank, dc: cs.dc, atk: cs.attack }) : `<span class="muted small">— пусто —</span>`}
        ${n ? (used ? `<button class="mini" data-pcast="${key}|${i}" ${dis} title="Вернуть: заклинание снова готово">↺</button>`
          : `<button class="mini on" data-cast="prep|${ci}|${r.rank}|${i}|${esc(n)}" ${dis} title="Сотворить: выбрать действия и цели, ячейка тратится после подтверждения">✦ Сотворить</button>`) : ""}</div>`;
    }).join("");
    return `<div class="rank-row">${head}<div class="${r.rank === 0 ? "spells" : "pslots"}">${rows || `<span class="muted small">Ничего не подготовлено</span>`}</div></div>`;
  }).join("");
}

function renderSpells(c, e, rec) {
  const out = [];
  c.casters.forEach((cs, ci) => {
    if (isPrepared(cs)) {
      const editing = ui.prepEdit === `${rec?.id}|${ci}`;
      out.push(`<div class="card">
        <div class="title-row"><div class="wname">${esc(cs.name)} <span class="muted small">${esc(cs.tradition || "")} · подготовка</span></div>
          ${rec && canEditConds(rec) ? `<button class="mini ${editing ? "on" : ""}" data-action="prep-edit" data-ci="${ci}">${editing ? "Готово" : "✎ Подготовить"}</button>` : ""}</div>
        <div class="wrow">
          <button data-roll="${esc(cs.name)}: атака заклинанием" data-mod="${cs.attack}">Атака ${fmtMod(cs.attack)}</button>
          <span class="pill">КС ${cs.dc}</span>
        </div>${editing ? `<div class="muted small">Впишите или выберите заклинание для каждой ячейки. Можно класть заклинание меньшего круга в ячейку побольше: оно будет усилено. Подготовка сохраняется до следующей правки.</div>` : ""}
        ${renderPrepared(c, cs, ci, e, rec)}</div>`);
      return;
    }
    const ranks = cs.ranks
      .map((r) => {
        const list = r.prepared?.length ? r.prepared : r.spells;
        const key = `${ci}:${r.rank}`;
        const used = e.slotsUsed?.[key] || 0;
        const slots =
          r.rank > 0 && r.slots
            ? `<span class="slots">${Array.from({ length: r.slots }, (_, k) =>
                `<button class="pip ${k < used ? "used" : ""}" data-slot="${key}" data-n="${k}" title="Ячейка"></button>`
              ).join("")}</span>`
            : r.rank === 0 ? `<span class="muted small">∞</span>` : "";
        return `<div class="rank-row"><div class="rank-h"><b>${r.rank === 0 ? "Чары" : r.rank + " круг"}</b>${slots}</div>
          <div class="spells">${list.map((s) => `<span class="spell-cast">${refBtn(s, { kind: "spell", rank: r.rank || undefined, dc: cs.dc, atk: cs.attack })}<button class="mini" data-cast="${r.rank ? "spont" : "cantrip"}|${ci}|${r.rank}|0|${esc(s)}" title="Сотворить">✦</button></span>`).join("")}</div></div>`;
      })
      .join("");
    out.push(`<div class="card">
      <div class="wname">${esc(cs.name)} <span class="muted small">${esc(cs.tradition || "")} ${esc(cs.type || "")}</span></div>
      <div class="wrow">
        <button data-roll="${esc(cs.name)}: атака заклинанием" data-mod="${cs.attack}">Атака ${fmtMod(cs.attack)}</button>
        <span class="pill">КС ${cs.dc}</span>
      </div>${ranks}</div>`);
  });
  if (c.focus.length) {
    const max = c.focusPoints;
    const used = e.focusUsed || 0;
    out.push(`<div class="card"><div class="rank-h"><b>Фокусные заклинания</b>
      <span class="slots">${Array.from({ length: max }, (_, k) =>
        `<button class="pip ${k < max - used ? "" : "used"}" data-focus="${k}" title="Очко фокуса"></button>`).join("")}</span></div>
      ${c.focus
        .map(
          (f, fi) => `<div class="wrow"><span class="muted">${esc(f.tradition)}</span>
            <button data-roll="Фокусное: атака" data-mod="${f.attack}">Атака ${fmtMod(f.attack)}</button><span class="pill">КС ${f.dc}</span></div>
            <div class="spells">${[...f.cantrips.map((s) => [s, "cantrip"]), ...f.spells.map((s) => [s, "focus"])].map(([s, kind]) => `<span class="spell-cast">${refBtn(s, { kind: "spell", dc: f.dc, atk: f.attack })}<button class="mini" data-cast="${kind}|f${fi}|0|0|${esc(s)}" title="Сотворить${kind === "focus" ? " (тратит очко фокуса)" : ""}">✦</button></span>`).join("")}</div>`
        )
        .join("")}</div>`);
  }
  return out.join("") || `<p class="muted">Заклинаний нет.</p>`;
}

function renderFeats(c, rec) {
  const groups = {};
  for (const f of c.feats) {
    if (settings.freeArchetype && f.type === "Свободный архетип") continue; // редактируются в карточке выше
    (groups[f.type || "Прочее"] ||= []).push(f);
  }
  const featHtml = Object.entries(groups)
    .map(
      ([type, list]) => `<div class="card"><div class="wname">${esc(type)}</div>
      ${list
        .map(
          (f) => `<div class="feat"><span class="lvl">${esc(f.level)}</span>
            ${refBtn(f.name, { kind: "feat" })}${f.extra ? ` <span class="muted">(${esc(f.extra)})</span>` : ""}</div>`
        )
        .join("")}</div>`
    )
    .join("");
  const specials = c.specials.length
    ? `<div class="card"><div class="wname">Особенности</div><div class="spells">${c.specials
        .map((s) => refBtn(s, { kind: "feature" }))
        .join("")}</div></div>`
    : "";
  return renderFA(c, rec) + specials + featHtml;
}

// ---------- снаряжение и расходники ----------
const CONSUMABLE = /potion|elixir|scroll|talisman|bomb|\boil\b|arrow|bolt|ammunition|mutagen|bandage|snare|draught|tonic|poison|venom|catalyst|spellheart|fulu|alchemist's fire|acid flask|bottled|sling bullet|healer's gel|ration|torch|зель|эликсир|свит|талисман|бомб|стрел|болт|яд|мутаген|паёк|факел/i;
const isConsumable = (name) => CONSUMABLE.test(name);

/** Снаряжение с учётом потраченного: st.inv = { имя: { b: кол-во в билде, q: сейчас, x: 1 если добавлено вручную } } */
function gearList(c, rec) {
  const inv = rec?.st?.inv || {};
  const list = c.equipment.map((it) => {
    const o = inv[it.name];
    // Если в Pathbuilder количество изменилось (купили, обновили билд) — верим билду
    return { ...it, base: it.qty, qty: o && o.b === it.qty ? o.q : it.qty, extra: false };
  });
  for (const [name, o] of Object.entries(inv)) if (o.x) list.push({ name, qty: o.q, base: null, extra: true });
  return list;
}

function invChange(id, name, delta, use) {
  const rec = roster[id];
  const c = charOf(rec);
  if (!c || !canEditConds(rec)) return;
  const item = gearList(c, rec).find((x) => x.name === name);
  if (!item) return;
  const next = Math.max(0, item.qty + delta);
  if (next === item.qty) return notify(`«${name}» закончилось`, "WARNING");
  updateRec(id, (s) => {
    s.inv ||= {};
    s.inv[name] = item.extra ? { b: null, q: next, x: 1 } : { b: item.base, q: next };
    if (!item.extra && next === item.base) delete s.inv[name];
  }, `${use ? "Использовано" : "Снаряжение"}: ${name} ${item.qty} → ${next}`, { item: name, d: next - item.qty, use: !!use });
  if (use) sendRollFor(rec, `${rec.name} использует «${name}» (осталось ${next})`);
}

/** Выпить лечащее зелье: бросок, лечение, −1 в инвентаре — одной записью */
function drinkHeal(id, name) {
  const rec = roster[id];
  const c = sheetOf(rec);
  const f = healFormula(name);
  if (!c || !f || !canEditConds(rec)) return;
  const item = gearList(charOf(rec), rec).find((x) => x.name === name);
  if (!item?.qty) return notify(`«${name}» закончилось`, "WARNING");
  const r = rollFormula(f);
  if (!r) return notify(`Не понял формулу: ${f}`, "ERROR");
  const before = rec.st.hp;
  let after = before;
  const luck = diceLuck(r);
  oneWrite(() => {
  if (luck.exp) addStats(id, (s) => { s.ds += luck.sum; s.de += luck.exp; });
  updateRec(id, (s) => {
    s.inv ||= {};
    const next = item.qty - 1;
    s.inv[name] = item.extra ? { b: null, q: next, x: 1 } : { b: item.base, q: next };
    if (!item.extra && next === item.base) delete s.inv[name];
    s.hp = Math.min(c.hpMax, s.hp + r.total);
    afterHeal(s);
    after = s.hp;
  }, `${name}: лечение ${r.total} (${r.text}), ОЗ ${before} → ${after}, осталось ${item.qty - 1}`, { kind: "heal", n: r.total, item: name, d: -1, use: true });
  });
  logEvent("roll", `${rec.name}: ${name} — лечение ${r.total} (${r.text})`, { label: name, total: r.total, diceSum: luck.sum, diceExp: luck.exp }, rec);
  sendRollFor(rec, `🧪 ${rec.name} пьёт «${name}»: лечение 🎲 ${f} = ${r.total} (${r.text}) · ОЗ ${before} → ${after}/${c.hpMax} · осталось ${item.qty - 1}`, "SUCCESS");
}

function invAdd(id) {
  const name = document.getElementById("invName")?.value.trim();
  const q = Math.max(1, parseInt(document.getElementById("invQty")?.value, 10) || 1);
  if (!name) return;
  const rec = roster[id];
  const c = charOf(rec);
  const item = c && gearList(c, rec).find((x) => x.name.toLowerCase() === name.toLowerCase());
  if (item) return invChange(id, item.name, q);
  if (findGear(name)) return gearAdd(id, name, q, 0, 0); // оружие, доспех или щит — сразу с характеристиками
  updateRec(id, (s) => { s.inv ||= {}; s.inv[name] = { b: null, q, x: 1 }; }, `Снаряжение: добавлено ${name} ×${q}`, { item: name, d: q });
}

/** Добавить оружие, доспех или щит из справочника: характеристики и бонусы считаются сами */
function gearAdd(id, text, qty, pot, grade) {
  const rec = roster[id], c = charOf(rec);
  if (!c || !canEditConds(rec)) return;
  if (!gearReady()) return notify("Справочник снаряжения ещё загружается, попробуйте через пару секунд", "WARNING");
  const g = findGear(text);
  if (!g) return notify(`Не нашёл «${text}». Выберите название из подсказок`, "WARNING");
  if (g.kind === "w") {
    const w = makeWeapon(g, pot, grade, qty);
    return updateRec(id, (s) => {
      const l = [...(s.recv?.weapons || [])], i = l.findIndex((x) => x.own && x.display === w.display);
      if (i >= 0) l[i] = { ...l[i], qty: (l[i].qty || 1) + qty }; else l.push(w);
      s.recv = { ...s.recv, weapons: l };
    }, `Добавлено оружие: ${w.display}${qty > 1 ? " ×" + qty : ""}`);
  }
  const a = g.kind === "a" ? makeArmor(g, pot, grade) : makeShield(g);
  if (c.armor.some((x) => x.name === a.display)) return notify(`«${a.display}» уже есть в инвентаре`, "WARNING");
  updateRec(id, (s) => {
    s.recv = { ...s.recv, armor: [...(s.recv?.armor || []), a] };
    if (g.kind === "s") { s.shield = { ...s.shield, pick: a.name, dmg: 0, raised: false }; delete s.shield.cfg; delete s.shield.rune; }
  }, `Добавлено: ${a.display}`);
  if (g.kind === "a") notify(`«${a.display}» добавлен. Нажмите «Надеть», чтобы пересчитать КБ`, "SUCCESS");
}

/** Удалить оружие, доспех или щит, добавленные вручную или полученные от другого */
function recvDelete(id, kind, name) {
  updateRec(id, (s, r) => {
    const l = [...(s.recv?.[kind] || [])], i = l.findIndex((x) => (x.display || x.name) === name);
    if (i < 0) return;
    const [gone] = l.splice(i, 1);
    s.recv = { ...s.recv, [kind]: l };
    if (kind === "armor") dropArmor(s, r, gone);
  }, `Убрано: ${name}`);
}
/** Вещи больше нет: снять доспех, убрать выбор щита */
function dropArmor(s, r, raw) {
  if (s.wear?.n === (raw.display || raw.name)) { delete s.wear; resum(r); }
  if (s.shield?.pick === raw.name) s.shield = undefined;
  if (!s.shield) delete s.shield;
}

/** Надеть доспех (on) или снять его; КБ и спасброски пересчитываются */
function wearArmor(id, name, on) {
  const rec = roster[id], c = charOf(rec);
  const a = c?.armor.find((x) => x.name === name);
  if (!a) return;
  let wear = { n: null, c: "unarmored", a: 0, d: null, p: 0, r: 0 };
  if (on && a.pbWorn) wear = null; // этот доспех надет и в Pathbuilder — берём его КБ
  else if (on) {
    wear = wearOf(a);
    if (!wear) return notify(gearReady() ? `Не нашёл характеристики доспеха «${name}»` : "Справочник снаряжения ещё загружается", "WARNING");
  }
  updateRec(id, (s, r) => { if (wear) s.wear = wear; else delete s.wear; resum(r); },
    (s, r) => `${on ? "Надет" : "Снят"} доспех: ${name} (КБ ${r.sum.ac})`);
}

// ---------- деньги ----------
const coinSign = (action) => (action === "money-add" ? 1 : -1);
const moneyText = (m) => COINS.filter(([k]) => Number(m?.[k])).map(([k, ru]) => `${m[k]} ${ru}`).join(" ") || "0 зм";
function moneyOp(id, sign) {
  const rec = roster[id], c = charOf(rec);
  const n = Math.floor(Number(document.getElementById("mAmt")?.value));
  const coin = document.getElementById("mCoin")?.value || "gp";
  if (!c || !(n > 0)) return notify("Впишите, сколько монет", "WARNING");
  const next = moneyChange(c.money, coin, sign * n);
  if (!next) return notify(`Не хватает денег: есть ${moneyText(c.money)}`, "WARNING");
  const ru = COINS.find(([k]) => k === coin)[1];
  updateRec(id, (s) => { s.money = next; }, `Деньги: ${sign > 0 ? "+" : "−"}${n} ${ru}, стало ${moneyText(next)}`);
}
function moneySave(id) {
  const next = Object.fromEntries(COINS.map(([k]) => [k, Math.max(0, Math.floor(Number(document.getElementById("m-" + k)?.value) || 0))]));
  ui.moneyEdit = null;
  updateRec(id, (s) => { s.money = next; }, `Деньги: ${moneyText(next)}`);
}
function renderMoney(c, rec) {
  const can = canEditConds(rec), rid = esc(rec.id), edit = can && ui.moneyEdit === rec.id;
  const pills = COINS.map(([k, ru]) => (edit
    ? `<label class="pill"><input id="m-${k}" type="number" min="0" class="qty" value="${Number(c.money[k]) || 0}"/> ${ru}</label>`
    : `<span class="pill">${Number(c.money[k]) || 0} ${ru}</span>`)).join(" ");
  const same = COINS.every(([k]) => (Number(c.money[k]) || 0) === (Number(c.pbMoney?.[k]) || 0));
  return `<div class="card"><div class="title-row"><div class="wname">Деньги</div>
      ${!can ? "" : edit ? `<span><button class="mini on" data-action="money-save" data-rec="${rid}">Сохранить</button> <button class="mini" data-action="money-edit" data-rec="${rid}">✕</button></span>`
        : `<button class="mini" data-action="money-edit" data-rec="${rid}" title="Вписать точные суммы">✎</button>`}</div>
    <div class="pills">${pills}</div>
    ${can && !edit ? `<div class="custom money-op"><input id="mAmt" type="number" min="1" placeholder="Сколько" class="qty"/>
      <select id="mCoin">${COINS.map(([k, ru]) => `<option value="${k}" ${(ui.moneyCoin || "gp") === k ? "selected" : ""}>${ru}</option>`).join("")}</select>
      <button data-action="money-add" data-rec="${rid}">+ Получить</button><button data-action="money-sub" data-rec="${rid}">− Потратить</button></div>` : ""}
    ${rec.st.money && !same ? `<div class="muted small">В Pathbuilder: ${esc(moneyText(c.pbMoney))}. Мод хранит свою сумму, обновление билда её не меняет.
      ${can ? `<button class="mini" data-action="money-reset" data-rec="${rid}">Взять из Pathbuilder</button>` : ""}</div>` : ""}</div>`;
}

/** Форма «Добавить оружие, доспех или щит» */
function renderGearAdd(rec) {
  if (!canEditConds(rec)) return "";
  loadGear(() => { try { render(); } catch { /* интерфейс ещё не готов */ } });
  const rid = esc(rec.id);
  return `<div class="card gear-add"><div class="wname">Добавить оружие, доспех или щит</div>
    <div class="custom"><input id="gearName" list="gearList" autocomplete="off" placeholder="Longsword, Chain Mail, Стальной щит…"/>
      <input id="gearQty" type="number" min="1" value="1" class="qty" title="Количество (для оружия)"/></div>
    <datalist id="gearList">${gearOptions().map(([n, l]) => `<option value="${esc(n)}">${esc(l)}</option>`).join("")}</datalist>
    <div class="custom"><select id="gearPot" title="Руна мощи (для щита не нужна)"><option value="0">Без мощи</option><option value="1">+1</option><option value="2">+2</option><option value="3">+3</option></select>
      <select id="gearGrade" title="Оружие: разящая руна (кости урона). Доспех: руна стойкости (спасброски)"><option value="0">Без разящей / стойкости</option><option value="1">Обычная</option><option value="2">Большая (greater)</option><option value="3">Высшая (major)</option></select>
      <button data-action="gear-add" data-rec="${rid}">Добавить</button></div>
    <div class="muted small">Атака, урон, признаки и КБ посчитаются сами. Можно вписать сразу с рунами: «+1 Striking Longsword», «Steel Shield (Minor Reinforcing)».</div></div>`;
}

/** Передать вещь другому персонажу: у отдающего убывает, у получателя прибавляется — одной записью */
function giveItem(fromId, kind, name) {
  const from = roster[fromId];
  const toId = document.getElementById("giveTo")?.value;
  const to = roster[toId];
  const c = charOf(from);
  if (!from || !to || !c || !canEditConds(from)) return;
  const b = getBuild(fromId)?.build || {};
  const q = Math.max(1, parseInt(document.getElementById("giveQty")?.value, 10) || 1);
  let label = name, ok = false;
  oneWrite(() => {
    if (kind === "gear") {
      const item = gearList(c, from).find((x) => x.name === name);
      if (!item || item.qty < 1) return;
      const n = Math.min(q, item.qty), next = item.qty - n;
      label = `${name} ×${n}`;
      updateRec(fromId, (s) => {
        s.inv ||= {};
        s.inv[name] = item.extra ? { b: null, q: next, x: 1 } : { b: item.base, q: next };
        if (item.extra && !next) delete s.inv[name];
        if (!item.extra && next === item.base) delete s.inv[name];
      }, `Передано ${to.name}: ${label}`, { item: name, d: -n });
      const tc = charOf(to);
      const have = tc && gearList(tc, to).find((x) => x.name.toLowerCase() === name.toLowerCase());
      updateRec(toId, (s) => {
        s.inv ||= {};
        if (have && !have.extra) s.inv[have.name] = { b: have.base, q: have.qty + n };
        else s.inv[have?.name || name] = { b: null, q: (have?.qty || 0) + n, x: 1 };
      }, `Получено от ${from.name}: ${label}`, { item: name, d: n });
      ok = true;
    } else if (kind === "weapon" || kind === "rweapon") {
      const w = c.weapons.find((x) => x.name === name && !x.auto && !!x.recv === (kind === "rweapon"));
      if (!w) return;
      const raw = w.recv ? (from.st.recv?.weapons || []).find((x) => (x.display || x.name) === name)
        : (b.weapons || []).find((x) => (x.display || x.name) === name);
      if (!raw) return;
      const total = w.qty || 1, n = Math.min(q, total);
      label = `${name}${n > 1 ? " ×" + n : ""}`;
      const giverStr = c.abil?.str || 0;
      updateRec(fromId, (s) => {
        if (w.recv) {
          const l = [...(s.recv?.weapons || [])]; const i = l.indexOf(l.find((x) => (x.display || x.name) === name));
          if (n >= total) l.splice(i, 1); else l[i] = { ...l[i], qty: total - n };
          s.recv = { ...s.recv, weapons: l };
        } else if (n >= total) s.gone = { ...s.gone, weapon: [...new Set([...(s.gone?.weapon || []), name])] };
        else s.wqty = { ...s.wqty, [name]: total - n };
      }, `Передано ${to.name}: ${label}`);
      const gift = { ...raw, qty: n, recv: 1, own: undefined, from: from.name, ab: w.ability || "str",
        sd: raw.sd ?? (w.recv ? false : giverStr > 0 && w.dmgBonus >= giverStr), attack: undefined, damageBonus: undefined };
      updateRec(toId, (s) => { s.recv = { ...s.recv, weapons: [...(s.recv?.weapons || []), gift] }; }, `Получено от ${from.name}: ${label}`);
      ok = true;
    } else if (kind === "armor") {
      const a = c.armor.find((x) => x.name === name);
      if (!a) return;
      const raw = a.recv ? (from.st.recv?.armor || []).find((x) => (x.display || x.name) === name)
        : (b.armor || []).find((x) => (x.display || x.name) === name);
      if (!raw) return;
      updateRec(fromId, (s, r) => {
        dropArmor(s, r, raw);
        if (a.recv) s.recv = { ...s.recv, armor: (s.recv?.armor || []).filter((x) => (x.display || x.name) !== name) };
        else s.gone = { ...s.gone, armor: [...new Set([...(s.gone?.armor || []), name])] };
      }, `Передано ${to.name}: ${name}`);
      updateRec(toId, (s) => { s.recv = { ...s.recv, armor: [...(s.recv?.armor || []), { ...raw, worn: false, recv: 1, own: undefined, from: from.name }] }; }, `Получено от ${from.name}: ${name}`);
      ok = true;
    }
  });
  if (!ok) return notify("Не удалось передать: вещь не найдена", "WARNING");
  ui.give = null;
  sendRollFor(from, `🎁 ${from.name} передаёт ${to.name}: ${label}`, "SUCCESS");
}

/** Строка выбора получателя под вещью */
function giveRow(rec, kind, name, max) {
  if (!(ui.give && ui.give.rec === rec.id && ui.give.kind === kind && ui.give.name === name)) return "";
  const others = Object.values(roster).filter((r) => r.id !== rec.id && r.sum).sort(byName);
  if (!others.length) return `<div class="give-row muted small">В комнате нет других персонажей</div>`;
  return `<div class="give-row custom">
    <select id="giveTo">${others.map((r) => `<option value="${esc(r.id)}">${esc(r.name)}${r.ownerName ? ` (${esc(r.ownerName)})` : ""}</option>`).join("")}</select>
    ${max > 1 ? `<input id="giveQty" type="number" min="1" max="${max}" value="1" class="qty" title="Сколько передать"/>` : ""}
    <button data-action="give-do" data-rec="${esc(rec.id)}" data-kind="${kind}" data-name="${esc(name)}">Передать</button>
    <button class="mini" data-action="give-cancel">✕</button></div>`;
}
const giveBtn = (rec, kind, name) => canEditConds(rec)
  ? `<button class="mini" data-give="${kind}|${esc(name)}" data-rec="${esc(rec.id)}" title="Передать другому персонажу">🎁</button>` : "";

function invDelete(id, name) {
  updateRec(id, (s) => { if (s.inv) delete s.inv[name]; }, `Снаряжение: убрано ${name}`);
}

function renderBulk(c, rec) {
  const b = bulkSummary(charOf(rec), gearList(charOf(rec), rec));
  if (!b) return "";
  const rid = esc(rec.id);
  const pct = Math.min(100, (b.bulk / Math.max(1, b.max)) * 100);
  const state = b.state === "over" ? `<b class="bad">больше максимума — нести нельзя</b>`
    : b.state === "enc" ? `<b class="bad">Перегружен</b> <span class="muted small">(Неуклюжесть 1, скорость −10 фт)</span>` : `<span class="ok">в норме</span>`;
  const open = ui.bulkOpen === rec.id;
  return `<div class="card bulk"><div class="title-row"><div class="wname" title="По правилам лёгкие предметы (0,1) считаются по 10 штук = 1 Вес: для предела учитывается ${b.bulk}">Нагрузка: ${fmtBulk(b.total10)} / ${b.limit}
      <span class="muted small">(максимум ${b.max})</span></div>
      <button class="mini" data-action="bulk-open" data-rec="${rid}">${open ? "Скрыть" : "Подробно"}</button></div>
    <div class="hpbar small bulkbar ${b.state}"><div class="fill" style="width:${pct}%"></div><span>${state}</span></div>
    <label class="muted small"><input type="checkbox" data-action="bulk-auto" data-rec="${rid}" ${rec.st.bulkOff ? "" : "checked"} ${canEditConds(rec) ? "" : "disabled"}/>
      автоматически ставить «Перегружен»</label>
    ${open ? `<div class="bulk-rows">${b.rows.map((r) => `<div class="feat"><span class="lvl">${r.qty}×</span>${esc(r.name)} <span class="muted small">${esc(r.kind)}</span><span class="sp"></span>${r.qty > 1 && !r.ammo ? `${fmtBulk(r.each)} × ${r.qty} = ` : ""}${esc(fmtBulk(r.t))}</div>`).join("")}
      ${b.unknown.length ? `<div class="muted small">Вес не найден (не учтён): ${esc(b.unknown.join(", "))}</div>` : ""}
      <div class="muted small">Предел: 5 + Сила, максимум: 10 + Сила. Лёгкий предмет (L) = 0,1; по правилам 10 лёгких = 1 Вес. Рюкзак и сумки не учитываются.</div></div>` : ""}
  </div>`;
}

const ARMOR_PROF = { unarmored: "без доспеха", light: "лёгкий доспех", medium: "средний доспех", heavy: "тяжёлый доспех", shield: "щит" };
const RES_RU = { resilient: "стойкости", "greater resilient": "стойкости (большая)", "major resilient": "стойкости (высшая)" };

/** Доспехи и щиты: что пришло из Pathbuilder и что из этого понял мод */
function renderArmorBlock(c, rec) {
  const st = rec.st.shield;
  const sh = shieldStats(charOf(rec), st);
  const found = detectShields(charOf(rec));
  const isShield = (a) => a.prof === "shield" || found.includes(a.baseName) || shieldKnown(a.baseName);
  const rows = c.armor.map((a) => {
    const shield = isShield(a);
    const bits = [];
    if (a.pot && !shield) bits.push(`руна мощи +${a.pot}`);
    if (a.pot && shield) bits.push(`число «мощи» ${a.pot} → руна укрепления`);
    if (a.res) bits.push(RES_RU[String(a.res).toLowerCase()] ? `руна ${RES_RU[String(a.res).toLowerCase()]}` : `руна: ${a.res}`);
    for (const r of a.runes) bits.push(`руна: ${r}`);
    if (/reinforcing|rune/i.test(a.name) && a.name !== a.baseName) bits.push(`руна в названии: ${a.name}`);
    return `<div class="feat armor-row">
      <div class="title-row"><div>${refBtn(a.baseName, { kind: "item", label: (shield ? "🛡 " : "") + a.name })}
        <span class="muted small">· ${esc(ARMOR_PROF[a.prof] || a.prof || (shield ? "щит" : "доспех"))}${a.worn ? " · надет" : ""}</span></div>
        <span>${giveBtn(rec, "armor", a.name)}${canEditConds(rec) && a.recv ? `<button class="mini" data-recv-del="armor|${esc(a.name)}" data-rec="${esc(rec.id)}" title="Удалить">×</button>` : ""}${canEditConds(rec) && !a.recv ? `<button class="mini" data-gone="armor|${esc(a.name)}" data-rec="${esc(rec.id)}" title="Убрать (можно вернуть внизу вкладки)">×</button>` : ""}</span></div>
      ${a.recv ? `<div class="muted small">${a.own ? "добавлено в моде" : `получено от ${esc(a.from)}`}</div>` : ""}
      ${canEditConds(rec) ? (shield
        ? (sh?.name === shieldBase(a.baseName) ? `<div class="small ok">✓ используется</div>` : `<button class="mini" data-sh-pick="${esc(shieldBase(a.baseName) || a.baseName)}" data-rec="${esc(rec.id)}">Взять этот щит</button>`)
        : `<button class="mini ${a.worn ? "on" : ""}" data-wear="${a.worn ? 0 : 1}|${esc(a.name)}" data-rec="${esc(rec.id)}" title="КБ, спасброски и скорость пересчитаются">${a.worn ? "Снять" : "Надеть"}</button>`) : ""}
      ${giveRow(rec, "armor", a.name, 1)}
      <div class="small">${bits.length ? esc(bits.join(" · ")) : `<span class="muted">рун нет</span>`}</div>
      <details class="raw" ${a.recv ? "hidden" : ""}><summary class="muted small">данные экспорта</summary><code>${esc(a.raw)}</code></details>
    </div>`;
  });
  // Щит, найденный не в доспехах (в снаряжении или оружии)
  const elsewhere = found.filter((n) => !c.armor.some((a) => a.baseName === n));
  for (const n of elsewhere) rows.push(`<div class="feat armor-row"><div>${refBtn(n, { kind: "item", label: "🛡 " + n })}
    <span class="muted small">· щит (найден в снаряжении)</span></div></div>`);
  const shieldInfo = sh
    ? `<div class="status small">Мод использует щит <b>${esc(sh.name)}</b>: +${sh.ac} КБ, твёрдость ${sh.h}, ОЗ ${sh.hp}, ПП ${sh.bt}.
        ${sh.runeGrade ? `Руна укрепления: ${esc(RU_GRADE[sh.runeGrade])}${sh.runeManual ? " (выбрана вручную)" : " (из билда)"}.` : "Руна укрепления не найдена — её можно выбрать через ✎ на карточке щита (вкладка «Лист»)."}</div>`
    : c.shield ? `<div class="status small">Щит даёт +${c.shield} к КБ, но какой это щит, не понятно — выберите его на вкладке «Лист».</div>` : "";
  if (!rows.length && !shieldInfo) return "";
  return `<div class="card"><div class="wname">Доспехи и щиты</div>
    ${rows.join("") || `<span class="muted small">В экспорте нет доспехов</span>`}
    ${shieldInfo}
    <div class="muted small">КБ ${charOf(rec).ac} (без поднятого щита и состояний) — ${rec.st.wear ? (rec.st.wear.n ? `посчитан модом по доспеху «${esc(rec.st.wear.n)}»` : "посчитан модом без доспеха") : "из Pathbuilder"}.</div>
  </div>`;
}

/** Оружие в инвентаре (кулак — не вещь, его не показываем) */
function renderWeaponsGear(c, rec) {
  const ws = (charOf(rec).weapons || []).filter((w) => !w.auto);
  if (!ws.length) return "";
  const can = canEditConds(rec), rid = esc(rec.id);
  return `<div class="card"><div class="wname">Оружие</div>${ws.map((w) => `<div class="feat inv"><span class="lvl">${w.qty || 1}×</span>
    ${refBtn(w.baseName || w.name, { kind: "item", label: w.name })}${w.recv ? ` <span class="pill small" title="Атака и урон пересчитаны по вашим характеристикам и владению">${w.own ? "добавлено" : `от ${esc(w.from)}`}</span>` : ""}<span class="sp"></span>
    ${giveBtn(rec, w.recv ? "rweapon" : "weapon", w.name)}
    ${can && w.recv ? `<button class="mini" data-recv-del="weapons|${esc(w.name)}" data-rec="${rid}" title="Удалить">×</button>` : ""}${can && !w.recv ? `<button class="mini" data-gone="weapon|${esc(w.name)}" data-rec="${rid}" title="Убрать оружие (пропадёт из атак; можно вернуть внизу вкладки)">×</button>` : ""}</div>${giveRow(rec, w.recv ? "rweapon" : "weapon", w.name, w.qty || 1)}`).join("")}</div>`;
}

/** Убранные вещи — с возможностью вернуть */
function renderGone(rec) {
  const g = rec.st.gone || {};
  const rows = Object.entries(g).flatMap(([k, l]) => l.map((n) => [k, n]));
  if (!rows.length) return "";
  const can = canEditConds(rec), rid = esc(rec.id);
  return `<div class="card"><div class="wname">Убрано <span class="muted small">${rows.length}</span></div>
    ${rows.map(([k, n]) => `<div class="feat inv dim">${esc(n)} <span class="muted small">${GONE_RU[k]}</span><span class="sp"></span>
      ${can ? `<button class="mini" data-gone="${k}|${esc(n)}" data-gone-back="1" data-rec="${rid}">Вернуть</button>` : ""}</div>`).join("")}
    <div class="muted small">Убранное не учитывается в атаках, нагрузке и щите. КБ доспеха из Pathbuilder при этом не меняется: чтобы сменить доспех, нажмите «Надеть» у другого или сначала «Снять».</div></div>`;
}

function renderGear(c, rec) {
  const can = canEditConds(rec);
  const rid = esc(rec.id);
  const list = gearList(c, rec);
  const row = (it, cons) => {
    const n = esc(it.name);
    const ctrls = !can ? "" : cons
      ? `${healFormula(it.name) ? `<button class="mini heal-btn" data-heal="${n}" data-rec="${rid}" title="Выпить: бросить ${esc(healFormula(it.name))}, восстановить ОЗ и потратить 1" ${it.qty ? "" : "disabled"}>🧪 ${esc(healFormula(it.name))}</button>` : ""}
         <button class="mini" data-inv="${n}" data-inv-d="-1" data-use="1" data-rec="${rid}" title="Потратить 1 и сообщить всем" ${it.qty ? "" : "disabled"}>Исп.</button>
         <button class="mini" data-inv="${n}" data-inv-d="1" data-rec="${rid}" title="+1">+</button>`
      : `<button class="mini" data-inv="${n}" data-inv-d="-1" data-rec="${rid}" title="−1">−</button>
         <button class="mini" data-inv="${n}" data-inv-d="1" data-rec="${rid}" title="+1">+</button>`;
    const del = !can ? "" : it.extra ? `<button class="mini" data-inv-del="${n}" data-rec="${rid}" title="Удалить">×</button>`
      : `<button class="mini" data-gone="gear|${n}" data-rec="${rid}" title="Убрать из инвентаря (можно вернуть внизу вкладки)">×</button>`;
    const changed = it.base !== null && it.qty !== it.base ? ` <span class="muted small">(в билде ${it.base})</span>` : "";
    return `<div class="feat inv ${it.qty ? "" : "dim"}"><span class="lvl">${it.qty}×</span>
      ${refBtn(it.name, { kind: "item" })}${it.invested ? ` <span class="pill small">вложено</span>` : ""}${it.extra ? ` <span class="pill small">добавлено</span>` : ""}${changed}
      <span class="sp"></span>${ctrls}${it.qty ? giveBtn(rec, "gear", it.name) : ""}${del}</div>${giveRow(rec, "gear", it.name, it.qty)}`;
  };
  const cons = list.filter((it) => isConsumable(it.name));
  const rest = list.filter((it) => !isConsumable(it.name));
  const add = can
    ? `<div class="custom"><input id="invName" placeholder="Новый предмет, напр. Healing Potion (Minor)"/>
        <input id="invQty" type="number" min="1" value="1" class="qty"/><button data-action="inv-add" data-rec="${rid}">Добавить</button></div>`
    : "";
  return `${renderMoney(c, rec)}
    ${renderBulk(c, rec)}
    ${renderGearAdd(rec)}
    ${renderArmorBlock(c, rec)}
    <div class="card"><div class="wname">Расходники</div>
      ${cons.map((it) => row(it, true)).join("") || `<span class="muted small">Зелий, свитков, боеприпасов и т. п. нет</span>`}
      ${add}</div>
    ${renderWeaponsGear(c, rec)}
    <div class="card"><div class="wname">Снаряжение</div>${rest.map((it) => row(it, false)).join("") || `<span class="muted">Пусто</span>`}</div>
    ${renderGone(rec)}
    <p class="muted small">Количество из Pathbuilder меняется только здесь; если в Pathbuilder оно изменится, при обновлении билда возьмётся новое.</p>`;
}

function renderLog() {
  if (!ui.log.length) return "";
  return `<div class="log">${ui.log
    .slice(0, 4)
    .map((l) => `<div class="${l.hidden ? "hid" : ""}">${l.hidden ? "🔒 " : ""}${esc(l.text)}</div>`)
    .join("")}</div>`;
}

// ---------- бой: инициатива и действия ----------
const inCombat = (rec) => !!combat && rec?.st?.init?.enc === combat.id;

function setCombat(next) {
  combat = next;
  render();
  return setMeta({ [COMBAT_KEY]: next ?? undefined }).catch((e) => notify("Не удалось сохранить бой: " + e.message, "ERROR"));
}

function startCombat() {
  const next = { id: newId(), round: 0, turn: null, npcs: [] };
  combat = next;
  // Персонажи, выданные игрокам, сразу участвуют; инициативу бросают сами. Всё одной записью
  let update;
  batch = {};
  try {
    for (const rec of Object.values(roster)) if (rec.owner) joinCombat(rec.id);
  } finally {
    update = batch;
    batch = null;
  }
  render();
  setMeta({ ...update, [COMBAT_KEY]: next, [SESSION_KEY]: { ...session, fights: (session.fights || 0) + 1 } })
    .then(() => sendRollFor(null, "⚔ Бой! Бросайте инициативу", "WARNING"))
    .catch((e) => notify("Бой не начался: " + e.message, "ERROR"));
}

function joinCombat(id, v = null) {
  if (!combat || !roster[id]) return;
  updateRec(id, (s) => {
    s.init = { enc: combat.id, v };
    // «Защищаться» в исследовании: бой начинается с поднятым щитом
    if (s.explore === "defend" && shieldStats(charOf(roster[id]), s.shield)) s.shield = { ...s.shield, raised: true };
  });
}

const INIT_SKILLS = () => [["perception", "Восприятие"], ...SKILLS.map(([k, , ru]) => [k, ru])];

// ---------- режим исследования ----------
const EXPLORE = {
  avoid: { ru: "Избегать внимания", init: "stealth", note: "инициатива — Скрытность" },
  search: { ru: "Поиск", note: "ищет скрытое на ходу" },
  scout: { ru: "Разведка", note: "+1 обстоятельств. к инициативе всей группе" },
  defend: { ru: "Защищаться", note: "в начале боя щит уже поднят" },
  detect: { ru: "Обнаружить магию", note: "повторяет «Обнаружение магии»" },
  investigate: { ru: "Расследовать", note: "Вспомнить знание на ходу" },
  follow: { ru: "Следовать за экспертом", note: "бонус от эксперта к навыку" },
  hustle: { ru: "Спешить", note: "двойная скорость, недолго" },
  repeat: { ru: "Повторять заклинание", note: "поддерживает чары" },
};
const exploreOf = (rec) => EXPLORE[rec?.st?.explore] ? rec.st.explore : null;

/** Навык и модификатор инициативы с учётом занятия исследования и Разведки группы */
function initInfo(rec) {
  const c = sheetOf(rec);
  const ex = exploreOf(rec);
  const key = ui.initSkill?.[rec.id] || (ex && EXPLORE[ex].init) || "perception";
  const sk = key === "perception" ? { label: "Восприятие", value: c.perception.value } : c.skills.find((x) => x.key === key) || { label: "Восприятие", value: c.perception.value };
  const party = Object.values(roster).filter((r) => (combat ? r.st?.init?.enc === combat.id || r.id === rec.id : true));
  const scout = party.some((r) => exploreOf(r) === "scout") ? 1 : 0;
  return { label: sk.label + (scout ? ", разведка +1" : ""), value: sk.value + scout };
}

function renderExplore(rec) {
  const ex = exploreOf(rec);
  const rid = esc(rec.id);
  const dis = canEditConds(rec) ? "" : "disabled";
  const chips = Object.entries(EXPLORE).map(([k, v]) =>
    `<button class="chip ${ex === k ? "on" : ""}" data-explore="${rid}|${k}" ${dis} title="${esc(v.note)}">${esc(v.ru)}</button>`).join("");
  return `<div class="card explore"><div class="wname">🧭 Исследование${ex ? ` <span class="muted small">· ${esc(EXPLORE[ex].note)}</span>` : ""}</div>
    <div class="chips">${chips}</div></div>`;
}

function rollInit(id) {
  const rec = roster[id];
  const c = sheetOf(rec);
  if (!c || !combat) return notify("Нет листа персонажа", "ERROR");
  const sk = initInfo(rec);
  const mod = sk.value;
  const d = rollDie(20);
  const total = d + mod;
  addStats(id, (s) => { s.n++; s.sum += d; if (d === 20) s.n20++; if (d === 1) s.n1++; });
  updateRec(id, (s) => { s.init = { enc: combat.id, v: total }; });
  const text = `${rec.name}: инициатива (${sk.label}) — 🎲${d} ${fmtMod(mod)} = ${total}${d === 20 ? " — НАТ. 20!" : d === 1 ? " — нат. 1" : ""}`;
  logEvent("roll", text, { label: "Инициатива", d20: d, mod, total }, rec);
  sendRollFor(rec, text, d === 20 ? "SUCCESS" : d === 1 ? "ERROR" : "DEFAULT");
}

function setInit(key, raw) {
  const v = raw === "" ? null : Number(raw);
  if (v !== null && !Number.isFinite(v)) return;
  const [kind, id] = [key.slice(0, 1), key.slice(2)];
  if (kind === "c") return updateRec(id, (s) => { s.init = { enc: combat.id, v }; });
  setCombat({ ...combat, npcs: combat.npcs.map((n) => (n.id === id ? { ...n, init: v } : n)) });
}

function removeCombatant(key) {
  const [kind, id] = [key.slice(0, 1), key.slice(2)];
  if (kind === "c") updateRec(id, (s) => { delete s.init; delete s.act; });
  else setCombat({ ...combat, npcs: combat.npcs.filter((n) => n.id !== id) });
}

function addNpc() {
  const name = document.getElementById("npcName")?.value.trim();
  const raw = document.getElementById("npcInit")?.value.trim() || "";
  const count = Math.max(1, Math.min(12, parseInt(document.getElementById("npcCount")?.value, 10) || 1));
  const hidden = !!document.getElementById("npcHidden")?.checked;
  if (!name) return notify("Введите имя противника", "WARNING");
  const npcs = [];
  const rolls = [];
  for (let i = 1; i <= count; i++) {
    let init = null;
    if (/^[+-]\d+$/.test(raw)) { // модификатор — бросаем d20
      const d = rollDie(20);
      init = d + Number(raw);
      rolls.push(`🎲${d}${raw}=${init}`);
    } else if (raw !== "" && Number.isFinite(Number(raw))) init = Number(raw);
    npcs.push({ id: newId(), name: count > 1 ? `${name} ${i}` : name, init, hidden });
  }
  if (rolls.length) notify(`${name}: инициатива ${rolls.join(", ")}`);
  ui.npcDraft = null;
  setCombat({ ...combat, npcs: [...(combat.npcs || []), ...npcs] });
}

/** Начало хода персонажа: действия с учётом Ошеломлён/Замедлен/Ускорен, реакция возвращается */
function startTurn(id) {
  const rr = roster[id]?.st?.rage;
  if (rr && rr.enc === combat?.id && (combat.round || 0) - rr.round >= RAGE_ROUNDS) endRage(id, "прошла минута");
  updateRec(id, (s) => {
    s.conds ||= {};
    const a = startTurnActions(s.conds);
    if ((Number(s.conds.stunned) || 0) !== a.stunned) {
      if (a.stunned) s.conds.stunned = a.stunned; else delete s.conds.stunned;
    }
    s.act = { enc: combat.id, max: a.max, used: 0, r: false };
    if (s.shield?.raised) { s.shield.raised = false; s.shield.cover = false; }
  });
}

function nextTurn() {
  if (!combat) return;
  const order = combatants(combat, roster).filter((x) => typeof x.init === "number");
  if (!order.length) return notify("Сначала бросьте или впишите инициативу", "WARNING");
  let round = combat.round || 0;
  const idx = order.findIndex((x) => x.key === combat.turn);
  let ni;
  if (!round) { round = 1; ni = 0; }
  else { ni = idx + 1; if (ni >= order.length) { ni = 0; round++; } }
  const cur = order[ni];
  // Всё одной записью: конец хода, начало хода и смена хода
  let update;
  batch = {};
  try {
    if (combat.round && idx >= 0 && order[idx].pc) endTurn(order[idx].rec.id);
    if (cur.pc) startTurn(cur.rec.id);
  } finally {
    update = batch;
    batch = null;
  }
  combat = { ...combat, round, turn: cur.key };
  update[COMBAT_KEY] = combat;
  render();
  setMeta(update).catch((e) => notify("Не удалось сохранить бой: " + e.message, "ERROR"));
}

function renderActions(rec, banner) {
  const a = rec?.st?.act;
  if (!inCombat(rec)) return "";
  const mine = combat.round && combat.turn === "c:" + rec.id;
  const head = banner ? `<span class="muted small">${combat.round ? `Раунд ${combat.round}${mine ? " · <b class=\"ok\">ваш ход</b>" : ""}` : "Бой: бросьте инициативу"}</span>` : "";
  if (!a || a.enc !== combat.id) return banner ? `<div class="acts">${head}</div>` : "";
  const can = canEditConds(rec);
  const rid = esc(rec.id);
  const dis = can ? "" : "disabled";
  const pips = Array.from({ length: a.max }, (_, i) =>
    `<button class="act ${i < a.used ? "used" : ""}" data-act="${i}" data-rec="${rid}" ${dis} title="Действие ${i + 1}">◆</button>`).join("");
  const adj = can && banner
    ? `<button class="x" data-act-adj="-1" data-rec="${rid}" title="Убрать действие">−</button><button class="x" data-act-adj="1" data-rec="${rid}" title="Добавить действие">+</button>`
    : "";
  return `<div class="acts ${mine ? "mine" : ""}">${head}${pips || `<span class="muted small">нет действий</span>`}
    <button class="act r ${a.r ? "used" : ""}" data-react data-rec="${rid}" ${dis} title="Реакция">⟲</button>${adj}</div>`;
}

function combatRow(x, on) {
  const can = isGM() || (x.pc && x.rec.owner === ctx.playerId);
  const ini = can
    ? `<input class="ini" type="number" value="${x.init ?? ""}" data-init="${esc(x.key)}" title="Инициатива (можно вписать вручную)"/>`
    : `<span class="ini">${x.init ?? "—"}</span>`;
  const del = isGM() ? `<button class="mini" data-cb-del="${esc(x.key)}" title="Убрать из боя">×</button>` : "";
  if (!x.pc) {
    const eye = isGM() ? `<button class="mini" data-npc-hide="${esc(x.npc.id)}" title="${x.hidden ? "Скрыт от игроков" : "Виден игрокам"}">${x.hidden ? "🙈" : "👁"}</button>` : "";
    return `<div class="cb-row npc ${on ? "on" : ""}">${ini}<div class="cb-main"><b>${esc(x.name)}</b></div>${eye}${del}</div>`;
  }
  const opts = INIT_SKILLS().map(([k, l]) => `<option value="${k}" ${(ui.initSkill?.[x.rec.id] || (exploreOf(x.rec) && EXPLORE[exploreOf(x.rec)].init) || "perception") === k ? "selected" : ""}>${esc(l)}</option>`).join("");
  const roll = can ? `<select class="ini-skill" data-init-skill="${esc(x.rec.id)}" title="Чем бросать инициативу">${opts}</select>
    <button class="mini" data-init-roll="${esc(x.rec.id)}" title="Бросить инициативу">🎲</button>` : "";
  const ct = condText(x.rec);
  return `<div class="cb-row pc ${on ? "on" : ""}">${ini}<div class="cb-main"><b>${esc(x.name)}</b>
      ${healthHtml(x.rec)}${ct ? `<div class="muted small">${esc(ct)}</div>` : ""}${renderActions(x.rec, false)}</div>
    <div class="cb-side">${roll}${del}</div></div>`;
}

function renderCombat() {
  if (!combat) {
    return isGM()
      ? `<div class="card"><p>Боя нет.</p><button data-action="combat-start">⚔ Начать бой</button>
          <p class="muted small">Персонажи, выданные игрокам, попадут в бой сами, остальных можно добавить.
          Инициативу бросают кнопкой «Инициатива» на листе или здесь (можно выбрать навык, например Скрытность).</p></div>`
      : `<p class="muted">Сейчас нет боя.</p>`;
  }
  const order = combatants(combat, roster);
  const cur = order.find((x) => x.key === combat.turn);
  const curName = !cur ? "" : cur.hidden && !isGM() ? "противник" : cur.name;
  const canNext = isGM() || (cur?.pc && cur.rec.owner === ctx.playerId);
  const rows = order.filter((x) => isGM() || !x.hidden).map((x) => combatRow(x, combat.round && x.key === combat.turn)).join("");
  const mineOut = visible().filter((r) => !inCombat(r) && charOf(r));
  const join = !isGM() && mineOut.length
    ? mineOut.map((r) => `<button data-init-roll="${esc(r.id)}">🎲 Инициатива: ${esc(r.name)}</button>`).join(" ")
    : "";
  const out = Object.values(roster).filter((r) => !inCombat(r)).sort(byName);
  const gmForms = isGM()
    ? `<div class="card"><div class="wname">Противники и NPC</div>
        <div class="custom"><input id="npcName" placeholder="Имя, напр. Гоблин"/>
          <input id="npcInit" class="qty" placeholder="+7 / 15" title="+7 — бросить d20+7; 15 — готовое значение"/>
          <input id="npcCount" class="qty" type="number" min="1" max="12" value="1" title="Сколько"/></div>
        <div class="row-actions"><label class="toggle"><input type="checkbox" id="npcHidden"/> скрыть от игроков</label>
          <button data-action="npc-add">Добавить</button></div>
        ${out.length ? `<div class="custom"><select id="cbAddChar">${out.map((r) => `<option value="${esc(r.id)}">${esc(r.name)}</option>`).join("")}</select>
          <button data-action="cb-add-char">Добавить персонажа</button></div>` : ""}
      </div>`
    : "";
  return `<div class="session-row"><b>${combat.round ? `Раунд ${combat.round}` : "Подготовка"}</b>
      <span class="muted small">${combat.round ? `ход: ${esc(curName)}` : "бросайте инициативу"}</span></div>
    <div class="row-actions">
      ${isGM() && !combat.round ? `<button data-action="combat-next">▶ Первый ход</button>` : ""}
      ${combat.round && canNext ? `<button data-action="combat-next">${isGM() ? "⏭ Следующий ход" : "✔ Завершить ход"}</button>` : ""}
      ${isGM() ? `<button class="danger" data-action="combat-end">Завершить бой</button>` : ""}
    </div>
    ${join ? `<div class="row-actions">${join}</div>` : ""}
    <div class="cb-list">${rows || `<p class="muted">Участников пока нет.</p>`}</div>
    <p class="muted small">При передаче хода: у закончившего снижается «Испуган» и бросается продолжительный урон,
      у начинающего восстанавливаются действия (с учётом Ошеломлён/Замедлен/Ускорен) и реакция. При равной инициативе противники ходят первыми.</p>
    ${gmForms}`;
}

// ---------- группа: таблица и отчёт ----------
function renderPartyTable(list) {
  const cs = list.map((r) => ({ r, c: sheetOf(r), e: effSummary(r) })).filter((x) => x.c);
  if (!cs.length) return `<p class="muted">Нет загруженных листов.</p>`;
  const short = (n) => esc(n.split(/\s+/)[0].slice(0, 9));
  const rows = [
    ["ОЗ", (x) => ({ v: x.r.st.hp, t: `${x.r.st.hp}/${x.e.hpMax}` })],
    ["КБ", (x) => ({ v: x.c.ac, t: x.c.ac })],
    ["Восприятие", (x) => ({ v: x.c.perception.value, t: fmtMod(x.c.perception.value), r: x.c.perception.rank })],
    ["Стойкость", (x) => ({ v: x.c.saves.fortitude.value, t: fmtMod(x.c.saves.fortitude.value), r: x.c.saves.fortitude.rank })],
    ["Реакция", (x) => ({ v: x.c.saves.reflex.value, t: fmtMod(x.c.saves.reflex.value), r: x.c.saves.reflex.rank })],
    ["Воля", (x) => ({ v: x.c.saves.will.value, t: fmtMod(x.c.saves.will.value), r: x.c.saves.will.rank })],
    ["КС класса", (x) => ({ v: x.c.classDC, t: x.c.classDC })],
    ["Скорость", (x) => ({ v: x.c.speed, t: x.c.speed })],
    null,
    ...SKILLS.map(([k, , ru]) => [ru, (x) => { const s = x.c.skills.find((q) => q.key === k); return { v: s.value, t: fmtMod(s.value), r: s.rank }; }]),
  ];
  const lores = [...new Set(cs.flatMap((x) => x.c.skills.filter((s) => s.lore).map((s) => s.key)))].sort();
  if (lores.length) {
    rows.push(null);
    for (const k of lores) rows.push([skillLabel(k), (x) => { const s = x.c.skills.find((q) => q.key === k); return s ? { v: s.value, t: fmtMod(s.value), r: s.rank } : { v: -99, t: "—" }; }]);
  }
  const body = rows.map((row) => {
    if (!row) return `<tr class="sep"><td colspan="${cs.length + 1}"></td></tr>`;
    const [label, fn] = row;
    const vals = cs.map(fn);
    const best = Math.max(...vals.map((v) => v.v));
    const tie = vals.filter((v) => v.v === best).length === vals.length;
    return `<tr><th>${esc(label)}</th>${vals.map((v) =>
      `<td class="${!tie && v.v === best && label !== "ОЗ" ? "best" : ""} ${v.r === 0 ? "dim" : ""}" ${v.r !== undefined ? `title="${PROF_NAMES[v.r] || ""}"` : ""}>${v.t}</td>`).join("")}</tr>`;
  }).join("");
  return `<div class="card ptable-wrap"><table class="ptable">
      <tr><th></th>${cs.map((x) => `<th title="${esc(x.r.name)}">${short(x.r.name)}</th>`).join("")}</tr>${body}</table>
    <div class="muted small">С учётом состояний. Зелёным — лучший в группе; бледно — без обучения.</div></div>`;
}

async function buildReport() {
  ui.report = { text: "Собираю отчёт…" };
  render();
  const n = String(session.n);
  const out = [];
  const started = session.started ? new Date(session.started) : null;
  out.push(`Сессия №${n}${started ? ` — начало ${started.toLocaleDateString("ru")} ${started.toLocaleTimeString("ru", { hour: "2-digit", minute: "2-digit" })}` : ""}`);
  if (session.fights) out.push(`Боёв: ${session.fights}`);
  let events = null;
  if (cloudOn()) {
    try { events = await listSessionEventsCloud(n); }
    catch (e) { out.push(`(история из облака недоступна: ${e.message})`); }
  } else out.push("(подключите облачную базу — тогда в отчёте будут урон, лечение, состояния и предметы)");

  const recs = Object.values(roster)
    .filter((r) => r.owner || stats[r.id]?.s === session.n || events?.some((e) => e.charId === r.id))
    .sort(byName);
  for (const rec of recs) {
    out.push("");
    out.push(`▸ ${rec.name} (${rec.className} ${rec.level})${rec.ownerName ? ` — ${rec.ownerName}` : ""}`);
    const st = stats[rec.id];
    if (st && st.s === session.n && st.n) {
      out.push(`  Броски d20: ${st.n}, среднее ${(st.sum / st.n).toFixed(1)}, нат.20 ×${st.n20}, нат.1 ×${st.n1}` +
        (st.de ? `; кубы урона и лечения ${Math.round((st.ds / st.de) * 100)}% от среднего` : ""));
    }
    const ev = (events || []).filter((e) => e.charId === rec.id);
    if (ev.length) {
      let dealt = 0, crits = 0, best = null, taken = 0, healed = 0, recov = 0;
      const conds = new Set(), items = new Map(), builds = [];
      for (const e of ev) {
        const d = e.data || {};
        if (e.kind === "roll") {
          if (String(d.label || "").startsWith("урон ")) { dealt += Number(d.total) || 0; if (d.crit) crits++; }
          else if (typeof d.total === "number" && (!best || d.total > best.total)) best = d;
        }
        if (e.kind === "state") {
          if (d.kind === "dmg") taken += Number(d.n) || 0;
          if (d.kind === "heal") healed += Number(d.n) || 0;
          if (d.item && d.use) items.set(d.item, (items.get(d.item) || 0) - d.d);
          const m = /^Состояние: (.+?)(?: →|$)/.exec(e.text || "");
          if (m) conds.add(m[1].replace(/ \d+$/, ""));
          if (/^Проверка восстановления/.test(e.text || "")) recov++;
        }
        if (e.kind === "build") builds.push(e.text);
      }
      const bits = [];
      if (dealt) bits.push(`урон по броскам ${dealt}${crits ? ` (критов ${crits})` : ""}`);
      if (taken) bits.push(`получено урона ${taken}`);
      if (healed) bits.push(`вылечено ${healed}`);
      if (bits.length) out.push("  " + bits.join(", "));
      if (best) out.push(`  Лучший бросок: ${best.label} — ${best.total} (🎲${best.d20})`);
      if (recov) out.push(`  Был при смерти: проверок восстановления ${recov}`);
      if (conds.size) out.push(`  Состояния: ${[...conds].join(", ")}`);
      if (items.size) out.push(`  Потрачено: ${[...items].map(([k, v]) => `${k} ×${v}`).join(", ")}`);
      for (const b of builds) out.push(`  Билд: ${b}`);
    }
    const ct = condText(rec);
    out.push(`  Сейчас: ОЗ ${rec.st.hp}/${effSummary(rec).hpMax}, очки героя ${rec.st.hero ?? 1}${ct ? `, ${ct}` : ""}`);
  }
  ui.report = { text: out.join("\n") };
  render();
}

function renderReport() {
  return `<div class="card report"><div class="title-row"><b>Отчёт о сессии</b>
      <span><button class="mini" data-action="report-copy">Копировать</button>
      <button class="mini" data-action="report-close">×</button></span></div>
    <textarea id="reportText" readonly rows="12">${esc(ui.report.text)}</textarea></div>`;
}

async function copyReport() {
  const el = document.getElementById("reportText");
  try {
    await navigator.clipboard.writeText(ui.report.text);
  } catch {
    el.select();
    document.execCommand("copy");
  }
  notify("Отчёт скопирован", "SUCCESS");
}

// ---------- состояния ----------
const canEditConds = (rec) => isGM() || rec?.owner === ctx.playerId;

function renderCondBar(rec, where) {
  const conds = rec.st?.conds || {};
  const all = expand(conds);
  const editable = canEditConds(rec);
  const keys = ORDER.filter((k) => all[k]);
  if (!keys.length && (!editable || where === "party" && !isGM())) return "";
  const chips = keys.map((k) => {
    const def = CONDITIONS[k];
    const own = conds[k] !== undefined;
    const tip = esc(def.desc) + (own ? "" : esc(" (следует из другого состояния)"));
    if (!own) return `<span class="cond implied" title="${tip}">${esc(condLabel(k, all[k]))}</span>`;
    const ctrls = editable
      ? (def.valued ? `<button class="x" data-cond-dec="${k}" data-rec="${esc(rec.id)}" title="Уменьшить">−</button><button class="x" data-cond-inc="${k}" data-rec="${esc(rec.id)}" title="Увеличить">+</button>` : "") +
        `<button class="x" data-cond-del="${k}" data-rec="${esc(rec.id)}" title="Снять">×</button>`
      : "";
    return `<span class="cond ${def.group}" title="${tip}">${esc(condLabel(k, conds[k]))}${ctrls}</span>`;
  }).join("");
  const extra = [];
  if (editable && (conds.frightened || conds.persistent) && !(inCombat(rec) && combat.round)) extra.push(`<button class="mini" data-action="end-turn" data-rec="${esc(rec.id)}" title="Испуг −1, продолжительный урон и проверка КС 15">Конец хода</button>`);
  if (editable && conds.dying) extra.push(`<button class="mini danger" data-action="recovery" data-rec="${esc(rec.id)}" title="Чистая проверка КС 10 + «При смерти»">Проверка восстановления</button>`);
  const add = editable ? `<button class="mini" data-action="cond-pick" data-rec="${esc(rec.id)}">＋ Состояние</button>` : "";
  const picker = ui.condPick === rec.id + ":" + where ? renderCondPicker(rec, where) : "";
  return `<div class="condbar ${where}">${chips}${extra.join("")}${add}</div>${picker}`;
}

function renderCondPicker(rec, where) {
  const conds = rec.st?.conds || {};
  const btn = (k) => {
    const def = CONDITIONS[k];
    const on = conds[k] !== undefined;
    return `<button class="cpick ${on ? "on" : ""}" data-cond-add="${k}" data-rec="${esc(rec.id)}" title="${esc(def.desc)}">${esc(def.name)}${def.valued && on ? " " + conds[k] : ""}</button>`;
  };
  const group = (g) => ORDER.filter((k) => CONDITIONS[k].group === g).map(btn).join("");
  return `<div class="card picker ${where}">
    <div class="title-row"><b>Состояния: ${esc(rec.name)}</b><button class="mini" data-action="cond-pick" data-rec="${esc(rec.id)}">Готово</button></div>
    <div class="muted small">Наведите на состояние, чтобы прочитать правило. Повторное нажатие на состояние со значением увеличивает его.</div>
    <div class="cgroup"><span class="muted small">Со значением</span>${group("num")}</div>
    <div class="cgroup"><span class="muted small">Без значения</span>${group("flag")}</div>
    <div class="cgroup"><span class="muted small">Смерть</span>${group("death")}</div>
    <div class="custom"><input id="pers-${esc(rec.id)}" placeholder="Продолжительный урон, напр. 1d6 огонь"/>
      <button data-action="pers-add" data-rec="${esc(rec.id)}">Добавить</button></div>
  </div>`;
}

/** Урон по персонажу с учётом временных ОЗ и перехода в «При смерти» */
function applyDamage(s, rec, n) {
  let rest = n;
  if (s.temp) { const t = Math.min(s.temp, rest); s.temp -= t; rest -= t; }
  s.hp = Math.max(0, s.hp - rest);
  s.conds ||= {};
  if (s.hp === 0 && rest > 0) {
    if (!s.conds.dying) {
      s.conds.dying = 1 + (s.conds.wounded || 0);
      if (s.rage) {
        if (s.rage.temp) s.temp = 0;
        s.rageCd = { enc: s.rage.enc, round: combat?.round || 0 };
        delete s.rage;
        notify(`${rec.name}: ярость закончилась (без сознания)`, "WARNING");
      }
      notify(`${rec.name}: 0 ОЗ — без сознания, «При смерти ${s.conds.dying}»`, "ERROR");
    } else {
      s.conds.dying += 1; // урон по умирающему
      notify(`${rec.name}: урон при смерти — «При смерти ${s.conds.dying}»`, "ERROR");
    }
    checkDeath(s, rec);
  }
}
function checkDeath(s, rec) {
  const limit = deathLimit(rec, s.conds);
  if (s.conds.dying >= limit) notify(`☠ ${rec.name} погибает («При смерти ${s.conds.dying}», предел ${limit})`, "ERROR");
}
/** Лечение выводит из «При смерти»: «Ранен» +1 */
function afterHeal(s) {
  if (s.hp > 0 && s.conds?.dying) {
    delete s.conds.dying;
    s.conds.wounded = (s.conds.wounded || 0) + 1;
    delete s.conds.unconscious;
    s.conds.prone = 1; // очнувшись, персонаж остаётся лежать ничком
  }
}

function changeCond(id, key, op) {
  const rec = roster[id];
  if (!rec || !canEditConds(rec)) return;
  const def = CONDITIONS[key];
  let before = rec.st.conds?.[key];
  updateRec(id, (s) => {
    s.conds ||= {};
    const cur = s.conds[key];
    if (op === "del") delete s.conds[key];
    else if (!def.valued) s.conds[key] = cur ? cur : 1;
    else {
      const next = Math.max(0, (Number(cur) || 0) + (op === "dec" ? -1 : 1));
      if (next) s.conds[key] = next; else delete s.conds[key];
      // Истощение: теряются ОЗ = уровень × прирост, максимум уменьшается
      if (key === "drained" && next > (Number(cur) || 0)) s.hp = Math.max(0, s.hp - rec.level * (next - (Number(cur) || 0)));
      if (key === "dying" && next) checkDeath(s, rec);
    }
    const max = effSummary({ ...rec, st: s }).hpMax;
    if (s.hp > max) s.hp = max;
  }, (s) => {
    const now = s.conds[key];
    if (now === undefined) return `Состояние снято: ${condLabel(key, before)}`;
    return before === undefined ? `Состояние: ${condLabel(key, now)}` : `Состояние: ${condLabel(key, before)} → ${now}`;
  });
}

function endTurn(id) {
  const rec = roster[id];
  if (!rec) return;
  const lines = [];
  const flats = []; // чистые проверки DC 15 — тоже d20 для статистики
  updateRec(id, (s) => {
    s.conds ||= {};
    if (s.conds.frightened) {
      s.conds.frightened -= 1;
      lines.push(s.conds.frightened ? `Испуган → ${s.conds.frightened}` : "Испуг прошёл");
      if (!s.conds.frightened) delete s.conds.frightened;
    }
    if (s.conds.persistent) {
      const keep = [];
      for (const part of String(s.conds.persistent).split(",").map((x) => x.trim()).filter(Boolean)) {
        const f = leadingFormula(part);
        const r = f && rollFormula(f);
        const dmg = r ? r.total : 0;
        if (dmg) applyDamage(s, rec, dmg);
        const flat = rollDie(20);
        flats.push(flat);
        const ended = flat >= 15;
        lines.push(`${part}: урон ${dmg}${r ? ` (${r.text})` : ""}, проверка 🎲${flat} — ${ended ? "эффект закончился" : "продолжается"}`);
        if (!ended) keep.push(part);
      }
      if (keep.length) s.conds.persistent = keep.join(", "); else delete s.conds.persistent;
    }
    if (s.rage?.opt) {
      const c = charOf(rec);
      const self = c ? rageSelfDamage(c, instinctOf(c, rec)) : 0;
      if (self) { applyDamage(s, rec, self); lines.push(`гниющая ярость: ${self} урона себе`); }
    }
  }, () => (lines.length ? `Конец хода: ${lines.join("; ")}` : null));
  if (flats.length) logEvent("roll", `${rec.name}: чистые проверки продолжительного урона — 🎲${flats.join(", 🎲")}`, { label: "Продолжительный урон (DC 15)", ...statD20(rec, flats) }, rec);
  if (lines.length) sendRollFor(rec, `${rec.name}: конец хода — ${lines.join("; ")}`);
}

function recoveryCheck(id) {
  const rec = roster[id];
  if (!rec?.st?.conds?.dying) return;
  const dying = rec.st.conds.dying;
  const dc = 10 + dying;
  const d = rollDie(20);
  let deg = d >= dc + 10 ? 3 : d >= dc ? 2 : d <= dc - 10 ? 0 : 1;
  if (d === 20) deg = Math.min(3, deg + 1);
  if (d === 1) deg = Math.max(0, deg - 1);
  const delta = [2, 1, -1, -2][deg];
  const names = ["критический провал", "провал", "успех", "критический успех"];
  let result = "";
  updateRec(id, (s) => {
    const next = s.conds.dying + delta;
    if (next <= 0) {
      delete s.conds.dying;
      s.conds.wounded = (s.conds.wounded || 0) + 1;
      s.conds.unconscious = 1; // стабилизирован, но без сознания при 0 ОЗ
      result = `стабилизирован (Ранен ${s.conds.wounded}), без сознания`;
    } else {
      s.conds.dying = next;
      result = `При смерти ${next}`;
      checkDeath(s, rec);
    }
  }, () => `Проверка восстановления: 🎲${d} против КС ${dc} — ${names[deg]}, ${result}`);
  logEvent("roll", `${rec.name}: проверка восстановления — 🎲${d} против КС ${dc}: ${names[deg]}`, { label: "Проверка восстановления", total: d, ...statD20(rec, [d]) }, rec);
  sendRollFor(rec, `${rec.name}: проверка восстановления — 🎲${d} против КС ${dc}: ${names[deg]} → ${result}`, deg >= 2 ? "SUCCESS" : "ERROR");
}

/** Сообщение о броске от имени конкретного персонажа (в т.ч. когда ГМ действует за него) */
async function sendRollFor(rec, text, variant = "DEFAULT") {
  ui.log.unshift({ text, hidden: false });
  ui.log = ui.log.slice(0, 30);
  render();
  await notify(text, variant);
  if (inOBR) await OBR.broadcast.sendMessage(ROLL_CHANNEL, { text, hidden: false, variant }, { destination: "REMOTE" });
}

// ---------- вспомогательное ----------
function skillLabel(key) {
  if (key.startsWith("lore:")) return "Знание: " + key.slice(5);
  return SKILLS.find((x) => x[0] === key)?.[2] || key;
}

let renderTimer = null;
// Пока палец/мышь нажаты на панели, перерисовку из-за чужих изменений откладываем:
// иначе кнопка под курсором заменяется новой и нажатие теряется.
let holding = false, deferred = false, press = 0;
document.addEventListener("pointerdown", (ev) => { if (app.contains(ev.target)) { holding = true; press++; } }, true);
const release = () => {
  if (!holding) return;
  const my = press; // таймер прошлого нажатия не должен снять защиту с нового
  setTimeout(() => { if (my !== press) return; holding = false; if (deferred) { deferred = false; renderSoon(); } }, 350);
};
window.addEventListener("pointerup", release, true);
window.addEventListener("pointercancel", release, true);

// Набранное в полях, но ещё не отправленное, переживает перерисовку
const drafts = new Map(); // ключ поля -> значение
const fieldKey = (el) => el.id ? "#" + el.id
  : [...el.attributes].filter((a) => a.name.startsWith("data-")).map((a) => `[${a.name}="${CSS.escape(a.value)}"]`).join("") || null;
function restoreDrafts() {
  for (const [k, v] of drafts) {
    const el = app.querySelector(k.startsWith("#") ? "#" + CSS.escape(k.slice(1)) : k);
    if (!el) { drafts.delete(k); continue; }
    if (el.value !== v) el.value = v;
  }
}
app.addEventListener("input", (ev) => {
  const el = ev.target;
  if (!/INPUT|TEXTAREA|SELECT/.test(el.tagName) || el.type === "checkbox" || el.type === "file" || el.id === "skillFilter") return;
  const k = fieldKey(el);
  if (k) drafts.set(k, el.value);
}, true);
// Нажали кнопку — введённое ею использовано, черновики больше не нужны
// (до обработчиков: они читают значения прямо из полей, а перерисовка после них не должна вернуть старое)
app.addEventListener("click", (ev) => { if (ev.target.closest("button")) drafts.clear(); }, true);
app.addEventListener("keydown", (ev) => { if (ev.key === "Enter") { const k = fieldKey(ev.target); if (k) drafts.delete(k); } }, true);

// вне Owlbear — для проверки «чужих» перерисовок
if (typeof window !== "undefined") window.__renderSoon = () => renderSoon();
if (typeof window !== "undefined" && !inOBR) Object.assign(window, { __ctx: ctx, __meta: localMeta }); // для проверок вне Owlbear (__metaLimit — предел памяти комнаты в байтах)

/** Перерисовка без потери фокуса в поле ввода */
function renderSoon() {
  if (holding) { deferred = true; return; }
  const el = document.activeElement;
  if (el && app.contains(el) && /INPUT|TEXTAREA|SELECT/.test(el.tagName) && el.type !== "checkbox") {
    clearTimeout(renderTimer);
    renderTimer = setTimeout(renderSoon, 800);
    return;
  }
  render();
}

async function saveSettings(next) {
  settings = next;
  await setMeta({ [SETTINGS_KEY]: next });
  render();
}

// ---------- свободный архетип ----------
function renderFA(c, rec) {
  if (!settings.freeArchetype) return "";
  const fa = rec.fa || {};
  const slots = faLevels(c.level)
    .map((l) => {
      const v = fa.feats?.[l] || "";
      return `<div class="fa-row"><span class="lvl">${l}</span>
        <input data-fa-feat="${l}" value="${esc(v)}" placeholder="Черта архетипа ${l} ур."/>
        ${v ? refBtn(v, { kind: "feat", label: "ℹ", title: "Описание черты" }) : ""}</div>`;
    })
    .join("");
  const skills = Object.entries(fa.skills || {})
    .map(([k, r]) => `<span class="pill">${esc(skillLabel(k))}: ${PROF_NAMES[r]} <button class="x" data-fa-skill-del="${esc(k)}" title="Убрать">×</button></span>`)
    .join(" ");
  const opts = `<option value="" selected>— архетип не даёт навыка —</option>` +
    c.skills.map((sk) => `<option value="${esc(sk.key)}">${esc(sk.label)}</option>`).join("");
  return `<div class="card fa">
    <div class="wname">Свободный архетип</div>
    <div class="muted small">Дополнительная черта архетипа на каждом чётном уровне. Эффекты черт (броня, заклинания)
      не считаются автоматически — владение навыками от посвящения добавьте ниже.</div>
    ${slots || `<span class="muted small">Первая ячейка — на 2 уровне.</span>`}
    <div class="wname small">Владение навыками от архетипа <span class="muted small">(необязательно)</span></div>
    <div class="pills">${skills || `<span class="muted small">нет</span>`}</div>
    <div class="custom">
      <select id="faSkill">${opts}</select>
      <select id="faRank"><option value="2">Обучен</option><option value="4">Эксперт</option><option value="6">Мастер</option><option value="8">Легенда</option></select>
      <button data-action="fa-skill-add">Добавить</button>
    </div></div>`;
}

// ---------- история ----------
async function loadHistory(rec, force) {
  if (!rec || !cloudOn()) return;
  if (!force && ui.hist?.charId === rec.id && (ui.hist.items || ui.hist.loading)) return;
  ui.hist = { charId: rec.id, loading: true, items: ui.hist?.charId === rec.id ? ui.hist.items : null };
  render();
  try {
    const [items, rolls] = await Promise.all([listEventsCloud(rec.id), listRollsCloud(rec.id).catch(() => null)]);
    ui.hist = { charId: rec.id, items, rolls };
  } catch (err) {
    ui.hist = { charId: rec.id, error: err.message };
  }
  render();
}

const fmtTime = (t) => {
  const d = new Date(t);
  const p = (n) => String(n).padStart(2, "0");
  return `${p(d.getDate())}.${p(d.getMonth() + 1)} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

function sessionSummary(items, rec) {
  const by = new Map();
  for (const e of items) {
    if (e.kind !== "roll" || !e.data) continue;
    const k = e.session || "?";
    const s = by.get(k) || { n: 0, sum: 0, n20: 0, n1: 0, ds: 0, de: 0 };
    const ds = Array.isArray(e.data.d20s) ? e.data.d20s : typeof e.data.d20 === "number" ? [e.data.d20] : [];
    for (const d of ds) { s.n++; s.sum += d; if (d === 20) s.n20++; if (d === 1) s.n1++; }
    if (e.data.diceExp) { s.ds += e.data.diceSum; s.de += e.data.diceExp; }
    by.set(k, s);
  }
  if (!by.size) return "";
  const rows = [...by.entries()]
    .sort((a, b) => Number(b[0]) - Number(a[0]))
    .map(([k, s]) => `<tr><td>№${esc(k)}</td><td>${s.n ? (s.sum / s.n).toFixed(1) : "—"}</td><td>${s.n}</td>
      <td>${s.n20}</td><td>${s.n1}</td><td>${s.de ? Math.round((s.ds / s.de) * 100) + "%" : "—"}</td></tr>`)
    .join("");
  const cur = by.get(String(session.n)), mine = rec && stats[rec.id];
  const off = cur && rec && (!mine || mine.n !== cur.n || Math.round(mine.ds) !== Math.round(cur.ds));
  ui.histStats = cur ? { charId: rec?.id, ...cur } : null;
  const sync = off ? `<div class="muted small">В счётчике на карточке персонажа за эту сессию ${mine?.n || 0} бросков d20, а в истории ${cur.n}.
      <button class="mini" data-action="stats-sync" data-rec="${esc(rec.id)}">Взять счёт из истории</button></div>` : "";
  return `<div class="card"><div class="wname">Удача по сессиям</div>${sync}
    <table class="tbl"><tr><th>Сессия</th><th>ср. d20</th><th>бросков</th><th>20</th><th>1</th><th>кубы урона/лечения</th></tr>${rows}</table></div>`;
}

function renderHistory(rec) {
  if (!cloudOn()) {
    return `<div class="card"><b>История хранится в облачной базе.</b>
      <span class="muted small">${isGM() ? "Подключите её на вкладке ⚙." : "ГМ ещё не подключил облачную базу."}</span></div>`;
  }
  loadHistory(rec);
  const h = ui.hist?.charId === rec.id ? ui.hist : { loading: true };
  const f = ui.histFilter || "all";
  const chips = [["all", "Все"], ["build", "Билд"], ["state", "Прогресс"], ["roll", "Броски"]]
    .map(([k, l]) => `<button class="chip ${f === k ? "on" : ""}" data-hist-filter="${k}">${l}</button>`).join("");
  let list = "";
  if (h.error) list = `<div class="status">Не удалось загрузить: ${esc(h.error)}</div>`;
  else if (!h.items) list = `<p class="muted">Загружаю…</p>`;
  else {
    const items = h.items.filter((e) => f === "all" || e.kind === f);
    list = items.length
      ? items.map((e) => `<div class="ev ev-${esc(e.kind)}">
          <div class="ev-h"><span>${fmtTime(e.t)}</span><span class="muted">${esc(e.by || "")} · сессия ${esc(e.session || "?")}</span></div>
          <div>${esc(e.text)}</div>
          ${e.data?.lines?.length ? `<ul class="diff">${e.data.lines.map((l) => `<li>${esc(l)}</li>`).join("")}</ul>` : ""}
        </div>`).join("")
      : `<p class="muted">Записей нет.</p>`;
  }
  return `${h.items ? sessionSummary(h.rolls || h.items, rec) : ""}
    ${h.items ? renderClear(h.items) : ""}
    <div class="chips">${chips}<button class="mini" data-action="hist-reload" title="Обновить">⟳</button></div>
    ${list}`;
}

// ---------- облако: настройки, библиотека, экспорт ----------
function randomCampaign() {
  return "camp-" + Math.random().toString(36).slice(2, 8);
}

async function cloudSave() {
  const conf = {
    url: document.getElementById("cloudUrl").value.trim(),
    key: document.getElementById("cloudKey").value.trim(),
    campaign: document.getElementById("cloudCampaign").value.trim() || randomCampaign(),
  };
  conf.url = conf.url.replace(/\/(rest\/v1)?\/*$/, ""); // на случай вставки адреса вместе с /rest/v1/
  ui.cloudDraft = { ...conf };
  if (!/^https:\/\/.+/.test(conf.url) && !/^http:\/\/localhost/.test(conf.url)) {
    ui.cloudStatus = "Адрес должен начинаться с https:// (Project URL из настроек Supabase).";
    return render();
  }
  if (!conf.key) {
    ui.cloudStatus = "Поле ключа пустое. Вставьте Publishable key (sb_publishable_…) или anon public key (eyJ…).";
    return render();
  }
  if (conf.key.startsWith("sb_secret") || conf.key.includes("service_role")) {
    ui.cloudStatus = "Это секретный ключ — его нельзя давать игрокам. Нужен Publishable key (sb_publishable_…) или anon public.";
    return render();
  }
  if (conf.key.startsWith("http")) {
    ui.cloudStatus = "В поле ключа вставлен адрес. Адрес — в первое поле, ключ (sb_publishable_… или eyJ…) — во второе.";
    return render();
  }
  ui.cloudStatus = "Проверяю подключение…";
  render();
  try {
    await testCloud(conf);
  } catch (err) {
    ui.cloudStatus = "Не удалось подключиться: " + err.message;
    return render();
  }
  await saveSettings({ ...settings, cloud: conf });
  // выгружаем то, что уже есть в комнате
  let n = 0;
  for (const rec of Object.values(roster)) {
    const b = getBuild(rec.id);
    try {
      if (b) await saveBuildCloud({ ...rec, v: b.v }, b.build);
      else await saveRecCloud(rec);
      n++;
    } catch (err) {
      cloudError(err);
    }
  }
  ui.cloudStatus = `Подключено. Выгружено персонажей: ${n}.`;
  render();
}

async function cloudExport() {
  try {
    const data = await exportCloud();
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 1)], { type: "application/json" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: `pf2e-${data.campaign}-${new Date().toISOString().slice(0, 10)}.json` });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  } catch (err) {
    cloudError(err);
  }
}

async function loadLibrary() {
  ui.library = { loading: true };
  render();
  try {
    ui.library = { items: await listCharsCloud() };
  } catch (err) {
    ui.library = { error: err.message };
  }
  render();
}

async function addFromLibrary(id) {
  const row = ui.library?.items?.find((r) => r.id === id);
  if (!row?.rec) return;
  try {
    const b = await getBuildCloud(id);
    if (b) setBuild(id, b.v, b.build);
    const rec = { ...row.rec, v: b?.v ?? row.rec.v };
    await saveRec(rec);
    notify(`«${rec.name}» добавлен в комнату с сохранённым прогрессом`, "SUCCESS");
  } catch (err) {
    cloudError(err);
  }
}

function renderGMSettings() {
  const cl = settings.cloud;
  ui.cloudDraft ||= { campaign: cl?.campaign || randomCampaign() };
  const dr = ui.cloudDraft;
  const lib = ui.library;
  let libHtml = "";
  if (cloudOn()) {
    const rows = lib?.items?.filter((r) => !roster[r.id]) || [];
    libHtml = `<div class="card"><div class="title-row"><div class="wname">Библиотека кампании</div>
        <button class="mini" data-action="lib-load">${lib ? "⟳" : "Показать"}</button></div>
      <div class="muted small">Персонажи из базы, которых нет в этой комнате. Добавляются с сохранённым прогрессом.</div>
      ${lib?.loading ? `<p class="muted">Загружаю…</p>` : ""}
      ${lib?.error ? `<div class="status">${esc(lib.error)}</div>` : ""}
      ${lib?.items ? (rows.length ? rows.map((r) => `<div class="feat"><span class="name">${esc(r.name)}</span>
          <span class="muted small">${esc(r.rec?.className || "")} ${r.rec?.level || ""}</span>
          <button class="mini" data-lib-add="${esc(r.id)}">Добавить в комнату</button>
          <button class="mini" data-lib-del="${esc(r.id)}" title="Удалить из базы навсегда">🗑</button></div>`).join("")
        : `<span class="muted small">Все персонажи кампании уже в комнате.</span>`) : ""}
      </div>`;
  }
  return `
    ${renderRoomMemory()}
    <div class="card"><label class="toggle"><input type="checkbox" data-action="fa-toggle" ${settings.freeArchetype ? "checked" : ""}/>
      Вариант «Свободный архетип»</label>
      <span class="muted small">Добавляет на вкладке «Черты» ячейки черт архетипа на чётных уровнях.</span></div>
    <div class="card"><label class="toggle"><input type="checkbox" data-action="token-conds" ${settings.tokenConds !== false ? "checked" : ""}/>
      Состояния над токенами</label>
      <span class="muted small">Подпись с состояниями над токенами, привязанными к персонажам. Обновляется, пока ГМ в комнате.</span></div>
    <details class="card" ${cl ? "" : "open"}>
      <summary class="wname">Облачная база ${cl ? `<span class="ok">● подключена</span>` : `<span class="muted">○ не подключена</span>`}</summary>
      <div class="muted small">Хранит персонажей, их версии и историю изменений вне Owlbear. Инструкция:
        <a href="https://github.com/ProgeammerPunkDM/owlbear-pathbuilder#облачная-база" target="_blank" rel="noopener">как подключить Supabase</a>.</div>
      <label class="small">Project URL<input id="cloudUrl" value="${esc(dr.url ?? cl?.url ?? "")}" placeholder="https://xxxx.supabase.co"/></label>
      <label class="small">Publishable (anon) key<input id="cloudKey" value="${esc(dr.key ?? cl?.key ?? "")}" placeholder="sb_publishable_... или eyJ..."/></label>
      <label class="small">Код кампании<input id="cloudCampaign" value="${esc(dr.campaign ?? cl?.campaign ?? "")}"/></label>
      <div class="muted small">Чтобы перенести персонажей в другую комнату, укажите там тот же код кампании.</div>
      <div class="row-actions">
        <button data-action="cloud-save">${cl ? "Сохранить" : "Подключить"}</button>
        ${cl ? `<button data-action="cloud-export" title="Скачать всю кампанию одним файлом">Скачать копию</button>
                <button data-action="cloud-off">Отключить</button>` : ""}
      </div>
      ${ui.cloudStatus ? `<div class="status">${esc(ui.cloudStatus)}</div>` : ""}
    </details>
    ${libHtml}
    ${renderAdmin()}`;
}

// ---------- события ----------
function changeHp(kind) {
  const c = activeChar();
  const n = Math.abs(parseInt(document.getElementById("hpDelta")?.value, 10));
  if (!n || !c) return;
  const before = activeRec().st;
  const label = { dmg: "Урон", heal: "Лечение", temp: "Временные ОЗ" }[kind];
  updateState((s, r) => {
    if (kind === "dmg") applyDamage(s, r, n);
    else if (kind === "heal") { s.hp = Math.min(c.hpMax, s.hp + n); afterHeal(s); }
    else if (kind === "temp") s.temp = Math.max(s.temp || 0, n);
  }, (s) => `${label} ${n}: ОЗ ${before.hp}${before.temp ? `+${before.temp}` : ""} → ${s.hp}${s.temp ? `+${s.temp}` : ""}`, { kind, n });
}

app.addEventListener("click", (ev) => {
  const t = ev.target.closest("button, a, input[type=checkbox]");
  if (!t) return;
  const d = t.dataset;

  if (d.ask) {
    const a = ui.ask;
    ui.ask = null;
    render();
    return a?.choices[Number(d.ask)]?.fn?.();
  }
  if (d.tab) { ui.tab = d.tab; return render(); }
  if (d.fx && isGM()) return factionClick(d);
  if (d.ref) {
    return openRef({ name: d.ref, kind: d.refKind, rank: d.refRank ? Number(d.refRank) : undefined, dc: d.refDc, atk: d.refAtk }, !!d.refPush);
  }
  if (d.condAdd) return changeCond(d.rec, d.condAdd, "inc");
  if (d.condInc) return changeCond(d.rec, d.condInc, "inc");
  if (d.condDec) return changeCond(d.rec, d.condDec, "dec");
  if (d.condDel) return changeCond(d.rec, d.condDel, "del");
  if (d.roll !== undefined && d.mod !== undefined) {
    if (d.atk) { const [k, n] = d.atk.split("|"); ui.lastAtk = { ...ui.lastAtk, [k]: Number(n) }; }
    const total = rollCheck(d.roll, Number(d.mod), d.xnote);
    // Бросок инициативы с листа во время боя — сразу в трекер
    const rec = activeRec();
    if (combat && rec && d.roll.startsWith("Инициатива")) updateRec(rec.id, (s) => { s.init = { enc: combat.id, v: total }; });
    return;
  }
  if (d.act !== undefined) {
    const i = Number(d.act);
    return updateRec(d.rec, (s) => { s.act.used = i < s.act.used ? i : i + 1; });
  }
  if (d.react !== undefined) return updateRec(d.rec, (s) => { s.act.r = !s.act.r; });
  if (d.actAdj) return updateRec(d.rec, (s) => { s.act.max = Math.max(0, Math.min(5, s.act.max + Number(d.actAdj))); s.act.used = Math.min(s.act.used, s.act.max); });
  if (d.initRoll) return rollInit(d.initRoll);
  if (d.cbDel) return removeCombatant(d.cbDel);
  if (d.npcHide) return setCombat({ ...combat, npcs: combat.npcs.map((n) => (n.id === d.npcHide ? { ...n, hidden: !n.hidden } : n)) });
  if (d.partyView) { ui.partyView = d.partyView; return render(); }
  if (d.heal) return drinkHeal(d.rec, d.heal);
  if (d.tacUse) { const [rid, n] = d.tacUse.split("|"); return useTactic(rid, n); }
  if (d.tacSquad || d.tacFolio || d.tacPrep) {
    const [rid, v] = (d.tacSquad || d.tacFolio || d.tacPrep).split("|");
    const rec = roster[rid];
    const c = charOf(rec);
    const folio = folioOf(c, rec.st);
    const prepNow = (rec.st.tac?.prep || []).filter((n) => folio.list.includes(n));
    // Подготовить, когда места кончились: спросить, какую заменить
    if (d.tacPrep && !prepNow.includes(v) && prepNow.length >= prepMax(c)) {
      const name = (n) => tacName(n);
      return askChoice(`Подготовлено максимум (${prepMax(c)}). Вместо какой тактики подготовить «${name(v)}»?`,
        prepNow.map((old) => ({ label: name(old), fn: () => updateRec(rid, (s) => {
          s.tac = { ...s.tac, prep: (s.tac?.prep || []).filter((n) => folio.list.includes(n)).map((n) => (n === old ? v : n)) };
        }, `Подготовка: ${old} → ${v}`) })));
    }
    // Убрать из фолианта — только с подтверждением
    if (d.tacFolio && folio.list.includes(v)) {
      return askConfirm(`Убрать «${tacticInfo(v)?.ru || v}» из фолианта?${prepNow.includes(v) ? " Она подготовлена — подготовка тоже снимется." : ""}`,
        "Убрать", () => updateRec(rid, (s) => {
          const tac = { folio: [], drop: [], prep: [], squad: [], ...s.tac };
          if (folio.fromBuild.has(v)) tac.drop = [...new Set([...tac.drop, v])];
          tac.folio = tac.folio.filter((y) => y !== v);
          tac.prep = tac.prep.filter((y) => y !== v);
          s.tac = tac;
        }, `Фолиант: убрана ${v}`));
    }
    return updateRec(rid, (s) => {
      const tac = { folio: [], drop: [], prep: [], squad: [], ...s.tac };
      const tog = (arr, x) => (arr.includes(x) ? arr.filter((y) => y !== x) : [...arr, x]);
      if (d.tacSquad) tac.squad = tog(tac.squad, v);
      if (d.tacPrep) tac.prep = tog(tac.prep, v);
      if (d.tacFolio) {
        if (folio.list.includes(v)) {
          if (folio.fromBuild.has(v)) tac.drop = [...new Set([...tac.drop, v])];
          tac.folio = tac.folio.filter((y) => y !== v);
          tac.prep = tac.prep.filter((y) => y !== v);
        } else {
          tac.drop = tac.drop.filter((y) => y !== v);
          if (!folio.fromBuild.has(v)) tac.folio = [...tac.folio, v];
        }
      }
      s.tac = tac;
    }, d.tacSquad ? `Отряд: ${roster[v]?.name}` : d.tacPrep ? `Подготовка тактики: ${v}` : `Фолиант: ${v}`);
  }
  if (d.explore) {
    const [rid, k] = d.explore.split("|");
    const cur = roster[rid]?.st?.explore;
    return updateRec(rid, (s) => { if (cur === k) delete s.explore; else s.explore = k; }, `Исследование: ${cur === k ? "без занятия" : EXPLORE[k].ru}`);
  }
  if (d.medDc) { const [rid, v] = d.medDc.split("|"); ui.medDc = { ...ui.medDc, [rid]: Number(v) }; return render(); }
  if (d.sit) {
    const [rid, k] = d.sit.split("|");
    const cur = ui.sit?.[rid] || {};
    ui.sit = { ...ui.sit, [rid]: { ...cur, [k]: !cur[k] } };
    return render();
  }
  if (d.wbEdit) { ui.wbEdit = ui.wbEdit === d.wbEdit ? null : d.wbEdit; return render(); }
  if (d.wbDel) {
    const [name, k] = d.wbDel.split("|");
    return updateState((s) => { const l = [...(s.wb?.[name] || [])]; l.splice(Number(k), 1); s.wb = { ...s.wb, [name]: l }; if (!l.length) delete s.wb[name]; },
      `Свой бонус к урону ${name}: убран`);
  }
  if (d.invD) return invChange(d.rec, d.inv, Number(d.invD), !!d.use);
  if (d.recvDel) { const i = d.recvDel.indexOf("|"); return recvDelete(d.rec, d.recvDel.slice(0, i), d.recvDel.slice(i + 1)); }
  if (d.wear) { const i = d.wear.indexOf("|"); return wearArmor(d.rec, d.wear.slice(i + 1), d.wear.slice(0, i) === "1"); }
  if (d.invDel) return invDelete(d.rec, d.invDel);
  if (d.give) { const i = d.give.indexOf("|"); ui.give = { rec: d.rec, kind: d.give.slice(0, i), name: d.give.slice(i + 1) }; return render(); }
  if (d.gone) { const i = d.gone.indexOf("|"); return goneToggle(d.rec, d.gone.slice(0, i), d.gone.slice(i + 1), !!d.goneBack); }
  if (d.dmg !== undefined) return rollWeaponDamage(Number(d.dmg), !!d.crit);
  if (d.kroll) {
    const notes = d.knote ? [d.knote] : [];
    return rollDamage(d.kname, d.kroll, [], !!d.crit, { type: d.ktypeRu || (d.ktype ? dmgRu(d.ktype) : ""), notes });
  }
  if (d.junc) {
    const [el, kind] = d.junc.split("|");
    const rec = roster[d.rec];
    const c = rec && charOf(rec);
    if (!c) return;
    const cur = structuredClone(kinInfo(rec, c).junc);
    const list = cur[el] || [];
    cur[el] = list.includes(kind) ? list.filter((x) => x !== kind) : [...list, kind];
    if (!cur[el].length) delete cur[el];
    ui.juncOpen = true;
    return updateRec(d.rec, (s) => { s.junc = cur; }, `Узлы врат: ${Object.entries(cur).map(([e, ks]) => `${ELEMENTS[e].ru} — ${ks.map((x) => JUNCTION_KINDS.find((j) => j[0] === x)[1]).join(", ")}`).join("; ") || "нет"}`);
  }
  if (d.blast) {
    const [rid, o, v] = d.blast.split("|");
    const cur = ui.blast?.[rid] || {};
    ui.blast = { ...ui.blast, [rid]: { ...cur, [o]: ["melee", "two", "sit"].includes(o) ? v === "1" : v || null } };
    return render();
  }
  if (d.shRune !== undefined) {
    return updateRec(d.rec, (s) => { s.shield = { ...s.shield }; if (d.shRune) s.shield.rune = d.shRune; else delete s.shield.rune; },
      `Руна укрепления щита: ${d.shRune ? (d.shRune === "none" ? "нет" : RU_GRADE[d.shRune]) : "по билду"}`);
  }
  if (d.shPick) {
    return updateRec(d.rec, (s) => { s.shield = { ...s.shield, pick: d.shPick, dmg: 0 }; delete s.shield.cfg; delete s.shield.rune; }, `Щит: ${d.shPick}`);
  }
  if (d.rageInst) {
    const cur = roster[d.rec]?.st?.instinct;
    return updateRec(d.rec, (s) => { if (cur === d.rageInst) delete s.instinct; else s.instinct = d.rageInst; },
      `Инстинкт варвара: ${cur === d.rageInst ? "не выбран" : INSTINCTS[d.rageInst].ru}`);
  }
  if (d.impDel) return updateRec(d.rec, (s) => { s.imps = (s.imps || []).filter((n) => n !== d.impDel); }, `Убран импульс «${d.impDel}»`);
  if (d.kinEl) {
    const rec = roster[d.rec];
    const c = rec && charOf(rec);
    if (!c) return;
    const cur = kinInfo(rec, c).els;
    const next = cur.includes(d.kinEl) ? cur.filter((e) => e !== d.kinEl) : [...cur, d.kinEl];
    return updateRec(d.rec, (s) => { s.kinEl = next; }, `Стихии кинетика: ${next.map((e) => ELEMENTS[e].ru).join(", ") || "нет"}`);
  }
  if (d.kinOpen) { ui.kinOpen = { ...ui.kinOpen, [d.kinOpen]: !ui.kinOpen?.[d.kinOpen] }; return render(); }
  if (d.overflow) {
    const rec = roster[d.rec];
    updateRec(d.rec, (s) => { s.aura = false; }, `Импульс «${d.overflow}» (перегрузка): аура погасла`);
    return sendRollFor(rec, `${rec.name}: «${d.overflow}» — перегрузка, кинетическая аура гаснет`);
  }
  if (d.wopt) {
    const [k, opt] = d.wopt.split("|");
    ui.wopt = { ...ui.wopt, [k]: { ...ui.wopt?.[k], [opt]: !ui.wopt?.[k]?.[opt] } };
    return render();
  }
  if (d.wvt !== undefined) {
    const [k, t] = d.wvt.split("|");
    ui.wopt = { ...ui.wopt, [k]: { ...ui.wopt?.[k], vt: t || null } };
    return render();
  }
  if (d.wtEdit) { ui.wtEdit = ui.wtEdit === d.wtEdit ? null : d.wtEdit; return render(); }
  if (d.slot) {
    const n = Number(d.n);
    const [ci, rank] = d.slot.split(":").map(Number);
    const caster = activeChar().casters[ci];
    const total = caster?.ranks.find((r) => r.rank === rank)?.slots || 0;
    return updateState((s) => {
      s.slotsUsed ||= {};
      const used = s.slotsUsed[d.slot] || 0;
      s.slotsUsed[d.slot] = n < used ? n : n + 1;
    }, (s) => `Ячейки ${rank} круга (${caster?.name || "заклинатель"}): потрачено ${s.slotsUsed[d.slot]}/${total}`);
  }
  if (d.cast) return openCast(d.cast);
  if (d.castA) { ui.cast.actions = Number(d.castA); ui.cast.targets = (ui.cast.targets || []).slice(0, castMaxTargets()); return render(); }
  if (d.castR) { ui.cast.rank = Number(d.castR); return render(); }
  if (d.castT) {
    const c0 = ui.cast, max = castMaxTargets();
    let t = [...(c0.targets || [])];
    if (t.includes(d.castT)) t = t.filter((x) => x !== d.castT);
    else t = max === 1 ? [d.castT] : [...t, d.castT].slice(-max);
    c0.targets = t;
    return render();
  }
  if (d.pcast) {
    const [key, i] = d.pcast.split("|");
    const [ci, rank] = key.split(":").map(Number);
    const c = activeChar(), rec = activeRec();
    const cs = c.casters[ci];
    const r = cs?.ranks.find((x) => x && x.rank === rank);
    if (!r) return;
    const name = prepOf(cs, ci, r, rec.st).list[Number(i)];
    const was = !!rec.st.pcast?.[key]?.[i];
    updateState((s) => {
      s.pcast ||= {};
      const a = [...(s.pcast[key] || [])];
      a[i] = !was;
      s.pcast[key] = a;
    }, was ? `«${name}» снова подготовлено (${rank} круг)` : `Сотворено «${name}» (${rank} круг)`);
    if (!was) sendRollFor(rec, `✨ ${rec.name} сотворяет «${name}» из ячейки ${rank} круга (КС ${cs.dc}, атака ${fmtMod(cs.attack)})`);
    return;
  }
  if (d.healT) {
    const set = new Set(ui.healT || [activeRec()?.id]);
    if (set.has(d.healT)) set.delete(d.healT); else set.add(d.healT);
    ui.healT = [...set];
    return render();
  }
  if (d.speedFxDel !== undefined) {
    const i = Number(d.speedFxDel);
    const f = activeRec()?.st?.speedFx?.[i];
    return updateState((st) => { st.speedFx = (st.speedFx || []).filter((_, k) => k !== i); }, `Скорость: убран эффект «${f?.n || ""}»`);
  }
  if (d.healA) { ui.healA = Number(d.healA); return render(); }
  if (d.healDo) return castHeal(d.healDo, d.healF, d.healName);
  if (d.focus !== undefined) {
    const max = activeChar().focusPoints;
    const k = Number(d.focus);
    return updateState((s) => {
      const avail = max - (s.focusUsed || 0);
      s.focusUsed = max - (k < avail ? k : k + 1);
    }, (s) => `Очки фокуса: ${max - s.focusUsed}/${max}`);
  }
  if (d.select) { setActive(d.select); ui.tab = "main"; return render(); }
  if (d.delete) return deleteChar(d.delete);
  if (d.refresh) return importById(d.refresh, roster[d.rec]);
  if (d.migrate) return migrateLegacy(d.migrate);
  if (d.libAdd) return addFromLibrary(d.libAdd);
  if (d.libDel) return deleteForever(d.libDel, ui.library?.items?.find((r) => r.id === d.libDel)?.name || "персонаж");
  if (d.histFilter) { ui.histFilter = d.histFilter; return render(); }
  if (d.faSkillDel) {
    return updateState((s, r) => { delete r.fa.skills[d.faSkillDel]; },
      `Свободный архетип: убрано владение навыком ${skillLabel(d.faSkillDel)}`);
  }

  switch (d.action) {
    case "hidden": ui.hidden = t.checked; return;
    case "dmg": case "heal": case "temp": return changeHp(d.action);
    case "hero-": case "hero+":
      return updateState((s) => { s.hero = Math.max(0, Math.min(3, (s.hero ?? 1) + (d.action === "hero+" ? 1 : -1))); },
        (s) => `Очки героя: ${s.hero}`);
    case "rest":
      updateState((s, r) => {
        s.conds ||= {};
        delete s.conds.fatigued;
        for (const k of ["doomed", "drained"]) { if (s.conds[k] > 1) s.conds[k] -= 1; else delete s.conds[k]; }
        s.hp = effSummary(r).hpMax; s.temp = 0; s.slotsUsed = {}; s.pcast = {}; s.focusUsed = 0; delete s.bmImm; delete s.tacUsed;
      }, "Длительный отдых: ОЗ, ячейки и фокус восстановлены; Утомление снято, Обречён и Истощение −1");
      return notify("Длительный отдых: ОЗ, ячейки и фокус восстановлены", "SUCCESS");
    case "refocus":
      return updateState((s) => { s.focusUsed = Math.max(0, (s.focusUsed || 0) - 1); }, "Перефокусировка: +1 очко фокуса");
    case "custom": {
      const f = document.getElementById("customFormula").value;
      const r = rollFormula(f);
      if (!r) return notify("Формула вида 2d6+3", "ERROR");
      // d20 из своей формулы идут в статистику d20, остальные кубы — в «кубы урона/лечения»
      const d20s = r.parts.filter((p) => p.dice && p.dice.endsWith("d20")).flatMap((p) => p.rolls);
      const luck = diceLuck({ parts: r.parts.filter((p) => p.dice && !p.dice.endsWith("d20")) });
      const nat = d20s.length === 1 ? (d20s[0] === 20 ? " — НАТ. 20!" : d20s[0] === 1 ? " — нат. 1" : "") : "";
      const rec = activeRec();
      const text = `${activeChar()?.name ?? ctx.playerName}: ${f} — ${r.total} (${r.text})${nat}`;
      return oneWrite(() => sendRoll(text, nat.includes("20") ? "SUCCESS" : nat ? "ERROR" : "DEFAULT", { label: f, total: r.total, ...statD20(rec, d20s, luck) }));
    }
    case "import-id": return importById(document.getElementById("pbId").value);
    case "hist-reload": return loadHistory(activeRec(), true);
    case "hist-clear": return clearHistory();
    case "cond-pick": {
      const where = t.closest(".condbar, .picker")?.classList.contains("party") ? "party" : "sheet";
      const key = d.rec + ":" + where;
      ui.condPick = ui.condPick === key ? null : key;
      return render();
    }
    case "pers-add": {
      const val = document.getElementById("pers-" + d.rec)?.value.trim();
      if (!val) return;
      if (!leadingFormula(val) && !/^\d+/.test(val)) return notify("Начните с урона: например «1d6 огонь» или «2 кровотечение»", "ERROR");
      return updateRec(d.rec, (s) => {
        s.conds ||= {};
        s.conds.persistent = s.conds.persistent ? `${s.conds.persistent}, ${val}` : val;
      }, `Состояние: продолжительный урон ${val}`);
    }
    case "end-turn": return endTurn(d.rec);
    case "ref-close": ui.refStack = null; return render();
    case "cast-cancel": ui.cast = null; return render();
    case "cast-free": ui.cast.free = !ui.cast.free; return render();
    case "cast-do": return doCast();
    case "imp-lang": localStorage.setItem("pf2-imp-lang", (localStorage.getItem("pf2-imp-lang") || "ru") === "ru" ? "en" : "ru"); return render();
    case "speed-open": ui.speedOpen = !ui.speedOpen; return render();
    case "speed-fx-add": {
      const n = document.getElementById("speedFxName")?.value.trim();
      const v = Math.round(Number(document.getElementById("speedFxVal")?.value));
      if (!v) return notify("Впишите изменение скорости в футах, например 10 или −10", "WARNING");
      return updateState((st) => { st.speedFx = [...(st.speedFx || []), { n: n || "Эффект", v }]; }, `Скорость: ${n || "эффект"} ${v > 0 ? "+" : ""}${v} фт`);
    }
    case "prep-edit": {
      const k = `${activeRec()?.id}|${d.ci}`;
      ui.prepEdit = ui.prepEdit === k ? null : k;
      return render();
    }
    case "ref-back": ui.refStack = ui.refStack.slice(0, -1); ui.refScrollTop = true; return render();
    case "kin-aura": {
      const rec = roster[d.rec];
      const on = !rec.st.aura;
      updateRec(d.rec, (s) => { s.aura = on; }, on ? "Направить стихии: аура активна" : "Кинетическая аура погашена");
      return sendRollFor(rec, on ? `${rec.name}: Направить стихии — кинетическая аура активна` : `${rec.name}: кинетическая аура погашена`);
    }
    case "kin-wood-temp": {
      const rec = roster[d.rec];
      const n = rec.level;
      updateRec(d.rec, (s) => { s.temp = Math.max(s.temp || 0, n); }, `Узел дерева: временные ОЗ ${n}`);
      return sendRollFor(rec, `${rec.name}: узел дерева — ${n} временных ОЗ до начала следующего хода`);
    }
    case "sh-raise": {
      const rec = roster[d.rec];
      const up = !rec.st.shield?.raised;
      updateRec(d.rec, (s) => { s.shield = { ...s.shield, raised: up, cover: false }; }, up ? "Поднял щит" : "Опустил щит");
      if (up) {
        const sh = shieldStats(charOf(rec), rec.st.shield);
        sendRollFor(rec, `🛡 ${rec.name} поднимает щит: КБ +${sh?.ac ?? "?"} до начала своего следующего хода`);
      }
      return;
    }
    case "sh-hand": return updateRec(d.rec, (s) => { s.shield = { ...s.shield, inHand: s.shield?.inHand === false }; if (s.shield.inHand === false) s.shield.raised = false; }, "Щит в руках / убран");
    case "sh-cover": return updateRec(d.rec, (s) => { s.shield = { ...s.shield, cover: !s.shield?.cover }; }, "Укрылся за башенным щитом");
    case "sh-block": return shieldBlock(d.rec);
    case "sh-dmg": case "sh-fix": case "sh-full": return shieldHp(d.rec, d.action.slice(3));
    case "sh-edit": ui.shEdit = ui.shEdit === d.rec ? null : d.rec; return render();
    case "sh-cfg": case "sh-cfg-reset": {
      const v = (k) => { const x = parseInt(document.getElementById("sh-" + k)?.value, 10); return Number.isFinite(x) ? Math.max(0, x) : undefined; };
      const cfg = d.action === "sh-cfg" ? { ac: v("ac"), h: v("h"), hp: v("hp"), bt: v("bt") } : null;
      ui.shEdit = null;
      return updateRec(d.rec, (s) => { s.shield = { ...s.shield }; if (cfg) s.shield.cfg = cfg; else delete s.shield.cfg; },
        cfg ? `Щит: КБ +${cfg.ac}, твёрдость ${cfg.h}, ОЗ ${cfg.hp}, ПП ${cfg.bt}` : "Щит: характеристики по справочнику");
    }
    case "comp-edit": ui.compEdit = ui.compEdit === d.comp ? null : d.comp; return render();
    case "comp-dmg": case "comp-heal": return compHp(d.rec, d.comp, d.i, d.action === "comp-dmg" ? 1 : -1);
    case "comp-save": {
      const cfg = {};
      for (const [k] of COMP_FIELDS) { const v = document.getElementById(`cf-${d.i}-${k}`)?.value; if (v !== "" && v !== undefined) cfg[k] = Number(v); }
      for (const k of ["attacks", "skills"]) { const v = document.getElementById(`cf-${d.i}-${k}`)?.value.trim(); if (v) cfg[k] = v; }
      ui.compEdit = null;
      return updateRec(d.rec, (s) => { s.comp = { ...s.comp, [d.comp]: { ...(s.comp?.[d.comp] || {}), cfg } }; }, `Спутник ${d.comp.split(":").slice(1).join(":")}: характеристики обновлены`);
    }
    case "comp-add": {
      const name = document.getElementById("compName")?.value.trim();
      const kind = document.getElementById("compKind")?.value || "animal";
      if (!name) return;
      return updateRec(d.rec, (s) => { s.comp = { ...s.comp, added: [...(s.comp?.added || []), { name, kind }] }; }, `Спутник добавлен: ${name}`);
    }
    case "comp-del": return updateRec(d.rec, (s) => {
      s.comp = { ...s.comp, added: (s.comp?.added || []).filter((a) => `${a.kind}:${a.name}` !== d.comp) };
      delete s.comp[d.comp];
    }, `Спутник убран: ${d.comp.split(":").slice(1).join(":")}`);
    case "init-sheet": {
      const rec = activeRec();
      if (combat && inCombat(rec)) return rollInit(rec.id);
      const sk = initInfo(rec);
      return rollCheck(`Инициатива (${sk.label})`, sk.value);
    }
    case "bulk-open": ui.bulkOpen = ui.bulkOpen === d.rec ? null : d.rec; return render();
    case "bulk-auto": return updateRec(d.rec, (s) => { if (t.checked) delete s.bulkOff; else s.bulkOff = true; }, t.checked ? "Нагрузка: «Перегружен» ставится автоматически" : "Нагрузка: без автоматического «Перегружен»");
    case "med-tw": case "med-bm": return medicine(d.rec, d.action.slice(4));
    case "wb-add": {
      const w = activeChar()?.weapons[Number(d.w)];
      const v = document.getElementById("wb-" + d.w)?.value.trim();
      if (!w || !v) return;
      if (!parseCustom([v]).dice.length && !parseCustom([v]).flat) return notify("Например: +1d6 огонь, −2, +2 или −1d4", "ERROR");
      ui.wbEdit = null;
      return updateState((s) => { s.wb = { ...s.wb, [w.baseName]: [...(s.wb?.[w.baseName] || []), v] }; }, `Свой бонус к урону ${w.name}: ${v}`);
    }
    case "banner-plant": return plantBanner(d.rec).catch((e) => notify("Не удалось поставить знамя: " + e.message, "ERROR"));
    case "banner-take": return removePlanted(d.rec).catch((e) => notify(e.message, "ERROR"));
    case "banner-temp": return bannerTemp(d.rec).catch((e) => notify(e.message, "ERROR"));
    case "tac-banner":
      updateRec(d.rec, (s) => { s.tac = { ...s.tac, banner: s.tac?.banner === false }; }, "Знамя командира");
      return drawCarried(d.rec).catch((e) => notify(e.message, "ERROR"));
    case "tac-lang": localStorage.setItem("pf2-tac-lang", d.lang); return render();
    case "tac-aura":
      updateRec(d.rec, (s) => { s.tac = { ...s.tac, auraShown: !s.tac?.auraShown }; }, "Аура знамени на карте");
      return drawCarried(d.rec).catch((e) => notify("Не удалось показать ауру: " + e.message, "ERROR"));
    case "tac-folio-open": ui.folioOpen = ui.folioOpen === d.rec ? null : d.rec; return render();
    case "rage-fold": localStorage.setItem("pf2-rage-min", rageMin() ? "0" : "1"); return render();
    case "rage-start": return startRage(d.rec);
    case "rage-end": return endRage(d.rec);
    case "rage-opt": ui.rageOpt = { ...ui.rageOpt, [d.rec]: !ui.rageOpt?.[d.rec] }; return render();
    case "imp-add": {
      const q = document.getElementById("impAdd").value.trim().toLowerCase();
      const hit = Object.entries(impulseTable || {}).find(([n, v]) => n.toLowerCase() === q || v.rn?.toLowerCase() === q);
      if (!hit) return notify("Выберите импульс из списка подсказок", "WARNING");
      return updateRec(d.rec, (s) => { s.imps = [...new Set([...(s.imps || []), hit[0]])]; }, `Добавлен импульс «${hit[0]}»`);
    }
    case "kin-el-reset": return updateRec(d.rec, (s) => { delete s.kinEl; }, "Стихии кинетика: по билду");
    case "wt-save": case "wt-reset": {
      const rec = activeRec();
      const w = activeChar()?.weapons[Number(d.w)];
      if (!rec || !w) return;
      const val = d.action === "wt-save" ? document.getElementById("wt-" + d.w)?.value.trim() ?? "" : null;
      ui.wtEdit = null;
      return updateRec(rec.id, (s) => {
        s.wt ||= {};
        if (val === null || val === defaultTraits(w.baseName)) delete s.wt[w.baseName]; else s.wt[w.baseName] = val;
      }, `Признаки «${w.name}»: ${val === null ? "из таблицы" : val || "нет"}`);
    }
    case "room-clean": {
      ui.memOpen = true;
      const u = statsCleanup(rawMeta, (k) => !k.endsWith("~" + PAGE), true);
      if (!Object.keys(u).length) return notify("Лишнего нет: счётчики уже сложены");
      const before = byteSize(rawMeta);
      return saveMeta(u).then(() => { render(); notify(`Освобождено ${kb(before - byteSize(rawMeta))} КБ`, "SUCCESS"); });
    }
    case "combat-start": return startCombat();
    case "combat-next": return nextTurn();
    case "combat-end":
      return askConfirm("Завершить бой? Порядок инициативы будет очищен.", "Завершить", () => {
        for (const r of Object.values(roster)) if (r.st?.rage) endRage(r.id, "бой окончен");
        return setCombat(null);
      });
    case "npc-add": return addNpc();
    case "cb-add-char": {
      const id = document.getElementById("cbAddChar")?.value;
      if (id) joinCombat(id);
      return;
    }
    case "party-report": return buildReport();
    case "luck-cur": ui.luckAll = null; return render();
    case "luck-all": return loadLuckAll();
    case "luck-toggle": ui.luckOpen = ui.luckOpen === false; return render();
    case "report-close": ui.report = null; return render();
    case "report-copy": return copyReport();
    case "inv-add": return invAdd(d.rec);
    case "gear-add": {
      const v = (k) => document.getElementById(k)?.value;
      return gearAdd(d.rec, String(v("gearName") || "").trim(), Math.max(1, parseInt(v("gearQty"), 10) || 1), Number(v("gearPot")) || 0, Number(v("gearGrade")) || 0);
    }
    case "money-edit": ui.moneyEdit = ui.moneyEdit === d.rec ? null : d.rec; return render();
    case "money-save": return moneySave(d.rec);
    case "money-add": case "money-sub": ui.moneyCoin = document.getElementById("mCoin")?.value; return moneyOp(d.rec, coinSign(d.action));
    case "money-reset": return updateRec(d.rec, (s) => { delete s.money; }, "Деньги: взяты из Pathbuilder");
    case "give-do": return giveItem(d.rec, d.kind, d.name);
    case "give-cancel": ui.give = null; return render();
    case "rename": ui.rename = activeRec()?.id; render(); return document.getElementById("renameInput")?.select();
    case "rename-cancel": ui.rename = null; return render();
    case "rename-save": return renameChar(activeRec()?.id, document.getElementById("renameInput")?.value);
    case "rename-reset": { const r = activeRec(); return renameChar(r?.id, r?.pbName || ""); }
    case "bury-ask": ui.bury = d.rec; ui.tab = "grave"; return render();
    case "bury-cancel": ui.bury = null; return render();
    case "bury-do": return bury(d.rec);
    case "grave-revive": return revive(d.rec);
    case "grave-forget": {
      const g = graves[d.rec];
      return askConfirm(`Убрать могилу ${g?.name} с кладбища насовсем?`, "Убрать", () => { delete graves[d.rec]; saveMeta({ [GRAVE_PREFIX + d.rec]: undefined }); render(); });
    }
    case "grave-epi": ui.graveEdit = d.rec; return render();
    case "grave-epi-cancel": ui.graveEdit = null; return render();
    case "grave-epi-save": {
      const g = graves[d.rec];
      if (!g) return;
      const v = { ...g, epitaph: document.getElementById("graveEpi")?.value.trim() || "" };
      graves[d.rec] = v; ui.graveEdit = null;
      saveMeta({ [GRAVE_PREFIX + d.rec]: v });
      return render();
    }
    case "stats-sync": {
      const h = ui.histStats;
      if (!h || h.charId !== d.rec) return;
      const v = { s: session.n, n: h.n, sum: h.sum, n20: h.n20, n1: h.n1, ds: h.ds, de: h.de };
      myStats[d.rec] = v; statShards[d.rec] = {}; stats[d.rec] = v;
      saveMeta({ ...statKeys([d.rec]), [`${STATS_PREFIX}${d.rec}~${PAGE}`]: v }); // одной записью: старые счётчики удалить, этот записать
      notify("Счётчик удачи сверен с историей", "SUCCESS");
      return render();
    }
    case "token-conds": return saveSettings({ ...settings, tokenConds: t.checked });
    case "recovery": return recoveryCheck(d.rec);
    case "admin-save": return saveAdminPass();
    case "admin-forget": localStorage.removeItem(ADMIN_KEY); ui.adminMsg = ""; return render();
    case "fa-skill-add": {
      const key = document.getElementById("faSkill").value;
      if (!key) return notify("Навык не выбран — ничего не добавлено. Если архетип не даёт навыка, здесь ничего делать не нужно.", "INFO");
      const rank = Number(document.getElementById("faRank").value);
      return updateState((s, r) => { r.fa ||= {}; r.fa.skills ||= {}; r.fa.skills[key] = rank; },
        `Свободный архетип: ${skillLabel(key)} — ${PROF_NAMES[rank]}`);
    }
    case "fa-toggle":
      return saveSettings({ ...settings, freeArchetype: t.checked });
    case "cloud-save": return cloudSave();
    case "cloud-off":
      return askConfirm("Отключить облачную базу в этой комнате? Данные в самой базе останутся.", "Отключить",
        () => saveSettings({ ...settings, cloud: null }));
    case "cloud-export": return cloudExport();
    case "lib-load": return loadLibrary();
    case "new-session": {
      return askConfirm(`Начать сессию №${session.n + 1}? Счётчики удачи обнулятся (история бросков сохранится).`, "Начать",
        () => saveMeta({ [SESSION_KEY]: { n: session.n + 1, started: Date.now(), prev: session.started || null } }).then(render));
    }
    case "undo-session": {
      return askConfirm(`Вернуться к сессии №${session.n - 1}? Счётчики удачи той сессии вернутся, если в новой ещё не было бросков.`, "Вернуть",
        () => saveMeta({ [SESSION_KEY]: { n: session.n - 1, started: session.prev || session.started } }).then(render));
    }
    case "import-text":
      try { addCharacter(document.getElementById("pbText").value); }
      catch (err) { ui.status = "Ошибка: " + err.message; render(); }
      return;
  }
});

app.addEventListener("keydown", (ev) => {
  if (ev.key !== "Enter") return;
  if (ev.target.id === "hpDelta") changeHp(ev.shiftKey ? "heal" : "dmg");
  if (ev.target.id === "customFormula") app.querySelector('[data-action="custom"]').click();
  if (ev.target.id === "pbId") importById(ev.target.value);
  if (ev.target.id === "renameInput") renameChar(activeRec()?.id, ev.target.value);
});

app.addEventListener("input", (ev) => {
  const draftField = { cloudUrl: "url", cloudKey: "key", cloudCampaign: "campaign" }[ev.target.id];
  if (draftField) { ui.cloudDraft = { ...ui.cloudDraft, [draftField]: ev.target.value }; return; }
  if (ev.target.id === "skillFilter") {
    ui.skillFilter = ev.target.value;
    render();
    const el = document.getElementById("skillFilter");
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }
});

app.addEventListener("change", async (ev) => {
  const t = ev.target;
  if ("switch" in t.dataset) {
    setActive(t.value);
    ui.hist = null;
    return render();
  }
  if (t.dataset.owner) {
    const rec = structuredClone(roster[t.dataset.owner]);
    rec.owner = t.value || null;
    rec.ownerName = ctx.players.find((p) => p.id === t.value)?.name || (t.value ? rec.ownerName : "");
    saveRec(rec);
    if (rec.owner) notify(`«${rec.name}» выдан игроку ${rec.ownerName}`, "SUCCESS");
    return;
  }
  if (t.dataset.fxf && isGM()) return factionChange(t);
  if (t.id === "fxFile" && t.files?.[0]) {
    try { await factionImport(t.files[0]); notify("Фракции загружены", "SUCCESS"); }
    catch (err) { notify("Ошибка импорта: " + err.message, "ERROR"); }
    return;
  }
  if (t.dataset.init) return setInit(t.dataset.init, t.value);
  if (t.dataset.pprep) {
    const [key, i] = t.dataset.pprep.split("|");
    const [ci, rank] = key.split(":").map(Number);
    const cs = activeChar().casters[ci];
    const r = cs?.ranks.find((x) => x && x.rank === rank);
    if (!r) return;
    const name = t.value.trim();
    return updateState((s) => {
      const list = prepOf(cs, ci, r, s).list;
      list[Number(i)] = name;
      s.prepSpells = { ...s.prepSpells, [key]: list };
      if (s.pcast?.[key]) { const a = [...s.pcast[key]]; a[Number(i)] = false; s.pcast = { ...s.pcast, [key]: a }; }
    }, `Подготовка, ${rank ? rank + " круг" : "чары"}: ${name || "ячейка очищена"}`);
  }
  if (t.dataset.medTarget) { ui.medTarget = { ...ui.medTarget, [t.dataset.medTarget]: t.value }; return render(); }
  if (t.dataset.initSkill) { ui.initSkill = { ...ui.initSkill, [t.dataset.initSkill]: t.value }; return; }
  if (t.dataset.faFeat) {
    const lvl = t.dataset.faFeat;
    const name = t.value.trim();
    return updateState((s, r) => { r.fa ||= {}; r.fa.feats ||= {}; if (name) r.fa.feats[lvl] = name; else delete r.fa.feats[lvl]; },
      `Свободный архетип, ${lvl} ур.: ${name || "черта убрана"}`);
  }
  if (t.id !== "pbFile") return;
  const file = t.files?.[0];
  if (!file) return;
  try {
    addCharacter(JSON.parse(await file.text()));
  } catch (err) {
    ui.status = "Ошибка чтения файла: " + err.message;
    render();
  }
});

// Полный лист приходит в фоне (background.js) и кладётся в localStorage
window.addEventListener("storage", (e) => {
  if (e.key?.startsWith(NS)) renderSoon();
});

// ---------- тема ----------
function applyTheme(theme) {
  const r = document.documentElement.style;
  r.setProperty("--text", theme.text.primary);
  r.setProperty("--muted", theme.text.secondary);
  r.setProperty("--primary", theme.primary.main);
  r.setProperty("--primary-contrast", theme.primary.contrastText);
  r.setProperty("--paper", theme.background.paper);
  r.setProperty("--bg", theme.background.default);
  document.documentElement.dataset.mode = theme.mode.toLowerCase();
}

// ---------- токены ----------
async function linkOf(itemId) {
  const [item] = await OBR.scene.items.getItems([itemId]);
  return item?.metadata?.[LINK_KEY] || null;
}

let lastSel = "";
async function followSelection(selection) {
  const key = (selection || []).join(",");
  if (key === lastSel) return;
  lastSel = key;
  if (!selection || selection.length !== 1) return;
  const link = await linkOf(selection[0]).catch(() => null);
  if (link && canSee(roster[link.charId]) && getActive() !== link.charId) {
    setActive(link.charId);
    if (ui.tab === "chars") ui.tab = "main";
    render();
  }
}

initFactions({ render: () => render(), session: () => session.n || 1, notify: (t) => notify(t) });

// ---------- запуск ----------
if (inOBR) {
  OBR.onReady(async () => {
    ctx.playerId = await OBR.player.getId();
    ctx.playerName = await OBR.player.getName();
    ctx.role = await OBR.player.getRole();
    applyTheme(await OBR.theme.getTheme());
    OBR.theme.onChange(applyTheme);
    OBR.player.onChange((p) => {
      const roleChanged = p.role !== ctx.role;
      ctx.playerName = p.name;
      ctx.role = p.role;
      if (roleChanged) render();
      if (!TOKEN_ID) followSelection(p.selection);
    });
    ctx.players = await OBR.party.getPlayers();
    OBR.party.onChange((pl) => { ctx.players = pl; if (ui.tab === "chars") render(); });

    const meta = await OBR.room.getMetadata();
    rawMeta = meta;
    readMeta(meta);
    OBR.room.onMetadataChange((m) => { rawMeta = m; readMeta(withPending(m)); renderSoon(); });

    // Уборка ключей формата 1.x
    if (isGM()) {
      const old = Object.keys(meta).filter((k) => k.startsWith(OLD_PARTY_PREFIX));
      if (old.length) OBR.room.setMetadata(Object.fromEntries(old.map((k) => [k, undefined])));
    }

    OBR.broadcast.onMessage(ROLL_CHANNEL, ({ data }) => {
      if (!data?.text || (data.hidden && !isGM())) return;
      ui.log.unshift({ text: data.text, hidden: data.hidden });
      ui.log = ui.log.slice(0, 30);
      render();
    });

    if (TOKEN_ID) {
      const link = await linkOf(TOKEN_ID);
      if (link && canSee(roster[link.charId])) setActive(link.charId);
      else foreign = { charId: link?.charId, name: link?.name };
    } else {
      followSelection(await OBR.player.getSelection());
    }
    if (!activeRec()) ui.tab = "chars";
    render();
  });
} else {
  readMeta(localMeta);
  if (!activeRec()) ui.tab = "chars";
  render();
}
