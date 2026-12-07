import OBR from "@owlbear-rodeo/sdk";
import "./style.css";
import { ABILITIES, PROF_RANKS, PROF_NAMES, parseBuild, computeCharacter, extractPathbuilderId } from "./pathbuilder.js";
import { rollDie, rollFormula, leadingFormula, fmtMod } from "./dice.js";
import {
  NS, LINK_KEY, ROLL_CHANNEL, CHAR_PREFIX, OLD_PARTY_PREFIX, OLD_STORE_KEY,
  getBuild, setBuild, removeBuild, getActive, setActive, legacyChars, rosterFrom, hpState,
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
let foreign = null; // окно токена чужого персонажа: { charId, name }
const computed = new Map();

const isGM = () => ctx.role === "GM";
const canSee = (rec) => !!rec && (isGM() || rec.owner === ctx.playerId);
const byName = (a, b) => a.name.localeCompare(b.name);
const visible = () => Object.values(roster).filter(canSee).sort(byName);

function activeRec() {
  let id = getActive();
  if (!canSee(roster[id])) {
    id = visible()[0]?.id || null;
    setActive(id);
  }
  return id ? roster[id] : null;
}
function charOf(rec) {
  const b = rec && getBuild(rec.id);
  if (!b) return null;
  const hit = computed.get(rec.id);
  if (hit && hit.v === b.v) return hit.c;
  const c = computeCharacter(b.build);
  computed.set(rec.id, { v: b.v, c });
  return c;
}
const activeChar = () => charOf(activeRec());

// ---------- запись в комнату ----------
async function saveRec(rec) {
  roster[rec.id] = rec;
  render();
  if (inOBR) {
    try {
      await OBR.room.setMetadata({ [CHAR_PREFIX + rec.id]: rec });
    } catch (err) {
      notify("Не удалось сохранить в комнату: " + err.message, "ERROR");
    }
  }
}
function updateState(fn) {
  const rec = structuredClone(activeRec());
  if (!rec) return;
  fn(rec.st, rec);
  saveRec(rec);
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
  ui.log.unshift({ text, hidden: ui.hidden });
  ui.log = ui.log.slice(0, 30);
  render();
  await notify(ui.hidden ? "🔒 " + text : text, variant);
  if (inOBR) await OBR.broadcast.sendMessage(ROLL_CHANNEL, { text, hidden: ui.hidden, variant }, { destination: "REMOTE" });
}

function rollCheck(label, mod) {
  const c = activeChar();
  const d = rollDie(20);
  let tag = "", variant = "DEFAULT";
  if (d === 20) { tag = " — НАТ. 20!"; variant = "SUCCESS"; }
  if (d === 1) { tag = " — нат. 1"; variant = "ERROR"; }
  sendRoll(`${c?.name ?? ctx.playerName}: ${label} — 🎲${d} ${fmtMod(mod)} = ${d + mod}${tag}`, variant);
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
    if (r) { total += r.total; bits.push(`${r.total} ${ex.replace(f, "").trim()} (${r.text})`); }
    else bits.push(ex);
  }
  if (crit) total *= 2;
  sendRoll(`${c?.name ?? ctx.playerName}: урон ${label}${crit ? " (КРИТ ×2)" : ""} — ${total}  [${bits.join(" + ")}]`,
    crit ? "WARNING" : "DEFAULT");
}

// ---------- импорт ----------
function summaryOf(c) {
  return {
    hpMax: c.hpMax, ac: c.ac, perception: c.perception.value, fort: c.saves.fortitude.value,
    ref: c.saves.reflex.value, will: c.saves.will.value, classDC: c.classDC, speed: c.speed,
  };
}

function addCharacter(raw, pbId, carry) {
  const build = parseBuild(raw);
  const c = computeCharacter(build);
  const id = pbId ? "pb" + pbId : carry?.id || "c" + Date.now();
  const prev = roster[id];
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
  setActive(id);
  ui.tab = "main";
  ui.status = "";
  saveRec(rec);
  notify(`Персонаж «${c.name}» ${prev ? "обновлён" : "добавлен в комнату"}`, "SUCCESS");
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

function deleteChar(id) {
  if (!confirm("Удалить персонажа из комнаты? Прогресс будет потерян.")) return;
  delete roster[id];
  removeBuild(id);
  if (inOBR) OBR.room.setMetadata({ [CHAR_PREFIX + id]: undefined });
  render();
}

// ---------- отрисовка ----------
const TABS = [
  ["main", "Лист"], ["skills", "Навыки"], ["attacks", "Атаки"], ["spells", "Магия"],
  ["feats", "Черты"], ["gear", "Вещи"], ["party", "Группа"], ["chars", "⚙"],
];

function render() {
  if (foreign) return renderForeign();
  const rec = activeRec();
  const c = charOf(rec);
  const scroll = document.querySelector(".content")?.scrollTop || 0;
  const sheetTabs = new Set(["main", "skills", "attacks", "spells", "feats", "gear"]);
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
  else if (ui.tab === "feats") body = renderFeats(c);
  else if (ui.tab === "gear") body = renderGear(c);
  else body = renderMain(c, rec.st);

  app.innerHTML = `
    ${c ? renderHeader(c, rec.st) : `<div class="header"><div class="title">Pathfinder 2e · Pathbuilder</div>
      <div class="sub">${isGM() ? "Вы ГМ" : esc(ctx.playerName)}</div></div>`}
    <nav class="tabs">${tabs}</nav>
    <div class="content">${body}</div>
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
  const max = rec.sum.hpMax;
  if (canSee(rec)) {
    const pct = Math.max(0, Math.min(100, (rec.st.hp / max) * 100));
    return `<div class="hpbar small"><div class="fill" style="width:${pct}%"></div>
      <span>ОЗ ${rec.st.hp}/${max}${rec.st.temp ? ` +${rec.st.temp}` : ""} · ${hpState(rec.st.hp, max).label}</span></div>`;
  }
  const s = hpState(rec.st.hp, max);
  return `<div class="state ${s.cls}">${s.label}</div>`;
}

function partyCard(rec) {
  const p = rec.sum;
  const who = rec.owner ? esc(rec.ownerName || "игрок") : `<i>не выдан</i>`;
  return `<div class="card party">
    <div class="title-row"><div><b>${esc(rec.name)}</b>
      <span class="muted small">${esc(rec.ancestry)} ${esc(rec.className)} ${rec.level} · ${who}</span></div></div>
    ${healthHtml(rec)}
    <div class="pills">
      <span class="pill">КБ ${p.ac}</span><span class="pill">Восп ${fmtMod(p.perception)}</span>
      <span class="pill">Стк ${fmtMod(p.fort)}</span><span class="pill">Реа ${fmtMod(p.ref)}</span><span class="pill">Вол ${fmtMod(p.will)}</span>
      <span class="pill">КС ${p.classDC}</span><span class="pill">${p.speed} фт</span><span class="pill">Героя: ${rec.st.hero ?? 1}</span>
    </div></div>`;
}

function renderParty() {
  if (!inOBR && !Object.keys(roster).length) return `<p class="muted">Группа видна внутри Owlbear Rodeo.</p>`;
  const list = Object.values(roster).filter((r) => isGM() || r.owner).sort(byName);
  if (!list.length) return `<p class="muted">В комнате пока нет персонажей.</p>`;
  return list.map(partyCard).join("");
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

function renderLog() {
  if (!ui.log.length) return "";
  return `<div class="log">${ui.log
    .slice(0, 4)
    .map((l) => `<div class="${l.hidden ? "hid" : ""}">${l.hidden ? "🔒 " : ""}${esc(l.text)}</div>`)
    .join("")}</div>`;
}

// ---------- события ----------
function changeHp(kind) {
  const c = activeChar();
  const n = Math.abs(parseInt(document.getElementById("hpDelta")?.value, 10));
  if (!n || !c) return;
  updateState((s) => {
    if (kind === "dmg") {
      let rest = n;
      if (s.temp) { const t = Math.min(s.temp, rest); s.temp -= t; rest -= t; }
      s.hp = Math.max(0, s.hp - rest);
    } else if (kind === "heal") s.hp = Math.min(c.hpMax, s.hp + n);
    else if (kind === "temp") s.temp = Math.max(s.temp || 0, n);
  });
}

app.addEventListener("click", (ev) => {
  const t = ev.target.closest("button, a, input[type=checkbox]");
  if (!t) return;
  const d = t.dataset;

  if (d.tab) { ui.tab = d.tab; return render(); }
  if (d.roll !== undefined && d.mod !== undefined) return rollCheck(d.roll, Number(d.mod));
  if (d.dmg !== undefined) {
    const w = activeChar().weapons[Number(d.dmg)];
    return rollDamage(w.name, w.damage, w.extra, !!d.crit);
  }
  if (d.slot) {
    const n = Number(d.n);
    return updateState((s) => {
      s.slotsUsed ||= {};
      const used = s.slotsUsed[d.slot] || 0;
      s.slotsUsed[d.slot] = n < used ? n : n + 1;
    });
  }
  if (d.focus !== undefined) {
    const max = activeChar().focusPoints;
    const k = Number(d.focus);
    return updateState((s) => {
      const avail = max - (s.focusUsed || 0);
      s.focusUsed = max - (k < avail ? k : k + 1);
    });
  }
  if (d.select) { setActive(d.select); ui.tab = "main"; return render(); }
  if (d.delete) return deleteChar(d.delete);
  if (d.refresh) return importById(d.refresh);
  if (d.migrate) return migrateLegacy(d.migrate);

  switch (d.action) {
    case "hidden": ui.hidden = t.checked; return;
    case "dmg": case "heal": case "temp": return changeHp(d.action);
    case "hero-": case "hero+":
      return updateState((s) => { s.hero = Math.max(0, Math.min(3, (s.hero ?? 1) + (d.action === "hero+" ? 1 : -1))); });
    case "rest":
      updateState((s) => { s.hp = activeChar().hpMax; s.temp = 0; s.slotsUsed = {}; s.focusUsed = 0; });
      return notify("Длительный отдых: ОЗ, ячейки и фокус восстановлены", "SUCCESS");
    case "refocus":
      return updateState((s) => { s.focusUsed = Math.max(0, (s.focusUsed || 0) - 1); });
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
  const t = ev.target;
  if (t.dataset.owner) {
    const rec = structuredClone(roster[t.dataset.owner]);
    rec.owner = t.value || null;
    rec.ownerName = ctx.players.find((p) => p.id === t.value)?.name || (t.value ? rec.ownerName : "");
    saveRec(rec);
    if (rec.owner) notify(`«${rec.name}» выдан игроку ${rec.ownerName}`, "SUCCESS");
    return;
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
  if (e.key?.startsWith(NS)) render();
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
    roster = rosterFrom(meta);
    OBR.room.onMetadataChange((m) => { roster = rosterFrom(m); render(); });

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
  if (!activeRec()) ui.tab = "chars";
  render();
}
