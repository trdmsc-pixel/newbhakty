// Workspace deck over MCP: the Settings, Files and Analytics tabs of the Studio OS workspace,
// readable and editable from ChatGPT, Claude and the Studio OS connector.
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { applyDefaultsToPending, changedKinds } from '../../src/studio-os/applyDefaults.js';
import { normalizeDeckPrefs, DECK_ASPECTS, DECK_RESOLUTIONS, type DeckPrefs } from '../../src/studio-os/workspacePrefs.js';
import { nextKey, type PromptRef } from '../../src/studio-os/prompts/models.js';
import { logActivity } from '../phase3/studioData.js';

const tool = <T extends z.ZodType>(name: string, description: string, schema: T, read: boolean) => ({
  name, description, inputSchema: z.toJSONSchema(schema, { io: 'input', target: 'draft-07', unrepresentable: 'any' }),
  annotations: { readOnlyHint: read, destructiveHint: !read, openWorldHint: false },
});

const empty = z.object({}).strict();
const update = z.object({
  auto_sync: z.boolean().optional().describe('Live-refresh the workspace when prompts change.'),
  auto_lock: z.boolean().optional().describe('Lock new results as @references automatically.'),
  halos: z.boolean().optional().describe('Glow on buttons and panels.'),
  ai_cursor: z.boolean().optional().describe('Show a labelled AI cursor on whatever ChatGPT / Claude / Gemini is touching.'),
  ai_glow: z.boolean().optional().describe('Shimmer the item an AI is changing, flash when done, shake on failure.'),
  ai_follow: z.boolean().optional().describe('Auto-scroll the workspace to what an AI is working on.'),
  motion: z.boolean().optional().describe('Animated tab switching.'),
  kind: z.enum(['image', 'video']).optional().describe('The kind new prompts start as.'),
  defaults_for: z.enum(['image', 'video']).optional().describe('Which kind the engine/model/aspect/resolution below apply to. Image and video keep separate defaults. Defaults to kind if given, else the current kind.'),
  engine: z.string().max(120).optional().describe('Default generation MCP server for that kind: its name or id. Empty string clears it.'),
  model: z.string().max(80).optional().describe('Default model id for new prompts. Empty string clears it.'),
  aspect: z.enum(DECK_ASPECTS as [string, ...string[]]).optional(),
  resolution: z.enum(DECK_RESOLUTIONS as [string, ...string[]]).optional(),
}).strict();
const presets = z.object({
  action: z.enum(['save', 'apply', 'delete']).describe('save: store the current generation defaults under name. apply: make a preset the defaults. delete: remove a saved preset (it is only a shortcut; no work is lost).'),
  name: z.string().trim().min(1).max(60).describe('Preset name (case-insensitive match for apply/delete).'),
  kind: z.enum(['image', 'video']).optional().describe('save: which kind\'s defaults to store (default: the current kind).'),
}).strict();
const files = z.object({
  project: z.string().trim().min(1).max(80).describe('Project code or id.'),
  episode: z.number().int().min(1).max(500).optional(),
  collection: z.enum(['all', 'refs', 'images', 'videos']).default('all'),
  query: z.string().max(120).optional().describe('Text in the prompt code, title or file label.'),
  limit: z.number().int().min(1).max(100).default(40),
}).strict();
const patchRef = z.object({
  prompt_code: z.string().trim().min(1).max(40),
  url: z.url().refine((u) => u.startsWith('https://'), 'https only').describe('File link, e.g. a result url from list_workspace_files.'),
  type: z.enum(['image', 'video', 'audio']).optional().describe('Defaults from the link (video for mp4/mov/webm).'),
  replace_key: z.string().max(20).optional().describe('Existing slot to replace, e.g. image2. Omit to add a new slot.'),
  label: z.string().max(80).optional(),
}).strict();
const unpatch = z.object({ prompt_code: z.string().trim().min(1).max(40), key: z.string().min(1).max(20) }).strict();
const markRef = z.object({ prompt_code: z.string().trim().min(1).max(40), url: z.url(), ref: z.boolean() }).strict();
const sample = z.object({
  prompt_code: z.string().trim().min(1).max(40),
  url: z.url().refine((u) => u.startsWith('https://'), 'https only'),
  label: z.string().max(80).optional(),
}).strict();
const analytics = z.object({ project: z.string().trim().min(1).max(80), episode: z.number().int().min(1).max(500).optional() }).strict();
const server = z.object({
  id: z.uuid().optional().describe('Existing server to change. Omit to add a new one (name and url needed).'),
  name: z.string().trim().min(1).max(60).optional(),
  url: z.url().refine((u) => u.startsWith('https://'), 'https only').optional(),
  enabled: z.boolean().optional().describe('false pauses the server; nothing is deleted.'),
  position: z.number().int().min(0).max(999).optional(),
}).strict();

export const MCP_DECK_TOOLS = [
  tool('get_workspace_settings', 'Read the Studio OS workspace Settings tab: toggles (auto sync, auto lock, halos, motion), the kind new prompts start as, separate generation defaults for image and for video (engine, model, aspect, resolution), saved quick presets, and the connected generation MCP servers.', empty, true),
  tool('update_workspace_settings', 'Change workspace settings for the whole studio. Only the fields you pass change. The Studio OS app picks the change up live.', update, false),
  tool('manage_workspace_presets', 'Save, apply or delete a quick preset of generation defaults in the workspace Settings tab.', presets, false),
  tool('list_workspace_files', 'List the files of a project as the workspace Files tab shows them: generated results and patched references per prompt, with whether each is a locked @reference.', files, true),
  tool('patch_file_into_prompt', 'Patch a file (https link) into a prompt as a reference slot (@image1, @video1…), or replace an existing slot. Returns the slot key to mention in the prompt text.', patchRef, false),
  tool('remove_prompt_reference', 'Remove one reference slot from a prompt. The file itself stays in Files.', unpatch, false),
  tool('set_file_reference', 'Lock or unlock a prompt result as a reusable @reference in Files.', markRef, false),
  tool('add_sample_file', 'Add a sample file to a prompt by https link (shows in Files as a locked reference). Studio OS stores only the link.', sample, false),
  tool('get_workspace_analytics', 'Workspace Analytics tab: prompt counts by status, completion, approval rate, average render time, renders by server and model, the live render queue, and deadline.', analytics, true),
  tool('manage_mcp_server', 'Add a generation MCP server, or rename, re-link, reorder, enable or pause one (the list in workspace Settings). Nothing is deleted. Ask the user to sign in to a new server from Studio OS.', server, false),
  tool('ping_mcp_servers', 'Check whether each enabled generation MCP server answers, with response time.', empty, true),
];

/* ---------- helpers ---------- */
async function settingsRow(sb: SupabaseClient) {
  const r = await sb.from('studio_settings').select('id,workspace_prefs').is('archived_at', null).limit(1).maybeSingle();
  if (r.error) {
    if (/workspace_prefs/.test(r.error.message)) throw new Error('Workspace settings are not set up in the database yet. Ask the owner to apply migration 20261263_studio_workspace_prefs.sql.');
    throw new Error('Studio OS could not read settings.');
  }
  if (!r.data) throw new Error('Studio OS has no settings row yet.');
  return { id: r.data.id as string, prefs: normalizeDeckPrefs(r.data.workspace_prefs) };
}
async function savePrefs(sb: SupabaseClient, id: string, prefs: DeckPrefs) {
  const r = await sb.from('studio_settings').update({ workspace_prefs: prefs }).eq('id', id);
  if (r.error) throw new Error('Studio OS could not save workspace settings.');
  return prefs;
}
async function servers(sb: SupabaseClient) {
  const r = await sb.from('studio_mcp_servers').select('id,name,url,enabled,position').eq('purpose', 'generate').order('position');
  if (r.error) throw new Error('Studio OS could not read MCP servers.');
  return (r.data || []) as { id: string; name: string; url: string; enabled: boolean; position: number }[];
}
async function project(sb: SupabaseClient, key: string) {
  const isId = /^[0-9a-f-]{36}$/i.test(key);
  const r = await sb.from('studio_projects').select('id,code,title,episode_count,hard_deadline,promised_date').is('archived_at', null).eq(isId ? 'id' : 'code', key).maybeSingle();
  if (r.error || !r.data) throw new Error(`No project ${key}`);
  return r.data as any;
}
async function promptByCode(sb: SupabaseClient, code: string, cols: string) {
  const r = await sb.from('studio_prompts').select(`id,project_id,${cols}`).eq('code', code).is('archived_at', null).maybeSingle();
  if (r.error || !r.data) throw new Error(`No prompt ${code}`);
  return r.data as any;
}
const isVideo = (u: string) => /\.(mp4|mov|webm|m4v)(\?|#|$)/i.test(u);
const isAudio = (u: string) => /\.(mp3|wav|m4a|aac|ogg)(\?|#|$)/i.test(u);
async function log(sb: SupabaseClient, projectId: string, text: string) {
  await logActivity(sb, { actor: 'ai', actorName: 'MCP', entityType: 'project', entityId: projectId, action: text }).catch(() => {});
}

async function ping(url: string) {
  const started = Date.now();
  try {
    const r = await fetch(url, {
      method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(6000),
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'studio-os-ping', version: '1.0.0' } } }),
    });
    r.body?.cancel().catch(() => {});
    const state = r.ok ? 'online' : r.status === 401 || r.status === 403 ? 'needs sign-in' : r.status >= 500 ? 'down' : 'degraded';
    return { state, http: r.status, ms: Date.now() - started };
  } catch (e: any) {
    return { state: 'down', http: 0, ms: Date.now() - started, error: String(e?.name === 'TimeoutError' ? 'timeout' : e?.message || e).slice(0, 80) };
  }
}

/* ---------- dispatch ---------- */
export async function callMcpDeck(sb: SupabaseClient, name: string, input: unknown) {
  const bad = (msg: string) => { throw new Error(msg); };
  switch (name) {
    case 'get_workspace_settings': {
      const [{ prefs }, list] = await Promise.all([settingsRow(sb), servers(sb)]);
      const nameOf = (id: string) => list.find((s) => s.id === id)?.name || null;
      return { settings: { ...prefs, image: { ...prefs.image, engine_name: nameOf(prefs.image.engine) }, video: { ...prefs.video, engine_name: nameOf(prefs.video.engine) } }, mcp_servers: list, aspects: DECK_ASPECTS, resolutions: DECK_RESOLUTIONS };
    }
    case 'update_workspace_settings': {
      const p = update.safeParse(input); if (!p.success) bad('Invalid settings: ' + p.error.issues.map((i) => i.path.join('.') + ' ' + i.message).join('; '));
      const a = p.data!;
      if (!Object.keys(a).length) bad('Pass at least one setting to change.');
      const row = await settingsRow(sb);
      const next: DeckPrefs = { ...row.prefs };
      if (a.auto_sync !== undefined) next.autoSync = a.auto_sync;
      if (a.auto_lock !== undefined) next.autoLock = a.auto_lock;
      if (a.halos !== undefined) next.halos = a.halos;
      if (a.ai_cursor !== undefined) next.aiCursor = a.ai_cursor;
      if (a.ai_glow !== undefined) next.aiGlow = a.ai_glow;
      if (a.ai_follow !== undefined) next.aiFollow = a.ai_follow;
      if (a.motion !== undefined) next.motion = a.motion;
      if (a.kind) next.kind = a.kind;
      const k = a.defaults_for || a.kind || next.kind;
      const g = { ...next[k] };
      if (a.engine !== undefined) {
        if (!a.engine.trim()) g.engine = '';
        else {
          const q = a.engine.trim().toLowerCase();
          const list = await servers(sb);
          const s = list.find((x) => x.id === a.engine || x.name.toLowerCase() === q) || list.find((x) => x.name.toLowerCase().includes(q));
          if (!s) bad(`No MCP server "${a.engine}". Call get_workspace_settings for the list.`);
          g.engine = s!.id;
        }
      }
      if (a.model !== undefined) g.model = a.model.trim();
      if (a.aspect) g.aspect = a.aspect;
      if (a.resolution) g.resolution = a.resolution;
      next[k] = g;
      next.preset = '';
      const clean = normalizeDeckPrefs(next);
      const saved = await savePrefs(sb, row.id, clean);
      // New defaults also apply to every prompt not generated yet (all projects and episodes).
      const kinds = changedKinds(normalizeDeckPrefs(row.prefs), clean);
      const pending_prompts_updated = kinds.length ? await applyDefaultsToPending(sb, clean, kinds).catch(() => 0) : 0;
      return { updated: true, settings: saved, pending_prompts_updated, note: 'Prompts already generated keep the settings they were made with.' };
    }
    case 'manage_workspace_presets': {
      const p = presets.safeParse(input); if (!p.success) bad('Pass action (save/apply/delete) and name.');
      const { action, name: pname, kind: pkind } = p.data!;
      const row = await settingsRow(sb);
      const prefs = row.prefs;
      const hit = prefs.presets.find((x) => x.name.toLowerCase() === pname.toLowerCase());
      if (action === 'save') {
        const k = pkind || prefs.kind;
        const entry = { id: hit?.id || Math.random().toString(36).slice(2, 9), name: pname, kind: k, ...prefs[k] };
        const list = hit ? prefs.presets.map((x) => (x.id === hit.id ? entry : x)) : [...prefs.presets, entry];
        return { saved: entry, settings: await savePrefs(sb, row.id, normalizeDeckPrefs({ ...prefs, presets: list, preset: entry.id })) };
      }
      if (!hit) bad(`No preset "${pname}". Saved: ${prefs.presets.map((x) => x.name).join(', ') || 'none'}.`);
      if (action === 'apply') {
        const { engine, kind, model, aspect, resolution } = hit!;
        const clean = normalizeDeckPrefs({ ...prefs, kind, [kind]: { engine, model, aspect, resolution }, preset: hit!.id });
        const saved = await savePrefs(sb, row.id, clean);
        const kinds = changedKinds(normalizeDeckPrefs(prefs), clean);
        return { applied: hit!.name, settings: saved, pending_prompts_updated: kinds.length ? await applyDefaultsToPending(sb, clean, kinds).catch(() => 0) : 0 };
      }
      return { deleted: hit!.name, settings: await savePrefs(sb, row.id, normalizeDeckPrefs({ ...prefs, presets: prefs.presets.filter((x) => x.id !== hit!.id) })) };
    }
    case 'list_workspace_files': {
      const p = files.safeParse(input); if (!p.success) bad('Pass a project code or id.');
      const a = p.data!;
      const pr = await project(sb, a.project);
      let q = sb.from('studio_prompts').select('code,title,episode,status,results,references').eq('project_id', pr.id).is('archived_at', null).order('position');
      if (a.episode) q = q.eq('episode', a.episode);
      const r = await q;
      if (r.error) bad('Studio OS could not read prompts.');
      const needle = (a.query || '').toLowerCase();
      const out: any[] = [];
      for (const row of (r.data || []) as any[]) {
        for (const res of (row.results || []) as any[]) {
          if (!res?.url) continue;
          out.push({ prompt_code: row.code, prompt_title: row.title, episode: row.episode, source: 'result', url: res.url, kind: res.kind || (isVideo(res.url) ? 'video' : 'image'), label: res.label || null, ref: Boolean(res.ref), tool: res.tool || null, model: res.model || null, at: res.at || null });
        }
        for (const ref of (row.references || []) as PromptRef[]) {
          const u = ref.url || ref.mirror_url; if (!u) continue;
          out.push({ prompt_code: row.code, prompt_title: row.title, episode: row.episode, source: 'patched', key: ref.key, url: u, kind: ref.type, label: ref.label || null, ref: true });
        }
      }
      const filtered = out.filter((f) => (a.collection === 'all' || (a.collection === 'refs' ? f.ref : a.collection === 'videos' ? f.kind === 'video' : f.kind === 'image'))
        && (!needle || `${f.prompt_code} ${f.prompt_title} ${f.label || ''} ${f.key || ''}`.toLowerCase().includes(needle)));
      return { project: pr.code, total: filtered.length, files: filtered.slice(0, a.limit) };
    }
    case 'patch_file_into_prompt': {
      const p = patchRef.safeParse(input); if (!p.success) bad('Pass prompt_code and an https url.');
      const a = p.data!;
      const row = await promptByCode(sb, a.prompt_code, 'code,references');
      const refs: PromptRef[] = Array.isArray(row.references) ? row.references : [];
      const type = a.type || (isVideo(a.url) ? 'video' : isAudio(a.url) ? 'audio' : 'image');
      let key: string;
      let next: PromptRef[];
      if (a.replace_key) {
        const old = refs.find((r) => r.key === a.replace_key);
        if (!old) bad(`${a.prompt_code} has no slot ${a.replace_key}. Slots: ${refs.map((r) => r.key).join(', ') || 'none'}.`);
        key = old!.key;
        next = refs.map((r) => (r.key === key ? { key, type: old!.type, ...(old!.role ? { role: old!.role } : {}), url: a.url, source: 'files', ...(a.label ? { label: a.label } : {}) } : r));
      } else {
        if (refs.some((r) => r.url === a.url)) bad('That file is already patched into this prompt.');
        key = nextKey(refs, type);
        next = [...refs, { key, type, url: a.url, source: 'files', ...(a.label ? { label: a.label } : {}) }];
      }
      const u = await sb.from('studio_prompts').update({ references: next }).eq('id', row.id);
      if (u.error) bad('Studio OS could not update the prompt.');
      await log(sb, row.project_id, `Patched @${key} into ${a.prompt_code}`);
      return { patched: true, prompt_code: a.prompt_code, key, mention: `@${key}`, references: next.map((r) => ({ key: r.key, type: r.type, url: r.url })) };
    }
    case 'remove_prompt_reference': {
      const p = unpatch.safeParse(input); if (!p.success) bad('Pass prompt_code and key.');
      const row = await promptByCode(sb, p.data!.prompt_code, 'references');
      const refs: PromptRef[] = Array.isArray(row.references) ? row.references : [];
      if (!refs.some((r) => r.key === p.data!.key)) bad(`No slot ${p.data!.key}.`);
      const next = refs.filter((r) => r.key !== p.data!.key);
      const u = await sb.from('studio_prompts').update({ references: next }).eq('id', row.id);
      if (u.error) bad('Studio OS could not update the prompt.');
      return { removed: p.data!.key, remaining: next.map((r) => r.key) };
    }
    case 'set_file_reference': {
      const p = markRef.safeParse(input); if (!p.success) bad('Pass prompt_code, url and ref.');
      const row = await promptByCode(sb, p.data!.prompt_code, 'results');
      const results: any[] = Array.isArray(row.results) ? row.results : [];
      if (!results.some((r) => r?.url === p.data!.url)) bad('That url is not a result of this prompt. Use list_workspace_files.');
      const next = results.map((r) => (r?.url === p.data!.url ? { ...r, ref: p.data!.ref } : r));
      const u = await sb.from('studio_prompts').update({ results: next }).eq('id', row.id);
      if (u.error) bad('Studio OS could not update the prompt.');
      return { updated: true, ref: p.data!.ref };
    }
    case 'add_sample_file': {
      const p = sample.safeParse(input); if (!p.success) bad('Pass prompt_code and an https url.');
      const a = p.data!;
      const row = await promptByCode(sb, a.prompt_code, 'results');
      const results: any[] = Array.isArray(row.results) ? row.results : [];
      if (results.some((r) => r?.url === a.url)) bad('That file is already on this prompt.');
      const entry = { url: a.url, at: new Date().toISOString(), label: a.label || undefined, ref: true, kind: isVideo(a.url) ? 'video' : 'image', tool: 'library' };
      const u = await sb.from('studio_prompts').update({ results: [...results, entry] }).eq('id', row.id);
      if (u.error) bad('Studio OS could not update the prompt.');
      await log(sb, row.project_id, `Added a sample file to ${a.prompt_code}`);
      return { added: true, file: entry };
    }
    case 'get_workspace_analytics': {
      const p = analytics.safeParse(input); if (!p.success) bad('Pass a project code or id.');
      const pr = await project(sb, p.data!.project);
      let q = sb.from('studio_prompts').select('code,episode,status,results,generation,created_at,updated_at').eq('project_id', pr.id).is('archived_at', null);
      if (p.data!.episode) q = q.eq('episode', p.data!.episode);
      const r = await q;
      if (r.error) bad('Studio OS could not read prompts.');
      const rows = (r.data || []) as any[];
      const byStatus: Record<string, number> = {};
      for (const x of rows) byStatus[x.status || 'draft'] = (byStatus[x.status || 'draft'] || 0) + 1;
      const generated = rows.filter((x) => (x.results || []).length).length;
      const approved = byStatus.approved || 0;
      const week = Date.now() - 7 * 864e5;
      const renders: Record<string, number> = {};
      const times: number[] = [];
      const queue: any[] = [];
      for (const x of rows) {
        for (const res of (x.results || []) as any[]) { const k = `${res?.tool || 'manual'} · ${res?.model || '—'}`; renders[k] = (renders[k] || 0) + 1; }
        const g = x.generation;
        if (g?.status === 'completed' && g.started_at && g.finished_at) times.push((Date.parse(g.finished_at) - Date.parse(g.started_at)) / 1000);
        if (g && ['submitting', 'queued', 'processing'].includes(g.status)) queue.push({ prompt_code: x.code, status: g.status, server: g.server || null, model: g.model || null, since: g.started_at || null });
      }
      const deadline = pr.hard_deadline || pr.promised_date || null;
      return {
        project: pr.code, episode: p.data!.episode || null, prompts: rows.length, by_status: byStatus,
        added_this_week: rows.filter((x) => Date.parse(x.created_at) > week).length,
        completion_pct: rows.length ? Math.round((approved / rows.length) * 100) : 0,
        generated_pct: rows.length ? Math.round((generated / rows.length) * 100) : 0,
        avg_render_seconds: times.length ? Math.round(times.reduce((s, n) => s + n, 0) / times.length) : null,
        renders_by_server_model: renders, render_queue: queue,
        deadline, days_left: deadline ? Math.ceil((Date.parse(deadline) - Date.now()) / 864e5) : null,
      };
    }
    case 'manage_mcp_server': {
      const p = server.safeParse(input); if (!p.success) bad('Invalid server: ' + p.error.issues.map((i) => i.path.join('.') + ' ' + i.message).join('; '));
      const a = p.data!;
      if (!a.id) {
        if (!a.name || !a.url) bad('To add a server pass name and an https url.');
        const list = await servers(sb);
        if (list.some((s) => s.url === a.url)) bad('That server is already connected.');
        const ins = await sb.from('studio_mcp_servers').insert({ name: a.name, url: a.url, enabled: a.enabled ?? true, purpose: 'generate', position: a.position ?? list.length }).select('id,name,url,enabled,position').single();
        if (ins.error) bad('Studio OS could not add the server.');
        return { added: ins.data, next: 'Open Studio OS → Workspace → Settings and sign in to it if it needs OAuth.' };
      }
      const patch: Record<string, unknown> = {};
      for (const k of ['name', 'url', 'enabled', 'position'] as const) if (a[k] !== undefined) patch[k] = a[k];
      if (!Object.keys(patch).length) bad('Pass at least one field to change.');
      const up = await sb.from('studio_mcp_servers').update(patch).eq('id', a.id).eq('purpose', 'generate').select('id,name,url,enabled,position').maybeSingle();
      if (up.error || !up.data) bad('No such generation MCP server.');
      return { updated: up.data };
    }
    case 'ping_mcp_servers': {
      const list = (await servers(sb)).filter((s) => s.enabled);
      const results = await Promise.all(list.map(async (s) => ({ name: s.name, url: s.url, ...(await ping(s.url)) })));
      return { servers: results };
    }
  }
  throw new Error('Unknown workspace deck tool.');
}
