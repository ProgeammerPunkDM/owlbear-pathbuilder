import OBR from "@owlbear-rodeo/sdk";
import "./style.css";
import {
  ABILITIES, SKILLS, PROF_RANKS, PROF_NAMES, parseBuild, computeCharacter, extractPathbuilderId, withExtras, faLevels,
} from "./pathbuilder.js";
import { diffBuilds } from "./diff.js";
import { CONDITIONS, ORDER, expand, penalties, applyConditions, label as condLabel, describe as condDescribe } from "./conditions.js";
import {
  configure, cloudOn, campaign, testCloud, saveRecCloud, saveBuildCloud, addVersionCloud, addEventCloud,
  listEventsCloud, listCharsCloud, getBuildCloud, exportCloud, adminStatus, adminVerify, adminSetPassword, deleteCharCloud, clearHistoryCloud,
} from "./cloud.js";
import { rollDie, rollFormula, leadingFormula, fmtMod } from "./dice.js";
import {
  NS, LINK_KEY, ROLL_CHANNEL, CHAR_PREFIX, OLD_PARTY_PREFIX, OLD_STORE_KEY,
  getBuild, setBuild, removeBuild, getActive, setActive, legacyChars, rosterFrom, hpState,
  SETTINGS_KEY, SESSION_KEY, STATS_PREFIX, newId,
} from "./shared.js";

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
let stats = {}; // charId -> удача за текущую сессию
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
  const key = b.v + JSON.stringify(rec.fa || {});
  const hit = computed.get(rec.id);
  if (hit && hit.key === key) return hit.c;
  const c = computeCharacter(withExtras(b.build, rec.fa));
  computed.set(rec.id, { key, c });
  return c;
}
/** Лист с учётом состояний (все числа уже со штрафами) */
const sheetOf = (rec) => applyConditions(charOf(rec), rec?.st?.conds);
const activeChar = () => sheetOf(activeRec());

// ---------- метаданные комнаты ----------
function readMeta(meta) {
  roster = rosterFrom(meta);
  settings = meta?.[SETTINGS_KEY] || {};
  session = meta?.[SESSION_KEY] || { n: 1 };
  stats = {};
  for (const [k, v] of Object.entries(meta || {})) if (k.startsWith(STATS_PREFIX) && v) stats[k.slice(STATS_PREFIX.length)] = v;
  configure(settings.cloud);
}
const localMeta = {}; // вне Owlbear — имитация метаданных комнаты
async function setMeta(update) {
  if (inOBR) return OBR.room.setMetadata(update);
  Object.assign(localMeta, update);
  readMeta(localMeta);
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
  const cur = stats[charId];
  const s = cur && cur.s === session.n ? { ...cur } : { s: session.n, n: 0, sum: 0, n20: 0, n1: 0, ds: 0, de: 0 };
  fn(s);
  stats[charId] = s;
  setMeta({ [STATS_PREFIX + charId]: s }).catch(() => {});
}
function luckHtml(charId) {
  const s = stats[charId];
  if (!s || s.s !== session.n || (!s.n && !s.de)) return `<div class="luck muted small">🎲 в этой сессии бросков ещё не было</div>`;
  const avg = s.n ? (s.sum / s.n).toFixed(1) : "—";
  const dmg = s.de ? Math.round((s.ds / s.de) * 100) + "%" : "—";
  return `<div class="luck small" title="Средний результат d20 (без модификаторов); урон — сумма кубов урона относительно среднего ожидаемого">
    🎲 d20 ср. <b>${avg}</b> (${s.n}) · нат.20 ×${s.n20} · нат.1 ×${s.n1} · кубы урона ${dmg}</div>`;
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

function rollCheck(label, mod) {
  const note = activeChar()?.notes?.[label];
  const c = activeChar();
  const d = rollDie(20);
  let tag = "", variant = "DEFAULT";
  if (d === 20) { tag = " — НАТ. 20!"; variant = "SUCCESS"; }
  if (d === 1) { tag = " — нат. 1"; variant = "ERROR"; }
  const rec = activeRec();
  if (rec) addStats(rec.id, (s) => { s.n++; s.sum += d; if (d === 20) s.n20++; if (d === 1) s.n1++; });
  sendRoll(`${c?.name ?? ctx.playerName}: ${label} — 🎲${d} ${fmtMod(mod)} = ${d + mod}${tag}${note ? ` (с учётом: ${note})` : ""}`, variant,
    { label, d20: d, mod, total: d + mod });
}

function rollDamage(label, formula, extras = [], crit = false) {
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
  const rec = activeRec();
  if (rec && diceExp) addStats(rec.id, (s) => { s.ds += diceSum; s.de += diceExp; });
  const dnote = c?.notes?.[`урон ${label}`];
  sendRoll(`${c?.name ?? ctx.playerName}: урон ${label}${crit ? " (КРИТ ×2)" : ""} — ${total}  [${bits.join(" + ")}]${dnote ? ` (с учётом: ${dnote})` : ""}`,
    crit ? "WARNING" : "DEFAULT", { label: "урон " + label, total, crit, diceSum, diceExp });
}

// ---------- импорт ----------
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
    if (pbId && roster[id] && roster[id].name !== c.name) id = `pb${pbId}-${Date.now().toString(36)}`;
    if (!id) {
      // Импорт файлом/текстом: персонаж с таким именем уже есть — спрашиваем, обновить или добавить
      const same = Object.values(roster).find((r) => r.name === c.name && canSee(r));
      if (same) {
        return askConfirm(
          `В комнате уже есть «${c.name}». Обновить его (прогресс и история сохранятся) или добавить ещё одного?`,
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
    name: c.name, level: c.level, className: c.className, ancestry: c.ancestry,
    owner: prev ? prev.owner : mineByDefault ? ctx.playerId : null,
    ownerName: prev ? prev.ownerName : mineByDefault ? ctx.playerName : "",
    createdBy: prev?.createdBy || ctx.playerId,
    sum: summaryOf(c),
    st: { ...st, hp: Math.min(st.hp, c.hpMax) },
  };
  if (prev?.fa) rec.fa = prev.fa;
  setActive(id);
  ui.tab = "main";
  ui.status = "";
  saveRec(rec);
  notify(`Персонаж «${c.name}» ${prev ? "обновлён" : "добавлен в комнату"}`, "SUCCESS");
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

async function importById(input) {
  const id = extractPathbuilderId(input);
  if (!id) {
    ui.status = "Не нашёл ID. Вставьте ссылку вида pathbuilder2e.com/json.php?id=123456 или само число.";
    return render();
  }
  ui.busy = true; ui.status = "Загружаю…"; render();
  try {
    const res = await fetch(`https://pathbuilder2e.com/json.php?id=${id}`);
    if (!res.ok) throw new Error("HTTP " + res.status);
    addCharacter(await res.json(), id);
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
  setMeta({ [CHAR_PREFIX + id]: undefined, [STATS_PREFIX + id]: undefined });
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
          const ids = all ? Object.keys(stats) : [rec.id];
          setMeta(Object.fromEntries(ids.map((id) => [STATS_PREFIX + id, undefined])));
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
  ["main", "Лист"], ["skills", "Навыки"], ["attacks", "Атаки"], ["spells", "Магия"],
  ["feats", "Черты"], ["gear", "Вещи"], ["history", "История"], ["party", "Группа"], ["chars", "⚙"],
];

function render() {
  if (foreign) return renderForeign();
  const rec = activeRec();
  const c = sheetOf(rec);
  const scroll = document.querySelector(".content")?.scrollTop || 0;
  const sheetTabs = new Set(["main", "skills", "attacks", "spells", "feats", "gear", "history"]);
  if (sheetTabs.has(ui.tab) && !c) ui.tab = rec ? "main" : "chars";
  const tabs = TABS.filter(([k]) => c || !sheetTabs.has(k))
    .filter(([k]) => k !== "spells" || (c && (c.casters.length || c.focus.length)))
    .map(([k, l]) => `<button class="tab ${ui.tab === k ? "on" : ""}" data-tab="${k}" ${k === "chars" ? `title="Персонажи"` : ""}>${l}</button>`)
    .join("");

  let body;
  if (ui.tab === "chars") body = renderChars();
  else if (ui.tab === "party") body = renderParty();
  else if (!c) body = renderWaiting(rec);
  else if (ui.tab === "skills") body = renderSkills(c);
  else if (ui.tab === "attacks") body = renderAttacks(c);
  else if (ui.tab === "spells") body = renderSpells(c, rec.st);
  else if (ui.tab === "feats") body = renderFeats(c, rec);
  else if (ui.tab === "history") body = renderHistory(rec);
  else if (ui.tab === "gear") body = renderGear(c);
  else body = renderMain(c, rec.st);

  app.innerHTML = `
    ${c ? renderHeader(c, rec.st) : `<div class="header"><div class="title">Pathfinder 2e · Pathbuilder</div>
      <div class="sub">${isGM() ? "Вы ГМ" : esc(ctx.playerName)}</div></div>`}
    ${c && sheetTabs.has(ui.tab) ? renderCondBar(rec, "sheet") : ""}
    <nav class="tabs">${tabs}</nav>
    <div class="content">${renderAsk()}${body}</div>
    ${renderLog()}`;
  const content = document.querySelector(".content");
  if (content) content.scrollTop = scroll;
}

function renderWaiting(rec) {
  if (!rec) return `<p class="muted">Нет персонажа.</p>`;
  return `<div class="card"><div class="wname">${esc(rec.name)}</div>
    <p class="muted">Получаю лист персонажа… Он передаётся из браузера ГМ, поэтому ГМ должен быть в комнате.
    После первой загрузки лист сохранится у вас.</p></div>`;
}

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
  const s = rec.sum, conds = rec.st?.conds;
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
    </div>${renderCondBar(rec, "party")}${luckHtml(rec.id)}</div>`;
}

function renderParty() {
  if (!inOBR && !Object.keys(roster).length) return `<p class="muted">Группа видна внутри Owlbear Rodeo.</p>`;
  const list = Object.values(roster).filter((r) => isGM() || r.owner).sort(byName);
  if (!list.length) return `<p class="muted">В комнате пока нет персонажей.</p>`;
  const head = `<div class="session-row"><b>Сессия №${session.n}</b>
    ${isGM() ? `<button class="mini" data-action="new-session" title="Обнулить счётчики удачи">Начать новую</button>${session.n > 1 ? ` <button class="mini" data-action="undo-session" title="Вернуть предыдущий номер сессии">↶ №${session.n - 1}</button>` : ""}` : ""}</div>`;
  return head + list.map(partyCard).join("");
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
        ${rec.pbId && (isGM() || rec.createdBy === ctx.playerId) ? `<button class="mini" data-refresh="${esc(rec.pbId)}" title="Обновить из Pathbuilder (прогресс сохранится)">⟳</button>` : ""}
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
        ${renderSwitcher(c)}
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
    </div>
  </div>`;
}

function stat(label, value, action, title = "") {
  return `<button class="stat" data-roll="${esc(label)}" data-mod="${value}" ${title ? `title="${esc(title)}"` : ""}>
    <div class="v">${fmtMod(value)}</div><div class="l">${esc(label)}</div></button>`;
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
      <div class="big"><div class="v">${c.ac}${c.shield ? `<small>+${c.shield}</small>` : ""}</div><div class="l">КБ</div></div>
      ${stat("Восприятие", c.perception.value, null, PROF_NAMES[c.perception.rank])}
      <div class="big"><div class="v">${c.speed}</div><div class="l">Скорость, фт</div></div>
    </div>
    <div class="row3">${saves}</div>
    <div class="row3">
      <div class="big"><div class="v">${c.classDC}</div><div class="l">КС класса</div></div>
      <button class="big" data-roll="Инициатива (Восприятие)" data-mod="${c.perception.value}"><div class="v">⚔</div><div class="l">Инициатива</div></button>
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
      (s) => `<button class="line ${s.rank ? "" : "dim"}" data-roll="${esc(s.label)}" data-mod="${s.value}" title="${esc(s.en)}">
        ${rankBadge(s.rank)}<span class="name">${esc(s.label)}</span>
        <span class="ab-tag">${ABILITIES.find((a) => a[0] === s.ability)[1]}</span>
        <span class="mod">${fmtMod(s.value)}</span></button>`
    )
    .join("");
  return `<input class="filter" id="skillFilter" placeholder="Поиск навыка…" value="${esc(ui.skillFilter)}"/>${rows}`;
}

function renderAttacks(c) {
  if (!c.weapons.length) return `<p class="muted">Оружия в экспорте нет.</p>`;
  return c.weapons
    .map((w, i) => {
      const map = [0, -5, -10];
      return `<div class="card weapon">
        <div class="wname"><a href="${aon(w.baseName)}" target="_blank" rel="noopener">${esc(w.name)}</a>
          ${w.runes.length ? `<span class="muted"> · ${esc(w.runes.join(", "))}</span>` : ""}</div>
        <div class="wrow">
          ${map
            .map(
              (p, k) =>
                `<button data-roll="${esc(w.name)}: атака${k ? ` (${k + 1}-я)` : ""}" data-mod="${w.attack + p}">${fmtMod(w.attack + p)}</button>`
            )
            .join("")}
          <button class="dmg" data-dmg="${i}">${esc(w.damage)} ${esc(w.damageType)}</button>
          <button class="dmg crit" data-dmg="${i}" data-crit="1" title="Критическое попадание">×2</button>
        </div>
        ${w.extra.length ? `<div class="muted small">+ ${esc(w.extra.join(", "))}</div>` : ""}
        <div class="muted small">Для оружия с признаком «ловкое» штраф −4/−8 вместо −5/−10.</div>
      </div>`;
    })
    .join("");
}

function renderSpells(c, e) {
  const out = [];
  c.casters.forEach((cs, ci) => {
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
          <div class="spells">${list.map((s) => `<a href="${aon(s)}" target="_blank" rel="noopener">${esc(s)}</a>`).join("")}</div></div>`;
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
          (f) => `<div class="wrow"><span class="muted">${esc(f.tradition)}</span>
            <button data-roll="Фокусное: атака" data-mod="${f.attack}">Атака ${fmtMod(f.attack)}</button><span class="pill">КС ${f.dc}</span></div>
            <div class="spells">${[...f.cantrips, ...f.spells].map((s) => `<a href="${aon(s)}" target="_blank" rel="noopener">${esc(s)}</a>`).join("")}</div>`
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
            <a href="${aon(f.name)}" target="_blank" rel="noopener">${esc(f.name)}</a>${f.extra ? ` <span class="muted">(${esc(f.extra)})</span>` : ""}</div>`
        )
        .join("")}</div>`
    )
    .join("");
  const specials = c.specials.length
    ? `<div class="card"><div class="wname">Особенности</div><div class="spells">${c.specials
        .map((s) => `<a href="${aon(s)}" target="_blank" rel="noopener">${esc(s)}</a>`)
        .join("")}</div></div>`
    : "";
  return renderFA(c, rec) + specials + featHtml;
}

function renderGear(c) {
  const m = c.money;
  const money = ["pp", "gp", "sp", "cp"]
    .map((k, i) => `<span class="pill">${m[k] || 0} ${["пм", "зм", "см", "мм"][i]}</span>`)
    .join(" ");
  const items = c.equipment
    .map(
      (it) => `<div class="feat"><span class="lvl">${it.qty}×</span>
        <a href="${aon(it.name)}" target="_blank" rel="noopener">${esc(it.name)}</a>${it.invested ? ` <span class="pill small">вложено</span>` : ""}</div>`
    )
    .join("");
  return `<div class="card">${money}</div><div class="card">${items || `<span class="muted">Пусто</span>`}</div>`;
}

function renderLog() {
  if (!ui.log.length) return "";
  return `<div class="log">${ui.log
    .slice(0, 4)
    .map((l) => `<div class="${l.hidden ? "hid" : ""}">${l.hidden ? "🔒 " : ""}${esc(l.text)}</div>`)
    .join("")}</div>`;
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
  if (editable && (conds.frightened || conds.persistent)) extra.push(`<button class="mini" data-action="end-turn" data-rec="${esc(rec.id)}" title="Испуг −1, продолжительный урон и проверка КС 15">Конец хода</button>`);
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
      notify(`${rec.name}: 0 ОЗ — без сознания, «При смерти ${s.conds.dying}»`, "ERROR");
    } else {
      s.conds.dying += 1; // урон по умирающему
      notify(`${rec.name}: урон при смерти — «При смерти ${s.conds.dying}»`, "ERROR");
    }
    checkDeath(s, rec);
  }
}
function checkDeath(s, rec) {
  const limit = 4 - (s.conds.doomed || 0);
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
        const ended = flat >= 15;
        lines.push(`${part}: урон ${dmg}${r ? ` (${r.text})` : ""}, проверка 🎲${flat} — ${ended ? "эффект закончился" : "продолжается"}`);
        if (!ended) keep.push(part);
      }
      if (keep.length) s.conds.persistent = keep.join(", "); else delete s.conds.persistent;
    }
  }, () => `Конец хода: ${lines.join("; ")}`);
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
/** Перерисовка без потери фокуса в поле ввода */
function renderSoon() {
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
        ${v ? `<a href="${aon(v)}" target="_blank" rel="noopener" title="Archives of Nethys">↗</a>` : ""}</div>`;
    })
    .join("");
  const skills = Object.entries(fa.skills || {})
    .map(([k, r]) => `<span class="pill">${esc(skillLabel(k))}: ${PROF_NAMES[r]} <button class="x" data-fa-skill-del="${esc(k)}" title="Убрать">×</button></span>`)
    .join(" ");
  const opts = c.skills.map((sk) => `<option value="${esc(sk.key)}">${esc(sk.label)}</option>`).join("");
  return `<div class="card fa">
    <div class="wname">Свободный архетип</div>
    <div class="muted small">Дополнительная черта архетипа на каждом чётном уровне. Эффекты черт (броня, заклинания)
      не считаются автоматически — владение навыками от посвящения добавьте ниже.</div>
    ${slots || `<span class="muted small">Первая ячейка — на 2 уровне.</span>`}
    <div class="wname small">Владение навыками от архетипа</div>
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
    ui.hist = { charId: rec.id, items: await listEventsCloud(rec.id) };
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

function sessionSummary(items) {
  const by = new Map();
  for (const e of items) {
    if (e.kind !== "roll" || !e.data) continue;
    const k = e.session || "?";
    const s = by.get(k) || { n: 0, sum: 0, n20: 0, n1: 0, ds: 0, de: 0 };
    if (typeof e.data.d20 === "number") { s.n++; s.sum += e.data.d20; if (e.data.d20 === 20) s.n20++; if (e.data.d20 === 1) s.n1++; }
    if (e.data.diceExp) { s.ds += e.data.diceSum; s.de += e.data.diceExp; }
    by.set(k, s);
  }
  if (!by.size) return "";
  const rows = [...by.entries()]
    .sort((a, b) => Number(b[0]) - Number(a[0]))
    .map(([k, s]) => `<tr><td>№${esc(k)}</td><td>${s.n ? (s.sum / s.n).toFixed(1) : "—"}</td><td>${s.n}</td>
      <td>${s.n20}</td><td>${s.n1}</td><td>${s.de ? Math.round((s.ds / s.de) * 100) + "%" : "—"}</td></tr>`)
    .join("");
  return `<div class="card"><div class="wname">Удача по сессиям</div>
    <table class="tbl"><tr><th>Сессия</th><th>ср. d20</th><th>бросков</th><th>20</th><th>1</th><th>кубы урона</th></tr>${rows}</table></div>`;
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
  return `${h.items ? sessionSummary(h.items) : ""}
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
    <div class="card"><label class="toggle"><input type="checkbox" data-action="fa-toggle" ${settings.freeArchetype ? "checked" : ""}/>
      Вариант «Свободный архетип»</label>
      <span class="muted small">Добавляет на вкладке «Черты» ячейки черт архетипа на чётных уровнях.</span></div>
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
  if (d.condAdd) return changeCond(d.rec, d.condAdd, "inc");
  if (d.condInc) return changeCond(d.rec, d.condInc, "inc");
  if (d.condDec) return changeCond(d.rec, d.condDec, "dec");
  if (d.condDel) return changeCond(d.rec, d.condDel, "del");
  if (d.roll !== undefined && d.mod !== undefined) return rollCheck(d.roll, Number(d.mod));
  if (d.dmg !== undefined) {
    const w = activeChar().weapons[Number(d.dmg)];
    return rollDamage(w.name, w.damage, w.extra, !!d.crit);
  }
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
  if (d.refresh) return importById(d.refresh);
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
        s.hp = effSummary(r).hpMax; s.temp = 0; s.slotsUsed = {}; s.focusUsed = 0;
      }, "Длительный отдых: ОЗ, ячейки и фокус восстановлены; Утомление снято, Обречён и Истощение −1");
      return notify("Длительный отдых: ОЗ, ячейки и фокус восстановлены", "SUCCESS");
    case "refocus":
      return updateState((s) => { s.focusUsed = Math.max(0, (s.focusUsed || 0) - 1); }, "Перефокусировка: +1 очко фокуса");
    case "custom": {
      const f = document.getElementById("customFormula").value;
      const r = rollFormula(f);
      if (!r) return notify("Формула вида 2d6+3", "ERROR");
      return sendRoll(`${activeChar()?.name ?? ctx.playerName}: ${f} — ${r.total} (${r.text})`);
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
    case "recovery": return recoveryCheck(d.rec);
    case "admin-save": return saveAdminPass();
    case "admin-forget": localStorage.removeItem(ADMIN_KEY); ui.adminMsg = ""; return render();
    case "fa-skill-add": {
      const key = document.getElementById("faSkill").value;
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
        () => setMeta({ [SESSION_KEY]: { n: session.n + 1, started: Date.now(), prev: session.started || null } }).then(render));
    }
    case "undo-session": {
      return askConfirm(`Вернуться к сессии №${session.n - 1}? Счётчики удачи той сессии вернутся, если в новой ещё не было бросков.`, "Вернуть",
        () => setMeta({ [SESSION_KEY]: { n: session.n - 1, started: session.prev || session.started } }).then(render));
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
    readMeta(meta);
    OBR.room.onMetadataChange((m) => { readMeta(m); renderSoon(); });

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
