import OBR from "@owlbear-rodeo/sdk";
import "./style.css";
import { ABILITIES, PROF_RANKS, PROF_NAMES, parseBuild, computeCharacter, extractPathbuilderId } from "./pathbuilder.js";
import { rollDie, rollFormula, leadingFormula, fmtMod } from "./dice.js";

import { LINK_KEY, ROLL_CHANNEL, PARTY_PREFIX, STORE_KEY, loadStore } from "./shared.js";

// ?token=<id> — окно открыто из контекстного меню токена
const TOKEN_ID = new URLSearchParams(location.search).get("token");

const app = document.getElementById("app");
const inOBR = OBR.isAvailable;

// ---------- состояние ----------
const ctx = { playerId: "local", playerName: "Игрок", role: "PLAYER" };
let store = loadStore();
let ui = { tab: store.active ? "main" : "import", hidden: false, skillFilter: "", log: [], status: "", busy: false };
let party = {};
let foreign = null; // привязка чужого (или не найденного здесь) персонажа для окна токена

function saveStore() {
  localStorage.setItem(STORE_KEY, JSON.stringify(store));
}
function activeEntry() {
  return store.active ? store.chars[store.active] : null;
}
function activeChar() {
  const e = activeEntry();
  if (!e) return null;
  if (!e._c) Object.defineProperty(e, "_c", { value: computeCharacter(e.build), enumerable: false, writable: true });
  return e._c;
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
async function sendRoll(text, variant) {
  ui.log.unshift({ text, hidden: ui.hidden, t: Date.now() });
  ui.log = ui.log.slice(0, 30);
  render();
  await notify(ui.hidden ? "🔒 " + text : text, variant);
  if (inOBR) {
    await OBR.broadcast.sendMessage(
      ROLL_CHANNEL,
      { text, hidden: ui.hidden, from: ctx.playerName },
      { destination: "REMOTE" }
    );
  }
}

function rollCheck(label, mod) {
  const c = activeChar();
  const d = rollDie(20);
  const total = d + mod;
  let tag = "";
  let variant = "DEFAULT";
  if (d === 20) { tag = " — НАТ. 20!"; variant = "SUCCESS"; }
  if (d === 1) { tag = " — нат. 1"; variant = "ERROR"; }
  sendRoll(`${c?.name ?? ctx.playerName}: ${label} — 🎲${d} ${fmtMod(mod)} = ${total}${tag}`, variant);
}

function rollDamage(label, formula, extras = [], crit = false) {
  const c = activeChar();
  const main = rollFormula(formula);
  if (!main) return notify(`Не понял формулу: ${formula}`, "ERROR");
  const bits = [`${main.total} (${main.text})`];
  let total = main.total;
  for (const ex of extras) {
    const f = leadingFormula(ex);
    const r = f && rollFormula(f);
    if (r) {
      total += r.total;
      bits.push(`${r.total} ${ex.replace(f, "").trim()} (${r.text})`);
    } else bits.push(ex);
  }
  if (crit) total *= 2;
  sendRoll(
    `${c?.name ?? ctx.playerName}: урон ${label}${crit ? " (КРИТ ×2)" : ""} — ${total}  [${bits.join(" + ")}]`,
    crit ? "WARNING" : "DEFAULT"
  );
}

// ---------- группа (метаданные комнаты) ----------
function summary(entry) {
  const c = computeCharacter(entry.build);
  return {
    player: ctx.playerName,
    name: c.name,
    level: c.level,
    className: c.className,
    ancestry: c.ancestry,
    hp: entry.hp,
    hpMax: c.hpMax,
    temp: entry.temp || 0,
    ac: c.ac,
    perception: c.perception.value,
    fort: c.saves.fortitude.value,
    ref: c.saves.reflex.value,
    will: c.saves.will.value,
    classDC: c.classDC,
    speed: c.speed,
    hero: entry.hero ?? 1,
    updated: Date.now(),
  };
}

let publishTimer = null;
function publish() {
  if (!inOBR) return;
  clearTimeout(publishTimer);
  publishTimer = setTimeout(async () => {
    const e = activeEntry();
    try {
      await OBR.room.setMetadata({ [PARTY_PREFIX + ctx.playerId]: e ? summary(e) : undefined });
    } catch (err) {
      console.error(err);
    }
  }, 400);
}

function readParty(meta) {
  party = {};
  for (const [k, v] of Object.entries(meta || {})) if (k.startsWith(PARTY_PREFIX) && v) party[k.slice(PARTY_PREFIX.length)] = v;
}

// ---------- импорт ----------
function addCharacter(raw, pbId) {
  const build = parseBuild(raw);
  const c = computeCharacter(build);
  const id = pbId ? "pb" + pbId : "c" + Date.now();
  const prev = store.chars[id];
  store.chars[id] = {
    build,
    pbId: pbId || null,
    hp: prev ? Math.min(prev.hp, c.hpMax) : c.hpMax,
    temp: prev?.temp || 0,
    hero: prev?.hero ?? 1,
    slotsUsed: prev?.slotsUsed || {},
    focusUsed: prev?.focusUsed || 0,
    importedAt: Date.now(),
  };
  store.active = id;
  saveStore();
  publish();
  ui.tab = "main";
  ui.status = "";
  render();
  notify(`Персонаж «${c.name}» загружен`, "SUCCESS");
}

async function importById(input) {
  const id = extractPathbuilderId(input);
  if (!id) {
    ui.status = "Не нашёл ID. Вставьте ссылку вида pathbuilder2e.com/json.php?id=123456 или само число.";
    return render();
  }
  ui.busy = true;
  ui.status = "Загружаю…";
  render();
  try {
    const res = await fetch(`https://pathbuilder2e.com/json.php?id=${id}`);
    if (!res.ok) throw new Error("HTTP " + res.status);
    addCharacter(await res.json(), id);
  } catch (err) {
    ui.status =
      `Не получилось скачать напрямую (${err.message}). Откройте ссылку в браузере, сохраните страницу как .json ` +
      `(или скопируйте весь текст) и загрузите файлом / вставьте ниже.`;
  } finally {
    ui.busy = false;
    render();
  }
}

// ---------- отрисовка ----------
const TABS = [
  ["main", "Лист"],
  ["skills", "Навыки"],
  ["attacks", "Атаки"],
  ["spells", "Магия"],
  ["feats", "Черты"],
  ["gear", "Вещи"],
  ["party", "Группа"],
  ["import", "⚙"],
];

function render() {
  if (foreign) return renderForeign();
  const c = activeChar();
  const e = activeEntry();
  const scroll = document.querySelector(".content")?.scrollTop || 0;
  const tabs = TABS.filter(([k]) => c || k === "import" || k === "party")
    .filter(([k]) => k !== "spells" || (c && (c.casters.length || c.focus.length)))
    .map(([k, l]) => `<button class="tab ${ui.tab === k ? "on" : ""}" data-tab="${k}">${l}</button>`)
    .join("");

  let body = "";
  if (ui.tab === "import" || (!c && ui.tab !== "party")) body = renderImport();
  else if (ui.tab === "party") body = renderParty();
  else if (ui.tab === "skills") body = renderSkills(c);
  else if (ui.tab === "attacks") body = renderAttacks(c);
  else if (ui.tab === "spells") body = renderSpells(c, e);
  else if (ui.tab === "feats") body = renderFeats(c);
  else if (ui.tab === "gear") body = renderGear(c);
  else body = renderMain(c, e);

  app.innerHTML = `
    ${c ? renderHeader(c, e) : `<div class="header"><div class="title">Pathfinder 2e · Pathbuilder</div></div>`}
    <nav class="tabs">${tabs}</nav>
    <div class="content">${body}</div>
    ${renderLog()}
  `;
  const content = document.querySelector(".content");
  if (content) content.scrollTop = scroll;
}

function renderHeader(c, e) {
  const pct = Math.max(0, Math.min(100, (e.hp / c.hpMax) * 100));
  return `
  <div class="header">
    <div class="title-row">
      <div>
        <div class="title">${esc(c.name)}</div>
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

function renderFeats(c) {
  const groups = {};
  for (const f of c.feats) (groups[f.type || "Прочее"] ||= []).push(f);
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
  return specials + featHtml;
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

function partyCard(pid, p) {
  const pct = Math.max(0, Math.min(100, (p.hp / p.hpMax) * 100));
  return `<div class="card party">
    <div class="title-row"><div><b>${esc(p.name)}</b> <span class="muted small">${esc(p.ancestry)} ${esc(p.className)} ${p.level} · ${esc(p.player)}</span></div>
    ${ctx.role === "GM" && pid !== ctx.playerId ? `<button class="mini" data-remove="${esc(pid)}" title="Убрать из списка">×</button>` : ""}</div>
    <div class="hpbar small"><div class="fill" style="width:${pct}%"></div><span>ОЗ ${p.hp}/${p.hpMax}${p.temp ? ` +${p.temp}` : ""}</span></div>
    <div class="pills">
      <span class="pill">КБ ${p.ac}</span><span class="pill">Восп ${fmtMod(p.perception)}</span>
      <span class="pill">Стк ${fmtMod(p.fort)}</span><span class="pill">Реа ${fmtMod(p.ref)}</span><span class="pill">Вол ${fmtMod(p.will)}</span>
      <span class="pill">КС ${p.classDC}</span><span class="pill">${p.speed} фт</span><span class="pill">Героя: ${p.hero}</span>
    </div></div>`;
}

function renderForeign() {
  const p = party[foreign.playerId];
  const mine = foreign.playerId === ctx.playerId;
  let body;
  if (p && (p.name === foreign.name || !foreign.name)) body = partyCard(foreign.playerId, p);
  else if (p) body = `<p class="muted">Сейчас у игрока ${esc(foreign.playerName || "")} активен другой персонаж:</p>` + partyCard(foreign.playerId, p);
  else body = `<p class="muted">Нет данных: игрок ${esc(foreign.playerName || "")} не в сети или не открывал расширение.</p>`;
  if (mine) body += `<p class="muted small">Полный лист «${esc(foreign.name)}» хранится в другом браузере. Импортируйте персонажа здесь, чтобы видеть его целиком.</p>`;
  app.innerHTML = `<div class="header"><div class="title">${esc(foreign.name || "Персонаж")}</div>
    <div class="sub">Привязан к токену · ${esc(foreign.playerName || "")}</div></div>
    <div class="content">${body}</div>`;
}

function renderParty() {
  const list = Object.entries(party);
  if (!inOBR) return `<p class="muted">Группа видна только внутри Owlbear Rodeo.</p>`;
  if (!list.length) return `<p class="muted">Пока никто не загрузил персонажа.</p>`;
  return list
    .sort((a, b) => a[1].name.localeCompare(b[1].name))
    .map(([pid, p]) => partyCard(pid, p))
    .join("");
}

function renderImport() {
  const chars = Object.entries(store.chars);
  const listHtml = chars.length
    ? `<div class="card"><div class="wname">Мои персонажи</div>${chars
        .map(([id, ch]) => {
          const c = computeCharacter(ch.build);
          return `<div class="feat char-row ${id === store.active ? "active" : ""}">
            <button class="link" data-select="${id}">${esc(c.name)}</button>
            <span class="muted small">${esc(c.className)} ${c.level}</span>
            ${ch.pbId ? `<button class="mini" data-refresh="${ch.pbId}" title="Обновить из Pathbuilder">⟳</button>` : ""}
            <button class="mini" data-delete="${id}" title="Удалить">🗑</button></div>`;
        })
        .join("")}</div>`
    : "";
  return `
    ${listHtml}
    <div class="card">
      <div class="wname">Импорт из Pathbuilder 2e</div>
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
      <textarea id="pbText" rows="4" placeholder='{"success":true,"build":{...}}'></textarea>
      <button data-action="import-text">Импортировать текст</button>
      ${ui.status ? `<div class="status">${esc(ui.status)}</div>` : ""}
    </div>
    <p class="muted small">Привязка к токену: правый клик по своему токену → «Привязать персонажа PF2».
      Потом там же «Лист персонажа PF2» откроет лист прямо у токена.</p>
    <p class="muted small">Персонажи хранятся в этом браузере. Краткая сводка (ОЗ, КБ, спасброски) публикуется для группы в комнате.</p>`;
}

function renderLog() {
  if (!ui.log.length) return "";
  return `<div class="log">${ui.log
    .slice(0, 4)
    .map((l) => `<div class="${l.hidden ? "hid" : ""}">${l.hidden ? "🔒 " : ""}${esc(l.text)}</div>`)
    .join("")}</div>`;
}

// ---------- события ----------
function changeHp(kind) {
  const e = activeEntry();
  const c = activeChar();
  const input = document.getElementById("hpDelta");
  const n = Math.abs(parseInt(input?.value, 10));
  if (!n) return;
  if (kind === "dmg") {
    let rest = n;
    if (e.temp) {
      const t = Math.min(e.temp, rest);
      e.temp -= t;
      rest -= t;
    }
    e.hp = Math.max(0, e.hp - rest);
  } else if (kind === "heal") e.hp = Math.min(c.hpMax, e.hp + n);
  else if (kind === "temp") e.temp = Math.max(e.temp || 0, n);
  saveStore();
  publish();
  render();
}

app.addEventListener("click", (ev) => {
  const t = ev.target.closest("button, a, input[type=checkbox]");
  if (!t) return;
  const d = t.dataset;
  const e = activeEntry();

  if (d.tab) { ui.tab = d.tab; return render(); }
  if (d.roll !== undefined && d.mod !== undefined) return rollCheck(d.roll, Number(d.mod));
  if (d.dmg !== undefined) {
    const w = activeChar().weapons[Number(d.dmg)];
    return rollDamage(w.name, w.damage, w.extra, !!d.crit);
  }
  if (d.slot) {
    const n = Number(d.n);
    const used = e.slotsUsed[d.slot] || 0;
    e.slotsUsed[d.slot] = n < used ? n : n + 1;
    saveStore();
    return render();
  }
  if (d.focus !== undefined) {
    const max = activeChar().focusPoints;
    const k = Number(d.focus);
    const avail = max - (e.focusUsed || 0);
    e.focusUsed = max - (k < avail ? k : k + 1);
    saveStore();
    return render();
  }
  if (d.select) { store.active = d.select; saveStore(); publish(); ui.tab = "main"; return render(); }
  if (d.delete) {
    if (!confirm("Удалить персонажа из этого браузера?")) return;
    delete store.chars[d.delete];
    if (store.active === d.delete) store.active = Object.keys(store.chars)[0] || null;
    saveStore(); publish(); return render();
  }
  if (d.refresh) return importById(d.refresh);
  if (d.remove) { OBR.room.setMetadata({ [PARTY_PREFIX + d.remove]: undefined }); return; }

  switch (d.action) {
    case "hidden": ui.hidden = t.checked; return;
    case "dmg": case "heal": case "temp": return changeHp(d.action);
    case "hero-": case "hero+":
      e.hero = Math.max(0, Math.min(3, (e.hero ?? 1) + (d.action === "hero+" ? 1 : -1)));
      saveStore(); publish(); return render();
    case "rest":
      e.hp = activeChar().hpMax; e.temp = 0; e.slotsUsed = {}; e.focusUsed = 0;
      saveStore(); publish(); render();
      return notify("Длительный отдых: ОЗ, ячейки и фокус восстановлены", "SUCCESS");
    case "refocus":
      e.focusUsed = Math.max(0, (e.focusUsed || 0) - 1); saveStore(); return render();
    case "custom": {
      const f = document.getElementById("customFormula").value;
      const r = rollFormula(f);
      if (!r) return notify("Формула вида 2d6+3", "ERROR");
      return sendRoll(`${activeChar()?.name ?? ctx.playerName}: ${f} — ${r.total} (${r.text})`);
    }
    case "import-id": return importById(document.getElementById("pbId").value);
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
  if (ev.target.id === "skillFilter") {
    ui.skillFilter = ev.target.value;
    render();
    const el = document.getElementById("skillFilter");
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }
});

app.addEventListener("change", async (ev) => {
  if (ev.target.id !== "pbFile") return;
  const file = ev.target.files?.[0];
  if (!file) return;
  try {
    const text = await file.text();
    const json = JSON.parse(text);
    addCharacter(json);
  } catch (err) {
    ui.status = "Ошибка чтения файла: " + err.message;
    render();
  }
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

// ---------- привязка к токенам ----------
async function linkOf(itemId) {
  const [item] = await OBR.scene.items.getItems([itemId]);
  return item?.metadata?.[LINK_KEY] || null;
}

async function openFromToken(itemId) {
  const link = await linkOf(itemId);
  if (link && link.playerId === ctx.playerId && store.chars[link.charId]) {
    store.active = link.charId;
    saveStore();
    ui.tab = "main";
  } else {
    foreign = link || { name: "Персонаж не привязан" };
  }
}

let lastSel = "";
async function followSelection(selection) {
  const key = (selection || []).join(",");
  if (key === lastSel) return;
  lastSel = key;
  if (!selection || selection.length !== 1) return;
  const link = await linkOf(selection[0]).catch(() => null);
  if (link && link.playerId === ctx.playerId && store.chars[link.charId] && store.active !== link.charId) {
    store.active = link.charId;
    saveStore();
    publish();
    if (ui.tab === "import") ui.tab = "main";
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
      if (p.name !== ctx.playerName) { ctx.playerName = p.name; publish(); }
      ctx.role = p.role;
    });
    readParty(await OBR.room.getMetadata());
    OBR.room.onMetadataChange((m) => { readParty(m); if (ui.tab === "party" || foreign) render(); });
    OBR.broadcast.onMessage(ROLL_CHANNEL, (event) => {
      const { text, hidden } = event.data || {};
      if (!text) return;
      if (hidden && ctx.role !== "GM") return;
      OBR.notification.show(hidden ? "🔒 " + text : text);
      ui.log.unshift({ text, hidden, t: Date.now() });
      ui.log = ui.log.slice(0, 30);
      render();
    });
    if (TOKEN_ID) await openFromToken(TOKEN_ID);
    else {
      OBR.player.onChange((p) => followSelection(p.selection));
      followSelection(await OBR.player.getSelection());
    }
    publish();
    render();
  });
} else {
  render();
}
