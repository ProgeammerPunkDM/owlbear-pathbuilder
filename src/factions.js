// Фракции кампании (только ГМ): часы, признаки, улики, сетка «фракции × локации», журнал хода фракций.
// Хранится в браузере ГМ (localStorage), а не в метаданных комнаты: игроки не видят,
// лимит комнаты (16 КБ) не тратится. Для переноса на другое устройство — экспорт/импорт JSON.
import { NS, newId } from "./shared.js";
import { CAMPAIGN } from "./campaign.js";

const KEY = `${NS}/factions.v1`;
const COLORS = ["#c0392b", "#2b6cb0", "#b7791f", "#2f855a", "#805ad5", "#d53f8c", "#319795", "#718096"];

const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

let data = null;
const ui = { view: "list", edit: null, del: null, turn: false, open: {} };
let env = { render: () => {}, session: () => 1, notify: () => {} };

/** render — перерисовать окно; session — номер текущей сессии; notify — уведомление Owlbear */
export function initFactions(opts) {
  env = { ...env, ...opts };
}

function load() {
  if (data) return data;
  try { data = JSON.parse(localStorage.getItem(KEY)); } catch { data = null; }
  if (!data?.factions) data = structuredClone(CAMPAIGN);
  return data;
}
function save() {
  localStorage.setItem(KEY, JSON.stringify(data));
}
const fac = (id) => load().factions.find((f) => f.id === id);
const loc = (id) => load().locations.find((l) => l.id === id);

function blankFaction() {
  const used = new Set(load().factions.map((f) => f.color));
  return {
    id: newId(), name: "Новая фракция", color: COLORS.find((c) => !used.has(c)) || COLORS[0], hidden: false,
    goal: "", need: "", method: "", allies: "", enemies: "", face: "", notes: "", back: "",
    clock: { name: "Часы", filled: 0, signs: ["", "", "", "", "", ""] }, clues: [],
  };
}

// ---------- отрисовка ----------
export function renderFactions() {
  load();
  const views = [["list", "Фракции"], ["grid", "Сетка"], ["log", `Журнал${data.log.length ? ` (${data.log.length})` : ""}`]]
    .map(([k, l]) => `<button class="mini ${ui.view === k ? "on" : ""}" data-fx="view" data-v="${k}">${l}</button>`).join("");
  const head = `<div class="card"><div class="title-row"><div class="wname">Мир кампании</div>
      <button class="primary" data-fx="turn">${ui.turn ? "Закрыть ход" : "⏳ Ход фракций"}</button></div>
    <div class="chips">${views}</div>
    <div class="muted small">Видно только вам. Хранится в этом браузере — для другого устройства используйте экспорт.</div></div>`;
  const turn = ui.turn ? renderTurn() : "";
  let body;
  if (ui.view === "grid") body = renderGrid();
  else if (ui.view === "log") body = renderLogView();
  else body = data.factions.map(renderFaction).join("") +
    `<button data-fx="add-faction">＋ Фракция</button>` + renderBackup();
  return head + turn + body;
}

function clockHtml(f, big) {
  const n = f.clock.signs.length;
  const segs = f.clock.signs.map((s, i) =>
    `<button class="fx-seg ${i < f.clock.filled ? "on" : ""}" style="--c:${f.color}" data-fx="seg" data-f="${f.id}" data-i="${i}"
      title="${esc(`${i + 1}. ${s || "—"}`)}"></button>`).join("");
  return `<div class="fx-clock ${big ? "big" : ""}" title="${esc(f.clock.name)}">${segs}<span class="small muted">${f.clock.filled}/${n}</span></div>`;
}

function renderFaction(f) {
  if (ui.edit === f.id) return renderFactionEdit(f);
  const n = f.clock.signs.length;
  const open = ui.open[f.id];
  const next = f.clock.filled < n ? f.clock.signs[f.clock.filled] : null;
  const field = (l, v) => (v ? `<div><span class="muted">${l}:</span> ${esc(v)}</div>` : "");
  const signs = f.clock.signs.map((s, i) =>
    `<li class="${i < f.clock.filled ? "done" : i === f.clock.filled ? "next" : ""}">${esc(s || "—")}</li>`).join("");
  const clues = f.clues.map((c, i) =>
    `<button class="line fx-clue ${c.done ? "dim" : ""}" data-fx="clue" data-f="${f.id}" data-i="${i}">
      <span>${c.done ? "☑" : "☐"}</span><span class="name">${esc(c.t)}</span></button>`).join("");
  const left = f.clues.filter((c) => !c.done).length;
  return `<div class="card fx-card" style="--c:${f.color}">
    <div class="title-row">
      <button class="fx-name" data-fx="toggle" data-f="${f.id}">${open ? "▾" : "▸"} ${esc(f.name)}${f.hidden ? ` <span class="pill small">скрыта</span>` : ""}</button>
      <button class="mini" data-fx="edit" data-f="${f.id}" title="Редактировать">✎</button>
    </div>
    ${clockHtml(f)}
    <div class="small"><span class="muted">${esc(f.clock.name)} · дальше:</span> ${next ? esc(next) : "<b>часы заполнены</b>"}</div>
    ${open ? `
      ${field("Цель", f.goal)}${field("Нужда", f.need)}${field("Метод", f.method)}
      ${field("Союзники", f.allies)}${field("Враги", f.enemies)}${field("Лицо", f.face)}
      <div class="muted small">Часы «${esc(f.clock.name)}» — клик по делению отмечает его:</div>
      <ol class="fx-signs">${signs}</ol>
      ${f.back ? `<div class="fx-back"><span class="muted">Обратный ход:</span> ${esc(f.back)}</div>` : ""}
      ${f.clues.length ? `<div class="muted small">Улики и секреты — не раскрыто ${left} из ${f.clues.length}:</div>${clues}` : ""}
      ${f.notes ? `<div class="fx-notes">${esc(f.notes)}</div>` : ""}` : ""}
  </div>`;
}

function renderFactionEdit(f) {
  const inp = (k, l, ph = "") => `<label class="small muted">${l}<input data-fxf="f|${f.id}|${k}" value="${esc(f[k])}" placeholder="${esc(ph)}"/></label>`;
  const area = (k, l) => `<label class="small muted">${l}<textarea rows="3" data-fxf="f|${f.id}|${k}">${esc(f[k])}</textarea></label>`;
  const signs = f.clock.signs.map((s, i) =>
    `<div class="custom"><span class="small muted fx-num">${i + 1}.</span><input data-fxf="sign|${f.id}|${i}" value="${esc(s)}" placeholder="Что происходит и что заметят игроки"/></div>`).join("");
  const clues = f.clues.map((c, i) =>
    `<div class="custom"><input data-fxf="clue|${f.id}|${i}" value="${esc(c.t)}"/><button class="mini" data-fx="clue-del" data-f="${f.id}" data-i="${i}" title="Убрать">×</button></div>`).join("");
  const colors = COLORS.map((c) => `<button class="fx-color ${c === f.color ? "on" : ""}" style="--c:${c}" data-fx="color" data-f="${f.id}" data-c="${c}"></button>`).join("");
  const del = ui.del === f.id
    ? `<button class="danger" data-fx="del-faction" data-f="${f.id}">Точно удалить «${esc(f.name)}»</button>`
    : `<button class="danger" data-fx="ask-del" data-f="${f.id}">Удалить фракцию</button>`;
  return `<div class="card fx-card" style="--c:${f.color}">
    <div class="title-row"><div class="wname">Редактирование</div><button class="primary" data-fx="edit" data-f="${f.id}">Готово</button></div>
    ${inp("name", "Название")}
    <div class="chips">${colors}<button class="mini" data-fx="hide" data-f="${f.id}" title="Игроки пока не знают о фракции">${f.hidden ? "☑" : "☐"} скрыта от игроков</button></div>
    ${inp("goal", "Цель — чего хочет")}${inp("need", "Нужда — чего не хватает (за этим придёт в другие локации)")}
    ${inp("method", "Метод — как действует")}${inp("allies", "Союзники")}${inp("enemies", "Враги")}${inp("face", "Лицо — NPC, которого встретят игроки")}
    <label class="small muted">Название часов<input data-fxf="clock|${f.id}|name" value="${esc(f.clock.name)}"/></label>
    <div class="small muted">Деления: событие и признак, который увидят игроки</div>${signs}
    <div class="row-actions"><button data-fx="seg-add" data-f="${f.id}">＋ деление</button><button data-fx="seg-del" data-f="${f.id}" ${f.clock.signs.length <= 2 ? "disabled" : ""}>− деление</button></div>
    ${inp("back", "Обратный ход — что откатывает часы (необязательно)")}
    <div class="small muted">Улики и секреты</div>${clues}
    <button data-fx="clue-add" data-f="${f.id}">＋ улика</button>
    ${area("notes", "Заметки")}
    ${del}
  </div>`;
}

function renderTurn() {
  const rows = data.factions.map((f) => {
    const n = f.clock.signs.length;
    const full = f.clock.filled >= n;
    return `<div class="fx-turn-row" style="--c:${f.color}">
      <div class="title-row"><b>${esc(f.name)}</b>${clockHtml(f)}</div>
      <div class="small">${full ? "<b>Часы заполнены</b> — последствие наступило" : `→ ${esc(f.clock.signs[f.clock.filled] || "—")}`}</div>
      ${full ? "" : `<button class="mini" data-fx="advance" data-f="${f.id}">＋1 продвинуть</button>`}
    </div>`;
  }).join("");
  return `<div class="card ask">
    <div class="wname">Ход фракций · сессия №${env.session()}</div>
    <div class="small">1. Продвиньте 1–2 часов: тех, кого игроки не трогали, или тех, кому помешали (они мстят).<br>
      2. В журнале запишите, <b>где игроки увидят признак</b>: слух, беженцы, сгоревший обоз, цены на рынке.<br>
      3. Сорванный план не сбрасывает часы — фракция ищет обходной путь.</div>
    ${rows}
  </div>`;
}

function renderGrid() {
  const fs = data.factions, ls = data.locations;
  const cell = (f, l) => (data.grid[f.id]?.[l.id] || "").trim();
  const head = `<tr><th></th>${ls.map((l) => `<th title="${esc(l.name)}"><span>${esc(l.name)}</span></th>`).join("")}</tr>`;
  const rows = fs.map((f) => `<tr><th style="color:${f.color}" title="${esc(f.name)}">${esc(f.name)}</th>${ls.map((l) => {
    const v = cell(f, l);
    return `<td><button class="fx-dot ${v ? "on" : ""}" style="--c:${f.color}" data-fx="goto-loc" data-l="${l.id}" title="${esc(v || "нет следа")}"></button></td>`;
  }).join("")}</tr>`).join("");
  const warnL = ls.filter((l) => fs.filter((f) => cell(f, l)).length < 2).map((l) => esc(l.name));
  const warnF = fs.filter((f) => !f.hidden && ls.filter((l) => cell(f, l)).length < 3).map((f) => esc(f.name));
  const warn = (warnL.length || warnF.length) ? `<div class="card fx-warn small">
      ${warnL.length ? `<div>Меньше 2 фракций в локации: ${warnL.join(", ")}</div>` : ""}
      ${warnF.length ? `<div>Фракция меньше чем в 3 локациях: ${warnF.join(", ")}</div>` : ""}
      <div class="muted">Здесь мир «рвётся»: добавьте след фракции — слух, NPC, улику, последствие.</div></div>`
    : `<div class="card small">Каждая локация связана хотя бы с двумя фракциями — мир цельный.</div>`;
  const cards = ls.map((l) => {
    const delBtn = ui.del === l.id
      ? `<button class="mini danger" data-fx="del-loc" data-l="${l.id}">Точно?</button>`
      : `<button class="mini" data-fx="ask-del" data-f="${l.id}" title="Удалить локацию">×</button>`;
    return `<div class="card" id="fx-loc-${l.id}">
      <div class="custom"><input class="fx-locname" data-fxf="loc|${l.id}|name" value="${esc(l.name)}"/>${delBtn}</div>
      ${fs.map((f) => `<label class="fx-cell small"><span style="color:${f.color}">${esc(f.name)}</span>
        <input data-fxf="grid|${f.id}|${l.id}" value="${esc(cell(f, l))}" placeholder="нет следа"/></label>`).join("")}
    </div>`;
  }).join("");
  return `<div class="card"><div class="fx-grid-wrap"><table class="fx-grid">${head}${rows}</table></div>
      <div class="muted small">● — фракция оставила след. Клик — к карточке локации.</div></div>
    ${warn}${cards}<button data-fx="add-loc">＋ Локация</button>`;
}

function renderLogView() {
  if (!data.log.length) return `<p class="muted">Журнал пуст. Он заполняется, когда вы продвигаете часы.</p>`;
  const bySession = {};
  for (const e of data.log) (bySession[e.session] ||= []).push(e);
  return Object.keys(bySession).sort((a, b) => b - a).map((s) => `<div class="card">
    <div class="wname">Сессия №${esc(s)}</div>
    ${bySession[s].map((e) => {
      const f = fac(e.f);
      return `<div class="fx-log" style="--c:${f?.color || "#888"}">
        <div class="title-row"><span><b>${esc(f?.name || e.fname)}</b> ${e.from}→${e.to}</span>
          <button class="mini" data-fx="log-del" data-id="${e.id}" title="Убрать запись">×</button></div>
        <div class="small">${esc(e.text || "—")}</div>
        <input class="small" data-fxf="log|${e.id}|where" value="${esc(e.where)}" placeholder="Где игроки увидят признак?"/>
      </div>`;
    }).join("")}</div>`).join("");
}

function renderBackup() {
  return `<details class="card"><summary class="wname">Резервная копия</summary>
    <div class="row-actions wrap">
      <button data-fx="export">⭳ Экспорт JSON</button>
      <label class="fx-file"><input type="file" id="fxFile" accept=".json,application/json" hidden/><span>⭱ Импорт JSON</span></label>
    </div>
    ${ui.del === "reset"
      ? `<button class="danger" data-fx="reset">Точно заменить всё шаблоном кампании</button>`
      : `<button data-fx="ask-del" data-f="reset">Вернуть шаблон кампании</button>`}
  </details>`;
}

// ---------- действия ----------
function logAdvance(f, from, to) {
  if (to <= from) return;
  for (let i = from; i < to; i++) {
    data.log.unshift({ id: newId(), session: env.session(), f: f.id, fname: f.name, from: i, to: i + 1, text: f.clock.signs[i] || "", where: "", at: Date.now() });
  }
}

/** Клик по кнопке с data-fx. Возвращает true, если обработан. */
export function factionClick(d) {
  load();
  const f = d.f ? fac(d.f) : null;
  const a = d.fx;
  if (a !== "ask-del" && a !== "del-faction" && a !== "del-loc" && a !== "reset") ui.del = null;
  switch (a) {
    case "view": ui.view = d.v; break;
    case "turn": ui.turn = !ui.turn; break;
    case "toggle": ui.open[f.id] = !ui.open[f.id]; break;
    case "edit": ui.edit = ui.edit === f.id ? null : f.id; break;
    case "seg": {
      const i = Number(d.i), from = f.clock.filled;
      f.clock.filled = i < from ? i : i + 1;
      logAdvance(f, from, f.clock.filled);
      save();
      break;
    }
    case "advance": {
      const from = f.clock.filled;
      if (from >= f.clock.signs.length) break;
      f.clock.filled++;
      logAdvance(f, from, f.clock.filled);
      save();
      env.notify(`${f.name}: ${f.clock.filled}/${f.clock.signs.length}`);
      break;
    }
    case "seg-add": f.clock.signs.push(""); save(); break;
    case "seg-del": f.clock.signs.pop(); f.clock.filled = Math.min(f.clock.filled, f.clock.signs.length); save(); break;
    case "clue": f.clues[d.i].done = !f.clues[d.i].done; save(); break;
    case "clue-add": f.clues.push({ t: "", done: false }); save(); break;
    case "clue-del": f.clues.splice(Number(d.i), 1); save(); break;
    case "color": f.color = d.c; save(); break;
    case "hide": f.hidden = !f.hidden; save(); break;
    case "add-faction": {
      const nf = blankFaction();
      data.factions.push(nf);
      ui.edit = nf.id;
      save();
      break;
    }
    case "ask-del": ui.del = d.f; break;
    case "del-faction":
      data.factions = data.factions.filter((x) => x.id !== d.f);
      delete data.grid[d.f];
      ui.edit = null; ui.del = null;
      save();
      break;
    case "add-loc": data.locations.push({ id: newId(), name: "Новая локация" }); save(); break;
    case "del-loc":
      data.locations = data.locations.filter((l) => l.id !== d.l);
      for (const g of Object.values(data.grid)) delete g[d.l];
      ui.del = null;
      save();
      break;
    case "goto-loc":
      env.render();
      document.getElementById(`fx-loc-${d.l}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
      return true;
    case "log-del": data.log = data.log.filter((e) => e.id !== d.id); save(); break;
    case "export": {
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      const a2 = document.createElement("a");
      a2.href = URL.createObjectURL(blob);
      a2.download = `фракции-${new Date().toISOString().slice(0, 10)}.json`;
      a2.click();
      setTimeout(() => URL.revokeObjectURL(a2.href), 1000);
      return true;
    }
    case "reset": data = structuredClone(CAMPAIGN); ui.del = null; ui.edit = null; save(); break;
    default: return false;
  }
  env.render();
  return true;
}

/** Изменение поля с data-fxf="вид|id|поле". Перерисовка не нужна (кроме названий). */
export function factionChange(el) {
  load();
  const [kind, id, key] = el.dataset.fxf.split("|");
  const v = el.value;
  if (kind === "f") { const f = fac(id); if (f) f[key] = v; }
  else if (kind === "sign") fac(id).clock.signs[Number(key)] = v;
  else if (kind === "clock") fac(id).clock[key] = v;
  else if (kind === "clue") fac(id).clues[Number(key)].t = v;
  else if (kind === "loc") { const l = loc(id); if (l) l.name = v; }
  else if (kind === "grid") { (data.grid[id] ||= {})[key] = v; }
  else if (kind === "log") { const e = data.log.find((x) => x.id === id); if (e) e[key] = v; }
  save();
  if (kind === "grid" || kind === "loc") env.render();
}

export async function factionImport(file) {
  const parsed = JSON.parse(await file.text());
  if (!Array.isArray(parsed?.factions) || !Array.isArray(parsed?.locations)) throw new Error("это не файл фракций");
  data = { grid: {}, log: [], ...parsed };
  save();
  env.render();
}
