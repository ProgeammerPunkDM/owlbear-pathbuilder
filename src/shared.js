export const NS = "ru.pf2e.pathbuilder";
export const LINK_KEY = `${NS}/link`;
export const ROLL_CHANNEL = `${NS}/roll`;
export const BUILD_REQ = `${NS}/build-req`;
export const BUILD_RES = `${NS}/build-res`;
export const CHAR_PREFIX = `${NS}/c/`; // ключи метаданных комнаты: по одному на персонажа
export const OLD_PARTY_PREFIX = `${NS}/party/`; // формат версии 1.x
export const OLD_STORE_KEY = `${NS}/store.v1`;
const BUILD_PREFIX = `${NS}/build/`; // localStorage: полный экспорт Pathbuilder
const ACTIVE_KEY = `${NS}/active`;

// Путь к файлам расширения на хостинге, напр. "/owlbear-pathbuilder/"
export const BASE = new URL(".", location.href).pathname;

// ---------- локальное хранилище (браузер) ----------
export function getBuild(id) {
  try {
    return JSON.parse(localStorage.getItem(BUILD_PREFIX + id));
  } catch {
    return null;
  }
}
export function setBuild(id, v, build) {
  localStorage.setItem(BUILD_PREFIX + id, JSON.stringify({ v, build }));
}
export function removeBuild(id) {
  localStorage.removeItem(BUILD_PREFIX + id);
}
export function isBuildKey(key) {
  return key?.startsWith(BUILD_PREFIX);
}
export const getActive = () => localStorage.getItem(ACTIVE_KEY);
export const setActive = (id) => (id ? localStorage.setItem(ACTIVE_KEY, id) : localStorage.removeItem(ACTIVE_KEY));

/** Персонажи из версии 1.x (хранились только в браузере) */
export function legacyChars() {
  try {
    return JSON.parse(localStorage.getItem(OLD_STORE_KEY))?.chars || {};
  } catch {
    return {};
  }
}

// ---------- комната ----------
export function rosterFrom(meta) {
  const r = {};
  for (const [k, v] of Object.entries(meta || {})) if (k.startsWith(CHAR_PREFIX) && v) r[k.slice(CHAR_PREFIX.length)] = v;
  return r;
}

// ---------- сжатие для передачи листа по сети ----------
export async function pack(obj) {
  const stream = new Blob([JSON.stringify(obj)]).stream().pipeThrough(new CompressionStream("deflate-raw"));
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
export async function unpack(b64) {
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return JSON.parse(await new Response(stream).text());
}

// ---------- состояние здоровья без точных чисел ----------
export function hpState(hp, max) {
  const p = max > 0 ? hp / max : 0;
  if (hp >= max) return { label: "Полное здоровье", cls: "s-full" };
  if (hp <= 0 || p <= 0.1) return { label: "При смерти", cls: "s-dying" };
  if (p > 0.6) return { label: "Слегка ранен", cls: "s-light" };
  if (p > 0.3) return { label: "Средне ранен", cls: "s-mid" };
  return { label: "Сильно ранен", cls: "s-heavy" };
}

// ---------- история, сессии, настройки ----------
export const LOG_CHANNEL = `${NS}/log`; // события игроков -> фон ГМ (пишет в базу)
export const HIST_REQ = `${NS}/hist-req`;
export const HIST_RES = `${NS}/hist-res`;
export const SESSION_KEY = `${NS}/session`; // { id, n, started }
export const SETTINGS_KEY = `${NS}/settings`; // { freeArchetype }
export const STATS_PREFIX = `${NS}/stats/`; // удача за сессию, по персонажу

export function localBuildIds() {
  const ids = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k.startsWith(BUILD_PREFIX)) ids.push(k.slice(BUILD_PREFIX.length));
  }
  return ids;
}

export function newId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

// ---------- бой и подписи на токенах ----------
export const COMBAT_KEY = `${NS}/combat`; // { id, round, turn, npcs: [{ id, name, init, hidden }] }
export const LABEL_KEY = `${NS}/condlabel`; // метка подписи состояний на токене: { of: tokenId }
