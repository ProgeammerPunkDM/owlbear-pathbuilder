export const NS = "ru.pf2e.pathbuilder";
export const LINK_KEY = `${NS}/link`;
export const ROLL_CHANNEL = `${NS}/roll`;
export const PARTY_PREFIX = `${NS}/party/`;
export const STORE_KEY = `${NS}/store.v1`;
// Путь к файлам расширения на хостинге (папка репозитория на GitHub Pages)
export const BASE = new URL(".", location.href).pathname; // напр. "/owlbear-pathbuilder/"

export function loadStore() {
  try {
    const s = JSON.parse(localStorage.getItem(STORE_KEY));
    if (s && s.chars) return s;
  } catch {}
  return { chars: {}, active: null };
}
