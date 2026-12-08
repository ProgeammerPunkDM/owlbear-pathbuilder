// Фоновая часть: меню токенов, раздача и получение полных листов персонажей.
import OBR from "@owlbear-rodeo/sdk";
import { NS, LINK_KEY, BASE, ROLL_CHANNEL, BUILD_REQ, BUILD_RES, getActive, getBuild, setBuild, rosterFrom, pack, unpack, SETTINGS_KEY } from "./shared.js";
import { configure, cloudOn, getBuildCloud } from "./cloud.js";

const ICON = BASE + "icon.svg";
const onCharacterLayer = { key: "layer", value: "CHARACTER" };
const notLinked = { key: ["metadata", LINK_KEY], value: undefined };
const linked = { key: ["metadata", LINK_KEY], value: undefined, operator: "!=" };

const me = { id: null, role: "PLAYER" };
let roster = {};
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

function onRoster(meta) {
  configure(meta?.[SETTINGS_KEY]?.cloud);
  roster = rosterFrom(meta);
  for (const [id, rec] of Object.entries(roster)) {
    if (owners[id] !== undefined && owners[id] !== rec.owner && rec.owner === me.id) {
      OBR.notification.show(`ГМ выдал вам персонажа «${rec.name}». Откройте окно Pathfinder 2e.`, "SUCCESS");
    }
    owners[id] = rec.owner;
  }
  requestMissing();
}

OBR.onReady(async () => {
  me.id = await OBR.player.getId();
  me.role = await OBR.player.getRole();
  OBR.player.onChange((p) => (me.role = p.role));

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
