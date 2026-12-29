import assert from "node:assert/strict";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import express from "express";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "files-test-"));
const OLD: Record<string, Buffer> = { "images/studio-results/p1/old one.png": Buffer.from("old picture"), "studio-review/p1/r.png": Buffer.from("review"), "site-media/x.webm": Buffer.from("skip") };
const CLIENT = "11111111-1111-4111-8111-111111111111";
const POSTER_URL="https://d8j0ntlcm91z4.cloudfront.net/synthetic/authorized.mp4";
const gets: string[] = [];
let deletes = 0, tamper = false;
// A stand-in for the database account: sign-in, rules and the old files.
const cloud = http.createServer((req, res) => {
  const u = decodeURIComponent(req.url || ""), who = String(req.headers.authorization || "").replace("Bearer ", "");
  const json = (v: unknown, c = 200) => { res.writeHead(c, { "content-type": "application/json" }); res.end(JSON.stringify(v)); };
  if (u.startsWith("/auth/v1/user")) return ["owner", "client", "member", "stranger"].includes(who) ? json({ id: `id-${who}`, email: `${who}@example.com` }) : json({ msg: "bad" }, 401);
  if (u.includes("/rpc/studio_os_is_owner")) return json(who === "owner");
  if (u.includes("/rpc/studio_os_member_id")) return json(who === "member" ? "m1" : null);
  if (u.includes("/rpc/portal_client_ids")) return json(who === "client" ? [CLIENT] : []);
  if (u.includes("/rpc/studio_os_cron_secret_matches")) { let b = ""; req.on("data", (c) => { b += c; }).on("end", () => json(JSON.parse(b).p_token === "c".repeat(40))); return; }
  if (u.includes("/rpc/studio_os_old_files")) return json(Object.entries(OLD).map(([k, b]) => ({ bucket: k.split("/")[0], path: k.slice(k.indexOf("/") + 1), size: b.length, etag: crypto.createHash("md5").update(b).digest("hex") })));
  if (u.includes("/rpc/studio_os_storage_usage")) return json({ db_bytes: 1, file_bytes: 2, file_count: 3 });
  if (u.startsWith("/rest/v1/portal_asset_versions")) return json(who === "client" && u.includes("storage://studio-review/p1/r.png") ? [{ url: "x" }] : []);
  // Synthetic scoped RLS rows, never real provider media.
  if (u.startsWith("/rest/v1/studio_prompts?")&&u.includes("id=eq.poster-owner")&&u.includes("archived_at=is.null")) {
    return json(who==="owner"?[{id:"poster-owner",references:[],results:[{url:POSTER_URL,kind:"video"}]}]:[]);
  }
  if (u.startsWith("/rest/v1/studio_projects?")&&u.includes("id=eq.poster-project")&&u.includes("archived_at=is.null")) {
    return json(who==="owner"?[{id:"poster-project",cover_image_url:null}]:[]);
  }
  if (u.startsWith("/rest/v1/studio_deliverables?")&&u.includes("project_id=eq.poster-project")&&u.includes("archived_at=is.null")) {
    return json(who==="owner"&&new URL(req.url!,"http://mock").searchParams.get("url")==="eq."+POSTER_URL?[{id:"delivery-1"}]:[]);
  }
  if (u.startsWith("/rest/v1/")) return json([]);
  if (u === "/gh/x.webm") return res.end("skip");
  if (u.startsWith("/storage/v1/object/")) {
    if (who !== "service") return json({}, 403);
    if (req.method === "DELETE") { deletes++; return json([]); }
    const id = u.slice("/storage/v1/object/".length); gets.push(id);
    const b = OLD[id]; if (!b) return json({ error: "not found" }, 400);
    res.writeHead(200, { "content-length": String(b.length) }); return res.end(tamper ? Buffer.from("X".repeat(b.length)) : b);
  }
  json({}, 404);
});
let base = "", site: http.Server, S: typeof import("./store.js");
const listen = (s: http.Server) => new Promise<number>((r) => s.listen(0, "127.0.0.1", () => r((s.address() as any).port)));
before(async () => {
  Object.assign(process.env, { STUDIO_PRIVATE_DIR: dir, VITE_SUPABASE_URL: `http://127.0.0.1:${await listen(cloud)}`, VITE_SUPABASE_ANON_KEY: "anon", SUPABASE_SERVICE_ROLE_KEY: "service", INGEST_HMAC_SECRET: "test" });
  const app = express(); app.use(express.json());
  site = http.createServer(app); base = `http://127.0.0.1:${await listen(site)}`;
  process.env.FILES_ORIGIN = base;
  S = await import("./store.js");
  (await import("./routes.js")).registerFileRoutes(app);
});
after(() => { site.close(); cloud.close(); fs.rmSync(dir, { recursive: true, force: true }); });

const post = (p: string, who: string, body: unknown) => fetch(`${base}/api/files/${p}`, { method: "POST", headers: { Authorization: `Bearer ${who}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
const up = (who: string, q: Record<string, string | number>, body: Uint8Array) => fetch(`${base}/api/files/upload?${new URLSearchParams(q as any)}`, { method: "POST", headers: { Authorization: `Bearer ${who}`, "Content-Type": "application/octet-stream" }, body: body as any });
const sign = async (who: string, bucket: string, p: string, more = {}) => { const r = await post("sign", who, { bucket, path: p, expires: 60, ...more }); return { status: r.status, url: r.ok ? base + (await r.json()).url : "" }; };

test("unsafe names never reach the disk", () => {
  for (const p of ["../x", "a/../../x", "/etc/passwd", "a//b", ".hidden", "a\\b", "a\u0000b", ""]) assert.equal(S.safe("images", p), null, p);
  for (const b of ["nope", "__proto__", "constructor", "../images"]) assert.equal(S.safe(b, "a.png"), null, b);
  assert.ok(S.safe("client-uploads", `${CLIENT}/ब्रीफ (1).pdf`)!.startsWith(dir));
});
test("an upload in parts resumes, finishes once and is never replaced", async () => {
  const data = crypto.randomBytes(3000), q = { bucket: "videos", path: "studio-results/p1/a.mp4", id: crypto.randomUUID(), total: 3000, type: "video/mp4" };
  assert.deepEqual(await (await up("owner", { ...q, offset: 0 }, data.subarray(0, 1000))).json(), { received: 1000, done: false });
  const again = await up("owner", { ...q, offset: 0 }, data.subarray(0, 1000));
  assert.equal(again.status, 409); assert.equal((await again.json()).received, 1000);
  assert.equal((await (await up("owner", { ...q, offset: 1000 }, data.subarray(1000))).json()).done, true);
  assert.equal((await (await up("owner", { ...q, offset: 1000 }, data.subarray(1000))).json()).done, true, "a lost answer is not an error");
  const other = await up("owner", { ...q, id: crypto.randomUUID(), offset: 0 }, data); assert.equal(other.status, 409);
  const r = await fetch(`${base}/api/files/public/videos/studio-results/p1/a.mp4`, { headers: { Range: "bytes=10-19" } });
  assert.equal(r.status, 206); assert.deepEqual(Buffer.from(await r.arrayBuffer()), data.subarray(10, 20)); assert.equal(r.headers.get("content-type"), "video/mp4");
});
test("each person can upload only where the rules allow", async () => {
  const go = async (who: string, bucket: string, p: string, type = "image/png") => (await up(who, { bucket, path: p, id: crypto.randomUUID(), offset: 0, total: 3, type }, Buffer.from("abc"))).status;
  assert.equal(await go("nobody", "images", "n.png"), 401);
  assert.equal(await go("client", "images", "n.png"), 403);
  assert.equal(await go("client", "client-uploads", `${CLIENT}/ok.pdf`, "application/pdf"), 200);
  assert.equal(await go("client", "client-uploads", "22222222-1111-4111-8111-111111111111/no.pdf"), 403);
  assert.equal(await go("member", "studio-scripts", "p1/0/s.pdf", "application/pdf"), 200);
  assert.equal(await go("member", "studio-receipts", "r.pdf"), 403);
  assert.equal(await go("owner", "studio-os-backups", "b.json"), 403);
  assert.equal(await go("owner", "studio-review", "p1/x.svg", "image/svg+xml"), 415);
  assert.equal((await up("owner", { bucket: "studio-review", path: "p1/big.png", id: crypto.randomUUID(), offset: 0, total: 26 * 1048576, type: "image/png" }, Buffer.from("a"))).status, 413);
});
test("private files open only through a valid link given to the right person", async () => {
  assert.equal((await fetch(`${base}/api/files/public/client-uploads/${CLIENT}/ok.pdf`)).status, 404);
  assert.equal((await fetch(`${base}/api/files/private/client-uploads/${CLIENT}/ok.pdf`)).status, 403);
  assert.equal((await sign("stranger", "client-uploads", `${CLIENT}/ok.pdf`)).status, 403);
  assert.equal((await sign("nobody", "client-uploads", `${CLIENT}/ok.pdf`)).status, 401);
  const l = await sign("client", "client-uploads", `${CLIENT}/ok.pdf`);
  const r = await fetch(l.url); assert.equal(r.status, 200); assert.match(r.headers.get("cache-control")!, /private/);
  assert.equal((await fetch(l.url.replace("ok.pdf", "other.pdf"))).status, 403);
  assert.equal((await fetch(l.url.replace(/open\/\d+/, "open/9999999999"))).status, 403);
  assert.equal((await sign("client", "studio-review", "p1/r.png")).status, 200);
  assert.equal((await sign("stranger", "studio-review", "p1/r.png")).status, 403);
  assert.equal((await sign("owner", "studio-os-backups", "b.json")).status, 403);
});
test("many small copies are linked in one call, only for people who may see them, and keep the same link", async () => {
  const ask = async (who: string) => (await (await post("sign-previews", who, { bucket: "studio-review", items: [{ path: "p1/r.png", width: 160 }, { path: "p1/other.png", width: 160 }] })).json()).urls;
  const mine = await ask("client"); assert.match(mine[0], /open\/\d+\.160\./); assert.equal(mine[1], null); assert.deepEqual(await ask("client"), mine);
  assert.deepEqual(await ask("stranger"), [null, null]);
  assert.equal((await post("sign-previews", "nobody", { bucket: "studio-review", items: [{ path: "p1/r.png", width: 160 }] })).status, 401);
});
test("a page uploaded by someone is downloaded, never opened on our site", async () => {
  await S.save("client-uploads", `${CLIENT}/page.html`, Buffer.from("<script>1</script>"));
  const r = await fetch((await sign("owner", "client-uploads", `${CLIENT}/page.html`)).url);
  assert.match(r.headers.get("content-disposition")!, /^attachment/); assert.equal(r.headers.get("x-content-type-options"), "nosniff"); assert.match(r.headers.get("content-security-policy")!, /sandbox/);
});
test("previews are small copies", async () => {
  const sharp = (await import("sharp")).default;
  await S.save("images", "pic.png", await sharp({ create: { width: 1200, height: 600, channels: 3, background: "#844" } }).png().toBuffer());
  const r = await fetch(`${base}/api/files/public/images/pic.png?w=300`), m = await sharp(Buffer.from(await r.arrayBuffer())).metadata();
  assert.equal(r.headers.get("content-type"), "image/webp"); assert.equal(m.width, 320);
  const small = await fetch(`${base}/api/files/as/w160/images/pic.png/view`); assert.equal((await sharp(Buffer.from(await small.arrayBuffer())).metadata()).width, 160);
  const save = await fetch(`${base}/api/files/as/d${Buffer.from("My pic.png").toString("base64url")}/images/pic.png/view`); assert.match(save.headers.get("content-disposition")!, /My pic\.png/);
  assert.equal((await fetch(`${base}/api/files/as/w160/studio-review/p1/r.png/view`)).status, 404);
});
test("an old file is fetched once, then served from here", async () => {
  const u = `${base}/api/files/public/images/studio-results/p1/old%20one.png`;
  const all = await Promise.all([fetch(u), fetch(u)]); for (const r of all) assert.equal(await r.text(), "old picture");
  await fetch(u); assert.equal(gets.filter((g) => g.includes("old one")).length, 1);
  assert.equal((await fetch(`${base}/api/files/public/images/none.png`)).status, 404);
});
test("the copy checks every file, reports a damaged one and deletes nothing", async () => {
  assert.equal((await post("copy-old", "client", {})).status, 401);
  tamper = true; const bad = await (await post("copy-old", "c".repeat(40), {})).json(); tamper = false;
  assert.deepEqual(bad.problems, ["studio-review/p1/r.png: different"]); assert.equal(bad.total, 2);
  const good = await (await post("copy-old", "c".repeat(40), {})).json(); assert.equal(good.copied, 1); assert.deepEqual(good.problems, []);
  const check = await (await post("copy-old?check=1", "c".repeat(40), {})).json(); assert.equal(check.verified, 2); assert.deepEqual(check.problems, []);
  assert.equal(deletes, 0);
});
test("deleting removes the file here and in the old store", async () => {
  assert.equal((await post("remove", "client", { bucket: "client-uploads", paths: [`${CLIENT}/ok.pdf`] })).status, 403);
  assert.equal((await post("remove", "owner", { bucket: "client-uploads", paths: [`${CLIENT}/ok.pdf`] })).status, 200);
  assert.equal(deletes, 1); assert.equal((await fetch((await sign("owner", "client-uploads", `${CLIENT}/ok.pdf`)).url)).status, 404);
});
test("server code keeps files here through the same calls as before", async () => {
  const { getServiceSupabase } = await import("../studioOsRoutes.js"), sb = getServiceSupabase()!;
  assert.equal((await sb.storage.from("images").upload("h/1.jpg", Buffer.from("j"))).error, null);
  assert.match((await sb.storage.from("images").upload("h/1.jpg", Buffer.from("j"))).error!.message, /exist/);
  assert.equal(await (await fetch(sb.storage.from("images").getPublicUrl("h/1.jpg").data.publicUrl)).text(), "j");
  assert.equal(await (await fetch((await sb.storage.from("images").createSignedUrl("h/1.jpg", 60)).data!.signedUrl)).text(), "j");
  const o = await (await fetch(`${base}/api/files/overview`, { headers: { Authorization: "Bearer owner" } })).json(); assert.ok(o.files.some((f: any) => f.path === "h/1.jpg"));
  assert.equal((await fetch(`${base}/api/files/overview`, { headers: { Authorization: "Bearer client" } })).status, 401);
});
test("the old store is emptied only where a matching copy is kept", async () => {
  process.env.SITE_MEDIA_URL = `${process.env.VITE_SUPABASE_URL}/gh`;
  assert.equal((await post("clear-old", "client", {})).status, 401);
  await S.save("studio-review", "p1/r.png", Buffer.from("rEview"), true);
  const before = deletes, r = await (await post("clear-old", "c".repeat(40), {})).json();
  assert.deepEqual(r.problems, ["studio-review/p1/r.png: different"]); assert.equal(r.deleted, 2); assert.equal(deletes, before + 2);
  assert.ok(await S.locate("images", "studio-results/p1/old one.png"));
});

test("video posters use bounded server-side WebP, authenticated links and never send the original", async () => {
  const L = await import("./light.js"), tool = await L.converter();
  assert.ok(tool, "a local ffmpeg converter is required");
  const p = "studio-results/poster-practice/short.mp4", f = S.safe("videos", p)!;
  fs.mkdirSync(path.dirname(f), { recursive: true });
  execFileSync(tool, ["-nostdin", "-y", "-v", "error", "-f", "lavfi", "-i", "color=c=black:s=640x360:d=1", "-f", "lavfi", "-i", "color=c=blue:s=640x360:d=1", "-filter_complex", "[0:v][1:v]concat=n=2:v=1:a=0", "-c:v", "libx264", "-pix_fmt", "yuv420p", f]);
  const before = gets.length;
  const still = await L.makePoster("videos", p);
  assert.ok(still);
  const b = fs.readFileSync(still!);
  assert.equal(b.subarray(0,4).toString(), "RIFF"); assert.equal(b.subarray(8,12).toString(), "WEBP"); assert.ok(b.length <= 400_000);
  const sharp = (await import("sharp")).default, meta = await sharp(b).metadata();
  assert.equal(meta.width, 320); assert.equal(meta.height, 180); const pixel = await sharp(b).raw().toBuffer(); assert.ok(pixel[2] > 100, "poster skips black leader and uses a real blue frame");
  assert.equal(await L.makePoster("videos", p), still);
  const pub = await fetch(`${base}/api/files/as/w320/videos/${p}/view`);
  assert.equal(pub.status, 200); assert.equal(pub.headers.get("content-type"), "image/webp"); assert.deepEqual(Buffer.from(await pub.arrayBuffer()), b);
  const privatePath = `${CLIENT}/practice-video.mp4`, privateFile = S.safe("client-uploads", privatePath)!;
  fs.mkdirSync(path.dirname(privateFile), { recursive: true }); fs.copyFileSync(f, privateFile);
  assert.ok(await L.makePoster("client-uploads", privatePath));
  const ask = async (who: string, bucket: string, path: string) => post("sign-video-posters", who, { bucket, items: [{path, width: 320}] });
  assert.equal((await ask("nobody", "client-uploads", privatePath)).status, 401);
  assert.deepEqual((await (await ask("stranger", "client-uploads", privatePath)).json()).urls, [null]);
  assert.equal((await fetch(`${base}/api/files/as/w320/client-uploads/${privatePath}/view`)).status, 404);
  const urls = (await (await ask("client", "client-uploads", privatePath)).json()).urls;
  const signed = await fetch(new URL(urls[0], base)); assert.equal(signed.status, 200); assert.equal(signed.headers.get("content-type"), "image/webp"); assert.ok((await signed.arrayBuffer()).byteLength <= 400_000);
  assert.equal((await fetch(new URL(urls[0].replace("practice-video.mp4", "some-other.mp4"), base))).status, 403);
  const missing = await fetch(`${base}/api/files/as/w320/videos/unknown/missing.mp4/view`);
  assert.equal(missing.status, 404); assert.match(missing.headers.get("cache-control")!, /no-store/);
  assert.equal(gets.length, before, "poster generation never retrieves a remote original");
});

test("external prompt preview requires authenticated allowed viewer and exact stored prompt image",async()=>{
  const body={prompt_id:"p1",url:"https://d8j0ntlcm91z4.cloudfront.net/no-fetch.png",width:320};
  assert.equal((await post("prompt-image-preview","nobody",body)).status,401);
  assert.equal((await post("prompt-image-preview","stranger",body)).status,403);
  assert.equal((await post("prompt-image-preview","client",body)).status,403);
  assert.equal((await post("prompt-image-preview","owner",{...body,url:"https://example.com/a.png"})).status,400);
  assert.equal((await post("prompt-image-preview","owner",body)).status,404);
  assert.equal((await post("prompt-image-preview","member",body)).status,404);
});

test("external saved-video poster is not a public proxy; exact viewer/project/prompt scope is required",async()=>{
  const body={prompt_id:"p1",url:"https://d8j0ntlcm91z4.cloudfront.net/no-fetch.mp4"};
  assert.equal((await post("prompt-video-poster","nobody",body)).status,401);
  assert.equal((await post("prompt-video-poster","stranger",body)).status,403);
  assert.equal((await post("prompt-video-poster","client",body)).status,403);
  assert.equal((await post("prompt-video-poster","owner",{...body,url:"https://example.com/a.mp4"})).status,400);
  assert.equal((await post("prompt-video-poster","owner",{...body,project_id:"p1"})).status,400);
  assert.equal((await post("prompt-video-poster","owner",body)).status,404);
  assert.equal((await post("prompt-video-poster","member",body)).status,404);
  assert.equal((await post("prompt-video-poster","owner",{project_id:"p1",url:body.url})).status,404);
});


test("exact stored poster succeeds, project delivery scope shares bounded cache, denied member never receives it",async()=>{
  const L=await import("./light.js"),tool=await L.converter();
  assert.ok(tool);
  const f=path.join(dir,"provider-poster-test.mp4");
  execFileSync(tool!,["-nostdin","-y","-v","error","-f","lavfi","-i","color=c=blue:s=640x360:d=1","-c:v","libx264","-pix_fmt","yuv420p",f]);
  const src=fs.readFileSync(f),realFetch=globalThis.fetch;let downloads=0;
  // The requested provider URL is intercepted: no outside network or client data.
  globalThis.fetch=(async(input:any,init:any)=>{
    if(input===POSTER_URL){assert.equal(init.redirect,"error");downloads++;return new Response(new Uint8Array(src),{headers:{"Content-Type":"video/mp4","Content-Length":String(src.length)}})}
    return realFetch(input,init);
  }) as typeof fetch;
  try{
    const r=await post("prompt-video-poster","owner",{prompt_id:"poster-owner",url:POSTER_URL});
    assert.equal(r.status,200);assert.equal(r.headers.get("content-type"),"image/webp");
    assert.match(r.headers.get("cache-control")!,/private.*no-store/);
    const b=Buffer.from(await r.arrayBuffer()),sharp=(await import("sharp")).default;
    assert.equal((await sharp(b).metadata()).width,320);assert.ok(b.length<=400_000);
    assert.equal((await post("prompt-video-poster","member",{prompt_id:"poster-owner",url:POSTER_URL})).status,404);
    const cover=await post("prompt-video-poster","owner",{project_id:"poster-project",url:POSTER_URL});
    assert.equal(cover.status,200);assert.deepEqual(Buffer.from(await cover.arrayBuffer()),b);
    assert.equal((await post("prompt-video-poster","member",{project_id:"poster-project",url:POSTER_URL})).status,404);
    assert.equal((await post("prompt-video-poster","owner",{project_id:"poster-project",url:POSTER_URL+"?wrong=1"})).status,404);
    assert.equal(downloads,1);
  }finally{globalThis.fetch=realFetch;}
});
