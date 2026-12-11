// Облачная база (Supabase / PostgREST). Настройки (url, ключ, код кампании) ГМ хранит в метаданных комнаты.
// Таблицы создаются скриптом supabase.sql из репозитория.

let cfg = null;

export function configure(c) {
  cfg = c?.url && c?.key && c?.campaign ? { ...c, url: c.url.trim().replace(/\/+$/, "") } : null;
}
export const cloudOn = () => !!cfg;
export const campaign = () => cfg?.campaign;

async function req(path, { method = "GET", body, prefer } = {}, c = cfg) {
  if (!c) throw new Error("Облачная база не подключена");
  const headers = { apikey: c.key, "Content-Type": "application/json" };
  if (c.key.startsWith("eyJ")) headers.Authorization = "Bearer " + c.key; // старый формат anon-ключа
  if (prefer) headers.Prefer = prefer;
  const res = await fetch(`${c.url}/rest/v1/${path}`, { method, headers, body: body && JSON.stringify(body) });
  if (!res.ok) {
    const txt = await res.text().catch(() => "");
    let msg = txt.slice(0, 200);
    try { msg = JSON.parse(txt).message || msg; } catch {}
    if (res.status === 404 && path.startsWith("rpc/")) {
      msg = "в базе нет функций удаления — запустите обновлённый supabase.sql в SQL Editor";
    }
    const err = new Error(`база ответила ${res.status}: ${msg}`);
    err.status = res.status;
    throw err;
  }
  if (method === "GET") return res.json();
  if (path.startsWith("rpc/")) {
    const txt = await res.text();
    return txt ? JSON.parse(txt) : null;
  }
  return null;
}
const eq = (v) => "eq." + encodeURIComponent(v);
const UPSERT = "resolution=merge-duplicates,return=minimal";

/** Проверка подключения с произвольными настройками */
export async function testCloud(c) {
  const conf = { ...c, url: c.url.trim().replace(/\/+$/, "") };
  await req(`characters?select=id&limit=1`, {}, conf);
  await req(`events?select=id&limit=1`, {}, conf);
  await req(`versions?select=v&limit=1`, {}, conf);
}

// ---- персонажи ----
export const saveRecCloud = (rec) =>
  req(`characters?on_conflict=campaign,id`, {
    method: "POST", prefer: UPSERT,
    body: [{ campaign: cfg.campaign, id: rec.id, name: rec.name, rec, updated_at: new Date().toISOString() }],
  });

export const saveBuildCloud = (rec, build) =>
  req(`characters?on_conflict=campaign,id`, {
    method: "POST", prefer: UPSERT,
    body: [{ campaign: cfg.campaign, id: rec.id, name: rec.name, rec, build, build_v: rec.v, updated_at: new Date().toISOString() }],
  });

export async function getBuildCloud(id) {
  const rows = await req(`characters?campaign=${eq(cfg.campaign)}&id=${eq(id)}&select=build,build_v`);
  return rows[0]?.build ? { v: rows[0].build_v, build: rows[0].build } : null;
}

export const listCharsCloud = () =>
  req(`characters?campaign=${eq(cfg.campaign)}&select=id,name,rec,build_v,updated_at&order=name`);

// ---- версии билда ----
export const addVersionCloud = (charId, v, build, by) =>
  req(`versions?on_conflict=campaign,char_id,v`, {
    method: "POST", prefer: UPSERT, body: [{ campaign: cfg.campaign, char_id: charId, v, by_name: by, build }],
  });

// ---- журнал ----
export const addEventCloud = (e) =>
  req(`events`, {
    method: "POST", prefer: "return=minimal",
    body: [{ id: e.id, campaign: cfg.campaign, char_id: e.charId, t: e.t, kind: e.kind, by_name: e.by, session: e.session, text: e.text, data: e.data ?? null }],
  });

export async function listEventsCloud(charId, limit = 500) {
  const rows = await req(`events?campaign=${eq(cfg.campaign)}&char_id=${eq(charId)}&order=t.desc&limit=${limit}`);
  return rows.map((r) => ({ id: r.id, charId: r.char_id, t: Number(r.t), kind: r.kind, by: r.by_name, session: r.session, text: r.text, data: r.data }));
}

/** Все броски персонажа (только сессия и данные) — для «Удачи по сессиям», постранично, без лимита в 500 событий */
export async function listRollsCloud(charId) {
  const out = [];
  for (let off = 0; off < 50000; off += 1000) {
    const rows = await req(`events?campaign=${eq(cfg.campaign)}&char_id=${eq(charId)}&kind=eq.roll&select=session,data&order=t&limit=1000&offset=${off}`);
    out.push(...rows.map((r) => ({ kind: "roll", session: r.session, data: r.data })));
    if (rows.length < 1000) break;
  }
  return out;
}

/** Полная копия кампании одним JSON */
export async function exportCloud() {
  const c = eq(cfg.campaign);
  const [characters, versions, events] = await Promise.all([
    req(`characters?campaign=${c}`), req(`versions?campaign=${c}`), req(`events?campaign=${c}&order=t`),
  ]);
  return { format: "pf2e-pathbuilder-campaign", campaign: cfg.campaign, exported: new Date().toISOString(), characters, versions, events };
}

// ---- удаление (только ГМ, по паролю; функции из supabase.sql) ----
const rpc = (fn, args) => req(`rpc/${fn}`, { method: "POST", body: args });
export const adminStatus = () => rpc("pf2_admin_status", {});
export const adminVerify = (pass) => rpc("pf2_verify", { admin_password: pass });
export const adminSetPassword = (next, old) => rpc("pf2_set_admin_password", { new_password: next, old_password: old ?? null });
export const deleteCharCloud = (pass, id) =>
  rpc("pf2_delete_character", { admin_password: pass, p_campaign: cfg.campaign, p_id: id });
export const clearHistoryCloud = (pass, { charId = null, session = null, kind = null } = {}) =>
  rpc("pf2_clear_history", { admin_password: pass, p_campaign: cfg.campaign, p_char_id: charId, p_session: session, p_kind: kind });

/** Все события кампании за одну сессию (для отчёта) */
export async function listSessionEventsCloud(session, limit = 5000) {
  const rows = await req(`events?campaign=${eq(cfg.campaign)}&session=${eq(session)}&order=t&limit=${limit}`);
  return rows.map((r) => ({ id: r.id, charId: r.char_id, t: Number(r.t), kind: r.kind, by: r.by_name, session: r.session, text: r.text, data: r.data }));
}
