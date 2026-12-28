// Live AI presence: every connector tool call is announced to the open Studio OS app
// (studio_ai_activity + realtime), so you can see ChatGPT / Claude / Gemini working.
// Only who, which tool and which item are stored — never the tool's arguments or results.
import type { SupabaseClient } from '@supabase/supabase-js';

import { showStep } from './aiFix/chatSteps.js';

export type AiClient = 'claude' | 'chatgpt' | 'gemini' | 'mcp';
export const aiClientOf = (label: string): AiClient =>
  (({ claude: 'claude', chatgpt: 'chatgpt', gemini: 'gemini' } as Record<string, AiClient>)[label.toLowerCase().replace(/\s+/g, '')] || 'mcp');

const READ = /(^|_)(get|list|ping|summary|report|suggest|saved_views|view_records|account_balances|run_saved_view|overview|history|context|wait)(_|$)/;

/** Human wording for the common tools; everything else gets a generic line. */
const VERBS: Record<string, string> = {
  get_studio_overview: 'Looking over the studio',
  list_prompts: 'Reading prompts',
  get_prompt_context: 'Reading prompt',
  revise_prompt: 'Revising prompt',
  update_prompt: 'Updating prompt',
  add_prompts: 'Adding prompts to',
  save_prompt_result: 'Saving a result to',
  attach_script: 'Attaching a script to',
  get_script: 'Reading the script of',
  create_project: 'Creating project',
  update_project: 'Updating project',
  add_task: 'Adding a task to',
  update_task: 'Updating a task',
  list_tasks: 'Reading tasks',
  upsert_client: 'Saving client',
  get_workspace_settings: 'Reading workspace settings',
  update_workspace_settings: 'Changing workspace settings',
  manage_workspace_presets: 'Managing presets',
  list_workspace_files: 'Browsing files of',
  patch_file_into_prompt: 'Patching a file into',
  remove_prompt_reference: 'Removing a reference from',
  set_file_reference: 'Locking a reference on',
  add_sample_file: 'Adding a sample file to',
  get_workspace_analytics: 'Reading analytics for',
  manage_mcp_server: 'Updating an MCP server',
  ping_mcp_servers: 'Pinging MCP servers',
  list_studios: 'Reading MCP servers',
  list_connectors: 'Reading connectors',
  use_connector: 'Using a connector',
  generate_prompt: 'Generating',
  quote_prompt_generation: 'Checking a render',
  studio_ui: 'Using Studio OS',
  get_fix_request: 'Reading your request',
  propose_prompt_fix: 'Sending a suggested fix',
  propose_mail_reply: 'Sending you an email draft',
  ask_owner: 'Asking you a question',
  wait_for_decision: 'Waiting for your decision',
  reply_in_copilot: 'Answering you in Copilot',
  studio_look: 'Looking around the studio',
  studio_do: 'Making a change you asked for',
  get_edit_order: 'Reading a video edit order',
  report_edit_progress: 'Editing a video',
  send_edit_plan: 'Sending an edit plan',
  get_edit_decision: 'Waiting for your decision on an edit',
  get_upload_link: 'Uploading an edited video',
  return_edit_files: 'Returning an edited video',
  fail_edit: 'Giving a video edit back',
};
const pretty = (tool: string) => tool.replace(/^studio_/, '').replace(/_/g, ' ');

export function describeCall(tool: string, args: any) {
  const a = args && typeof args === 'object' ? args : {};
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim().toUpperCase().slice(0, 40) : null);
  let target_type: string | null = null;
  let target_key: string | null = null;
  if (str(a.prompt_code)) { target_type = 'prompt'; target_key = str(a.prompt_code); }
  else if (str(a.project_code) || str(a.project)) { target_type = 'project'; target_key = str(a.project_code) || str(a.project); }
  else if (/workspace_settings|presets/.test(tool)) { target_type = 'settings'; target_key = a.defaults_for || a.kind || null; }
  else if (/mcp_server|studios/.test(tool)) { target_type = 'mcp'; target_key = typeof a.name === 'string' ? a.name.slice(0, 40) : null; }
  const verb = VERBS[tool] || (pretty(tool).charAt(0).toUpperCase() + pretty(tool).slice(1));
  const summary = target_key && target_type !== 'settings' ? `${verb} ${target_key}` : verb;
  return { target_type, target_key, summary: summary.slice(0, 160), kind: READ.test(tool) ? 'read' : 'write' };
}

/** Only the latest few calls are kept; older finished rows are deleted automatically. */
export const AI_ACTIVITY_KEEP = 6;
function pruneActivity(sb: SupabaseClient) {
  try { pruneNow(sb); } catch { /* logging never breaks a call */ }
}
function pruneNow(sb: SupabaseClient) {
  sb.from('studio_ai_activity').select('id,status').order('created_at', { ascending: false }).range(AI_ACTIVITY_KEEP, AI_ACTIVITY_KEEP + 199)
    .then(({ data }) => {
      const ids = (data || []).filter((r: any) => r.status !== 'running').map((r: any) => r.id);
      // Stuck "running" rows older than a day go too.
      if (ids.length) sb.from('studio_ai_activity').delete().in('id', ids).then(() => {}, () => {});
      sb.from('studio_ai_activity').delete().eq('status', 'running').lt('created_at', new Date(Date.now() - 864e5).toISOString()).then(() => {}, () => {});
    }, () => {});
}
/** Run a tool call and record it live. Logging never blocks or breaks the call itself. */
export async function withActivity<T>(sb: SupabaseClient, label: string, tool: string, args: unknown, run: () => Promise<T>): Promise<T> {
  const started = Date.now();
  const d = describeCall(tool, args);
  const shown = showStep(aiClientOf(label), tool, args, d.summary, d.kind);
  const row = await sb.from('studio_ai_activity').insert({ client: aiClientOf(label), tool: tool.slice(0, 80), ...d }).select('id').single().then((r) => (r.data as any)?.id as string | undefined, () => undefined);
  const finish = (patch: Record<string, unknown>) => row
    ? sb.from('studio_ai_activity').update({ ...patch, ms: Date.now() - started, finished_at: new Date().toISOString() }).eq('id', row).then(() => {}, () => {})
    : Promise.resolve();
  try {
    const out = await run();
    shown(true);
    await finish({ status: 'done' });
    return out;
  } catch (e: any) {
    shown(false);
    await finish({ status: 'failed', error: String(e?.message || e).slice(0, 200) });
    throw e;
  } finally {
    pruneActivity(sb);
  }
}
