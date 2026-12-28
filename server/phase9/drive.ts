/**
 * Google Drive for Studio OS — several Google accounts can be connected (like Gmail).
 *
 *   GET  /api/studio-os/drive/auth-url            → Google consent URL (Drive scope) — open it to add an account
 *   GET  /api/studio-os/drive/callback            → OAuth return; saves the refresh token in Vault
 *   GET  /api/studio-os/drive/accounts            → connected accounts
 *   POST /api/studio-os/drive/disconnect          { account_id }
 *   POST /api/studio-os/drive/list                { account_id, view, folder_id?, q?, page_token? }
 *   POST /api/studio-os/drive/upload-session      { account_id, name, mime, size, folder_id? } → resumable upload URL
 *                                                  (the browser PUTs the file straight to Google — no size limit here)
 *   POST /api/studio-os/drive/share               { account_id, file_id, mode: "anyone"|"restricted"|"email", email?, role? }
 *   POST /api/studio-os/drive/permissions         { account_id, file_id }  → who has access
 *   POST /api/studio-os/drive/unshare             { account_id, file_id, permission_id }
 *   POST /api/studio-os/drive/folder              { account_id, name, parent_id? }
 *   POST /api/studio-os/drive/rename              { account_id, file_id, name }
 *   POST /api/studio-os/drive/trash               { account_id, file_id }
 *
 *   POST /api/studio-os/drive/about               { account_id }  → storage used
 *   POST /api/studio-os/drive/change              { account_id, file_ids, action: "star"|"unstar"|"move"|"restore"|"trash"|"copy", folder_id? }
 *
 * Uses GOOGLE_DRIVE_CLIENT_ID / GOOGLE_DRIVE_CLIENT_SECRET (falls back to the Gmail client); redirect URI
 * /api/studio-os/drive/callback must be added to that client in Google Cloud, and the Drive API enabled.
 */
import type { Express, Request, Response } from "express";
import { extractBearerToken, getServiceSupabase, verifyOwnerJwt } from "../studioOsRoutes.js";
import { calendarReturn } from "../calendar/google.js";
import { baseUrlFromRequest, signState, verifyState } from "../phase3/gmail.js";

export const DRIVE_SCOPES = ["openid", "email", "profile", "https://www.googleapis.com/auth/drive"];
const API = "https://www.googleapis.com/drive/v3";
export const FIELDS = "id,name,mimeType,size,modifiedTime,iconLink,thumbnailLink,webViewLink,webContentLink,shared,starred,description,createdTime,md5Checksum,videoMediaMetadata(width,height,durationMillis),imageMediaMetadata(width,height),parents,owners(displayName,emailAddress),capabilities(canShare,canEdit,canTrash,canRename)";
const env = (k: string) => (process.env[k] || "").trim();
// Drive can use its own OAuth client (GOOGLE_DRIVE_CLIENT_ID/SECRET); falls back to the Gmail one.
const clientId = () => env("GOOGLE_DRIVE_CLIENT_ID") || env("GOOGLE_CLIENT_ID");
const clientSecret = () => env("GOOGLE_DRIVE_CLIENT_SECRET") || env("GOOGLE_CLIENT_SECRET");
const driveConfigured = () => Boolean(clientId() && clientSecret());
async function refreshDriveToken(refresh: string): Promise<string> {
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ refresh_token: refresh, client_id: clientId(), client_secret: clientSecret(), grant_type: "refresh_token" }),
  });
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw new Error(`Google refresh failed: ${j.error || r.status} ${j.error_description || ""}`.trim());
  return j.access_token;
}
export const redirectUri = (req: Request) => env("GOOGLE_DRIVE_REDIRECT_URI") || `${baseUrlFromRequest(req)}/api/studio-os/drive/callback`;

async function owner(req: Request, res: Response) {
  const v = await verifyOwnerJwt(extractBearerToken(req));
  if (!v.ok) { res.status(401).json({ error: "Unauthorized." }); return false; }
  return true;
}

// Access tokens last an hour; keep them per account for 50 minutes.
const tokens = new Map<string, { at: number; token: string }>();
export async function accessToken(accountId: string): Promise<string> {
  const hit = tokens.get(accountId);
  if (hit && Date.now() - hit.at < 50 * 60_000) return hit.token;
  const sb = getServiceSupabase()!;
  const { data: refresh } = await sb.rpc("studio_drive_get_token", { p_account_id: accountId });
  if (!refresh) throw Object.assign(new Error("This Drive account isn't connected — connect it again."), { status: 409 });
  try {
    const token = await refreshDriveToken(String(refresh));
    tokens.set(accountId, { at: Date.now(), token });
    return token;
  } catch (e: any) {
    await sb.from("studio_drive_accounts").update({ needs_reconnect: true, last_error: String(e.message || e).slice(0, 300) }).eq("id", accountId);
    throw Object.assign(new Error("Google signed this Drive account out — reconnect it."), { status: 409 });
  }
}

export async function drive(accountId: string, path: string, init: RequestInit & { query?: Record<string, string | undefined> } = {}) {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(init.query || {})) if (v !== undefined && v !== "") qs.set(k, v);
  const url = `${path.startsWith("http") ? path : API + path}${qs.toString() ? `?${qs}` : ""}`;
  const r = await fetch(url, { ...init, headers: { Authorization: `Bearer ${await accessToken(accountId)}`, ...(init.body ? { "Content-Type": "application/json" } : {}), ...(init.headers || {}) } });
  if (r.status === 204) return null;
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok) {
    const msg = j?.error?.message || `Drive HTTP ${r.status}`;
    throw Object.assign(new Error(/has not been used in project|is disabled/i.test(msg) ? "The Google Drive API isn't enabled in your Google Cloud project yet — enable it, wait a minute, then retry." : msg), { status: r.status === 401 ? 409 : r.status });
  }
  return j;
}

export const qEsc = (s: string) => s.replace(/\\/g, "\\\\").replace(/'/g, "\\'");

export function registerStudioDriveRoutes(app: Express) {
  const sb = () => getServiceSupabase();
  const wrap = (fn: (req: Request, res: Response) => Promise<any>) => async (req: Request, res: Response) => {
    if (!(await owner(req, res))) return;
    if (!sb()) return res.status(503).json({ error: "Not configured." });
    try { await fn(req, res); } catch (e: any) { res.status(e.status && e.status < 600 ? e.status : 502).json({ error: e.message || "Drive request failed." }); }
  };

  app.get("/api/studio-os/drive/auth-url", wrap(async (req, res) => {
    if (!driveConfigured()) return res.status(400).json({ error: "Set GOOGLE_DRIVE_CLIENT_ID and GOOGLE_DRIVE_CLIENT_SECRET in Hostinger first." });
    const params = new URLSearchParams({
      client_id: clientId(), redirect_uri: redirectUri(req), response_type: "code",
      scope: DRIVE_SCOPES.join(" "), access_type: "offline", prompt: "consent select_account", include_granted_scopes: "false",
      state: signState({ kind: "drive" }),
    });
    if (typeof req.query.hint === "string") params.set("login_hint", req.query.hint.slice(0, 200));
    res.json({ url: `https://accounts.google.com/o/oauth2/v2/auth?${params}`, redirect_uri: redirectUri(req) });
  }));

  app.get("/api/studio-os/drive/callback", async (req: Request, res: Response) => {
    const back = (status: string, detail?: string) => res.redirect(302, `/studio-os/drive?drive=${encodeURIComponent(status)}${detail ? `&detail=${encodeURIComponent(detail.replace(/[^\w .:/@-]/g, "").slice(0, 160))}` : ""}`);
    const said = verifyState(String(req.query.state || "")); // Calendar comes back to the same address, which Google already knows
    if (said?.kind === "calendar") return calendarReturn(req, res, redirectUri(req));
    if (req.query.error) return back("denied", String(req.query.error));
    const state = verifyState(String(req.query.state || ""));
    if (!state || state.kind !== "drive") return back("expired");
    const r = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ code: String(req.query.code || ""), client_id: clientId(), client_secret: clientSecret(), redirect_uri: redirectUri(req), grant_type: "authorization_code" }),
    });
    const t: any = await r.json().catch(() => ({}));
    if (!r.ok) return back("token_exchange", `${t?.error || r.status} ${t?.error_description || ""}`);
    if (!t.refresh_token) return back("no_refresh_token");
    if (!/auth\/drive(\s|$)/.test(String(t.scope || ""))) return back("scope", "Drive access wasn't granted — tick the Drive box on Google's consent screen");
    const about: any = await fetch(`${API}/about?fields=user`, { headers: { Authorization: `Bearer ${t.access_token}` } }).then((x) => x.json()).catch(() => null);
    const u = about?.user;
    if (!u?.emailAddress) return back("drive_api", about?.error?.message || "Couldn't read the Drive account (is the Drive API enabled?)");
    const db = sb();
    if (!db) return back("server_config");
    const { error } = await db.rpc("studio_drive_save_token", { p_email: u.emailAddress, p_token: t.refresh_token, p_name: u.displayName || null, p_photo: u.photoLink || null, p_scopes: String(t.scope || "") });
    if (error) return back("save_failed", error.message);
    return back("connected", u.emailAddress);
  });

  app.get("/api/studio-os/drive/accounts", wrap(async (_req, res) => {
    const { data } = await sb()!.from("studio_drive_accounts").select("id,email,name,photo_url,label,needs_reconnect,last_error,connected_at").eq("is_active", true).order("position").order("connected_at");
    res.json({ accounts: data || [], configured: driveConfigured() });
  }));

  app.post("/api/studio-os/drive/disconnect", wrap(async (req, res) => {
    const id = String(req.body?.account_id || "");
    await sb()!.rpc("studio_drive_forget_token", { p_account_id: id });
    tokens.delete(id);
    res.json({ ok: true });
  }));

  app.post("/api/studio-os/drive/list", wrap(async (req, res) => {
    const b = req.body || {};
    const view = String(b.view || "my");
    const q = String(b.q || "").trim();
    const conds = [`trashed = ${view === "trash" && !b.folder_id}`];
    const TYPES: Record<string, string> = { video: "mimeType contains 'video/'", image: "mimeType contains 'image/'", audio: "mimeType contains 'audio/'", document: "(mimeType contains 'application/pdf' or mimeType contains 'text/' or mimeType contains 'application/vnd.google-apps.document' or mimeType contains 'application/vnd.google-apps.spreadsheet' or mimeType contains 'application/vnd.google-apps.presentation' or mimeType contains 'officedocument')", folder: "mimeType = 'application/vnd.google-apps.folder'" };
    const typed = TYPES[String(b.type)] || "";
    const SORTS: Record<string, string> = { name: "folder,name", newest: "folder,modifiedTime desc", largest: "folder,quotaBytesUsed desc" };
    if (typed) conds.push(typed);
    let orderBy = SORTS[String(b.sort)] || "folder,name";
    if (q) { conds.push(`(name contains '${qEsc(q)}' or fullText contains '${qEsc(q)}')`); orderBy = "modifiedTime desc"; }
    else if (b.folder_id) conds.push(`'${qEsc(String(b.folder_id))}' in parents`);
    else if (view === "trash") orderBy = "modifiedTime desc";
    else if (typed) orderBy = b.sort === "largest" ? "quotaBytesUsed desc" : b.sort === "name" ? "name" : "modifiedTime desc"; // one kind of file, from every folder
    else if (view === "my") conds.push("'root' in parents");
    else if (view === "shared") { conds.push("sharedWithMe = true"); orderBy = "sharedWithMeTime desc"; }
    else if (view === "starred") conds.push("starred = true");
    else if (view === "recent") { conds.push("mimeType != 'application/vnd.google-apps.folder'"); orderBy = "modifiedTime desc"; }
    const out = await drive(String(b.account_id), "/files", { query: {
      q: conds.join(" and "), orderBy: q || view === "shared" ? undefined : orderBy, pageSize: "60", pageToken: b.page_token || undefined,
      fields: `nextPageToken,files(${FIELDS})`, supportsAllDrives: "true", includeItemsFromAllDrives: "true",
    } });
    let crumbs: { id: string; name: string }[] = [];
    if (b.folder_id && !q) {
      // Walk up a few parents for the breadcrumb.
      let id: string | undefined = String(b.folder_id);
      for (let i = 0; i < 6 && id; i++) {
        const f: any = await drive(String(b.account_id), `/files/${encodeURIComponent(id)}`, { query: { fields: "id,name,parents", supportsAllDrives: "true" } }).catch(() => null);
        if (!f) break;
        crumbs.unshift({ id: f.id, name: f.name });
        id = f.parents?.[0];
      }
      if (crumbs[0]?.name === "My Drive") crumbs = crumbs.slice(1);
    }
    res.json({ files: out?.files || [], next: out?.nextPageToken || null, crumbs });
  }));

  // Resumable session: Google returns an upload URL the browser can PUT to directly (CORS allowed for the Origin given here).
  app.post("/api/studio-os/drive/upload-session", wrap(async (req, res) => {
    const b = req.body || {};
    const origin = String(req.headers.origin || baseUrlFromRequest(req));
    const r = await fetch("https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&supportsAllDrives=true&fields=" + encodeURIComponent(FIELDS), {
      method: "POST",
      headers: {
        Authorization: `Bearer ${await accessToken(String(b.account_id))}`, "Content-Type": "application/json; charset=UTF-8",
        "X-Upload-Content-Type": String(b.mime || "application/octet-stream"), ...(b.size ? { "X-Upload-Content-Length": String(b.size) } : {}), Origin: origin,
      },
      body: JSON.stringify({ name: String(b.name || "Untitled").slice(0, 250), ...(b.folder_id ? { parents: [String(b.folder_id)] } : {}) }),
    });
    const loc = r.headers.get("location");
    if (!r.ok || !loc) { const j: any = await r.json().catch(() => ({})); return res.status(502).json({ error: j?.error?.message || `Google refused the upload (${r.status})` }); }
    res.json({ upload_url: loc });
  }));

  app.post("/api/studio-os/drive/share", wrap(async (req, res) => {
    const b = req.body || {};
    const acct = String(b.account_id), id = encodeURIComponent(String(b.file_id));
    const role = ["reader", "commenter", "writer"].includes(b.role) ? b.role : "reader";
    if (b.mode === "anyone") {
      await drive(acct, `/files/${id}/permissions`, { method: "POST", query: { supportsAllDrives: "true" }, body: JSON.stringify({ type: "anyone", role, allowFileDiscovery: false }) });
    } else if (b.mode === "restricted") {
      const list: any = await drive(acct, `/files/${id}/permissions`, { query: { fields: "permissions(id,type)", supportsAllDrives: "true" } });
      for (const p of (list?.permissions || []).filter((x: any) => x.type === "anyone")) await drive(acct, `/files/${id}/permissions/${p.id}`, { method: "DELETE", query: { supportsAllDrives: "true" } });
    } else if (b.mode === "email") {
      const email = String(b.email || "").trim();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return res.status(400).json({ error: "Enter a valid email." });
      await drive(acct, `/files/${id}/permissions`, { method: "POST", query: { supportsAllDrives: "true", sendNotificationEmail: b.notify ? "true" : "false" }, body: JSON.stringify({ type: "user", role, emailAddress: email }) });
    } else return res.status(400).json({ error: "Unknown share mode." });
    const f = await drive(acct, `/files/${id}`, { query: { fields: FIELDS, supportsAllDrives: "true" } });
    res.json({ file: f });
  }));

  app.post("/api/studio-os/drive/permissions", wrap(async (req, res) => {
    const out: any = await drive(String(req.body?.account_id), `/files/${encodeURIComponent(String(req.body?.file_id))}/permissions`, { query: { fields: "permissions(id,type,role,emailAddress,displayName,photoLink)", supportsAllDrives: "true" } });
    res.json({ permissions: out?.permissions || [] });
  }));

  app.post("/api/studio-os/drive/unshare", wrap(async (req, res) => {
    const b = req.body || {};
    await drive(String(b.account_id), `/files/${encodeURIComponent(String(b.file_id))}/permissions/${encodeURIComponent(String(b.permission_id))}`, { method: "DELETE", query: { supportsAllDrives: "true" } });
    res.json({ ok: true });
  }));

  app.post("/api/studio-os/drive/folder", wrap(async (req, res) => {
    const b = req.body || {};
    const f = await drive(String(b.account_id), "/files", { method: "POST", query: { fields: FIELDS, supportsAllDrives: "true" }, body: JSON.stringify({ name: String(b.name || "New folder").slice(0, 200), mimeType: "application/vnd.google-apps.folder", ...(b.parent_id ? { parents: [String(b.parent_id)] } : {}) }) });
    res.json({ file: f });
  }));

  app.post("/api/studio-os/drive/rename", wrap(async (req, res) => {
    const b = req.body || {};
    const f = await drive(String(b.account_id), `/files/${encodeURIComponent(String(b.file_id))}`, { method: "PATCH", query: { fields: FIELDS, supportsAllDrives: "true" }, body: JSON.stringify({ name: String(b.name || "").slice(0, 250) }) });
    res.json({ file: f });
  }));

  app.post("/api/studio-os/drive/trash", wrap(async (req, res) => {
    const b = req.body || {};
    await drive(String(b.account_id), `/files/${encodeURIComponent(String(b.file_id))}`, { method: "PATCH", query: { supportsAllDrives: "true" }, body: JSON.stringify({ trashed: true }) });
    res.json({ ok: true });
  }));

  app.post("/api/studio-os/drive/about", wrap(async (req, res) => {
    const a: any = await drive(String(req.body?.account_id), "/about", { query: { fields: "storageQuota(limit,usage,usageInDriveTrash)" } });
    const q = a?.storageQuota || {};
    res.json({ used: Number(q.usage || 0), limit: Number(q.limit || 0), trash: Number(q.usageInDriveTrash || 0) });
  }));

  // One change for one or many files. Trash can be undone from Drive's own trash for 30 days; nothing here deletes for good.
  app.post("/api/studio-os/drive/change", wrap(async (req, res) => {
    const b = req.body || {}, acct = String(b.account_id), action = String(b.action);
    const ids: string[] = (Array.isArray(b.file_ids) ? b.file_ids : []).map(String).filter((x: string) => /^[\w-]{5,200}$/.test(x)).slice(0, 100);
    const to = b.folder_id ? String(b.folder_id) : "root";
    if (!ids.length || !["star", "unstar", "move", "restore", "trash", "copy"].includes(action) || !/^[\w-]{4,200}$/.test(to)) return res.status(400).json({ error: "Invalid request." });
    const files: any[] = []; let failed = 0, why = "";
    const one = async (id: string) => {
      const path = `/files/${encodeURIComponent(id)}`, query: Record<string, string> = { fields: FIELDS, supportsAllDrives: "true" };
      if (action === "copy") return drive(acct, `${path}/copy`, { method: "POST", query, body: JSON.stringify({}) });
      if (action === "move") {
        const now: any = await drive(acct, path, { query: { fields: "parents", supportsAllDrives: "true" } });
        return drive(acct, path, { method: "PATCH", query: { ...query, addParents: to, removeParents: (now?.parents || []).join(",") }, body: JSON.stringify({}) });
      }
      return drive(acct, path, { method: "PATCH", query, body: JSON.stringify(action === "star" || action === "unstar" ? { starred: action === "star" } : { trashed: action === "trash" }) });
    };
    for (let i = 0; i < ids.length; i += 8) for (const d of await Promise.allSettled(ids.slice(i, i + 8).map(one))) { if (d.status === "fulfilled") files.push(d.value); else { failed++; why = d.reason?.message || why; } }
    if (failed === ids.length) return res.status(502).json({ error: why || "Google Drive did not make the change." });
    res.json({ files, done: files.length, failed });
  }));
}
