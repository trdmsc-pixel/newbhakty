/**
 * AI control through the Studio OS connector:
 *  - every connector call is checked against Settings → AI control (per area, per AI);
 *  - generate_prompt / quote_prompt_generation press Generate in Prompt Studio from ChatGPT, Claude or Gemini;
 *  - studio_ui drives the owner's open Studio OS live (open screens, switch tabs, search, press buttons).
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { aiAllowed, clientOf, normalizeAiControl, type AiControl } from '../../src/studio-os/aiControl.js';
import { generatePromptNow } from './promptGenerate.js';
import { OPEN_FIX } from './aiFix/tools.js';

const tool = <T extends z.ZodType>(name: string, description: string, schema: T, read: boolean) => ({
  name, description, inputSchema: z.toJSONSchema(schema, { io: 'input', target: 'draft-07', unrepresentable: 'any' }),
  annotations: { readOnlyHint: read, destructiveHint: !read, openWorldHint: !read },
});
const bad = (m: string): never => { throw new Error(m); };

let cached: { at: number; ctrl: AiControl } | null = null;
export async function loadAiControl(sb: SupabaseClient): Promise<AiControl> {
  if (cached && Date.now() - cached.at < 2000) return cached.ctrl;
  const r = await sb.from('studio_settings').select('workspace_prefs').is('archived_at', null).limit(1).maybeSingle();
  const ctrl = normalizeAiControl((r.data as any)?.workspace_prefs?.aiControl);
  cached = { at: Date.now(), ctrl };
  return ctrl;
}
/** Refuse a call the owner switched off for this AI. Never blocks if the settings can't be read. */
export async function assertAiAllowed(sb: SupabaseClient, label: string, name: string, args: any) {
  let ctrl: AiControl;
  try { ctrl = await loadAiControl(sb); } catch { return; }
  const r = aiAllowed(ctrl, label, name, args);
  if (r.ok === false) throw new Error(`${label} isn't allowed to use "${r.area.label}" in Studio OS — the owner switched it off in Settings → AI control. Ask them to switch it on; don't try another way.`);
}

const code = z.string().min(2).describe('Prompt code, e.g. JOS-P3.');
const genIn = z.object({ prompt_code: code, confirm: z.boolean().optional().describe('true only after the user saw the preview (model, settings, references) and said go. Generations spend credits on the generation MCP.') });
const SCREENS = ['today', 'workspace', 'table', 'mail', 'drive', 'projects', 'client_feedback', 'inquiries', 'clients', 'overview', 'weekly_review', 'invoices', 'money', 'settings'] as const;
const uiIn = z.object({
  action: z.enum(['open_screen', 'workspace_tab', 'settings_section', 'open_project', 'open_prompt', 'search', 'new_task', 'open_copilot', 'open_notifications', 'click', 'scroll', 'select', 'type']),
  screen: z.enum(SCREENS).optional().describe('open_screen: which screen.'),
  tab: z.enum(['studio', 'files', 'analytics', 'settings']).optional().describe('workspace_tab: Prompt Studio, Files, Analytics or Settings.'),
  section: z.enum(['sync', 'gen', 'mcp', 'glow', 'ai']).optional().describe('settings_section in workspace Settings.'),
  code: z.string().optional().describe('open_project: project code (JOS). open_prompt: prompt code (JOS-P3).'),
  text: z.string().max(4000).optional().describe('search: what to type. click: the visible name of the button or link to press (e.g. Edit, Higgsfield, Save changes). type: the text to put in the field.'),
  field: z.string().max(80).optional().describe('select / type: the field\'s label or placeholder, e.g. Model, Aspect, Resolution, Duration, Title.'),
  value: z.string().max(200).optional().describe('select: the option to pick, by its visible text or id (e.g. Seedance 2.5, 16:9, 1080p).'),
  within: z.string().max(40).optional().describe('Limit click / select / type to one prompt card (its code, e.g. JOS-P51) or to the open prompt editor ("editor"). When the prompt editor is open it is searched first anyway.'),
  to: z.enum(['top', 'bottom']).optional().describe('scroll: where to.'),
});

export const MCP_CONTROL_TOOLS = [
  tool('quote_prompt_generation', 'Preview what pressing Generate in Prompt Studio would run for one prompt: generation MCP, model, aspect, duration, resolution, references and whether it is already generating. Nothing is sent or charged.', z.object({ prompt_code: code }), true),
  tool('generate_prompt', 'Press Generate for a prompt in Prompt Studio — the same as the owner clicking it. Without confirm: true it only returns the preview. Set the model and settings first with update_prompt (settings) or update_workspace_settings; generations spend credits on the generation MCP account, so show the preview and get a yes first.', genIn, false),
  tool('studio_ui', "Drive the owner's open Studio OS live: open a screen, switch the workspace tab or Settings section, open a project or prompt, type into search, open New task / Studio Copilot / notifications, scroll, press a button by its visible name, pick an option in a dropdown (select) or fill a text field (type). To edit a prompt on screen: open_prompt, then select Type / Run on / Model / Aspect / Duration / Resolution within that prompt (each saves at once); for the text click \"Edit\" within that prompt, type into Prompt within \"editor\", then click \"Done\". For plain setting changes update_prompt is faster and saves directly. Works only while Studio OS is open on one of the owner's screens; each kind of action can be switched off by the owner. Destructive buttons (delete, archive, send, issue, pay…) are never pressed.", uiIn, false),
];

async function promptByCode(sb: SupabaseClient, c: string) {
  const { data } = await sb.from('studio_prompts').select('id,code,title,kind,status,tool,settings,references,results,generation').ilike('code', c.trim()).is('archived_at', null).limit(1).maybeSingle();
  return data || bad(`No prompt ${c}. Call list_prompts for codes.`);
}
async function preview(sb: SupabaseClient, p: any) {
  const { data: servers } = await sb.from('studio_mcp_servers').select('id,name,enabled');
  const s = p.settings || {};
  const server = (servers || []).find((x: any) => x.id === s.mcp) || (servers || []).find((x: any) => p.tool !== 'any' && x.name.toLowerCase().includes(p.tool)) || null;
  const running = p.generation && /^(queued|processing|submitting|finalizing)$/.test(p.generation.status);
  return {
    prompt: p.code, title: p.title, kind: p.kind, status: p.status,
    generation_mcp: server?.name || 'none picked — set settings.mcp with update_prompt first',
    model: s.model || null, aspect: s.aspect || null, duration: p.kind === 'video' ? s.duration || null : null, resolution: s.resolution || null,
    free_mode: !!s.free, references: Array.isArray(p.references) ? p.references.length : 0, already_generated: Array.isArray(p.results) && p.results.length > 0,
    generating_now: !!running,
    note: 'Credits are charged by the generation MCP. Studio OS refuses runs it knows will fail before anything is sent.',
  };
}

async function runUi(sb: SupabaseClient, label: string, a: z.infer<typeof uiIn>) {
  const need = (k: keyof typeof a, why: string) => (a[k] ? a[k] : bad(why));
  if (a.action === 'open_screen') need('screen', 'Pass screen.');
  if (a.action === 'workspace_tab') need('tab', 'Pass tab.');
  if (a.action === 'settings_section') need('section', 'Pass section.');
  if (a.action === 'open_project' || a.action === 'open_prompt') need('code', 'Pass code.');
  if (a.action === 'search' || a.action === 'click' || a.action === 'type') need('text', 'Pass text.');
  if (a.action === 'select') { need('field', 'Pass field.'); need('value', 'Pass value.'); }
  if (a.action === 'type') need('field', 'Pass field.');
  // Typing into a prompt's text would get around the owner's approval while a fix is open.
  if ((a.action === 'type' && /prompt|negative/i.test(a.field || '')) || (a.action === 'click' && /use this version/i.test(a.text || ''))) {
    const { data: open, error: e } = await sb.from('studio_ai_fix_requests').select('id').in('status', OPEN_FIX).limit(1);
    if (e || open?.length) bad('A prompt fix is waiting for the owner. Prompt text can only change through propose_prompt_fix and their approval.');
  }
  const client = clientOf(label);
  const { data: row, error } = await sb.from('studio_ai_commands').insert({ client, action: a.action, args: a }).select('id').single();
  if (error || !row) bad('Remote control is not set up yet (migration 20261266_studio_ai_commands.sql).');
  // Wait for the open app to run it (it answers within a second when Studio OS is open).
  for (let i = 0; i < 16; i++) {
    await new Promise((r) => setTimeout(r, 500));
    const { data } = await sb.from('studio_ai_commands').select('status,result').eq('id', row!.id).maybeSingle();
    if (data && data.status !== 'pending') {
      if (data.status === 'failed') bad(data.result || 'Studio OS could not do that.');
      return { done: true, result: data.result || 'Done.' };
    }
  }
  await sb.from('studio_ai_commands').update({ status: 'expired', done_at: new Date().toISOString() }).eq('id', row!.id).eq('status', 'pending');
  return { done: false, result: "Studio OS isn't open on any of the owner's screens right now, so nothing happened. Ask the owner to open Studio OS and try again." };
}

export async function callMcpControl(sb: SupabaseClient, name: string, input: any, label: string) {
  if (name === 'quote_prompt_generation') return preview(sb, await promptByCode(sb, String(input?.prompt_code || '')));
  if (name === 'generate_prompt') {
    const a = genIn.safeParse(input); if (!a.success) bad('Pass prompt_code.');
    const p = await promptByCode(sb, a.data!.prompt_code);
    const pv = await preview(sb, p);
    if (!a.data!.confirm) return { preview: pv, next: 'Show this to the user. If they say go, call generate_prompt again with confirm: true.' };
    if (pv.generating_now) bad(`${p.code} is already generating.`);
    const out = await generatePromptNow(p.id);
    if (out.status >= 400) bad(out.body?.error || 'Generation failed.');
    return { started: true, prompt: p.code, on: pv.generation_mcp, job_ids: out.body?.job_ids || [], note: 'It is now generating in Prompt Studio; results save to the prompt automatically. Check progress with list_prompts.' };
  }
  if (name === 'studio_ui') {
    const a = uiIn.safeParse(input); if (!a.success) bad('Invalid action: ' + a.error.issues.map((i) => i.path.join('.') + ' ' + i.message).join('; '));
    return runUi(sb, label, a.data!);
  }
  bad(`Unknown tool ${name}`);
}
