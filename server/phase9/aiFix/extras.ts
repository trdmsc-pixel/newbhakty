/** Model, run settings and references inside a prompt fix: what the AI may choose from, and a check of what it chose. */
import type { SupabaseClient } from "@supabase/supabase-js";
import { MODELS, modelById, nextKey, refUsage, specFromRow, type PromptRef } from "../../../src/studio-os/prompts/models.js";
import { aspectsOf, fitRun, movedNote, resolutionsOf, secondsOf, type RunSpec } from "../../../src/studio-os/prompts/runSettings.js";
import type { FixExtras, FixSettings, RefChange } from "../../../src/studio-os/prompts/fixExtras.js";

const flat = (v: unknown) => String(v ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "");
const clip = (v: unknown, n: number) => (typeof v === "string" || typeof v === "number" ? String(v).trim().slice(0, n) : "");
const kindOf = (url: string, kind?: string): PromptRef["type"] => (kind === "video" || kind === "audio" ? kind : /\.(mp4|mov|webm|m4v)(\?|$)/i.test(url) ? "video" : /\.(mp3|wav|m4a|aac|ogg)(\?|$)/i.test(url) ? "audio" : "image");
interface Model { spec: RunSpec; engine: string; server: string; tool: string }
interface File { file: string; url: string; kind: PromptRef["type"]; name: string; from: string; episode: number | null; marked: boolean }

async function modelsOf(sb: SupabaseClient, kind: string): Promise<Model[]> {
  const [{ data: servers }, { data: rows }] = await Promise.all([sb.from("studio_mcp_servers").select("id,name,enabled"), sb.from("studio_mcp_models").select("*").eq("kind", kind).order("position")]);
  const by = new Map(((servers || []) as any[]).filter((x) => x.enabled !== false).map((x) => [x.id, x]));
  return ((rows || []) as any[]).flatMap((r) => { const s = by.get(r.server_id); return s && r.enabled !== false ? [{ spec: specFromRow(r, s.name) as RunSpec, engine: s.name, server: s.id, tool: /higgsfield/i.test(s.name) ? "higgsfield" : /pixverse/i.test(s.name) ? "pixverse" : "any" }] : []; });
}
/** Every picture, clip and sound of the whole project, from every episode. */
export async function projectFiles(sb: SupabaseClient, project: string): Promise<File[]> {
  const { data, error } = await sb.from("studio_prompts").select("code,title,episode,results,references").eq("project_id", project).is("archived_at", null).order("position").limit(1000);
  if (error) throw new Error("Studio OS could not read the project's files. Try again.");
  const seen = new Set<string>(), out: File[] = [];
  const add = (f: File) => { if (/^https?:\/\//.test(f.url) && !seen.has(f.url)) { seen.add(f.url); out.push(f); } };
  for (const p of (data || []) as any[]) (p.results || []).forEach((r: any, i: number) => r?.url && add({ file: `${p.code}#${i + 1}`, url: r.url, kind: kindOf(r.url, r.kind), name: clip(r.label, 80) || p.title, from: p.title, episode: p.episode ?? null, marked: !!r.ref }));
  for (const p of (data || []) as any[]) for (const r of p.references || []) if (r?.url) add({ file: `${p.code}@${r.key}`, url: r.url, kind: r.type || kindOf(r.url), name: clip(r.label, 80) || `@${r.key} of ${p.code}`, from: p.title, episode: p.episode ?? null, marked: true });
  return out.sort((a, b) => Number(b.marked) - Number(a.marked));
}

/** For get_fix_request: what this prompt runs with now and what it could run with. */
export async function canChange(sb: SupabaseClient, p: any) {
  const [models, files] = await Promise.all([modelsOf(sb, p.kind), projectFiles(sb, p.project_id)]);
  const refs = (p.references || []) as PromptRef[], next = { image: nextKey(refs, "image"), video: nextKey(refs, "video") };
  return {
    how: "When the owner asks for another model, shape, length, quality or reference, send it in propose_prompt_fix as settings and reference_changes, in the same suggestion as the text. The owner's Accept applies all of it. Never answer such a wish only with a sentence.",
    now: { settings: p.settings || {}, references: refs.map((r) => ({ key: r.key, type: r.type, label: r.label || null, url: r.url || null })) },
    next_free_reference: next,
    models: models.slice(0, 80).map(({ spec: m, engine }) => ({ model: m.label, engine, shapes: m.aspects, seconds: m.options?.length ? m.options : m.duration ? `${m.duration.min}-${m.duration.max}` : undefined, qualities: m.resolutions, ...(m.verified ? { most_references: m.limits } : {}) })),
    project_files: files.slice(0, 200), ...(files.length > 200 ? { more_files: `${files.length - 200} more: use list_workspace_files, and pass the url as file.` } : {}),
  };
}

const pick = (list: Model[], want: string, engine: string, server?: string) => {
  const hits = list.filter((m) => [m.spec.id, m.spec.label, m.spec.hf].some((x) => x && flat(x) === flat(want)));
  const near = hits.length ? hits : list.filter((m) => flat(m.spec.label).includes(flat(want)));
  const labels = new Set(near.map((m) => flat(m.spec.label)));
  if (!hits.length && labels.size > 1) throw new Error(`"${want}" could be ${near.slice(0, 8).map((m) => m.spec.label).join(", ")}. Send the exact name.`);
  return near.find((m) => engine && flat(m.engine).includes(flat(engine))) || (engine ? undefined : near.find((m) => m.server === server) || near[0]);
};

/** Checks what the AI sent and returns what Accept will apply. Throws one plain sentence when something does not fit. */
export async function readExtras(sb: SupabaseClient, p: any, a: any, text: string): Promise<{ extras: FixExtras; notes: string[] }> {
  const extras: FixExtras = {}, notes: string[] = [], s = p.settings || {}, w = a?.settings && typeof a.settings === "object" ? a.settings : {};
  const want = { model: clip(w.model, 80), engine: clip(w.engine, 60), aspect: clip(w.aspect, 12), duration: clip(w.duration, 8), resolution: clip(w.resolution, 12) };
  const asked = Object.values(want).some(Boolean), list = asked || a?.reference_changes?.length ? await modelsOf(sb, p.kind) : [];
  const current = list.find((m) => m.server === s.mcp && m.spec.id === s.model) || list.find((m) => m.spec.id === s.model || (s.model && m.spec.id === modelById(s.model).hf)) || list.find((m) => s.model && flat(m.spec.label) === flat(s.model));
  let m = current;
  if (want.model || want.engine) {
    m = pick(list, want.model || current?.spec.label || String(s.model || ""), want.engine, s.mcp);
    if (!m) throw new Error(`There is no ${p.kind} model "${want.model || s.model}"${want.engine ? ` on ${want.engine}` : ""} in Studio OS. Choose one of: ${[...new Set(list.map((x) => `${x.spec.label} (${x.engine})`))].slice(0, 60).join(", ") || "none are connected"}.`);
  }
  const spec: RunSpec = m?.spec || (MODELS.find((x) => x.id === s.model) as RunSpec) || modelById(s.model);
  if (asked) {
    const now = { model: s.model || "", aspect: s.aspect || "", duration: s.duration || "", resolution: s.resolution || "" };
    const fits = (what: string, v: string, ok: string[]) => { if (v && ok.length && !ok.includes(v)) throw new Error(`${spec.label} has no ${what} ${v}. It has ${ok.join(", ")}.`); };
    fits("shape", want.aspect, aspectsOf(spec)); fits("quality", want.resolution, resolutionsOf(spec, p.kind));
    if (want.duration) {
      const n = secondsOf(want.duration);
      if (p.kind !== "video") want.duration = "";
      else if (spec.options?.length ? !spec.options.includes(n) : spec.duration && (n < spec.duration.min || n > spec.duration.max)) throw new Error(`${spec.label} cannot make ${n} seconds. It makes ${spec.options?.join(", ") || `${spec.duration!.min} to ${spec.duration!.max}`} seconds.`);
      else want.duration = `${n}s`;
    }
    const goal = { ...now, ...(want.aspect && { aspect: want.aspect }), ...(want.duration && { duration: want.duration }), ...(want.resolution && { resolution: want.resolution }) };
    const fit = m && m !== current ? fitRun(spec, goal, p.kind) : goal;
    const moved = m && m !== current ? movedNote(spec.label, goal, fit, p.kind) : null; if (moved) notes.push(moved);
    const to: FixSettings = {}, from: FixSettings = {}, put = (k: keyof FixSettings, v: any) => { if (String(v ?? "") !== String(s[k] ?? "")) { (to as any)[k] = v; (from as any)[k] = s[k] ?? null; } };
    if (m && m !== current) { put("model", m.spec.id); put("mcp", m.server); if (s.free && !spec.freeMode) put("free", false); }
    put("aspect", fit.aspect); if (p.kind === "video") put("duration", fit.duration); put("resolution", fit.resolution);
    if (Object.keys(to).length) extras.settings = { to, from, ...(to.mcp ? { tool: m!.tool } : {}), names: { ...(to.model || to.mcp ? { model: spec.label, engine: m!.engine, from_model: current?.spec.label || (s.model ? modelById(s.model).label : "No model") } : {}) } };
  }
  const wish = Array.isArray(a?.reference_changes) ? a.reference_changes.slice(0, 30) : [];
  if (wish.length) {
    const refs = (p.references || []) as PromptRef[], files = await projectFiles(sb, p.project_id), out: RefChange[] = [], all = [...refs];
    for (const c of wish) {
      const action = c?.action, key = clip(c?.key, 20).toLowerCase().replace(/^@|\s/g, ""), why = clip(c?.why, 300) || undefined, old = refs.find((r) => r.key === key);
      if (!["remove", "swap", "add"].includes(action)) throw new Error("Each reference change needs an action: remove, swap or add.");
      if (action !== "add" && !old) throw new Error(`This prompt has no reference @${key}. It has ${refs.map((r) => "@" + r.key).join(", ") || "none"}.`);
      if (old && out.some((x) => x.key === key)) throw new Error(`@${key} is changed twice. Send one change for it.`);
      const from = old ? { url: old.url || null, label: old.label || null } : undefined;
      if (action === "remove") { out.push({ action, key, type: old!.type, from, why }); continue; }
      const id = clip(c?.file, 2000), f = files.find((x) => x.file.toLowerCase() === id.toLowerCase() || x.url === id);
      if (!f) throw new Error(`There is no file "${id.slice(0, 120)}" in this project. Take the file from can_change.project_files.`);
      if (action === "swap" && f.kind !== old!.type) throw new Error(`@${key} is ${old!.type === "image" ? "an image" : `a ${old!.type}`}, and that file is ${f.kind === "image" ? "an image" : `a ${f.kind}`}. Remove it and add the new one instead.`);
      if (action === "swap" && f.url === old!.url) throw new Error(`@${key} already is that file.`);
      const k = action === "swap" ? key : nextKey(all, f.kind);
      if (action === "add") all.push({ key: k, type: f.kind });
      out.push({ action, key: k, type: f.kind, from, to: { url: f.url, label: f.name, file: f.file }, why });
      if (action === "add") notes.push(`The new reference is @${k}.`);
    }
    const gone = out.filter((c) => c.action === "remove" && new RegExp(`@${c.key}\\b`, "i").test(text)).map((c) => "@" + c.key);
    if (gone.length) throw new Error(`The new prompt still mentions ${gone.join(", ")}, which you remove. Take the mention out of the text.`);
    extras.references = out;
  }
  if ((extras.references || extras.settings?.to.model) && spec.verified && spec.id !== "any") {
    const left = [...((p.references || []) as PromptRef[]).filter((r) => !extras.references?.some((c) => c.action === "remove" && c.key === r.key)), ...(extras.references || []).filter((c) => c.action === "add").map((c) => ({ key: c.key, type: c.type }))];
    const u = refUsage(left, spec);
    if (u.over.length && (extras.settings?.to.model || extras.references?.some((c) => c.action === "add"))) throw new Error(`${spec.label} takes at most ${u.over.map((t) => `${spec.limits[t]} ${t} references, and there would be ${u.count[t]}`).join("; ")}. Remove some with reference_changes, or choose another model.`);
  }
  return { extras, notes };
}
