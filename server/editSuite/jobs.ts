/**
 * Edit Suite, the work list. Studio OS writes down what should be edited; a helper on the owner's Mac asks for work,
 * reports how it goes and hands in the result. Studio OS never connects to the Mac.
 * One run holds a job by its lease. A Mac that was away for a while carries on, unless another run took the job over.
 */
import crypto from "node:crypto";
import { privateWork } from "../database.js";
import { EDIT_SUITE } from "../mysql/ddl.js";
import { ownerMember } from "../mysql/hooks.js";
import type { Tx } from "../mysql/store.js";

export type Status = "queued" | "claimed" | "downloading" | "planning" | "waiting_for_approval" | "editing" | "rendering" | "checking" | "uploading" | "ready" | "failed" | "cancelled";
export interface SourceFile { id: string; name: string; folder: "raw" | "assets" | "references"; size: number; md5: string | null; mime: string; seconds?: number | null; width?: number | null; height?: number | null }
export interface Plan { durationSeconds: number; scenes: { at: number; title: string }[]; notes: string }
export interface Mac { id: string; name: string | null; token_hash: string | null; last_seen: string | null; free_bytes: number | null; power: string | null; ais: Record<string, string>; helper_version: string | null; revoked_at: string | null }
export interface Options { style?: string; captions: string[]; shapes: string[]; speech?: "hi" | "en"; premiere?: boolean }
export interface Job {
  id: string; project_id: string; episode: number; number: number; base_id: string | null; title: string; slug: string; brief: string; options: Options;
  files: SourceFile[]; notes: { at: number; text: string }[]; source_bytes: number; account_id: string; folder_row: string; editor: string; status: Status; stage: string | null; done: number | null; total: number | null;
  message: string | null; steps: Record<string, { from: string; to?: string }>; plan: Plan | null; plan_answer: string | null; plan_note: string | null; plan_round: number; mac_id: string | null; lease: string | null; lease_until: string | null;
  runs: number; uploads: Record<string, { url: string; size: number; md5: string; kind: string }>; waits_for: string | null; error: string | null; tell_start: boolean; started_at: string | null; finished_at: string | null; created_at: string;
}
export type Kind = "video" | "preview" | "subtitles" | "project" | "premiere";
export interface Sent { fileId: string; name: string; kind: Kind; size: number; md5: string; lang?: string; shape?: string }

export const J = "studio_edit_jobs", M = "studio_edit_macs", V = "studio_edit_versions", N = "studio_edit_notes", E = "studio_edit_events", F = "studio_edit_folders", U = "studio_edit_usage";
export const work = <T>(f: (tx: Tx) => Promise<T>) => privateWork(Object.keys(EDIT_SUITE), f);
export const LEASE_MS = 600_000, ONLINE_MS = 45_000, SPARE = 10e9;
export const OVER = ["ready", "failed", "cancelled"], AIS = ["codex", "claude", "muse"], EDITORS = ["codex", "claude", "nova", "gemini"], CAPTIONS = ["hinglish", "english", "hindi"], SHAPES = ["16:9", "9:16", "1:1"];
/** What the helper calls a step, and the status it means. */
export const STAGES: Record<string, Status> = { files: "downloading", footage: "planning", transcript: "planning", plan: "planning", approve: "waiting_for_approval", build: "editing", render: "rendering", checks: "checking", save: "uploading" };
/** Nova and Gemini hold their jobs like a Mac does, but are none: they are in no list of Macs and the helper never gets their work. */
export const NOVA = { id: "a0b1c2d3-0000-4000-8000-00000000e017", name: "Nova" } as Mac;
export const GEMINI = { id: "a0b1c2d3-0000-4000-8000-00000000e018", name: "Gemini" } as Mac;
/** Editors that are called and come in through the connector. */
export const CALLED: Record<string, Mac> = { nova: NOVA, gemini: GEMINI };
export const isCalled = (editor: unknown) => Object.hasOwn(CALLED, String(editor));
const comes = (who: Pick<Mac, "id">) => who.id === NOVA.id || who.id === GEMINI.id;
export const leaseEnd = (who: Mac) => later(comes(who) ? 2 * LEASE_MS : LEASE_MS);
export const live = (j: Pick<Job, "status">) => j.status !== "queued" && !OVER.includes(j.status);
export class No extends Error { constructor(public status: number, message: string) { super(message); } }

export const hash = (t: string) => crypto.createHash("sha256").update(t).digest("hex");
const LETTERS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // no letters that look like numbers
export const newCode = () => Array.from(crypto.randomBytes(10), (b) => LETTERS[b % LETTERS.length]).join("");
const later = (ms: number, now = Date.now()) => new Date(now + ms).toISOString();
const set = <R extends { id: string }>(tx: Tx, table: string, row: R, change: Partial<R>) => tx.change(table, row, { ...change, updated_at: tx.now });

export const slugOf = (s: string) => s.normalize("NFKD").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "edit";
/** What an edit needs on the Mac: the footage, room to build, and room for the Mac itself. */
export const needs = (source: number) => source * 3 + SPARE;
const gb = (n: number) => `${(n / 1e9).toFixed(1)} GB`;

/** Why this Mac cannot take this job now. Empty when it can. */
export function hindrance(j: Pick<Job, "editor" | "source_bytes">, mac: Pick<Mac, "ais" | "free_bytes">): string {
  const ai = mac.ais?.[j.editor], name = j.editor[0].toUpperCase() + j.editor.slice(1);
  if (ai !== "ready") return ai === "needs_sign_in" ? `${name} needs a sign-in on the Mac` : ai === "not_supported_yet" ? `${name} is not added on the Mac yet` : ai === "not_installed" ? `${name} is not installed on the Mac` : `${name} is not ready on the Mac`;
  if (mac.free_bytes != null && mac.free_bytes < needs(j.source_bytes)) return `The Mac needs ${gb(needs(j.source_bytes))} free for this edit and has ${gb(mac.free_bytes)}`;
  return "";
}
/** The steps so far, with the time each began and ended. A step that comes again keeps its first beginning. */
export function stepsAfter(old: Job["steps"], from: string | null, to: string | null, now: string): Job["steps"] {
  if (from === to) return old;
  const s = { ...old };
  if (from && s[from]) s[from] = { ...s[from], to: now };
  if (to) s[to] = { from: s[to]?.from || now };
  return s;
}
export function readPlan(p: any): Plan | null {
  const length = Number(p?.durationSeconds), list = p?.scenes;
  if (!(length > 0 && length < 21600) || !Array.isArray(list) || !list.length || list.length > 40) return null;
  const scenes = list.map((x: any) => ({ at: Number(x?.at), title: String(x?.title || "").replace(/\s+/g, " ").trim().slice(0, 120) }));
  if (scenes.some((x, i) => !(x.at >= 0 && x.at < length) || !x.title || (i > 0 && x.at < scenes[i - 1].at))) return null;
  return { durationSeconds: length, scenes, notes: String(p.notes || "").slice(0, 2000) };
}
/** What the helper is given. No client name, no Drive address, no commands. */
export const forHelper = (j: Job) => ({
  id: j.id, lease: j.lease, ai: j.editor, title: j.slug, brief: j.brief, version: j.number, options: j.options, notes: j.notes, baseJobId: j.base_id,
  files: j.files.map(({ id, name, folder, size, md5 }) => ({ id, name, folder, size, md5 })),
});

export const page = (j: Pick<Job, "project_id" | "episode">) => `/studio-os/edit-suite?edit=${j.project_id}&episode=${j.episode}`;
export async function tell(tx: Tx, j: Job, title: string, body: string) {
  const member_id = await ownerMember(tx);
  if (member_id) await tx.insert("studio_notifications", { member_id, kind: "edit_suite", title, body: body.slice(0, 200), url: page(j) });
}
export const note = (tx: Tx, job: string, stage: string, message = "") => tx.insert(E, { id: crypto.randomUUID(), job_id: job, stage, message: message.slice(0, 300) || null });

/* ---------- the owner ---------- */
export type Order = Pick<Job, "project_id" | "episode" | "title" | "slug" | "brief" | "options" | "files" | "account_id" | "folder_row" | "editor"> & { base_id?: string | null; notes?: Job["notes"] };
export async function order(tx: Tx, o: Order): Promise<Job> {
  await tx.ask("SELECT id FROM studio_projects WHERE id=? FOR UPDATE", o.project_id); // one new version at a time
  const open = await tx.row(J, "WHERE t.project_id=? AND t.episode=? AND t.status NOT IN ('ready','failed','cancelled')", o.project_id, o.episode);
  if (open) throw new No(409, "This episode already has an edit under way. Stop it first, or wait until it is ready.");
  const number = (await tx.num("SELECT IFNULL(MAX(number),0) FROM studio_edit_versions WHERE project_id=? AND episode=?", o.project_id, o.episode)) + 1;
  const j = (await tx.insert(J, { id: crypto.randomUUID(), ...o, number, source_bytes: o.files.reduce((n, f) => n + f.size, 0), base_id: o.base_id || null, notes: o.notes || [] })) as Job;
  await note(tx, j.id, "queued");
  return j;
}
const mine = async (tx: Tx, id: string) => { const j = (await tx.row(J, "WHERE t.id=? FOR UPDATE", id)) as Job | null; if (!j) throw new No(404, "This edit is not here any more."); return j; };
export async function answer(tx: Tx, id: string, round: number, decision: "approve" | "changes", text: string) {
  const j = await mine(tx, id);
  if (j.status !== "waiting_for_approval" || !j.plan) throw new No(409, "There is no plan waiting for an answer.");
  if (j.plan_round !== round) throw new No(409, "A newer plan has arrived. Please read it first.");
  if (j.plan_answer) throw new No(409, "This plan already has an answer.");
  await set(tx, J, j, { plan_answer: decision, plan_note: decision === "changes" ? text : null });
  await note(tx, j.id, decision === "approve" ? "approved" : "changes", text);
}
export async function stop(tx: Tx, id: string) {
  const j = await mine(tx, id);
  if (OVER.includes(j.status)) return;
  await set(tx, J, j, { status: "cancelled", finished_at: tx.now, steps: stepsAfter(j.steps, j.stage, null, tx.now), waits_for: null });
  await note(tx, j.id, "cancelled");
}
/** Carries on where it stopped. A video that failed its checks starts again from its own project files instead. */
export async function again(tx: Tx, id: string): Promise<Job> {
  const j = await mine(tx, id);
  if (j.status !== "failed" && j.status !== "cancelled") throw new No(409, "This edit is still under way.");
  if (j.status === "cancelled" || /did not pass the checks|usable plan|The editor changed/.test(j.error || "")) {
    const { project_id, episode, title, slug, options, files, account_id, folder_row, editor, brief, notes } = j;
    return order(tx, { project_id, episode, title, slug, options, files, account_id, folder_row, editor, brief, notes, base_id: j.status === "failed" ? j.id : j.base_id });
  }
  if (await tx.has("SELECT 1 FROM studio_edit_jobs WHERE project_id=? AND episode=? AND status NOT IN ('ready','failed','cancelled')", j.project_id, j.episode)) throw new No(409, "This episode already has an edit under way.");
  await set(tx, J, j, { status: "queued", error: null, finished_at: null, waits_for: null, message: null });
  await note(tx, j.id, "queued", "Tried again");
  return j;
}

/* ---------- the helper ---------- */
export async function pair(tx: Tx, code: string, name: string, version: string) {
  const row = code.length < 60 && (await tx.row(M, "WHERE t.pair_hash=? AND t.pair_until>UTC_TIMESTAMP(6) AND t.revoked_at IS NULL FOR UPDATE", hash(code.toUpperCase().replace(/[^A-Z0-9]/g, "")))) as Mac | null | false;
  if (!row) throw new No(403, "This code is not valid. Make a new one in Studio OS, Edit Suite.");
  const token = crypto.randomBytes(32).toString("base64url");
  await set(tx, M, row, { token_hash: hash(token), pair_hash: null, pair_until: null, name: name.replace(/[-_]+/g, " ").trim().slice(0, 80) || "Mac", helper_version: version.slice(0, 20), last_seen: tx.now } as any);
  return { token, macId: row.id };
}
export const macOf = async (tx: Tx, token: string) => (/^[A-Za-z0-9_-]{43}$/.test(token) ? ((await tx.row(M, "WHERE t.token_hash=? AND t.revoked_at IS NULL", hash(token))) as Mac | null) : null);
const aisOf = (x: any) => Object.fromEntries(AIS.filter((k) => /^[a-z_]{1,30}$/.test(String(x?.[k]))).map((k) => [k, String(x[k])]));

export interface Window { usedPercent: number; resetsAt: string | null }
export interface Usage { fiveHour?: Window; week?: Window; at: string }
/** How much of its limits Claude has used, as the helper saw it. Anything odd is left out. */
export function readUsage(x: any, now = Date.now()): Usage | null {
  const time = (v: unknown) => { const t = typeof v === "string" && v.length < 40 ? Date.parse(v) : NaN; return Number.isFinite(t) ? t : null; };
  const part = (w: any): Window | undefined => {
    if (typeof w?.usedPercent !== "number" || !Number.isFinite(w.usedPercent)) return undefined;
    const t = time(w.resetsAt); // the longest limit is a week
    return { usedPercent: Math.round(Math.min(100, Math.max(0, w.usedPercent)) * 10) / 10, resetsAt: t && t < now + 8 * 864e5 ? new Date(t).toISOString() : null };
  };
  const at = time(x?.at), fiveHour = part(x?.fiveHour), week = part(x?.week);
  if (!at || (!fiveHour && !week)) return null;
  return { ...(fiveHour ? { fiveHour } : {}), ...(week ? { week } : {}), at: new Date(Math.min(at, now)).toISOString() };
}

export async function heartbeat(tx: Tx, mac: Mac, b: any) {
  const free = Number(b.freeBytes), p = b.power || {};
  await set(tx, M, mac, { last_seen: tx.now, ...(free >= 0 ? { free_bytes: Math.round(free) } : {}), power: p.pluggedIn === true ? "plugged_in" : p.pluggedIn === false ? `battery${Number.isFinite(p.battery) ? ` ${Math.round(p.battery)}` : ""}` : null, ...(b.ais ? { ais: aisOf(b.ais) } : {}), helper_version: String(b.version || "").slice(0, 20) || null });
  const usage = readUsage(b.usage?.claude);
  if (usage) { const old = await tx.row(U, "WHERE t.id=? FOR UPDATE", mac.id); if (!old) await tx.insert(U, { id: mac.id, claude: usage }); else if (!old.claude?.at || old.claude.at < usage.at) await tx.change(U, old, { claude: usage, updated_at: tx.now }); }
  const id = String(b.job?.id || "");
  if (!id) return {};
  const j = (await tx.row(J, "WHERE t.id=? FOR UPDATE", id)) as Job | null;
  if (!j || j.lease !== b.job.lease) return { lost: id };
  if (j.status === "cancelled") return { cancel: id };
  if (live(j)) await set(tx, J, j, { lease_until: later(LEASE_MS) });
  return {};
}
/** Gives the Mac its unfinished job back, or the oldest one waiting that it can do. */
export async function claim(tx: Tx, mac: Mac, b: any): Promise<Job | null> {
  if (b.ais) { mac = { ...mac, ais: aisOf(b.ais) }; await set(tx, M, (await tx.get(M, mac.id)) as Mac, { ais: mac.ais, last_seen: tx.now }); }
  const open = (await tx.rows(J, "WHERE t.editor NOT IN ('nova','gemini') AND t.status NOT IN ('ready','failed','cancelled') ORDER BY t.created_at LIMIT 50 FOR UPDATE")) as Job[];
  let j = open.find((x) => live(x) && x.mac_id === mac.id) || null;
  for (const x of j ? [] : open) {
    if (x.status !== "queued" && Date.parse(x.lease_until || "") > Date.now()) continue; // another Mac is at it
    const why = hindrance(x, mac);
    if (!why) { j = x; break; }
    if (x.waits_for !== why) await set(tx, J, x, { waits_for: why });
  }
  if (!j) return null;
  const first = !j.started_at;
  j = { ...j, status: j.status === "queued" ? "claimed" : j.status, lease: crypto.randomUUID(), lease_until: later(LEASE_MS), mac_id: mac.id, runs: j.runs + 1, waits_for: null, started_at: j.started_at || tx.now };
  await tx.change(J, (await tx.get(J, j.id))!, { status: j.status, lease: j.lease, lease_until: j.lease_until, mac_id: j.mac_id, runs: j.runs, waits_for: null, started_at: j.started_at, updated_at: tx.now });
  await note(tx, j.id, "claimed", first ? "" : "Carried on");
  if (first && j.tell_start) await tell(tx, j, "Your edit has started", `${j.title}, version ${j.number}, on ${mac.name || "the Mac"}`);
  return j;
}
/** The job, if this run still holds it. */
export async function held(tx: Tx, mac: Mac, id: string, lease: unknown, over: Status[] = []): Promise<Job> {
  const j = (await tx.row(J, "WHERE t.id=? FOR UPDATE", id)) as Job | null;
  if (!j || j.mac_id !== mac.id || !j.lease || j.lease !== lease || (!live(j) && !over.includes(j.status))) throw new No(409, "This job is not yours any more.");
  return j;
}
const count = (v: any) => (Number.isFinite(v) && v >= 0 && v < 1e9 ? Math.round(v) : null);
export async function event(tx: Tx, mac: Mac, id: string, b: any) {
  const j = await held(tx, mac, id, b.lease, ["cancelled"]);
  if (j.status === "cancelled") return { cancel: true };
  if (!Object.hasOwn(STAGES, b.stage)) throw new No(400, "Unknown step.");
  const total = count(b.total), done = total ? Math.min(count(b.done) ?? 0, total) : null, message = String(b.message || "").replace(/\s+/g, " ").slice(0, 200) || null;
  if (b.stage !== j.stage) await note(tx, j.id, b.stage, message || "");
  await set(tx, J, j, { status: STAGES[b.stage], stage: b.stage, done, total, message, steps: stepsAfter(j.steps, j.stage, b.stage, tx.now), lease_until: leaseEnd(mac), waits_for: null });
  return { cancel: false };
}
export async function plan(tx: Tx, mac: Mac, id: string, b: any) {
  const j = await held(tx, mac, id, b.lease), p = readPlan(b.plan), round = Number(b.round);
  if (!p || !Number.isInteger(round) || round < 1 || round > 1000) throw new No(400, "The plan is not in the right form.");
  // The same plan sent twice changes nothing. Any other plan needs a new answer, whatever its number says.
  if (round === j.plan_round && JSON.stringify(p) === JSON.stringify(readPlan(j.plan))) return;
  await set(tx, J, j, { plan: p, plan_round: round, plan_answer: null, plan_note: null, status: "waiting_for_approval", stage: "approve", done: null, total: null, message: null, steps: stepsAfter(j.steps, j.stage, "approve", tx.now), lease_until: leaseEnd(mac) });
  await note(tx, j.id, "approve", `Plan ${round}`);
  await tell(tx, j, "An edit plan is ready to approve", `${j.title}, version ${j.number}, ${p.scenes.length} scenes`);
}
export async function decision(tx: Tx, mac: Mac, id: string, b: any) {
  const j = await held(tx, mac, id, b.lease, ["cancelled"]);
  if (j.status === "cancelled") return { decision: "cancel" };
  await set(tx, J, j, { lease_until: leaseEnd(mac) });
  if (Number(b.round) !== j.plan_round || !j.plan_answer) return { decision: "waiting" };
  return j.plan_answer === "approve" ? { decision: "approve" } : { decision: "changes", note: j.plan_note || "" };
}
export async function fail(tx: Tx, mac: Mac, id: string, b: any) {
  const j = await held(tx, mac, id, b.lease, ["failed", "cancelled"]);
  if (!live(j)) return;
  const error = String(b.message || "The helper hit a problem.").replace(/\s+/g, " ").slice(0, 500);
  await set(tx, J, j, { status: "failed", error, finished_at: tx.now, steps: stepsAfter(j.steps, j.stage, null, tx.now) });
  await note(tx, j.id, "failed", error);
  await tell(tx, j, "An edit stopped with a problem", `${j.title}. ${error}`);
}
/** The helper has stopped after a "stop" from Studio OS. */
export async function stopped(tx: Tx, mac: Mac, id: string, b: any) {
  const j = await held(tx, mac, id, b.lease, ["cancelled", "failed"]);
  if (live(j)) await stop(tx, id);
}
/** The files are in Drive and were checked there. */
export async function finish(tx: Tx, mac: Mac, id: string, b: any, files: Sent[]) {
  const j = await held(tx, mac, id, b.lease, ["ready"]);
  if (j.status === "ready") return;
  const p = readPlan(b.plan) || j.plan, checks: any[] = Array.isArray(b.checks) ? b.checks : [];
  for (const f of files.filter((x) => x.kind !== "preview")) {
    const c = checks.find((x) => x?.file === f.name), small = files.find((x) => x.kind === "preview" && x.name === f.name.replace(/\.mp4$/, "_preview.mp4"));
    const words = (x: any) => (Array.isArray(x) ? x.slice(0, 20).map((s) => String(s).replace(/\s+/g, " ").slice(0, 300)) : []), number = (x: any) => (Number.isFinite(Number(x)) && x != null ? Number(x) : null);
    await tx.insert(V, { id: crypto.randomUUID(), job_id: j.id, project_id: j.project_id, episode: j.episode, number: j.number, kind: f.kind, name: f.name, language: f.lang && CAPTIONS.includes(f.lang) ? f.lang : null, shape: f.shape && SHAPES.includes(f.shape) ? f.shape : null,
      drive_file_id: f.fileId, preview_file_id: small?.fileId || (comes(mac) && f.kind === "video" ? f.fileId : null), size: f.size, seconds: Number(c?.seconds) > 0 ? Number(c.seconds) : f.kind === "video" ? p?.durationSeconds ?? null : null, checks: c ? { warnings: words(c.warnings), ask: words(c.ask), notChecked: words(c.notChecked), fps: number(c.fps), loudness: number(c.loudness), ...(isCalled(c.by) ? { by: c.by, said: words(c.said), seen: String(c.seen || "").slice(0, 200) } : {}) } : {} });
  }
  await set(tx, J, j, { status: "ready", plan: p, error: null, finished_at: tx.now, done: null, total: null, message: null, steps: stepsAfter(j.steps, j.stage, null, tx.now), uploads: {} });
  await note(tx, j.id, "ready");
  await tell(tx, j, `Version ${j.number} is ready`, j.title);
}
