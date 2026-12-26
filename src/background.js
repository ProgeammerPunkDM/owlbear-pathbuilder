// Фоновая часть: меню токенов, раздача и получение полных листов персонажей.
import OBR, { buildLabel } from "@owlbear-rodeo/sdk";
import {
  NS, LINK_KEY, BASE, ROLL_CHANNEL, BUILD_REQ, BUILD_RES, getActive, getBuild, setBuild, rosterFrom, pack, unpack, SETTINGS_KEY, STATS_PREFIX, statsCleanup,
  COMBAT_KEY, LABEL_KEY,
} from "./shared.js";
import { combatants, condText } from "./combat.js";
import { configure, cloudOn, getBuildCloud } from "./cloud.js";

const ICON = BASE + "icon.svg";
const onCharacterLayer = { key: "layer", value: "CHARACTER" };
const notLinked = { key: ["metadata", LINK_KEY], value: undefined };
const linked = { key: ["metadata", LINK_KEY], value: undefined, operator: "!=" };

const me = { id: null, role: "PLAYER" };
let roster = {};
let settings = {};
let lastTurn = undefined; // "раунд|ход" — чтобы сообщать о смене хода
const owners = {};
const lastReq = {};

const canSee = (rec) => rec && (me.role === "GM" || rec.owner === me.id);

/** Запросить у других клиентов листы, которых нет в этом браузере */
function requestMissing() {
  const now = Date.now();
  for (const [id, rec] of Object.entries(roster)) {
    if (!canSee(rec)) continue;
    if (getBuild(id)?.v === rec.v) continue;
    if (now - (lastReq[id] || 0) < 8000) continue;
    lastReq[id] = now;
    fetchBuild(id, rec);
  }
}

/** Сначала из облака, если не вышло — у других клиентов (ГМ) */
async function fetchBuild(id, rec) {
  if (cloudOn()) {
    try {
      const b = await getBuildCloud(id);
      if (b && b.v === rec.v) return setBuild(id, b.v, b.build);
    } catch (e) {
      console.warn("PF2: облако недоступно", e);
    }
  }
  OBR.broadcast.sendMessage(BUILD_REQ, { id, v: rec.v }, { destination: "REMOTE" });
}

// ---- уборка счётчиков удачи, накопленных закрытыми окнами (ведёт ГМ): место в комнате ограничено 16 КБ ----
const IDLE = 120000; // счётчик не менялся 2 минуты — окно, скорее всего, закрыто или простаивает
const statSeen = new Map(); // ключ -> { v: JSON, t: когда изменился }
function watchStats(meta) {
  const now = Date.now();
  for (const [k, v] of Object.entries(meta || {})) {
    if (!k.startsWith(STATS_PREFIX) || !v) continue;
    const j = JSON.stringify(v);
    if (statSeen.get(k)?.v !== j) statSeen.set(k, { v: j, t: now });
  }
}
async function tidyStats() {
  if (me.role !== "GM") return;
  try {
    const meta = await OBR.room.getMetadata();
    watchStats(meta);
    const update = statsCleanup(meta, (k) => Date.now() - (statSeen.get(k)?.t ?? Date.now()) > IDLE);
    if (Object.keys(update).length) await OBR.room.setMetadata(update);
  } catch (e) {
    console.warn("PF2: уборка счётчиков", e);
  }
}

function onRoster(meta) {
  watchStats(meta);
  configure(meta?.[SETTINGS_KEY]?.cloud);
  roster = rosterFrom(meta);
  settings = meta?.[SETTINGS_KEY] || {};
  announceTurn(meta?.[COMBAT_KEY]);
  scheduleLabels();
  for (const [id, rec] of Object.entries(roster)) {
    if (owners[id] !== undefined && owners[id] !== rec.owner && rec.owner === me.id) {
      OBR.notification.show(`ГМ выдал вам персонажа «${rec.name}». Откройте окно Pathfinder 2e.`, "SUCCESS");
    }
    owners[id] = rec.owner;
  }
  requestMissing();
}

/** Уведомление о смене хода в бою (видно всем, даже с закрытым окном) */
function announceTurn(combat) {
  const key = combat?.round ? `${combat.id}|${combat.round}|${combat.turn}` : null;
  const first = lastTurn === undefined;
  if (key === lastTurn) return;
  lastTurn = key;
  if (first || !key) return;
  const cur = combatants(combat, roster).find((x) => x.key === combat.turn);
  if (!cur) return;
  const head = `⚔ Раунд ${combat.round}`;
  if (cur.pc && cur.rec.owner === me.id) {
    const n = cur.rec.st?.act?.enc === combat.id ? cur.rec.st.act.max : 3;
    OBR.notification.show(`${head}: ваш ход, ${cur.name}! Действий: ${n}`, "SUCCESS");
  } else if (cur.hidden && me.role !== "GM") {
    OBR.notification.show(`${head}: ход противника`);
  } else {
    OBR.notification.show(`${head}: ход — ${cur.name}`);
  }
}

// ---- подписи состояний над привязанными токенами (ведёт ГМ) ----
let labelTimer = null, labelBusy = false, labelAgain = false;
function scheduleLabels() {
  if (me.role !== "GM") return;
  clearTimeout(labelTimer);
  labelTimer = setTimeout(syncLabels, 400);
}
async function syncLabels() {
  if (labelBusy) { labelAgain = true; return; }
  labelBusy = true;
  try {
    if (me.role !== "GM" || !(await OBR.scene.isReady())) return;
    const on = settings.tokenConds !== false;
    const items = await OBR.scene.items.getItems();
    const tokens = new Map(items.filter((i) => i.metadata?.[LINK_KEY]).map((i) => [i.id, i]));
    const del = [], upd = new Map(), add = [];
    const seen = new Map();
    for (const l of items.filter((i) => i.metadata?.[LABEL_KEY])) {
      const of = l.metadata[LABEL_KEY].of;
      if (!tokens.has(of) || seen.has(of)) del.push(l.id); else seen.set(of, l);
    }
    for (const t of tokens.values()) {
      const rec = roster[t.metadata[LINK_KEY].charId];
      const text = on && rec ? condText(rec) : "";
      const l = seen.get(t.id);
      if (!text) { if (l) del.push(l.id); continue; }
      if (!l) add.push(await makeLabel(t, text));
      else if (l.text?.plainText !== text || l.visible !== t.visible) upd.set(l.id, { text, visible: t.visible });
    }
    if (del.length) await OBR.scene.items.deleteItems(del);
    if (upd.size) {
      await OBR.scene.items.updateItems([...upd.keys()], (list) => {
        for (const it of list) { const u = upd.get(it.id); it.text.plainText = u.text; it.visible = u.visible; }
      });
    }
    if (add.length) await OBR.scene.items.addItems(add);
  } catch (e) {
    console.warn("PF2: подписи состояний", e);
  } finally {
    labelBusy = false;
    if (labelAgain) { labelAgain = false; scheduleLabels(); }
  }
}
async function makeLabel(token, text) {
  const b = await OBR.scene.items.getItemBounds([token.id]);
  return buildLabel()
    .plainText(text)
    .position({ x: b.center.x, y: b.min.y })
    .attachedTo(token.id)
    .layer("ATTACHMENT")
    .locked(true)
    .disableHit(true)
    .visible(token.visible)
    .disableAttachmentBehavior(["ROTATION", "SCALE"])
    .fontSize(14)
    .fontWeight(600)
    .fillColor("#ffffff")
    .backgroundColor("#7a2a1d")
    .backgroundOpacity(0.85)
    .cornerRadius(8)
    .pointerHeight(0)
    .padding(6)
    .metadata({ [LABEL_KEY]: { of: token.id } })
    .name("Состояния PF2")
    .build();
}

OBR.onReady(async () => {
  me.id = await OBR.player.getId();
  me.role = await OBR.player.getRole();
  OBR.player.onChange((p) => { const was = me.role; me.role = p.role; if (was !== p.role) scheduleLabels(); });
  OBR.scene.onReadyChange((ready) => ready && scheduleLabels());
  OBR.scene.items.onChange(() => scheduleLabels());

  // ---- чужие броски: уведомление, даже если окно расширения закрыто ----
  OBR.broadcast.onMessage(ROLL_CHANNEL, ({ data }) => {
    if (!data?.text || (data.hidden && me.role !== "GM")) return;
    OBR.notification.show(data.hidden ? "🔒 " + data.text : data.text, data.variant || "DEFAULT");
  });

  // ---- раздача листов ----
  OBR.broadcast.onMessage(BUILD_REQ, async ({ data }) => {
    const local = getBuild(data?.id);
    if (!local || local.v !== data.v) return;
    // небольшая случайная задержка, чтобы не отвечали все держатели разом
    await new Promise((r) => setTimeout(r, Math.random() * 600));
    OBR.broadcast.sendMessage(BUILD_RES, { id: data.id, v: local.v, z: await pack(local.build) }, { destination: "REMOTE" });
  });
  OBR.broadcast.onMessage(BUILD_RES, async ({ data }) => {
    const rec = roster[data?.id];
    if (!canSee(rec) || rec.v !== data.v || getBuild(data.id)?.v === data.v) return;
    try {
      setBuild(data.id, data.v, await unpack(data.z));
    } catch (e) {
      console.error("PF2: не удалось распаковать лист", e);
    }
  });

  onRoster(await OBR.room.getMetadata());
  OBR.room.onMetadataChange(onRoster);
  OBR.party.onChange(requestMissing);
  setInterval(requestMissing, 15000);
  setInterval(tidyStats, 60000);

  // ---- меню токенов ----
  OBR.contextMenu.create({
    id: `${NS}/ctx-link`,
    icons: [{ icon: ICON, label: "Привязать персонажа PF2", filter: { max: 1, every: [onCharacterLayer, notLinked] } }],
    async onClick(context) {
      const id = getActive();
      const rec = roster[id];
      if (!canSee(rec)) {
        OBR.notification.show("Сначала выберите персонажа в окне расширения Pathfinder 2e", "WARNING");
        return;
      }
      try {
        await OBR.scene.items.updateItems([context.items[0].id], (items) => {
          for (const it of items) it.metadata[LINK_KEY] = { charId: id, name: rec.name };
        });
        OBR.notification.show(`Токен привязан к персонажу «${rec.name}»`, "SUCCESS");
      } catch {
        OBR.notification.show("Не удалось изменить токен — возможно, у игроков нет прав на него. Попросите ГМ.", "ERROR");
      }
    },
  });

  OBR.contextMenu.create({
    id: `${NS}/ctx-sheet`,
    icons: [{ icon: ICON, label: "Лист персонажа PF2", filter: { max: 1, every: [onCharacterLayer, linked] } }],
    onClick(context, elementId) {
      OBR.popover.open({
        id: `${NS}/sheet`,
        url: `${BASE}index.html?token=${encodeURIComponent(context.items[0].id)}`,
        width: 420,
        height: 600,
        anchorElementId: elementId,
      });
    },
  });

  OBR.contextMenu.create({
    id: `${NS}/ctx-unlink`,
    icons: [{ icon: ICON, label: "Отвязать персонажа PF2", filter: { max: 1, every: [onCharacterLayer, linked] } }],
    async onClick(context) {
      const item = context.items[0];
      const link = item.metadata[LINK_KEY];
      if (me.role !== "GM" && roster[link?.charId]?.owner !== me.id) {
        OBR.notification.show("Отвязать может только владелец персонажа или ГМ", "WARNING");
        return;
      }
      await OBR.scene.items.updateItems([item.id], (items) => {
        for (const it of items) delete it.metadata[LINK_KEY];
      });
      OBR.notification.show("Персонаж отвязан от токена");
    },
  });
});
