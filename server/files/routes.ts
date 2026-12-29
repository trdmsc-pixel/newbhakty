/** Web addresses of the file store: upload, private links, delete, and the owner's Storage page. */
import crypto from "crypto";
import { Readable } from "stream";
import express, { type Express, type Request, type Response } from "express";
import { createClient } from "@supabase/supabase-js";
import { extractBearerToken, getEnv, getServiceSupabase, getSupabaseUrl, verifyCronOrOwnerAuth } from "../studioOsRoutes.js";
import { lightOf, makePoster, posterOf } from "./light.js";
import { allowedPromptImage, hasSavedImage, makePromptImagePreview } from "./promptImagePreview.js";
import { allowedPromptVideo, hasSavedVideo, makePromptVideoPoster } from "./promptVideoPoster.js";
import { away, BUCKETS, dropLocal, dropOld, far, isHere, linkOk, listAway, linkParts, listFiles, locate, md5, mimeOf, prepare, preview, pull, receive, remove, safe, signPath } from "./store.js";

type Access = { id: string; owner: boolean; member: boolean; clients: Set<string>; db: any };
const known = new Map<string, { at: number; who: Promise<Access | null> }>();

/** Who is asking, by the database's own rules (the same functions the old store used). */
function access(req: Request): Promise<Access | null> {
  const token = extractBearerToken(req), url = getSupabaseUrl(), anon = getEnv("SUPABASE_ANON_KEY") || getEnv("VITE_SUPABASE_ANON_KEY");
  if (!token || !url || !anon) return Promise.resolve(null);
  const id = crypto.createHash("sha256").update(token).digest("hex"), hit = known.get(id);
  if (hit && Date.now() - hit.at < 60_000) return hit.who;
  const who = (async () => {
    const db = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false }, global: { headers: { Authorization: `Bearer ${token}` } } });
    const { data: user, error } = await db.auth.getUser(token);
    if (error || !user?.user) return null;
    const [o, m, c] = await Promise.all([db.rpc("studio_os_is_owner"), db.rpc("studio_os_member_id"), db.rpc("portal_client_ids")]);
    return { id: user.user.id, owner: o.data === true, member: Boolean(m.data), clients: new Set<string>((c.data || []).map((x: any) => String(typeof x === "string" ? x : x?.portal_client_ids))), db };
  })();
  if (known.size > 2000) known.clear();
  known.set(id, { at: Date.now(), who });
  who.then((a) => { if (!a) known.delete(id); }, () => known.delete(id));
  return who;
}
async function mayRead(a: Access, bucket: string, p: string): Promise<boolean> {
  if (BUCKETS[bucket].public) return true;
  if (bucket === "studio-os-backups" || bucket === "site-media") return false;
  if (a.owner) return true;
  if (bucket === "studio-scripts") return a.member;
  if (bucket === "client-uploads") return a.clients.has(p.split("/")[0]);
  if (bucket === "studio-review") {
    const url = `storage://studio-review/${p}`;
    const found = await Promise.all([
      a.db.from("portal_asset_versions").select("url").eq("url", url).limit(1),
      a.db.from("portal_deliverables").select("url").eq("url", url).limit(1),
      a.db.from("portal_deliverables").select("download_url").eq("download_url", url).limit(1),
    ]);
    return found.some((r: any) => !r.error && r.data?.length);
  }
  return false;
}
function mayWrite(a: Access, bucket: string, p: string): boolean {
  if (!BUCKETS[bucket].max || bucket === "studio-os-backups") return false;
  if (a.owner) return true;
  if (bucket === "studio-scripts") return a.member;
  return bucket === "client-uploads" && a.clients.has(p.split("/")[0]);
}

const VIDEO = /\.(mp4|m4v|mov|webm)$/i;
const PICTURE_FULL = /[\\/]files[\\/][^\\/]+[\\/].*\.(jpe?g|png|webp|avif)$/i;
async function send(res: Response, bucket: string, p: string, o: { width?: number; download?: string; cache: string }) {
  // Video preview widths are stills only, including signed private links; never stream a video to a thumbnail request.
  if (o.width && VIDEO.test(p) && !o.download) {
    const still = await posterOf(bucket, p);
    if (!still) { void makePoster(bucket, p); return res.status(404).set("Cache-Control", "no-store").json({ error: "Poster is not ready." }); }
    return res.sendFile(still, { headers: { "Content-Type": "image/webp", "Cache-Control": "private, max-age=60", "X-Content-Type-Options": "nosniff" }, cacheControl: false });
  }
  // An original that is in Drive only: a player or a picture on a page gets the light copy, which is here. A clip without one,
  // and every download, is passed on from Drive as it arrives, full size.
  const gone = !await isHere(bucket, p) ? await away(bucket, p) : null, dest = String(res.req.headers["sec-fetch-dest"] || "");
  const light = !gone || o.download || o.width ? null : VIDEO.test(p) ? (dest === "video" ? await lightOf(bucket, p) : null) : dest === "image" ? await preview(bucket, p, 2400) : null;
  const there = gone && !light && (o.download || VIDEO.test(p)) ? gone : null;
  if (gone) { res.setHeader("Vary", "Sec-Fetch-Dest"); if (!o.width && /^public/.test(o.cache)) o.cache = "private, max-age=3600"; }
  const file = light || (there ? p : o.width ? await preview(bucket, p, o.width) : await locate(bucket, p));
  if (!file) { res.setHeader("Cache-Control", "no-store"); return res.status(404).json({ error: "This file is not in storage." }); }
  // The full picture sent because no small copy could be made: don't let anyone keep it as the small one.
  if (o.width && PICTURE_FULL.test(file)) o.cache = "private, max-age=60";
  const type = mimeOf(file);
  // Pages, drawings with scripts and unknown types are never opened as part of this site.
  const plain = /^(image\/(?!svg)|video\/|audio\/|application\/pdf)/.test(type);
  const headers: Record<string, string> = {
    "Content-Type": type, "Cache-Control": o.cache, "X-Content-Type-Options": "nosniff",
    "Access-Control-Allow-Origin": "*", "Cross-Origin-Resource-Policy": "cross-origin", "X-Robots-Tag": "noindex",
  };
  if (type !== "application/pdf") headers["Content-Security-Policy"] = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; media-src 'self'; sandbox";
  if (o.download || (!plain && type !== "image/svg+xml")) {
    const name = o.download || p.split("/").pop()!;
    headers["Content-Disposition"] = `attachment; filename="${name.replace(/[^\x20-\x7e]|["\\]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (c) => "%" + c.charCodeAt(0).toString(16))}`;
  }
  if (there) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(String(res.req.headers.range || "")), ask = Boolean(m && (m[1] || m[2]));
    const from = ask ? (m![1] ? Number(m![1]) : Math.max(0, there.size - Number(m![2]))) : 0, to = ask && m![1] && m![2] ? Math.min(Number(m![2]), there.size - 1) : there.size - 1;
    if (from > to) return void res.status(416).set("Content-Range", `bytes */${there.size}`).end();
    res.set({ ...headers, "Accept-Ranges": "bytes", "Content-Length": String(to - from + 1), ETag: `"${there.md5}"`, ...(ask ? { "Content-Range": `bytes ${from}-${to}/${there.size}` } : {}) });
    if (res.req.method === "HEAD") return void res.status(ask ? 206 : 200).end();
    const stop = new AbortController(); res.on("close", () => stop.abort());
    const r = await far.open?.(there, `bytes=${from}-${to}`, stop.signal).catch((e) => { if (stop.signal.aborted) return null; throw e; });
    if (stop.signal.aborted) return;
    if (!r?.body || !(r.status === 206 || (r.status === 200 && from === 0 && to === there.size - 1))) { void r?.body?.cancel(); for (const h of res.getHeaderNames()) res.removeHeader(h); return void res.status(502).set("Cache-Control", "no-store").json({ error: "This file is kept in Google Drive, which did not send it. Try again in a few minutes." }); }
    res.status(ask ? 206 : 200); Readable.fromWeb(r.body as any).on("error", () => res.destroy()).pipe(res);
    return;
  }
  res.sendFile(file, { headers, dotfiles: "allow", cacheControl: false, lastModified: true }, (e: any) => {
    if (e && !res.headersSent) res.status(e.status || 500).json({ error: "The file could not be read." });
  });
}

let copying = false;

export function registerFileRoutes(app: Express) {
  const fail = (res: Response, e: any) => {
    const m = String(e?.message || "");
    if (/already exists/.test(m)) return res.status(409).json({ error: m });
    if (/can't be used|larger than/.test(m)) return res.status(400).json({ error: m });
    console.error(`[files] ${e?.code || ""} ${m}`.slice(0, 200));
    return res.status(502).json({ error: /could not be deleted/.test(m) ? m : "The file storage had a problem. Please try again." });
  };
  const target = (req: Request) => ({ bucket: String(req.params.bucket), p: String((req.params as any)[0] || "") });

  const whole = (req: Request) => { const { p } = target(req); return p.endsWith("/view") ? p.slice(0, -5) : ""; };

  app.get("/api/files/public/:bucket/*", async (req, res) => {
    const { bucket, p } = target(req);
    if (!safe(bucket, p) || !BUCKETS[bucket].public) return res.status(404).json({ error: "This file is not in storage." });
    try {
      const download = typeof req.query.download === "string" ? req.query.download.slice(0, 150) || p.split("/").pop()! : undefined;
      await send(res, bucket, p, { width: Math.max(0, Math.min(2400, Number(req.query.w) || 0)), download, cache: "public, max-age=86400" });
    } catch (e) { fail(res, e); }
  });
  /** A public picture's small copy (`w320`) or a named download (`d<name>`), asked for in the address itself. */
  app.get("/api/files/as/:how/:bucket/*", async (req, res) => {
    const { bucket } = target(req), p = whole(req), how = String(req.params.how);
    if (!p || !safe(bucket, p) || !BUCKETS[bucket].public) return res.status(404).json({ error: "This file is not in storage." });
    try {
      const width = /^w\d{2,4}$/.test(how) ? Math.min(2400, Number(how.slice(1))) : 0;
      const download = how[0] === "d" ? Buffer.from(how.slice(1), "base64url").toString("utf8").slice(0, 150) || p.split("/").pop()! : undefined;
      await send(res, bucket, p, { width, download, cache: width ? "public, max-age=2592000" : "public, max-age=86400" });
    } catch (e) { fail(res, e); }
  });
  const open = async (res: Response, bucket: string, p: string, parts: Record<string, unknown>) => {
    const link = safe(bucket, p) ? linkOk(bucket, p, parts) : null;
    res.setHeader("Cache-Control", "private, no-store");
    if (!link) return res.status(403).json({ error: "This private link has expired. Open the file again from the app." });
    try { await send(res, bucket, p, { width: link.w, download: link.d || undefined, cache: link.w ? "private, max-age=86400" : "private, max-age=3000" }); } catch (e) { fail(res, e); }
  };
  app.get("/api/files/open/:key/:bucket/*", (req, res) => open(res, target(req).bucket, whole(req), linkParts(String(req.params.key))));
  app.get("/api/files/private/:bucket/*", (req, res) => { const { bucket, p } = target(req); return open(res, bucket, p, req.query); }); // links given out earlier

  app.post("/api/files/sign", async (req, res) => {
    const { bucket, path: p, expires, width, download } = req.body || {};
    if (!safe(bucket, p)) return res.status(400).json({ error: "That file name can't be used." });
    try {
      const a = await access(req);
      if (!a) return res.status(401).json({ error: "Please sign in again." });
      if (!await mayRead(a, bucket, p)) return res.status(403).json({ error: "You don't have access to this file." });
      res.json({ url: signPath(bucket, p, Number(expires), { width, download }) });
    } catch (e) { fail(res, e); }
  });

  /** Links to many small copies in one call. A picture this person may not see gets null. */
  app.post("/api/files/sign-previews", async (req, res) => {
    const { bucket, items } = req.body || {};
    if (!Array.isArray(items) || !items.length || items.length > 100 || items.some((i) => !safe(bucket, i?.path) || !(Number(i.width) > 0))) return res.status(400).json({ error: "Choose the pictures to show." });
    try {
      const a = await access(req);
      if (!a) return res.status(401).json({ error: "Please sign in again." });
      const may = new Map<string, Promise<boolean>>();
      for (const i of items) if (!may.has(i.path)) may.set(i.path, mayRead(a, bucket, i.path));
      res.json({ urls: await Promise.all(items.map(async (i) => (await may.get(i.path) ? signPath(bucket, i.path, 3600, { width: i.width }) : null))) });
    } catch (e) { fail(res, e); }
  });

  /** Capability check: older servers cannot accidentally return a full video to a native poster request. */
  // Auth and the member's own database rules are checked on EACH request, even if
  // the generated WebP is already in memory. Never accept an arbitrary proxy URL.
  app.post("/api/files/prompt-image-preview", async (req,res) => {
    res.setHeader("Cache-Control","private, no-store");
    const a = await access(req).catch(()=>null);
    if (!a) return res.status(401).json({message:"Please sign in again"});
    if (!a.owner && !a.member) return res.status(403).json({message:"Not allowed"});
    const id = req.body?.prompt_id, url=req.body?.url;
    if(typeof id!=="string"||!/^[-a-zA-Z0-9]{1,80}$/.test(id)||!allowedPromptImage(url))return res.status(400).json({message:"Invalid preview request"});
    const row=await a.db.from("studio_prompts").select("id,references,results").eq("id",id).is("archived_at",null).maybeSingle();
    if(row.error||!hasSavedImage(row.data,url))return res.status(404).json({message:"No accessible saved image"});
    try{
      const body=await makePromptImagePreview(url,Number(req.body?.width??320));
      res.type("image/webp").setHeader("X-Content-Type-Options","nosniff");return res.send(body);
    }catch(e){return res.status(503).json({message:"Preview is not available yet"});}
  });
  // Saved external video posters: authorize the exact saved media under the
  // viewer's own RLS before each request, even when a cached WebP exists.
  app.post("/api/files/prompt-video-poster", async (req,res) => {
    res.setHeader("Cache-Control","private, no-store");
    try {
      const a=await access(req).catch(()=>null);
      if(!a)return res.status(401).json({message:"Please sign in again"});
      if(!a.owner&&!a.member)return res.status(403).json({message:"Not allowed"});
      const prompt=req.body?.prompt_id, project=req.body?.project_id, url=req.body?.url;
      const validId=(x:unknown):x is string=>typeof x==="string"&&/^[-a-zA-Z0-9]{1,80}$/.test(x);
      // Exactly one scope. No broad search of media across other projects.
      if(!allowedPromptVideo(url)||!((validId(prompt)&&project==null)||(validId(project)&&prompt==null)))return res.status(400).json({message:"Invalid poster request"});
      let saved=false;
      if(validId(prompt)){
        const row=await a.db.from("studio_prompts").select("id,references,results").eq("id",prompt).is("archived_at",null).maybeSingle();
        saved=!row.error&&hasSavedVideo(row.data,url);
      } else {
        const row=await a.db.from("studio_projects").select("id,cover_image_url").eq("id",project).is("archived_at",null).maybeSingle();
        if(!row.error&&row.data){
          saved=row.data.cover_image_url===url;
          if(!saved){
            for(const field of ["url","download_url"]){
              // Avoid interpolating URLs into a PostgREST OR expression.
              const files=await a.db.from("studio_deliverables").select("id").eq("project_id",project).eq(field,url).is("archived_at",null).limit(1);
              if(!files.error&&files.data?.length){saved=true;break;}
            }
          }
        }
      }
      if(!saved)return res.status(404).json({message:"No accessible saved video"});
      const body=await makePromptVideoPoster(url);
      res.type("image/webp").setHeader("X-Content-Type-Options","nosniff");return res.send(body);
    }catch{return res.status(503).json({message:"Poster not available yet"})}
  });
  app.post("/api/files/sign-video-posters", async (req, res) => {
    const { bucket, items } = req.body || {};
    if (!Array.isArray(items) || !items.length || items.length > 100 || items.some(i => !safe(bucket, i?.path) || !VIDEO.test(i.path))) return res.status(400).json({ error: "Choose the videos to show." });
    try {
      const a = await access(req);
      if (!a) return res.status(401).json({ error: "Please sign in again." });
      const may = new Map<string, Promise<boolean>>();
      for (const i of items) if (!may.has(i.path)) may.set(i.path, mayRead(a, bucket, i.path));
      res.json({ urls: await Promise.all(items.map(async i => (await may.get(i.path) ? signPath(bucket, i.path, 3600, { width: 320 }) : null))) });
    } catch (e) { fail(res, e); }
  });

  app.post("/api/files/upload", async (req, res, next) => {
    const q = req.query as Record<string, string>, bucket = q.bucket, p = q.path, total = Number(q.total), offset = Number(q.offset);
    if (!safe(bucket, p) || !/^[\w-]{16,64}$/.test(q.id || "") || !Number.isSafeInteger(total) || total < 1 || !Number.isSafeInteger(offset) || offset < 0) return res.status(400).json({ error: "This file can't be uploaded." });
    try {
      const a = await access(req);
      if (!a) return res.status(401).json({ error: "Please sign in again." });
      if (!mayWrite(a, bucket, p)) return res.status(403).json({ error: "You can't upload here." });
      const rule = BUCKETS[bucket];
      if (total > rule.max) return res.status(413).json({ error: `This file is over ${Math.round(rule.max / 1048576)} MB.` });
      if (rule.types && !rule.types.test(String(q.type || "").split(";")[0])) return res.status(415).json({ error: "This kind of file can't go here." });
      res.locals.who = a.id;
      next();
    } catch (e) { fail(res, e); }
  }, express.raw({ type: "application/octet-stream", limit: "8mb" }), async (req, res) => {
    const q = req.query as Record<string, string>;
    try {
      if (!Buffer.isBuffer(req.body)) return res.status(400).json({ error: "The upload was empty." });
      const r = await receive(res.locals.who, { bucket: q.bucket, path: q.path, id: q.id, offset: Number(q.offset), total: Number(q.total) }, req.body);
      if (r.done) void prepare(q.bucket, q.path).catch(() => null);
      res.status(r.mismatch ? 409 : 200).json(r.mismatch ? { error: "Continue from the last part.", received: r.received } : r);
    } catch (e) { fail(res, e); }
  });

  app.post("/api/files/remove", async (req, res) => {
    const { bucket, paths } = req.body || {};
    if (!Array.isArray(paths) || !paths.length || paths.length > 200 || paths.some((p) => !safe(bucket, p))) return res.status(400).json({ error: "Choose the files to delete." });
    try {
      const a = await access(req);
      if (!a) return res.status(401).json({ error: "Please sign in again." });
      const ok = bucket !== "studio-os-backups" && bucket !== "site-media" && bucket !== "chat-media" && (a.owner || (bucket === "studio-scripts" && a.member));
      if (!ok) return res.status(403).json({ error: "You can't delete this file." });
      res.json({ removed: await remove(bucket, paths) });
    } catch (e) { fail(res, e); }
  });

  // ---- owner: what is stored, and the move from the old store ----
  app.get("/api/files/overview", async (req, res) => {
    try {
      const a = await access(req);
      if (!a?.owner) return res.status(401).json({ error: "Owner sign-in required." });
      const sb = getServiceSupabase();
      const [files, usage] = await Promise.all([listFiles(), sb ? sb.rpc("studio_os_storage_usage") : null]);
      res.setHeader("Cache-Control", "no-store");
      res.json({ files, supabase: usage?.data || null });
    } catch (e) { fail(res, e); }
  });

  /**
   * Copies files from the old store, a batch per call, and checks each one: same size and, where the
   * old store recorded one, the same fingerprint. Deletes nothing. `?check=1` re-reads every copy.
   */
  app.post("/api/files/copy-old", async (req, res) => {
    if (!await verifyCronOrOwnerAuth(req)) return res.status(401).json({ error: "Unauthorized." });
    if (copying) return res.status(409).json({ error: "Already copying." });
    const sb = getServiceSupabase();
    if (!sb) return res.status(500).json({ error: "The database key is missing." });
    copying = true;
    const stop = Date.now() + 40_000;
    try {
      const { data, error } = await sb.rpc("studio_os_old_files");
      if (error) throw new Error(error.message);
      const all = (data as { bucket: string; path: string; size: number; etag: string }[]).filter((f) => f.bucket !== "site-media");
      const have = new Map([...(await listAway()), ...(await listFiles())].map((f) => [`${f.bucket}/${f.path}`, f.size]));
      const result = { total: all.length, copied: 0, bytes: 0, verified: 0, left: 0, problems: [] as string[] };
      for (const f of all) {
        const id = `${f.bucket}/${f.path}`, print = /^[0-9a-f]{32}$/.test(f.etag) ? f.etag : "";
        const good = (g: { size: number; md5: string } | null) => Boolean(g && g.size === Number(f.size) && (!print || g.md5 === print));
        if (!safe(f.bucket, f.path)) { result.problems.push(`${id}: name`); continue; }
        if (have.get(id) === Number(f.size)) {
          if (!req.query.check) { result.verified++; continue; }
          if (Date.now() > stop) { result.left++; continue; }
          if (good(await md5(f.bucket, f.path))) result.verified++; else result.problems.push(`${id}: different`);
          continue;
        }
        if (Date.now() > stop) { result.left++; continue; }
        try {
          const g = await pull(f.bucket, f.path);
          if (good(g)) { result.copied++; result.verified++; result.bytes += g!.size; } else {
            if (g) await dropLocal(f.bucket, f.path); // a bad copy is never kept
            result.problems.push(`${id}: ${g ? "different" : "missing"}`);
          }
        } catch (e: any) { result.problems.push(`${id}: ${String(e?.message).slice(0, 80)}`); }
      }
      result.problems = result.problems.slice(0, 40);
      res.json(result);
    } catch (e) { fail(res, e); } finally { copying = false; }
  });

  /** Empties the old store. A file goes only after its kept copy (here, or on GitHub for website media) is re-read and matches. */
  app.post("/api/files/clear-old", async (req, res) => {
    if (!await verifyCronOrOwnerAuth(req)) return res.status(401).json({ error: "Unauthorized." });
    if (copying) return res.status(409).json({ error: "Already working." });
    const sb = getServiceSupabase();
    if (!sb) return res.status(500).json({ error: "The database key is missing." });
    copying = true;
    const stop = Date.now() + 35_000;
    try {
      const { data, error } = await sb.rpc("studio_os_old_files");
      if (error) throw new Error(error.message);
      const all = data as { bucket: string; path: string; size: number; etag: string }[];
      const result = { total: all.length, deleted: 0, bytes: 0, left: 0, problems: [] as string[] };
      const ready = new Map<string, typeof all>();
      for (const f of all) {
        if (Date.now() > stop) { result.left++; continue; }
        const id = `${f.bucket}/${f.path}`;
        try {
          let kept: { size: number; md5: string } | null = null;
          if (f.bucket === "site-media") {
            const r = await fetch(`${process.env.SITE_MEDIA_URL || "https://raw.githubusercontent.com/trdmsc-pixel/newbhakty/media"}/${f.path.split("/").map(encodeURIComponent).join("/")}`, { signal: AbortSignal.timeout(20_000) });
            if (r.ok) { const b = Buffer.from(await r.arrayBuffer()); kept = { size: b.length, md5: crypto.createHash("md5").update(b).digest("hex") }; }
          } else if (safe(f.bucket, f.path)) kept = await md5(f.bucket, f.path);
          if (kept && kept.size === Number(f.size) && (!/^[0-9a-f]{32}$/.test(f.etag) || kept.md5 === f.etag)) ready.set(f.bucket, [...(ready.get(f.bucket) || []), f]);
          else result.problems.push(`${id}: ${kept ? "different" : "no copy"}`);
        } catch (e: any) { result.problems.push(`${id}: ${String(e?.message).slice(0, 80)}`); }
      }
      for (const [bucket, list] of ready) {
        try { await dropOld(bucket, list.map((f) => f.path)); result.deleted += list.length; result.bytes += list.reduce((n, f) => n + Number(f.size), 0); }
        catch (e: any) { result.problems.push(`${bucket}: ${String(e?.message).slice(0, 80)}`); }
      }
      res.json(result);
    } catch (e) { fail(res, e); } finally { copying = false; }
  });
}
