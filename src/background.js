import OBR from "@owlbear-rodeo/sdk";
import { NS, LINK_KEY, BASE, loadStore } from "./shared.js";
import { computeCharacter } from "./pathbuilder.js";

const ICON = BASE + "icon.svg";
const onCharacterLayer = { key: "layer", value: "CHARACTER" };
const notLinked = { key: ["metadata", LINK_KEY], value: undefined };
const linked = { key: ["metadata", LINK_KEY], value: undefined, operator: "!=" };

OBR.onReady(() => {
  // 1. Привязать текущего персонажа к токену
  OBR.contextMenu.create({
    id: `${NS}/ctx-link`,
    icons: [{ icon: ICON, label: "Привязать персонажа PF2", filter: { max: 1, every: [onCharacterLayer, notLinked] } }],
    async onClick(context) {
      const store = loadStore();
      const entry = store.active && store.chars[store.active];
      if (!entry) {
        OBR.notification.show("Сначала загрузите персонажа в окне расширения Pathfinder 2e", "WARNING");
        return;
      }
      const name = computeCharacter(entry.build).name;
      const playerId = await OBR.player.getId();
      const playerName = await OBR.player.getName();
      const id = context.items[0].id;
      try {
        await OBR.scene.items.updateItems([id], (items) => {
          for (const it of items) it.metadata[LINK_KEY] = { playerId, playerName, charId: store.active, name };
        });
        OBR.notification.show(`Токен привязан к персонажу «${name}»`, "SUCCESS");
      } catch (err) {
        OBR.notification.show("Не удалось изменить токен — возможно, у игроков нет прав на него. Попросите ГМ.", "ERROR");
      }
    },
  });

  // 2. Открыть лист персонажа рядом с токеном
  OBR.contextMenu.create({
    id: `${NS}/ctx-sheet`,
    icons: [{ icon: ICON, label: "Лист персонажа PF2", filter: { max: 1, every: [onCharacterLayer, linked] } }],
    onClick(context, elementId) {
      const id = context.items[0].id;
      OBR.popover.open({
        id: `${NS}/sheet`,
        url: `${BASE}index.html?token=${encodeURIComponent(id)}`,
        width: 420,
        height: 600,
        anchorElementId: elementId,
      });
    },
  });

  // 3. Отвязать (владелец или ГМ)
  OBR.contextMenu.create({
    id: `${NS}/ctx-unlink`,
    icons: [{ icon: ICON, label: "Отвязать персонажа PF2", filter: { max: 1, every: [onCharacterLayer, linked] } }],
    async onClick(context) {
      const item = context.items[0];
      const link = item.metadata[LINK_KEY];
      const [me, role] = await Promise.all([OBR.player.getId(), OBR.player.getRole()]);
      if (role !== "GM" && link?.playerId !== me) {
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
