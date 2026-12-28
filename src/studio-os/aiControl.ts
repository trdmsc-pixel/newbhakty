// What ChatGPT, Claude and Gemini may do in Studio OS through the connector — one switch per area per AI.
// Shared by Settings (the switches) and the server (every connector call is checked against them).

export const AI_CLIENTS = ["claude", "chatgpt", "gemini"] as const;
export type AiClient = (typeof AI_CLIENTS)[number];
export type AiControl = Record<string, Record<AiClient, boolean>>;

export interface AiArea {
  id: string;
  group: "Workspace" | "Studio OS" | "Anywhere in the app";
  label: string;
  body: string;
  tools?: string[];          // connector tools in this area
  toolPattern?: RegExp;      // …or every tool matching this
  screen?: string;           // the app screen this area opens (studio_ui open_screen)
  off?: boolean;             // starts switched off
}

export const AI_AREAS: AiArea[] = [
  // Workspace
  { id: "ws.prompts.read", group: "Workspace", label: "Read prompts & scripts", body: "See every prompt, revision request, episode script and prompt context.", tools: ["list_prompts", "get_prompt_context", "list_revision_requests", "get_script"] },
  { id: "ws.prompts.write", group: "Workspace", label: "Write, edit & revise prompts", body: "Add prompts, edit them, revise them, attach scripts and save results.", tools: ["add_prompts", "update_prompt", "revise_prompt", "attach_script", "save_prompt_result", "studio_update_internal_asset_description"] },
  { id: "ws.callai", group: "Workspace", label: "Call AI", body: "Be called to suggest a prompt fix, or to write an email in Mail. Nothing changes and nothing is sent until you say so.", tools: ["get_fix_request", "propose_prompt_fix", "propose_mail_reply", "ask_owner", "wait_for_decision"] },
  { id: "copilot.answer", group: "Studio OS", label: "Answer in Studio Copilot", body: "Come when you write to it in Studio Copilot, look anywhere in Studio OS and make changes you can undo. Sending to clients, issuing, paying and deleting stay with you.", tools: ["reply_in_copilot", "studio_look", "studio_do"] },
  { id: "ws.novaedit", group: "Workspace", label: "Edit videos (Nova only)", body: "Take the video edits you give to Nova in Edit Suite. Nothing is edited until you approve the plan.", tools: ["get_edit_order", "report_edit_progress", "send_edit_plan", "get_edit_decision", "get_upload_link", "return_edit_files", "fail_edit"] },
  { id: "ws.files", group: "Workspace", label: "Files & references", body: "List files and patch, lock or remove @references on prompts.", tools: ["list_workspace_files", "patch_file_into_prompt", "remove_prompt_reference", "set_file_reference", "add_sample_file"] },
  { id: "ws.generate", group: "Workspace", label: "Start renders & generations", body: "Pick the model and settings, then press Generate in Prompt Studio. Credits come from the generation MCP's account.", tools: ["generate_prompt", "quote_prompt_generation"] },
  { id: "ws.settings", group: "Workspace", label: "Workspace settings & presets", body: "Change generation defaults, presets and the workspace toggles (this AI control list is never editable by an AI).", tools: ["get_workspace_settings", "update_workspace_settings", "manage_workspace_presets"] },
  { id: "ws.analytics", group: "Workspace", label: "Analytics", body: "Read the Analytics tab.", tools: ["get_workspace_analytics"] },
  { id: "ws.mcp", group: "Workspace", label: "Generation MCP servers", body: "List, ping and edit the generation MCP servers (never delete).", tools: ["manage_mcp_server", "ping_mcp_servers", "list_studios"] },
  { id: "ws.apps", group: "Workspace", label: "Connectors", body: "Use the tools you ticked for AIs in Settings, Connectors.", tools: ["list_connectors", "use_connector"] },
  { id: "ws.navigate", group: "Workspace", label: "Move around the workspace", body: "Open a project or prompt and switch Prompt Studio, Files, Analytics, Settings and their sections on your screen.", screen: "workspace" },
  // Studio OS sections
  { id: "today", group: "Studio OS", label: "Today", body: "Open your Today screen.", screen: "today" },
  { id: "overview", group: "Studio OS", label: "Overview", body: "Read the studio overview (AIs read this first) and open Overview.", tools: ["get_studio_overview", "studio_list_workspace_records"], screen: "overview" },
  { id: "weekly", group: "Studio OS", label: "Weekly review", body: "Open the weekly review.", screen: "weekly_review" },
  { id: "projects", group: "Studio OS", label: "Projects", body: "Create and update projects and stages, read stage history, open Projects.", tools: ["create_project", "update_project", "get_stage_history"], screen: "projects" },
  { id: "tasks", group: "Studio OS", label: "Tasks & new task", body: "List, add and update tasks, open Tasks and the New task box.", tools: ["list_tasks", "add_task", "update_task"], screen: "table" },
  { id: "clients", group: "Studio OS", label: "Clients", body: "Add or update clients and open Clients.", tools: ["upsert_client"], screen: "clients" },
  { id: "inquiries", group: "Studio OS", label: "Inquiries", body: "Open Inquiries.", screen: "inquiries" },
  { id: "feedback", group: "Studio OS", label: "Client feedback", body: "Open Client feedback.", screen: "client_feedback" },
  { id: "drive", group: "Studio OS", label: "Google Drive", body: "Open Drive.", screen: "drive" },
  { id: "edit_suite", group: "Studio OS", label: "Edit Suite", body: "Open Edit Suite. Starting, approving and stopping an edit stays with you.", screen: "edit_suite" },
  { id: "mail", group: "Studio OS", label: "Mail", body: "Open Mail.", screen: "mail" },
  { id: "money", group: "Studio OS", label: "Money", body: "Receipts, expenses, accounts, reports and saved views; open Money.", toolPattern: /^(money_|studio_(add|update|list)_expense|studio_money_)/, screen: "money" },
  { id: "invoices", group: "Studio OS", label: "Invoices", body: "Read and draft invoices, services and invoice settings; open Invoices. Issuing and sending still need your approval in Studio OS.", toolPattern: /^studio_.*(invoice|service)/, screen: "invoices" },
  // Anywhere
  { id: "search", group: "Anywhere in the app", label: "Search bar", body: "Type into the search bar for you." },
  { id: "copilot", group: "Anywhere in the app", label: "Studio Copilot", body: "Open Studio Copilot." },
  { id: "notifications", group: "Anywhere in the app", label: "Notifications", body: "Open the notifications bell." },
  { id: "click", group: "Anywhere in the app", label: "Press buttons for you", body: "Press a button or link by its name on the screen you have open. Delete, archive, send, issue and pay buttons are never pressed." },
];

const all = (v: boolean) => Object.fromEntries(AI_CLIENTS.map((c) => [c, v])) as Record<AiClient, boolean>;
export const AI_CONTROL_DEFAULTS: AiControl = Object.fromEntries(AI_AREAS.map((a) => [a.id, all(!a.off)]));

export function normalizeAiControl(raw: unknown): AiControl {
  const r: any = raw && typeof raw === "object" ? raw : {};
  return Object.fromEntries(AI_AREAS.map((a) => [a.id, Object.fromEntries(AI_CLIENTS.map((c) => [c, typeof r?.[a.id]?.[c] === "boolean" ? r[a.id][c] : !a.off]))])) as AiControl;
}

export const areaForTool = (tool: string): AiArea | null =>
  AI_AREAS.find((a) => a.tools?.includes(tool)) || AI_AREAS.find((a) => a.toolPattern?.test(tool)) || null;

/** The area a studio_ui action falls under. */
export function areaForUi(action: string, args: any): AiArea | null {
  if (action === "open_screen") return AI_AREAS.find((a) => a.screen && a.screen === args?.screen) || (args?.screen === "workspace" ? AI_AREAS.find((a) => a.id === "ws.navigate")! : null);
  if (["workspace_tab", "settings_section", "open_project", "open_prompt"].includes(action)) return AI_AREAS.find((a) => a.id === "ws.navigate")!;
  if (action === "new_task") return AI_AREAS.find((a) => a.id === "tasks")!;
  const id = ({ search: "search", open_copilot: "copilot", open_notifications: "notifications", click: "click", scroll: "click", select: "click", type: "click" } as Record<string, string>)[action];
  return id ? AI_AREAS.find((a) => a.id === id)! : null;
}

export const clientOf = (label: string): AiClient | "mcp" => {
  const l = String(label || "").toLowerCase();
  return l.includes("gpt") || l.includes("openai") ? "chatgpt" : l.includes("gemini") || l.includes("google") ? "gemini" : l.includes("claude") || l.includes("anthropic") ? "claude" : "mcp";
};

/** Is this AI allowed to run this tool? Unknown clients follow Claude's switches; unmapped tools are allowed. */
export function aiAllowed(ctrl: AiControl, label: string, tool: string, args?: any): { ok: true } | { ok: false; area: AiArea } {
  const area = tool === "studio_ui" ? areaForUi(String(args?.action || ""), args) : areaForTool(tool);
  if (!area) return { ok: true };
  const c = clientOf(label);
  const on = ctrl[area.id]?.[c === "mcp" ? "claude" : c];
  return on === false ? { ok: false, area } : { ok: true };
}

/** Buttons an AI must never press, whatever the switches say. */
export const UNSAFE_CLICK = /\b(delete|remove|archive|trash|send|issue|pay|refund|sign out|log ?out|disconnect|revoke|reset|accept|refuse|redirect|start edit|start it again|approve plan|ask for changes|stop edit|make version|connect a mac|connect nova|use codex|use claude|use this mac|use the cloud|auto save|from hostinger|for hostinger|push to drive|save to drive|save project to drive|create folders|try drive again)\b/i;
