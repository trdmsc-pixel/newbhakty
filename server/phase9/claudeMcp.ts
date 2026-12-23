/**
 * Studio OS as a Claude connector (remote MCP server, Streamable HTTP, stateless JSON).
 *
 *   POST /api/mcp/<secret>      — add this URL in claude.ai → Settings → Connectors → Add custom connector
 *
 * The secret is a Studio OS token with scope "claude" (Settings → Automation → Connect Claude);
 * revoke it there to cut access instantly. Claude can then read clients/projects/tasks and
 * create or update them from what you discuss in chat (or what it remembers).
 * Nothing is ever deleted through this connector. Project fees are never exposed; the money_* tools
 * (server/money/mcpTools.ts) read and log bank receipts for the owner, and never touch expenses.
 */
import type { Express, Request, Response } from "express";
import type { SupabaseClient } from "@supabase/supabase-js";
import crypto from "crypto";
import { getServiceSupabase, verifyCronOrOwnerAuth } from "../studioOsRoutes.js";
import { createTask, loadStudioCtx, logActivity, type StudioCtx } from "../phase3/studioData.js";
import { recomputeProjectForecast } from "../phase4/routes.js";
import { STATUSES, TYPES, createClient, createProjectWithGates, findClient } from "./mailScan.js";
import { higgsfieldPayload } from "../../src/studio-os/prompts/models.js";
import { autoMatch } from "../../src/studio-os/scripts/parseScript.js";
import { pushPendingMoneyNotifications } from "../money/notify.js";
import { MCP_FINANCE_TOOLS, callMcpFinance } from "./mcpFinance.js";
import { MCP_INVOICE_TOOLS, callMcpInvoices } from "./mcpInvoices.js";
import { MCP_INVOICE_CONFIG_TOOLS, callMcpInvoiceConfig } from "./mcpInvoiceConfig.js";
import { MCP_MONEY_VIEW_TOOLS, callMcpMoneyView } from "./mcpMoneyViews.js";
import { MCP_WORKSPACE_TOOLS, callMcpWorkspace } from "./mcpWorkspace.js";
import { MCP_DECK_TOOLS, callMcpDeck } from "./mcpDeck.js";
import { MCP_CONTROL_TOOLS, assertAiAllowed, callMcpControl } from "./mcpControl.js";
import { withActivity } from "./aiActivity.js";
import { normalizeDeckPrefs } from "../../src/studio-os/workspacePrefs.js";
import { MONEY_INSTRUCTIONS, MONEY_TOOLS, callMoneyTool, isMoneyTool } from "../money/mcpTools.js";

/** Link an episode's unlinked shot prompts to its current script's beats (story order + content). */
async function autoLinkScript(sb: SupabaseClient, projectId: string, episode: number | null): Promise<string[]> {
  let q = sb.from("studio_scripts").select("version, beats").eq("project_id", projectId).eq("is_current", true).limit(1);
  q = episode ? q.eq("episode", episode) : q.is("episode", null);
  const { data: sr } = await q;
  const script: any = (sr || [])[0];
  if (!script?.beats?.length) return [];
  let pq = sb.from("studio_prompts").select("id, code, title, prompt, kind, tags, script_beat, position").eq("project_id", projectId).is("archived_at", null).order("position");
  pq = episode ? pq.eq("episode", episode) : pq.is("episode", null);
  const { data: prompts } = await pq;
  const m = autoMatch(script.beats, (prompts || []) as any, { onlyUnlinked: true });
  const out: string[] = [];
  for (const [id, beat] of Object.entries(m)) {
    const { error } = await sb.from("studio_prompts").update({ script_beat: beat, script_version: script.version }).eq("id", id);
    if (!error) out.push(`${(prompts || []).find((x: any) => x.id === id)?.code} → ${beat}`);
  }
  return out;
}

const hashToken = (t: string) => crypto.createHash("sha256").update(t).digest("hex");
const norm = (s: string) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const isDate = (s: any) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);
const TASK_STATUSES = ["backlog", "todo", "in_progress", "waiting_on_client", "in_review", "revising", "done"];
const GATE_STATUSES = ["not_started", "in_work", "waiting_on_client", "approved", "revising", "skipped"];

const hits = new Map<string, number[]>();
function limited(key: string, max: number, ms: number) {
  const now = Date.now();
  const h = (hits.get(key) || []).filter((t) => now - t < ms);
  h.push(now);
  hits.set(key, h);
  return h.length > max;
}

const str = (description: string, extra: Record<string, unknown> = {}) => ({ type: "string", description, ...extra });
const REF_SCHEMA = {
  type: "array",
  description: "References used by the prompt. key is how the prompt mentions it (image1, video2, audio1). media_id is the Higgsfield media id (from media_import_url / media_upload / show_medias) — that is what generate_video receives. A url alone is imported at generation time. Files are never stored in Studio OS.",
  items: {
    type: "object",
    required: ["key"],
    properties: {
      key: { type: "string" }, type: { type: "string", enum: ["image", "video", "audio"] }, url: { type: "string" },
      role: { type: "string", enum: ["image_references", "start_image", "end_image", "video_references", "audio_references"], description: "Higgsfield medias role; images default to image_references" },
      media_id: { type: "string" }, source: { type: "string" }, label: { type: "string" },
    },
  },
};
const NEEDS_SCHEMA = {
  type: "array",
  description: "Which references the studio must attach to this prompt before generating — character sheets, locations/environments, props, costumes, style frames. One item per reference, named the way it is named in the project's Media / Creative Hub (e.g. 'Nityananda — character sheet', 'LOC_BAZAAR morning'), with the @key the prompt uses for it. Shown on the prompt in the Workspace and matched to Media so it can be attached in one click.",
  items: {
    type: "object",
    required: ["name"],
    properties: {
      key: { type: "string", description: "How the prompt mentions it: image1, image2, video1…" },
      name: { type: "string", description: "Reference name, e.g. 'Madhai — character sheet'" },
      kind: { type: "string", enum: ["character", "location", "environment", "prop", "costume", "style", "other"] },
      type: { type: "string", enum: ["image", "video", "audio"] },
      note: { type: "string", description: "Which version / why, e.g. 'bandaged-forehead version from B08 on'" },
    },
  },
};
function cleanNeeds(v: unknown) {
  if (!Array.isArray(v)) return [];
  return v.slice(0, 30).flatMap((n: any) => {
    const name = typeof n?.name === "string" ? n.name.trim().slice(0, 160) : "";
    if (!name) return [];
    const key = typeof n.key === "string" ? n.key.replace(/^@/, "").toLowerCase().replace(/[^a-z0-9_]/g, "").slice(0, 20) : "";
    const kind = ["character", "location", "environment", "prop", "costume", "style", "other"].includes(n.kind) ? n.kind : "other";
    const type = ["image", "video", "audio"].includes(n.type) ? n.type : (/^(image|video|audio)/.exec(key)?.[1] || "image");
    return [{ ...(key ? { key } : {}), name, kind, type, ...(typeof n.note === "string" && n.note.trim() ? { note: n.note.trim().slice(0, 300) } : {}) }];
  });
}
const BEAT_SCHEMA = {
  type: "array",
  description: "Script beats in order. One beat = one visual (what we see) + the narration/V.O. over it. Skip nothing: include the client's on-camera parts with treatment skip.",
  items: {
    type: "object",
    required: ["id"],
    properties: {
      id: { type: "string", description: "B01, B02… (stable across versions so prompts stay linked)" },
      segment: { type: "string", description: "Section heading, e.g. STANDARD OPENING, STORY, GOING DEEPER" },
      kind: { type: "string", enum: ["visual", "on_camera", "archival"] },
      treatment: { type: "string", enum: ["generate", "recreate", "stock", "skip"], description: "generate = we make it; recreate = real event recreated cinematically; stock = real/stock footage; skip = filmed by the client (on camera)" },
      pages: { type: "array", items: { type: "integer" } },
      direction: { type: "string", description: "What we see (the bracketed visual direction)" },
      vo: { type: "string", description: "Narration / words over this beat" },
      est_seconds: { type: "integer" },
      characters: { type: "array", items: { type: "string" } },
      location: { type: "string" }, time: { type: "string" }, transition: { type: "string" },
      notes: { type: "array", items: { type: "string" }, description: "Director notes for this beat, verbatim (e.g. 'Note to Shyam: …')" },
      continuity: { type: "array", items: { type: "string" }, description: "Continuity to keep, e.g. 'Nityananda's forehead bandaged from B08 on'" },
      props: { type: "array", items: { type: "string" } },
    },
  },
};
function cleanBeats(v: unknown) {
  if (!Array.isArray(v)) return [];
  const s = (x: unknown, n: number) => (typeof x === "string" ? x.trim().slice(0, n) : "");
  const arr = (x: unknown, n = 20, m = 400) => (Array.isArray(x) ? x.filter((y) => typeof y === "string" && y.trim()).slice(0, n).map((y: string) => y.trim().slice(0, m)) : []);
  return v.slice(0, 400).map((b: any, i: number) => {
    const kind = ["visual", "on_camera", "archival"].includes(b?.kind) ? b.kind : "visual";
    const treatment = ["generate", "recreate", "stock", "skip"].includes(b?.treatment) ? b.treatment : kind === "on_camera" ? "skip" : kind === "archival" ? "stock" : "generate";
    const vo = s(b?.vo, 6000);
    return {
      id: s(b?.id, 12).toUpperCase() || `B${String(i + 1).padStart(2, "0")}`, segment: s(b?.segment, 60) || "STORY", kind, treatment,
      pages: Array.isArray(b?.pages) ? b.pages.filter((n: any) => Number.isInteger(n) && n > 0).slice(0, 10) : [],
      direction: s(b?.direction, 4000), vo,
      est_seconds: Number.isInteger(b?.est_seconds) ? b.est_seconds : vo ? Math.max(3, Math.round(vo.split(/\s+/).length / 2.5)) : 4,
      characters: arr(b?.characters, 20, 60), location: s(b?.location, 120) || undefined, time: s(b?.time, 40) || undefined, transition: s(b?.transition, 60) || undefined,
      notes: arr(b?.notes), continuity: arr(b?.continuity), props: arr(b?.props, 30, 80),
    };
  });
}
function cleanRefs(v: unknown) {
  if (!Array.isArray(v)) return [];
  return v.slice(0, 60).flatMap((r: any) => {
    const key = String(r?.key || "").toLowerCase().replace(/[^a-z0-9_]/g, "");
    const m = /^(image|video|audio)\d+$/.exec(key);
    if (!m) return [];
    const url = typeof r.url === "string" && /^https:\/\/\S+$/.test(r.url) ? r.url : undefined;
    const media_id = typeof r.media_id === "string" ? r.media_id.slice(0, 200) : undefined;
    if (!url && !media_id) return [];
    const role = m[1] === "image" && (r.role === "start_image" || r.role === "end_image") ? r.role : undefined;
    return [{ key, type: m[1], role, url, media_id, source: typeof r.source === "string" ? r.source.slice(0, 40) : undefined, label: typeof r.label === "string" ? r.label.slice(0, 120) : undefined }];
  });
}

const TOOLS = [
  {
    name: "get_studio_overview",
    description:
      "Read everything currently in Studio OS (The Chanting Studio's production tracker): clients with contacts, projects with status, deadlines and stages, and open task counts. Call this FIRST before creating or updating anything, to avoid duplicates and to use the exact project codes.",
    inputSchema: { type: "object", properties: {} },
    annotations: { readOnlyHint: true },
  },
  {
    name: "list_tasks",
    description: "List tasks, optionally for one project. Returns task keys (e.g. ABC-3) used by update_task.",
    inputSchema: { type: "object", properties: { project_code: str("Project code, e.g. ABC"), include_done: { type: "boolean", description: "Include completed tasks" } } },
    annotations: { readOnlyHint: true },
  },
  {
    name: "upsert_client",
    description: "Create a client, or update an existing one (matched by name, contact email or company domain): appends notes and adds any new contacts.",
    inputSchema: {
      type: "object",
      required: ["name"],
      properties: {
        name: str("Client / company name"),
        organisation: str("Legal or full organisation name, if different"),
        email_domain: str("Company email domain, e.g. acme.com (leave empty for gmail.com etc.)"),
        notes: str("What matters about this client (relationship, preferences, history)"),
        contacts: {
          type: "array",
          items: { type: "object", properties: { name: str("Full name"), email: str("Email"), phone: str("Phone"), role: str("Role, e.g. Marketing head") } },
        },
      },
    },
  },
  {
    name: "create_project",
    description: "Create a new production project (with the standard stages for its type). Creates the client too if it doesn't exist. Skips if a project with the same title already exists.",
    inputSchema: {
      type: "object",
      required: ["title", "client_name"],
      properties: {
        title: str("Project title"),
        client_name: str("Client name (existing or new)"),
        type: str("Project type", { enum: TYPES }),
        status: str("lead = enquiry, quoted = proposal sent, active = confirmed/in production, on_hold, delivered", { enum: STATUSES }),
        hard_deadline: str("Hard deadline YYYY-MM-DD"),
        promised_date: str("Date promised to the client YYYY-MM-DD"),
        priority: str("p1 (highest) / p2 / p3", { enum: ["p1", "p2", "p3"] }),
        episodes: { type: "integer", minimum: 1, maximum: 500, description: "For a series: number of episodes. Creates shared stages + Script/Generation/Edit/First draft/Final per episode." },
        summary: str("1–3 lines: brief, scope, where it stands (saved as the first task's notes)"),
      },
    },
  },
  {
    name: "update_project",
    description:
      "Update a project: title, status, dates, priority, and/or move a stage (e.g. stage_name 'Script', stage_status 'approved'). With complete_earlier_stages=true every stage before it is marked approved — use this to bring a project's progress up to date.",
    inputSchema: {
      type: "object",
      required: ["project_code"],
      properties: {
        project_code: str("Project code from get_studio_overview"),
        title: str("New title"),
        status: str("Project status", { enum: [...STATUSES, "paid", "lost", "parked"] }),
        hard_deadline: str("YYYY-MM-DD"),
        promised_date: str("YYYY-MM-DD"),
        priority: str("p1/p2/p3", { enum: ["p1", "p2", "p3"] }),
        stage_name: str("Stage name or code, e.g. 'Script', 'Storyboard', 'Final delivery'"),
        stage_status: str("New stage status", { enum: GATE_STATUSES }),
        complete_earlier_stages: { type: "boolean", description: "Mark all stages before stage_name as approved" },
        stage_due_date: str("Planned end date for stage_name, YYYY-MM-DD (shown to the client)"),
      },
    },
  },
  {
    name: "send_note_to_client",
    description:
      "Send a short note to the client in their portal with an in-app notification (no email), optionally about a specific stage. Use for review notes, updates or replies. It's logged in that stage's history as sent via Claude. Only call this when the user explicitly asks to send/tell the client something; show the user the exact text first.",
    inputSchema: {
      type: "object",
      required: ["project_code", "message"],
      properties: {
        project_code: str("Project code"),
        stage_name: str("Optional stage name, e.g. 'Storyboard'"),
        message: str("The note, written to the client (plain text, ≤ 2000 chars)"),
      },
    },
  },
  {
    name: "get_stage_history",
    description: "Read what was sent to and received from the client on a project (optionally one stage): notes, versions shared, review requests, change requests with status, approvals.",
    inputSchema: { type: "object", required: ["project_code"], properties: { project_code: str("Project code"), stage_name: str("Optional stage name") } },
    annotations: { readOnlyHint: true },
  },
  {
    name: "add_task",
    description: "Add a task to a project (skips exact duplicates of open tasks).",
    inputSchema: {
      type: "object",
      required: ["project_code", "title"],
      properties: {
        project_code: str("Project code"),
        title: str("Imperative, specific task title (≤80 chars)"),
        description: str("Details / context"),
        type: str("Task type", { enum: ["task", "promise", "reply_owed", "follow_up", "admin"] }),
        priority: str("Priority", { enum: ["urgent", "high", "normal", "low"] }),
        due_date: str("YYYY-MM-DD"),
        promised_to: str("Person it was promised to"),
      },
    },
  },
  {
    name: "update_task",
    description: "Update a task by key (e.g. ABC-3): status, priority, due date or title. status 'done' completes it.",
    inputSchema: {
      type: "object",
      required: ["task_key"],
      properties: {
        task_key: str("Task key from list_tasks"),
        status: str("Task status", { enum: TASK_STATUSES }),
        priority: str("Priority", { enum: ["urgent", "high", "normal", "low"] }),
        due_date: str("YYYY-MM-DD"),
        title: str("New title"),
      },
    },
  },
  {
    name: "list_prompts",
    description: "List Workspace prompts with references and results. Each prompt includes `higgsfield`: { params, import } — params is the exact generate_video/generate_image input for the Higgsfield MCP (medias ordered so @image1 = first image_references, etc.). To generate: (1) for each item in import, call Higgsfield media_import_url with its url and type, then replace \"<import:KEY>\" in params.medias with the returned media_id and save it with update_prompt references (so it is never imported twice); (2) call generate_video (or generate_image) with params unchanged otherwise; (3) save the output link with save_prompt_result. For PixVerse, read its own tool schema and pass the same references in the same order.",
    inputSchema: { type: "object", properties: { prompt_code: str("One prompt code, e.g. ABC-P3"), project_code: str("Project code"), episode: { type: "integer", minimum: 1, maximum: 500, description: "Series only: prompts for this episode" }, status: str("Prompt status", { enum: ["draft", "ready", "generating", "generated", "approved"] }) } },
  },
  {
    name: "add_prompts",
    description: "Push prompts into a project's Workspace in Studio OS (max 50 per call). Prompt text has no length limit. Mention references inside the prompt as @image1, @video1, @audio1 and pass them in references. For a series (project has episode_count), ALWAYS set episode — the Workspace shows one tab per episode. Tag each prompt with what it makes (Character, Location, Costume, Prop, Vehicle, Background…) so approved results land in the right Creative Hub section. For every prompt that uses references, ALWAYS fill attach: the list of references to attach (character sheets, locations, props, costumes…) with the @key each one fills — the Workspace shows it on the prompt. When the episode has a script (get_script), set beat on every prompt.",
    inputSchema: {
      type: "object",
      required: ["project_code", "prompts"],
      properties: {
        project_code: str("Project code from get_studio_overview"),
        episode: { type: "integer", minimum: 1, maximum: 500, description: "Series: the episode these prompts are for (applies to every prompt unless one sets its own)" },
        prompts: {
          type: "array",
          items: {
            type: "object",
            required: ["title", "prompt"],
            properties: {
              title: str("Short shot title"), prompt: str("Full prompt text"), negative: str("Negative prompt"),
              kind: str("image or video", { enum: ["image", "video"] }), tool: str("Generator", { enum: ["higgsfield", "pixverse", "any"] }),
              model: str("Model, e.g. seedance-2.5"), aspect: str("e.g. 16:9"), duration: str("e.g. 5s"), resolution: str("e.g. 1080p"),
              tags: { type: "array", items: { type: "string" } },
              episode: { type: "integer", minimum: 1, maximum: 500, description: "Series: episode for this prompt" },
              beat: str("Script beat this prompt makes, e.g. B06 (from get_script). Always set it when the episode has a script — several prompts can share one beat (the panel then labels the beat by its prompts, e.g. E5-B5–B6). If left out, the prompt is matched to the script automatically."),
              references: REF_SCHEMA,
              attach: NEEDS_SCHEMA,
            },
          },
        },
      },
    },
  },
  {
    name: "update_prompt",
    description: "Update a Workspace prompt by code (e.g. ABC-P3): title, prompt, negative, status, references (replaces the list), and its generation settings — engine (which MCP renders it), model, aspect, duration, resolution. This is the same as opening the prompt editor, changing fields and pressing Save; it is saved immediately and the open Studio OS updates live. Prefer this over clicking through the editor with studio_ui.",
    inputSchema: {
      type: "object",
      required: ["prompt_code"],
      properties: {
        prompt_code: str("Prompt code"), title: str("Title"), prompt: str("Prompt text"), negative: str("Negative prompt"),
        status: str("Status", { enum: ["draft", "ready", "generating", "generated", "approved"] }), references: REF_SCHEMA,
        engine: str("Generation engine: the MCP server that renders it — its id or name as get_workspace_settings / list_mcp_servers show it (e.g. Higgsfield, PixVerse, Magnific, Runway, KREATOR FLOW). Same as picking the engine in the prompt editor; the change is saved."),
        model: str("Studio OS model id, e.g. seedance-2.5"), aspect: str("e.g. 16:9"), duration: str("e.g. 8s"), resolution: str("e.g. 1080p"),
        episode: { type: "integer", minimum: 1, maximum: 500, description: "Series: move the prompt to this episode" },
        tags: { type: "array", items: { type: "string" }, description: "Replaces the tags" },
        beat: str("Script beat id (e.g. B06), or empty to unlink"),
        attach: NEEDS_SCHEMA,
      },
    },
  },
  {
    name: "attach_script",
    description: "Call it together with add_prompts whenever you push an episode's prompts, so the Workspace script panel stays in sync; existing prompts without a beat are linked automatically after it. Number shot prompts in story order (E5-B1, E5-B2 … in the title) so they line up with the beats. The PDF itself only gets attached when you pass pdf_url; otherwise the PDF the user uploaded in the panel is kept. Attach the client's script to a project (and episode, for a series) so the Workspace shows it in a side panel and prompts can be matched to it. Read the PDF yourself first and send the breakdown as beats — one beat per visual + the V.O. over it, in order. For Joshua-style scripts (VISUAL / V.O. / ON CAMERA blocks): ON CAMERA = treatment skip (filmed by the client); real-world / historical photos (e.g. a GOING DEEPER section) = archival with treatment stock, or recreate if it will be recreated cinematically; story visuals = generate. Reference images in the PDF are inspiration for the look, not to be copied. Put director notes (e.g. 'Note to Shyam: …') verbatim in notes, character descriptions in cast, and continuity you notice (wounds, costume changes, props carried) in continuity. Keep beat ids stable when sending a revised version (same moment = same id) — beats whose text changed are flagged and their prompts marked for review. pdf_url (public https link to the PDF) is optional; if given, Studio OS stores a copy so the original pages show too.",
    inputSchema: {
      type: "object",
      required: ["project_code", "beats"],
      properties: {
        project_code: str("Project code"),
        episode: { type: "integer", minimum: 1, maximum: 500, description: "Series: which episode this script is for" },
        title: str("Script title, e.g. 'Episode 5 — An Offense Forgiven'"),
        revised: str("Revision label from the script, e.g. 10-2-26"),
        pdf_url: str("Optional public https link to the PDF"),
        beats: BEAT_SCHEMA,
        cast: { type: "array", items: { type: "object", required: ["name"], properties: { name: { type: "string" }, traits: { type: "array", items: { type: "string" } } } } },
      },
    },
  },
  {
    name: "get_script",
    description: "Read the client's script for a project/episode: every beat (direction, V.O., characters, place/time, director notes, continuity, treatment), the cast, which prompts are linked to each beat, which beats still need prompts, and beats changed in the latest version. Call this before writing prompts for a scripted project, and set beat on every prompt you add.",
    inputSchema: { type: "object", required: ["project_code"], properties: { project_code: str("Project code"), episode: { type: "integer", minimum: 1, maximum: 500 } } },
    annotations: { readOnlyHint: true },
  },
  {
    name: "list_revision_requests",
    description: "Prompts the studio flagged in the Workspace as giving unwanted results, with their feedback. Work through them with get_prompt_context + revise_prompt.",
    inputSchema: { type: "object", properties: { project_code: str("Optional project code") } },
    annotations: { readOnlyHint: true },
  },
  {
    name: "propose_prompt_fix",
    description: "For a fix request in approval mode (list_revision_requests shows approval: true): post your proposed fix WITHOUT changing the prompt. Match the prompt to its script beat first (list_revision_requests gives the linked beat and the best matches; get_script has the rest) and use the studio's notes and extra context. Give a short summary of what you think is wrong, the concrete changes, the full new prompt (not a diff), and the beat you used. The studio reviews it in the Workspace and Studio OS applies it only after they approve; if they ask again, the request reopens with their reason in its feedback.",
    inputSchema: { type: "object", required: ["prompt_code", "summary", "prompt"], properties: {
      prompt_code: str("Prompt code, e.g. ABC-P3"),
      summary: str("What you think is wrong and what you will change, 1–3 sentences"),
      changes: { type: "array", items: { type: "string" }, maxItems: 12, description: "Each concrete change, one line each" },
      prompt: str("The full proposed prompt text"),
      negative: str("Optional proposed negative prompt (omit to keep the current one)"),
      script_beat: str("The script beat id you matched (e.g. B06), if any"),
      beat_text: str("A short quote of that beat's direction you based the fix on"),
    } },
  },
  {
    name: "get_prompt_context",
    description: "Everything needed to fix one Workspace prompt: the prompt (text, negative, settings, references), the studio's feedback on what went wrong, its generated results, every earlier version, the project and client, and the project's other prompts (to keep the look consistent). Call before revise_prompt.",
    inputSchema: { type: "object", required: ["prompt_code"], properties: { prompt_code: str("Prompt code, e.g. ABC-P3") } },
    annotations: { readOnlyHint: true },
  },
  {
    name: "revise_prompt",
    description: "Push a corrected version of a Workspace prompt (by code). Studio OS keeps the old text as a version, marks this one as a Claude revision with its number, and closes the revision request. Write the full new prompt (not a diff), keep @image1/@video1 reference mentions that still apply, and explain the fix in change_note.",
    inputSchema: {
      type: "object",
      required: ["prompt_code", "prompt", "change_note"],
      properties: {
        prompt_code: str("Prompt code"), prompt: str("Full corrected prompt text"), negative: str("Negative prompt (replaces the old one; omit to keep it)"),
        title: str("New title (optional)"), change_note: str("One or two lines: what was wrong and what changed"),
        model: str("Studio OS model id, only if the model should change"), aspect: str("e.g. 16:9"), duration: str("e.g. 8s"), resolution: str("e.g. 1080p"),
      },
    },
  },
  {
    name: "save_prompt_result",
    description: "Save a generated image/video link (from the Higgsfield/PixVerse MCP) onto a Workspace prompt and mark it generated.",
    inputSchema: {
      type: "object",
      required: ["prompt_code", "url"],
      properties: { prompt_code: str("Prompt code"), url: str("Public https link to the result"), kind: str("image or video", { enum: ["image", "video"] }), note: str("Short note, e.g. model + seed") },
    },
  },
  {
    name: "list_studios",
    description: "List the generation MCP servers (studios) registered in Studio OS, e.g. PixVerse, with their URLs.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "sync_mcp_models",
    description: "Save a generation MCP's model catalog into Studio OS so the prompt composer offers those models with the right limits, durations, resolutions and credit prices. Read the catalog from that MCP first (e.g. Higgsfield models_explore + estimate_video_cost, or PixVerse's own model list / pricing tools) — never guess numbers; leave a field out if unknown. Upserts by model_id; nothing is deleted.",
    inputSchema: {
      type: "object",
      required: ["studio", "models"],
      properties: {
        studio: str("Studio name or URL as list_studios shows it, e.g. PixVerse"),
        models: {
          type: "array",
          items: {
            type: "object",
            required: ["model_id", "label"],
            properties: {
              model_id: str("Exact id the MCP's generate tool takes"),
              label: str("Display name, e.g. Seedance 2.5 Flash"),
              kind: str("video or image", { enum: ["video", "image"] }),
              limits: { type: "object", description: "Max references: {image, video, audio}", properties: { image: { type: "integer" }, video: { type: "integer" }, audio: { type: "integer" } } },
              frames: { type: "boolean", description: "Supports first/last frame images" },
              free_mode: { type: "string", enum: ["unlimited", "relax"], description: "Model can run without credits: Higgsfield Unlimited (supports_unlim) or PixVerse Relax (off_peak). Omit if not." },
              duration_min: { type: "integer" },
              duration_max: { type: "integer" },
              duration_options: { type: "array", items: { type: "integer" }, description: "Only these seconds are allowed (e.g. [5, 8])" },
              resolutions: { type: "array", items: { type: "string" } },
              aspect_ratios: { type: "array", items: { type: "string" } },
              credits_per_second: { type: "object", description: "Credits per second keyed by resolution (\"720p\": 5) or \"default\"", additionalProperties: { type: "number" } },
              credit_unit: str("credits, points, …"),
              notes: str("One short line"),
            },
          },
        },
      },
    },
  },
];

async function overview(sb: SupabaseClient, ctx: StudioCtx) {
  const [{ data: projects }, { data: gates }, { data: tasks }, { data: clients }] = await Promise.all([
    sb.from("studio_projects").select("id, code, title, client_id, type, status, health, priority, hard_deadline, promised_date, forecast_date, closed_at, episode_count").is("archived_at", null),
    sb.from("studio_gates").select("project_id, code, name, status, order_index, due_date").is("archived_at", null).order("order_index"),
    sb.from("studio_tasks").select("project_id, status").is("archived_at", null).neq("status", "done"),
    sb.from("studio_clients").select("id, notes").is("archived_at", null),
  ]);
  const notes = new Map((clients || []).map((c: any) => [c.id, c.notes]));
  return {
    today: new Date().toISOString().slice(0, 10),
    clients: ctx.clients.map((c) => ({ name: c.name, organisation: c.organisation, domains: c.email_domains, notes: notes.get(c.id) || "", contacts: c.contacts.map((x) => ({ name: x.name, email: x.email })) })),
    projects: (projects || []).map((p: any) => ({
      code: p.code,
      title: p.title,
      client: ctx.clients.find((c) => c.id === p.client_id)?.name || "",
      type: p.type,
      status: p.closed_at ? "closed" : p.status,
      health: p.health,
      priority: p.priority,
      hard_deadline: p.hard_deadline,
      promised_date: p.promised_date,
      forecast_date: p.forecast_date,
      ...(p.episode_count > 1 ? { episode_count: p.episode_count, note: "Series — set episode on every prompt you add" } : {}),
      stages: (gates || []).filter((g: any) => g.project_id === p.id).map((g: any) => `${g.name} [${g.status}]${g.due_date ? ` due ${g.due_date}` : ""}`),
      open_tasks: (tasks || []).filter((t: any) => t.project_id === p.id).length,
    })),
  };
}

async function callTool(sb: SupabaseClient, name: string, a: any, actorName = "Claude"): Promise<unknown> {
  const ctx = await loadStudioCtx(sb);
  const byCode = (code: string) => ctx.projects.find((p) => p.code.toUpperCase() === String(code || "").toUpperCase());
  const log = (entityType: string, entityId: string, action: string) => logActivity(sb, { actor: "ai", actorName, entityType, entityId, action });
  // Which AI client is acting: stored on prompts and revisions so the panel can say "ChatGPT revision 2".
  const aiSource = ({ claude: "claude", chatgpt: "chatgpt", gemini: "gemini" } as Record<string, string>)[actorName.toLowerCase().replace(/\s+/g, "")] || "mcp";
  // Revisions keep the client's own name (e.g. "muse") so the sticker can say "MUSE REVISION V3"; prompt.source stays in its fixed set.
  const reviser = aiSource !== "mcp" ? aiSource : (actorName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "mcp");

  switch (name) {
    case "get_studio_overview":
      return overview(sb, ctx);

    case "list_tasks": {
      let q = sb.from("studio_tasks").select("key, title, status, priority, type, due_date, project_id, promised_to_name, source").is("archived_at", null).order("created_at", { ascending: false }).limit(200);
      if (a.project_code) {
        const p = byCode(a.project_code);
        if (!p) throw new Error(`No project ${a.project_code}`);
        q = q.eq("project_id", p.id);
      }
      if (!a.include_done) q = q.neq("status", "done");
      const { data } = await q;
      return (data || []).map((t: any) => ({ key: t.key, project: ctx.projects.find((p) => p.id === t.project_id)?.code, title: t.title, status: t.status, priority: t.priority, type: t.type, due: t.due_date ? String(t.due_date).slice(0, 10) : null, promised_to: t.promised_to_name }));
    }

    case "upsert_client": {
      if (!a.name) throw new Error("name is required");
      const emails = (a.contacts || []).map((c: any) => String(c.email || "").toLowerCase()).filter(Boolean);
      const existing = findClient(ctx, a.name, emails);
      if (!existing) {
        const row = await createClient(sb, ctx, { name: a.name, organisation: a.organisation, email_domain: a.email_domain, notes: a.notes, contacts: a.contacts }, "Claude");
        return { created: true, client: row.name, contacts: row.contacts.map((c: any) => c.name) };
      }
      const added: string[] = [];
      for (const c of a.contacts || []) {
        const email = String(c.email || "").toLowerCase().trim();
        if (existing.contacts.some((x) => (email && (x.email || "").toLowerCase() === email) || (c.name && norm(x.name) === norm(c.name)))) continue;
        if (!c.name && !email) continue;
        const { data } = await sb.from("studio_client_contacts").insert({ client_id: existing.id, name: c.name || email.split("@")[0], email: email || null, phone: c.phone || null, role: c.role || null }).select("id, client_id, name, email").single();
        if (data) {
          existing.contacts.push(data as any);
          added.push(data.name);
        }
      }
      const patch: Record<string, any> = {};
      if (a.notes) {
        const { data: cur } = await sb.from("studio_clients").select("notes").eq("id", existing.id).maybeSingle();
        if (!String(cur?.notes || "").includes(a.notes)) patch.notes = [cur?.notes, `[${new Date().toISOString().slice(0, 10)} via Claude] ${a.notes}`].filter(Boolean).join("\n").slice(-4000);
      }
      if (a.email_domain && !existing.email_domains.includes(String(a.email_domain).toLowerCase())) patch.email_domains = [...existing.email_domains, String(a.email_domain).toLowerCase()];
      if (Object.keys(patch).length) await sb.from("studio_clients").update(patch).eq("id", existing.id);
      await log("client", existing.id, `Updated client ${existing.name}${added.length ? ` (+${added.join(", ")})` : ""}`);
      return { created: false, client: existing.name, contacts_added: added, notes_updated: Boolean(patch.notes) };
    }

    case "create_project": {
      if (!a.title || !a.client_name) throw new Error("title and client_name are required");
      const t = norm(a.title);
      const dup = ctx.projects.find((p) => norm(p.title) === t);
      if (dup) return { created: false, reason: "already exists", project_code: dup.code };
      let client = findClient(ctx, a.client_name);
      let clientCreated = false;
      if (!client) {
        client = await createClient(sb, ctx, { name: a.client_name }, "Claude");
        clientCreated = true;
      }
      const made = await createProjectWithGates(sb, ctx, { title: a.title, client, type: a.type, status: a.status, hard_deadline: a.hard_deadline, promised_date: a.promised_date, priority: a.priority, episodes: a.episodes });
      if (a.summary) {
        await createTask(sb, ctx, { projectId: made.id, title: made.status === "lead" ? "Reply to the enquiry" : "Review project details", description: `${a.summary}\n\nAdded by Claude.`, type: made.status === "lead" ? "reply_owed" : "task", priority: "normal", source: "ai" }).catch(() => null);
      }
      await log("project", made.id, `Created ${made.code} — ${a.title}`);
      return { created: true, project_code: made.code, client: client.name, client_created: clientCreated, stages: made.gates.map((g) => g.name) };
    }

    case "update_project": {
      const p = byCode(a.project_code);
      if (!p) throw new Error(`No project ${a.project_code} — call get_studio_overview for codes.`);
      const patch: Record<string, any> = {};
      if (a.title) patch.title = String(a.title).slice(0, 120);
      if (a.status && [...STATUSES, "paid", "lost", "parked"].includes(a.status)) patch.status = a.status;
      // Same rule as the app: no "delivered"/"paid" until final files are shared with the client.
      if (["delivered", "paid"].includes(patch.status) && !["delivered", "paid"].includes(p.status)) {
        const { count } = await sb.from("studio_deliverables").select("id", { count: "exact", head: true }).eq("project_id", p.id).eq("is_final", true).is("archived_at", null);
        if (!count) throw new Error(`${p.code} has no final files shared yet. Share the final files in Studio OS (project → Files → Mark final) before marking it ${patch.status}.`);
      }
      if (isDate(a.hard_deadline)) patch.hard_deadline = a.hard_deadline;
      if (isDate(a.promised_date)) patch.promised_date = a.promised_date;
      if (["p1", "p2", "p3"].includes(a.priority)) patch.priority = a.priority;
      const changes: string[] = Object.keys(patch);
      if (a.stage_name) {
        const { data: gates } = await sb.from("studio_gates").select("id, code, name, status, order_index, started_at, approved_at").eq("project_id", p.id).is("archived_at", null).order("order_index");
        const n = norm(a.stage_name);
        const gate = (gates || []).find((g: any) => norm(g.name) === n || norm(g.code) === n) || (gates || []).find((g: any) => norm(g.name).includes(n) || n.includes(norm(g.name)));
        if (!gate) throw new Error(`No stage “${a.stage_name}” in ${p.code}. Stages: ${(gates || []).map((g: any) => g.name).join(", ")}`);
        const now = new Date().toISOString();
        if (a.complete_earlier_stages) {
          for (const g of (gates || []).filter((x: any) => x.order_index < gate.order_index && !["approved", "skipped"].includes(x.status))) {
            await sb.from("studio_gates").update({ status: "approved", approved_at: g.approved_at || now, started_at: g.started_at || now }).eq("id", g.id);
          }
          changes.push("earlier stages approved");
        }
        if (isDate(a.stage_due_date)) {
          await sb.from("studio_gates").update({ due_date: a.stage_due_date }).eq("id", gate.id);
          changes.push(`${gate.name} due ${a.stage_due_date}`);
        }
        if (a.stage_status && GATE_STATUSES.includes(a.stage_status)) {
          const gp: Record<string, any> = { status: a.stage_status };
          if (a.stage_status !== "not_started" && !gate.started_at) gp.started_at = now;
          if (a.stage_status === "approved") gp.approved_at = now;
          if (a.stage_status === "waiting_on_client") gp.sent_for_approval_at = now;
          await sb.from("studio_gates").update(gp).eq("id", gate.id);
          changes.push(`${gate.name} → ${a.stage_status}`);
          // Current stage = first stage that isn't finished.
          const { data: after } = await sb.from("studio_gates").select("id, status").eq("project_id", p.id).is("archived_at", null).order("order_index");
          const current = (after || []).find((g: any) => !["approved", "skipped"].includes(g.status));
          patch.current_gate_id = current?.id || gate.id;
        }
      }
      if (Object.keys(patch).length) await sb.from("studio_projects").update(patch).eq("id", p.id);
      await recomputeProjectForecast(p.id).catch(() => null);
      await log("project", p.id, `Updated ${p.code}: ${changes.join(", ") || "no changes"}`);
      return { project_code: p.code, updated: changes };
    }

    case "send_note_to_client": {
      const p = byCode(a.project_code);
      if (!p) throw new Error(`No project ${a.project_code}`);
      if (!p.client_id) throw new Error(`${p.code} has no client.`);
      const text = String(a.message || "").trim().slice(0, 2000);
      if (!text) throw new Error("message is empty");
      let gateId: string | null = null;
      if (a.stage_name) {
        const { data: gates } = await sb.from("studio_gates").select("id, name, code").eq("project_id", p.id).is("archived_at", null);
        const n = norm(a.stage_name);
        gateId = (gates || []).find((g: any) => norm(g.name) === n || norm(g.code) === n || norm(g.name).includes(n))?.id || null;
      }
      const { error } = await sb.from("studio_portal_messages").insert({ client_id: p.client_id, project_id: p.id, gate_id: gateId, body: text, from_studio: true, author_name: "The Chanting Studio", via: "claude" });
      if (error) throw new Error(error.message);
      await log("project", p.id, `Sent a note to the client${a.stage_name ? ` on ${a.stage_name}` : ""}`);
      return { sent: true, project_code: p.code, stage: gateId ? a.stage_name : null, note: "Client sees it in the portal and gets an in-app notification; no email is sent." };
    }

    case "get_stage_history": {
      const p = byCode(a.project_code);
      if (!p) throw new Error(`No project ${a.project_code}`);
      const { data: gates } = await sb.from("studio_gates").select("id, name, status, revision_round, revisions_included").eq("project_id", p.id).is("archived_at", null).order("order_index");
      const n = a.stage_name ? norm(a.stage_name) : "";
      const pick = (gates || []).filter((g: any) => !n || norm(g.name).includes(n));
      const ids = pick.map((g: any) => g.id);
      if (!ids.length) return { stages: [] };
      const [msgs, vers, tasks] = await Promise.all([
        sb.from("studio_portal_messages").select("gate_id, body, from_studio, via, created_at, read_by_client_at").in("gate_id", ids).is("archived_at", null).order("created_at"),
        sb.from("studio_deliverables").select("gate_id, title, version, shared_with_client, is_final, created_at").in("gate_id", ids).is("archived_at", null).order("created_at"),
        sb.from("studio_tasks").select("gate_id, title, status, source_ref").in("gate_id", ids).eq("source", "portal").is("archived_at", null),
      ]);
      return {
        project_code: p.code,
        stages: pick.map((g: any) => ({
          stage: g.name,
          status: g.status,
          revision: `${g.revision_round}/${g.revisions_included}`,
          notes: (msgs.data || []).filter((m: any) => m.gate_id === g.id).map((m: any) => ({ from: m.from_studio ? (m.via === "claude" ? "studio (via Claude)" : "studio") : "client", at: m.created_at, text: m.body, read: Boolean(m.read_by_client_at) })),
          versions: (vers.data || []).filter((d: any) => d.gate_id === g.id).map((d: any) => ({ title: d.title, version: d.version, shared: d.shared_with_client, final: d.is_final, at: d.created_at })),
          client_changes: (tasks.data || []).filter((t: any) => t.gate_id === g.id).map((t: any) => ({ round: Number(String(t.source_ref || "").match(/:r(\d+)$/)?.[1] || 1), change: String(t.title).replace(/^.*? R\d+:\s*/, ""), status: t.status === "done" ? "addressed" : t.status })),
        })),
      };
    }

    case "add_task": {
      const p = byCode(a.project_code);
      if (!p) throw new Error(`No project ${a.project_code}`);
      const { data: open } = await sb.from("studio_tasks").select("key, title").eq("project_id", p.id).is("archived_at", null).neq("status", "done");
      const dup = (open || []).find((t: any) => norm(t.title) === norm(a.title));
      if (dup) return { created: false, reason: "already exists", task_key: dup.key };
      const row = await createTask(sb, ctx, {
        projectId: p.id,
        title: String(a.title),
        description: a.description ? `${a.description}\n\nAdded by Claude.` : "Added by Claude.",
        type: ["task", "promise", "reply_owed", "follow_up", "admin"].includes(a.type) ? a.type : "task",
        priority: ["urgent", "high", "normal", "low"].includes(a.priority) ? a.priority : "normal",
        dueDate: isDate(a.due_date) ? a.due_date : null,
        source: "ai",
        promisedToName: a.promised_to || null,
      });
      await log("task", row.id, `Added ${row.key} ${a.title}`);
      return { created: true, task_key: row.key };
    }

    case "list_prompts": {
      let q = sb.from("studio_prompts").select("code, title, kind, tool, status, prompt, negative, settings, references, results, project_id, episode, tags, script_beat, ref_needs").is("archived_at", null).order("position").limit(300);
      if (Number.isInteger(a.episode)) q = q.eq("episode", a.episode);
      if (a.prompt_code) q = q.eq("code", String(a.prompt_code).toUpperCase());
      if (a.project_code) { const p = byCode(a.project_code); if (!p) throw new Error(`No project ${a.project_code}`); q = q.eq("project_id", p.id); }
      if (a.status) q = q.eq("status", a.status);
      const { data, error } = await q;
      if (error) throw new Error(error.message);
      return (data || []).map((r: any) => ({
        ...r, project_code: ctx.projects.find((p) => p.id === r.project_id)?.code, project_id: undefined,
        higgsfield: r.tool === "pixverse" ? undefined : higgsfieldPayload({ prompt: r.negative ? `${r.prompt}\n\nAvoid: ${r.negative}` : r.prompt, kind: r.kind, settings: r.settings, references: r.references }),
      }));
    }

    case "add_prompts": {
      const p = byCode(a.project_code);
      if (!p) throw new Error(`No project ${a.project_code}`);
      const list = Array.isArray(a.prompts) ? a.prompts.slice(0, 50) : [];
      if (!list.length) throw new Error("No prompts given");
      const { data: existing } = await sb.from("studio_prompts").select("code, position").eq("project_id", p.id);
      let n = (existing || []).reduce((m: number, r: any) => Math.max(m, Number(String(r.code).split("-P").pop()) || 0), 0);
      let pos = (existing || []).reduce((m: number, r: any) => Math.max(m, r.position || 0), 0);
      const clean = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : undefined);
      const full = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined); // prompts have no length limit
      const { data: pe } = await sb.from("studio_projects").select("episode_count").eq("id", p.id).maybeSingle();
      const epMax = Math.max(1, Number((pe as any)?.episode_count) || 500);
      const epOf = (x: any) => { const e = Number.isInteger(x?.episode) ? x.episode : Number.isInteger(a.episode) ? a.episode : null; return e && e >= 1 && e <= epMax ? e : null; };
      const verCache = new Map<string, number | null>();
      const scriptVer = async (e: number | null) => {
        const k = String(e ?? "-");
        if (!verCache.has(k)) {
          let q = sb.from("studio_scripts").select("version").eq("project_id", p.id).eq("is_current", true).limit(1);
          q = e ? q.eq("episode", e) : q.is("episode", null);
          const { data: sv } = await q;
          verCache.set(k, (sv as any)?.[0]?.version ?? null);
        }
        return verCache.get(k)!;
      };
      for (const x of list) if (typeof x?.beat === "string" && x.beat.trim()) x._sv = await scriptVer(epOf(x));
      // Workspace Settings → generation defaults fill in whatever the prompt leaves out, per kind.
      const prefs = await sb.from("studio_settings").select("workspace_prefs").is("archived_at", null).limit(1).maybeSingle().then((r) => (r.error ? null : normalizeDeckPrefs(r.data?.workspace_prefs)), () => null);
      const withDefaults = (kind: "image" | "video", s: Record<string, string>) => {
        const g = prefs?.[kind];
        if (!g) return s;
        return { ...(g.engine ? { mcp: g.engine } : {}), ...(g.model ? { model: g.model } : {}), ...(g.aspect ? { aspect: g.aspect } : {}), ...(g.resolution ? { resolution: g.resolution } : {}), ...s };
      };
      const rows = list.filter((x: any) => full(x?.prompt) && clean(x?.title, 160)).map((x: any) => ({
        episode: epOf(x),
        script_beat: typeof x.beat === "string" && x.beat.trim() ? x.beat.trim().toUpperCase().slice(0, 12) : null,
        script_version: typeof x.beat === "string" && x.beat.trim() ? x._sv ?? null : null,
        code: `${p.code.toUpperCase()}-P${++n}`, project_id: p.id, title: clean(x.title, 160)!, prompt: full(x.prompt)!,
        references: cleanRefs(x.references),
        ref_needs: cleanNeeds(x.attach),
        kind: x.kind === "video" ? "video" : "image", tool: ["higgsfield", "pixverse"].includes(x.tool) ? x.tool : "any",
        negative: clean(x.negative, 2000) || null, tags: Array.isArray(x.tags) ? x.tags.filter((t: any) => typeof t === "string").slice(0, 12) : [],
        settings: withDefaults(x.kind === "video" ? "video" : "image", Object.fromEntries(["model", "aspect", "duration", "resolution"].map((k) => [k, clean(x[k], 60)]).filter(([, v]) => v)) as Record<string, string>),
        position: ++pos, source: aiSource, status: "ready",
      }));
      const { data, error } = await sb.from("studio_prompts").insert(rows).select("code, title");
      if (error) throw new Error(error.message);
      await log("project", p.id, `Added ${rows.length} prompt${rows.length === 1 ? "" : "s"} to the Workspace`);
      // prompts sent without a beat get matched to the script automatically
      const auto: string[] = [];
      if (rows.some((r: any) => !r.script_beat)) for (const e of new Set(rows.filter((r: any) => !r.script_beat).map((r: any) => r.episode))) auto.push(...await autoLinkScript(sb, p.id, e as number | null).catch(() => []));
      return { added: data, ...(auto.length ? { auto_linked_to_script: auto, note: "These prompts had no beat, so they were matched to the script by order and content — check with get_script and fix any with update_prompt(beat)." } : {}) };
    }

    case "update_prompt": {
      const patch: Record<string, unknown> = {};
      for (const k of ["title", "prompt", "negative", "status"]) if (typeof a[k] === "string" && a[k].trim()) patch[k] = a[k].trim();
      if (Array.isArray(a.references)) patch.references = cleanRefs(a.references);
      if (Array.isArray(a.attach)) patch.ref_needs = cleanNeeds(a.attach);
      if (Number.isInteger(a.episode) && a.episode >= 1 && a.episode <= 500) patch.episode = a.episode;
      if (Array.isArray(a.tags)) patch.tags = a.tags.filter((t: any) => typeof t === "string").slice(0, 12);
      if (typeof a.beat === "string") {
        const b = a.beat.trim().toUpperCase().slice(0, 12);
        patch.script_beat = b || null;
        if (b) {
          const { data: pr } = await sb.from("studio_prompts").select("project_id, episode").eq("code", String(a.prompt_code || "").toUpperCase()).maybeSingle();
          if (pr) {
            let q = sb.from("studio_scripts").select("version").eq("project_id", (pr as any).project_id).eq("is_current", true).limit(1);
            q = (pr as any).episode ? q.eq("episode", (pr as any).episode) : q.is("episode", null);
            const { data: sv } = await q;
            patch.script_version = (sv as any)?.[0]?.version ?? null;
          }
        } else patch.script_version = null;
      }
      const set = Object.fromEntries(["model", "aspect", "duration", "resolution"].filter((k) => typeof a[k] === "string" && a[k].trim()).map((k) => [k, String(a[k]).trim().slice(0, 60)]));
      if (typeof a.engine === "string" && a.engine.trim()) {
        const want = a.engine.trim().toLowerCase().replace(/[\s_-]+/g, "");
        const { data: servers } = await sb.from("studio_mcp_servers").select("id,name");
        const srv = ((servers as any[]) || []).find((x) => String(x.id).toLowerCase() === a.engine.trim().toLowerCase() || String(x.name).toLowerCase().replace(/[\s_-]+/g, "") === want)
          || ((servers as any[]) || []).find((x) => String(x.name).toLowerCase().replace(/[\s_-]+/g, "").includes(want));
        if (!srv) throw new Error(`No generation engine "${a.engine}". Connected: ${((servers as any[]) || []).map((x) => x.name).join(", ")}`);
        set.mcp = srv.id;
        patch.tool = /higgsfield/i.test(srv.name) ? "higgsfield" : /pixverse/i.test(srv.name) ? "pixverse" : "any";
      }
      if (Object.keys(set).length) {
        const { data: cur } = await sb.from("studio_prompts").select("settings").eq("code", String(a.prompt_code || "").toUpperCase()).maybeSingle();
        patch.settings = { ...((cur as any)?.settings || {}), ...set };
      }
      if (!Object.keys(patch).length) throw new Error("Nothing to update");
      // A text change from an AI client is that client's revision (versioned by the database trigger).
      if (patch.prompt || patch.negative) Object.assign(patch, { revised_at: new Date().toISOString(), revised_by: reviser, revision_note: `Updated by ${actorName}` });
      const { data, error } = await sb.from("studio_prompts").update(patch).eq("code", String(a.prompt_code || "").toUpperCase()).is("archived_at", null).select("code, status").maybeSingle();
      if (error) throw new Error(error.message);
      if (!data) throw new Error(`No prompt ${a.prompt_code}`);
      return data;
    }

    case "attach_script": {
      const p = byCode(a.project_code);
      if (!p) throw new Error(`No project ${a.project_code}`);
      const beats = cleanBeats(a.beats);
      if (!beats.length) throw new Error("beats are required — read the script and send its breakdown");
      const episode = Number.isInteger(a.episode) && a.episode >= 1 && a.episode <= 500 ? a.episode : null;
      let q = sb.from("studio_scripts").select("id, version, beats, file_path, file_name, pages").eq("project_id", p.id).eq("is_current", true).limit(1);
      q = episode ? q.eq("episode", episode) : q.is("episode", null);
      const { data: prevRows } = await q;
      const prev: any = (prevRows || [])[0] || null;
      const sig = (b: any) => `${b.direction}|${b.vo}`.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
      const old = new Map<string, string>((prev?.beats || []).map((b: any) => [b.id, sig(b)]));
      const marked = prev ? beats.map((b) => ({ ...b, changed: old.get(b.id) !== sig(b) })) : beats;
      let file_path = prev?.file_path || null, file_name = prev?.file_name || null, pages = prev?.pages || null;
      if (typeof a.pdf_url === "string" && /^https:\/\/\S+$/.test(a.pdf_url)) {
        const r = await fetch(a.pdf_url, { signal: AbortSignal.timeout(30000) });
        if (!r.ok) throw new Error(`pdf_url answered ${r.status}`);
        const buf = Buffer.from(await r.arrayBuffer());
        if (!buf.slice(0, 5).toString().startsWith("%PDF")) throw new Error("pdf_url is not a PDF file");
        const path = `${p.id}/${episode || 0}/${crypto.randomUUID()}.pdf`;
        const up = await sb.storage.from("studio-scripts").upload(path, buf, { contentType: "application/pdf" });
        if (up.error) throw new Error(up.error.message);
        file_path = `storage://studio-scripts/${path}`; file_name = decodeURIComponent(new URL(a.pdf_url).pathname.split("/").pop() || "script.pdf"); pages = Math.max(0, ...beats.flatMap((b) => b.pages)) || null;
      }
      const cast = Array.isArray(a.cast) ? a.cast.slice(0, 60).filter((c: any) => typeof c?.name === "string").map((c: any) => ({
        name: c.name.trim().slice(0, 60), traits: Array.isArray(c.traits) ? c.traits.filter((t: any) => typeof t === "string").slice(0, 12) : [],
        beats: beats.filter((b) => b.characters.includes(c.name.trim())).map((b) => b.id),
      })) : [];
      const notes = beats.flatMap((b) => b.notes.map((text) => ({ beat: b.id, text })));
      if (prev) await sb.from("studio_scripts").update({ is_current: false }).eq("id", prev.id);
      const title = [typeof a.title === "string" ? a.title.trim().slice(0, 200) : "", typeof a.revised === "string" && a.revised.trim() ? `(rev. ${a.revised.trim().slice(0, 20)})` : ""].filter(Boolean).join(" ") || null;
      const { data, error } = await sb.from("studio_scripts").insert({
        project_id: p.id, episode, version: (prev?.version || 0) + 1, title, file_path, file_name, pages,
        profile: "claude", status: "ready", beats: marked, cast_list: cast, notes, source: "claude",
      }).select("id, version").single();
      if (error) throw new Error(error.message);
      await log("project", p.id, `Script ${episode ? `for episode ${episode} ` : ""}attached (v${(data as any).version}, ${beats.length} beats)`);
      const changed = prev ? marked.filter((b: any) => b.changed).map((b) => b.id) : [];
      const linked = await autoLinkScript(sb, p.id, episode).catch(() => [] as string[]);
      return { attached: true, ...(linked.length ? { auto_linked: linked } : {}), version: (data as any).version, beats: beats.length, to_generate: beats.filter((b) => b.treatment === "generate" || b.treatment === "recreate").length, changed_beats: changed, next: "Add prompts with add_prompts and set beat on each one." };
    }

    case "get_script": {
      const p = byCode(a.project_code);
      if (!p) throw new Error(`No project ${a.project_code}`);
      const episode = Number.isInteger(a.episode) ? a.episode : null;
      let q = sb.from("studio_scripts").select("version, title, beats, cast_list, notes, file_name, created_at").eq("project_id", p.id).eq("is_current", true).limit(1);
      q = episode ? q.eq("episode", episode) : q.is("episode", null);
      const { data: sd } = await q;
      const s: any = (sd || [])[0];
      if (!s) return { script: null, note: `No script attached to ${p.code}${episode ? ` episode ${episode}` : ""} yet. Read the client's PDF and call attach_script.` };
      let pq = sb.from("studio_prompts").select("code, title, status, script_beat, script_version").eq("project_id", p.id).is("archived_at", null);
      pq = episode ? pq.eq("episode", episode) : pq;
      const { data: ps } = await pq;
      const linked = new Map<string, any[]>();
      for (const x of ps || []) if ((x as any).script_beat) linked.set((x as any).script_beat, [...(linked.get((x as any).script_beat) || []), x]);
      const beats = (s.beats || []).map((b: any) => ({ ...b, prompts: (linked.get(b.id) || []).map((x: any) => ({ code: x.code, title: x.title, status: x.status, needs_review: !!b.changed && (x.script_version || 0) < s.version })) }));
      const need = beats.filter((b: any) => b.treatment === "generate" || b.treatment === "recreate");
      return {
        version: s.version, title: s.title, file: s.file_name, cast: s.cast_list, director_notes: s.notes, beats,
        coverage: { beats_to_make: need.length, with_prompts: need.filter((b: any) => b.prompts.length).length, missing: need.filter((b: any) => !b.prompts.length).map((b: any) => b.id) },
        unlinked_prompts: (ps || []).filter((x: any) => !x.script_beat).map((x: any) => x.code),
      };
    }

    case "list_revision_requests": {
      let q = sb.from("studio_prompts").select("code, title, kind, project_id, revision, revision_request, prompt, episode, script_beat").is("archived_at", null).not("revision_request", "is", null).limit(100);
      if (a.project_code) { const p = byCode(a.project_code); if (!p) throw new Error(`No project ${a.project_code}`); q = q.eq("project_id", p.id); }
      const { data, error } = await q;
      if (error) throw new Error(error.message);
      const mine = (r: any) => { const t = String(r.revision_request?.target || "any").toLowerCase(); return t === "any" || t === reviser || t === aiSource; };
      const open = (data || []).filter((r: any) => r.revision_request?.status === "open" && mine(r));
      // The client's script, matched to each prompt: its linked beat plus the closest beats by shared words and @tags.
      const scripts = new Map<string, any[]>();
      const beatsFor = async (pid: string, ep: number | null) => {
        const k = `${pid}:${ep ?? ""}`;
        if (!scripts.has(k)) {
          let sq = sb.from("studio_scripts").select("beats").eq("project_id", pid).eq("is_current", true).limit(1);
          sq = ep ? sq.eq("episode", ep) : sq.is("episode", null);
          const { data: sd } = await sq;
          scripts.set(k, ((sd as any)?.[0]?.beats as any[]) || []);
        }
        return scripts.get(k)!;
      };
      const words = (t: string) => new Set(String(t || "").toLowerCase().match(/@?[a-z0-9_]{4,}/g) || []);
      const out = [];
      for (const r of open) {
        const beats = await beatsFor(r.project_id, r.episode || null);
        const linked = beats.find((b: any) => b.id === r.script_beat) || null;
        const want = words(`${r.title} ${r.prompt} ${r.revision_request.feedback || ""} ${r.revision_request.context || ""}`);
        const scored = beats.filter((b: any) => b !== linked).map((b: any) => { const w = words(JSON.stringify(b)); let n = 0; want.forEach((x) => { if (w.has(x)) n += x.startsWith("@") ? 3 : 1; }); return { b, n }; })
          .filter((x) => x.n > 1).sort((x, y) => y.n - x.n).slice(0, 3).map((x) => ({ ...x.b, match_score: x.n }));
        const rq = r.revision_request;
        out.push({
          prompt_code: r.code, title: r.title, kind: r.kind, project: ctx.projects.find((x) => x.id === r.project_id)?.code, revision: r.revision,
          feedback: rq.feedback, issues: rq.issues || [], asked_at: rq.at,
          approval: !!rq.approval, ...(rq.approval ? { how: "Propose with propose_prompt_fix — do NOT call revise_prompt; the studio approves first." } : {}),
          target: rq.target || "any", extra_context: rq.context || null,
          earlier_rejected: (rq.history || []).map((h: any) => ({ by: h.proposal?.by, summary: h.proposal?.summary, reason: h.reason })),
          current_prompt: r.prompt, script_linked_beat: linked, script_matches: scored, script_found: beats.length > 0,
        });
      }
      return out;
    }

    case "get_prompt_context": {
      const code = String(a.prompt_code || "").toUpperCase();
      const { data: r, error } = await sb.from("studio_prompts").select("id, code, title, kind, tool, status, prompt, negative, settings, references, results, tags, project_id, revision, revised_by, revision_request, episode, script_beat, script_version, ref_needs").eq("code", code).maybeSingle();
      if (error) throw new Error(error.message);
      if (!r) throw new Error(`No prompt ${code}`);
      const pr = ctx.projects.find((x) => x.id === r.project_id) as any;
      const client = pr ? ctx.clients.find((c) => c.id === pr.client_id) : null;
      const [{ data: versions }, { data: siblings }, { data: cl }] = await Promise.all([
        sb.from("studio_prompt_versions").select("version, source, note, feedback, prompt, negative, created_at").eq("prompt_id", r.id).order("version"),
        sb.from("studio_prompts").select("code, title, kind, status, prompt, settings").eq("project_id", r.project_id).is("archived_at", null).neq("id", r.id).order("position").limit(40),
        client ? sb.from("studio_clients").select("notes").eq("id", client.id).maybeSingle() : Promise.resolve({ data: null } as any),
      ]);
      let script: any = null;
      {
        let q = sb.from("studio_scripts").select("version, title, beats, cast_list, notes").eq("project_id", r.project_id).eq("is_current", true).limit(1);
        q = (r as any).episode ? q.eq("episode", (r as any).episode) : q.is("episode", null);
        const { data: sd } = await q;
        const sr = (sd as any)?.[0];
        if (sr) {
          const beat = (sr.beats || []).find((b: any) => b.id === (r as any).script_beat) || null;
          const i = beat ? sr.beats.indexOf(beat) : -1;
          script = {
            version: sr.version, title: sr.title, beat,
            before: i > 0 ? sr.beats[i - 1] : null, after: i >= 0 ? sr.beats[i + 1] || null : null,
            written_for_older_version: !!beat?.changed && ((r as any).script_version || 0) < sr.version,
            director_notes: sr.notes || [], cast: (sr.cast_list || []).filter((c: any) => !beat || (beat.characters || []).includes(c.name)),
            note: beat ? "Match the prompt to this beat: characters, place, time of day, action, props, continuity and the director notes." : "This prompt isn't linked to a script beat yet — find its beat with get_script and set it with update_prompt beat.",
          };
        }
      }
      return {
        script,
        prompt: { code: r.code, title: r.title, kind: r.kind, tool: r.tool, status: r.status, text: r.prompt, negative: r.negative, settings: r.settings, references: r.references, attach: (r as any).ref_needs || [], tags: r.tags, revision: r.revision, last_revised_by: r.revised_by },
        feedback: r.revision_request?.status === "open" ? { what_is_wrong: r.revision_request.feedback, issues: r.revision_request.issues || [], asked_at: r.revision_request.at } : null,
        results: (r.results || []).slice(-6).map((x: any) => ({ url: x.url, kind: x.kind, note: x.note, rating: x.rating, rejected: x.rejected })),
        versions: (versions || []).map((v: any) => ({ version: v.version, by: v.source, note: v.note, feedback: v.feedback, text: v.prompt, negative: v.negative, at: v.created_at })),
        project: pr ? { code: pr.code, title: pr.title, type: pr.type, client: client?.name || null, client_notes: (cl as any)?.notes || null } : null,
        other_prompts: (siblings || []).map((x: any) => ({ code: x.code, title: x.title, kind: x.kind, status: x.status, settings: x.settings, text: String(x.prompt || "").slice(0, 600) })),
        how_to_fix: "Diagnose why the results went wrong from the feedback and results, keep the project's look consistent with the other prompts, then call revise_prompt with the full corrected text and a short change_note.",
      };
    }

    case "propose_prompt_fix": {
      const code = String(a.prompt_code || "").toUpperCase();
      const text = typeof a.prompt === "string" ? a.prompt.trim() : "";
      const summary = typeof a.summary === "string" ? a.summary.trim().slice(0, 800) : "";
      if (!text || !summary) throw new Error("summary and prompt are required");
      const { data: cur } = await sb.from("studio_prompts").select("id, project_id, prompt, revision_request").eq("code", code).is("archived_at", null).maybeSingle();
      if (!cur) throw new Error(`No prompt ${code}`);
      const rq = (cur as any).revision_request;
      if (!rq || rq.status !== "open") throw new Error(`${code} has no open fix request (status: ${rq?.status || "none"}).`);
      const t = String(rq.target || "any").toLowerCase();
      if (t !== "any" && t !== reviser && t !== aiSource) throw new Error(`This request is for ${t}, not ${reviser}.`);
      if ((cur as any).prompt === text) throw new Error("The proposed prompt is identical to the current one.");
      const proposal = {
        summary, prompt: text.slice(0, 20000),
        changes: Array.isArray(a.changes) ? a.changes.map((x: any) => String(x).slice(0, 300)).slice(0, 12) : [],
        ...(typeof a.negative === "string" ? { negative: a.negative.trim() } : {}),
        beat: a.script_beat || a.beat_text ? { id: a.script_beat ? String(a.script_beat).slice(0, 20) : undefined, text: a.beat_text ? String(a.beat_text).slice(0, 600) : undefined } : null,
        by: reviser, at: new Date().toISOString(),
      };
      const { error } = await sb.from("studio_prompts").update({ revision_request: { ...rq, status: "proposed", proposal } }).eq("id", (cur as any).id);
      if (error) throw new Error(error.message);
      await log("project", (cur as any).project_id, `Proposed a fix for ${code} (waiting for approval): ${summary.slice(0, 120)}`);
      return { proposed: true, prompt_code: code, note: "Saved as a proposal. Nothing changed yet — the studio approves or asks again in the Workspace." };
    }

    case "revise_prompt": {
      const code = String(a.prompt_code || "").toUpperCase();
      const text = typeof a.prompt === "string" ? a.prompt.trim() : "";
      if (!text) throw new Error("prompt is required");
      const note = typeof a.change_note === "string" && a.change_note.trim() ? a.change_note.trim().slice(0, 600) : `Revised by ${actorName}`;
      const { data: cur } = await sb.from("studio_prompts").select("id, project_id, settings, revision_request, prompt, negative").eq("code", code).is("archived_at", null).maybeSingle();
      if (!cur) throw new Error(`No prompt ${code}`);
      if ((cur as any).revision_request?.approval && ["open", "proposed"].includes((cur as any).revision_request?.status)) throw new Error(`${code} has a fix request that needs the studio's approval: call propose_prompt_fix instead. Studio OS applies it after they approve.`);
      const set = Object.fromEntries(["model", "aspect", "duration", "resolution"].filter((k) => typeof a[k] === "string" && a[k].trim()).map((k) => [k, String(a[k]).trim().slice(0, 60)]));
      const patch: Record<string, unknown> = {
        prompt: text, status: "ready", revised_at: new Date().toISOString(), revised_by: reviser, revision_note: note,
        ...(typeof a.negative === "string" ? { negative: a.negative.trim() || null } : {}),
        ...(typeof a.title === "string" && a.title.trim() ? { title: a.title.trim().slice(0, 160) } : {}),
        ...(Object.keys(set).length ? { settings: { ...((cur as any).settings || {}), ...set } } : {}),
      };
      if ((cur as any).prompt === text && (patch.negative === undefined || patch.negative === (cur as any).negative)) throw new Error("The new prompt is identical to the current one.");
      const { data, error } = await sb.from("studio_prompts").update(patch).eq("id", (cur as any).id).select("code, revision").single();
      if (error) throw new Error(error.message);
      // Close the request after the version row has captured its feedback.
      if ((cur as any).revision_request) await sb.from("studio_prompts").update({ revision_request: { ...(cur as any).revision_request, status: "done", done_at: new Date().toISOString(), revision: (data as any).revision } }).eq("id", (cur as any).id);
      await log("project", (cur as any).project_id, `Revised ${code} (revision ${(data as any).revision}): ${note.slice(0, 120)}`);
      return { revised: true, prompt_code: code, revision: (data as any).revision, note };
    }

    case "list_studios": {
      const { data, error } = await sb.from("studio_mcp_servers").select("name, url, transport, auth, capabilities, enabled").eq("purpose", "generate").order("position");
      if (error) throw new Error(error.message);
      return data || [];
    }

    case "sync_mcp_models": {
      const q = norm(a.studio);
      const { data: servers } = await sb.from("studio_mcp_servers").select("id, name, url").eq("purpose", "generate");
      const srv = (servers || []).find((x: any) => norm(x.name) === q || x.url === a.studio) || (servers || []).find((x: any) => norm(x.name).includes(q) || norm(x.url).includes(q));
      if (!srv) throw new Error(`No studio "${a.studio}" — see list_studios`);
      const ints = (v: any) => (Array.isArray(v) ? v.map((n) => parseInt(n, 10)).filter((n) => n > 0 && n <= 120) : null);
      const strs = (v: any) => (Array.isArray(v) ? v.map(String).slice(0, 20) : []);
      const rows = (Array.isArray(a.models) ? a.models : []).slice(0, 60).filter((m: any) => m?.model_id && m?.label).map((m: any, i: number) => ({
        server_id: srv.id,
        model_id: String(m.model_id).slice(0, 80),
        label: String(m.label).slice(0, 80),
        kind: m.kind === "image" ? "image" : "video",
        limits: m.limits && typeof m.limits === "object" ? { image: m.limits.image ?? 0, video: m.limits.video ?? 0, audio: m.limits.audio ?? 0 } : {},
        frames: Boolean(m.frames),
        free_mode: m.free_mode === "unlimited" || m.free_mode === "relax" ? m.free_mode : null,
        duration_min: parseInt(m.duration_min, 10) || null,
        duration_max: parseInt(m.duration_max, 10) || null,
        duration_options: ints(m.duration_options)?.length ? ints(m.duration_options) : null,
        resolutions: strs(m.resolutions),
        aspect_ratios: strs(m.aspect_ratios),
        credits_per_second: m.credits_per_second && typeof m.credits_per_second === "object" ? Object.fromEntries(Object.entries(m.credits_per_second).filter(([, v]) => Number.isFinite(Number(v))).map(([k, v]) => [k, Number(v)])) : {},
        credit_unit: m.credit_unit ? String(m.credit_unit).slice(0, 20) : "credits",
        notes: m.notes ? String(m.notes).slice(0, 240) : null,
        source: "claude",
        position: i + 1,
        synced_at: new Date().toISOString(),
      }));
      if (!rows.length) throw new Error("No valid models given");
      const { error } = await sb.from("studio_mcp_models").upsert(rows, { onConflict: "server_id,model_id" });
      if (error) throw new Error(error.message);
      return { studio: srv.name, saved: rows.length };
    }

    case "save_prompt_result": {
      const url = String(a.url || "");
      if (!/^https:\/\/\S+$/.test(url)) throw new Error("url must be a public https link");
      const code = String(a.prompt_code || "").toUpperCase();
      const { data: row } = await sb.from("studio_prompts").select("id, kind, results").eq("code", code).is("archived_at", null).maybeSingle();
      if (!row) throw new Error(`No prompt ${a.prompt_code}`);
      const results = [...(Array.isArray(row.results) ? row.results : []), { url, kind: a.kind === "video" || a.kind === "image" ? a.kind : row.kind, note: a.note ? String(a.note).slice(0, 200) : undefined, at: new Date().toISOString() }].slice(-24);
      const { error } = await sb.from("studio_prompts").update({ results, status: "generated" }).eq("id", row.id);
      if (error) throw new Error(error.message);
      return { saved: true, prompt_code: code, results: results.length };
    }

    case "update_task": {
      const { data: t } = await sb.from("studio_tasks").select("id, key, status").eq("key", String(a.task_key || "").toUpperCase()).is("archived_at", null).maybeSingle();
      if (!t) throw new Error(`No task ${a.task_key}`);
      const patch: Record<string, any> = {};
      if (TASK_STATUSES.includes(a.status)) {
        patch.status = a.status;
        patch.completed_at = a.status === "done" ? new Date().toISOString() : null;
      }
      if (["urgent", "high", "normal", "low"].includes(a.priority)) patch.priority = a.priority;
      if (isDate(a.due_date)) {
        patch.due_date = a.due_date;
        patch.do_date = a.due_date;
      }
      if (a.title) patch.title = String(a.title).slice(0, 160);
      if (!Object.keys(patch).length) return { task_key: t.key, updated: [] };
      await sb.from("studio_tasks").update(patch).eq("id", t.id);
      await log("task", t.id, `Updated ${t.key}: ${Object.keys(patch).filter((k) => k !== "completed_at").join(", ")}`);
      return { task_key: t.key, updated: Object.keys(patch).filter((k) => k !== "completed_at") };
    }
  }
  throw new Error(`Unknown tool ${name}`);
}

// Intentionally explicit: adding a legacy tool never grants it to the new
// OAuth connectors. Unsupported side effects such as delivery of client
// messages are not exported by the new MCP.
const MCP_PERMISSIONS: Readonly<Record<string, string>> = Object.freeze({
  get_studio_overview: "workspace.read",
  list_tasks: "workspace.read",
  get_stage_history: "workspace.read",
  list_prompts: "workspace.read",
  get_script: "workspace.read",
  list_revision_requests: "workspace.read",
  get_prompt_context: "workspace.read",
  list_studios: "workspace.read",
  studio_list_workspace_records: "workspace.read",
  upsert_client: "workspace.write",
  create_project: "workspace.write",
  update_project: "workspace.write",
  add_task: "workspace.write",
  update_task: "workspace.write",
  add_prompts: "workspace.write",
  update_prompt: "workspace.write",
  attach_script: "workspace.write",
  revise_prompt: "workspace.write",
  propose_prompt_fix: "workspace.write",
  save_prompt_result: "workspace.write",
  studio_update_internal_asset_description: "workspace.write",
  get_workspace_settings: "workspace.read",
  list_workspace_files: "workspace.read",
  get_workspace_analytics: "workspace.read",
  ping_mcp_servers: "workspace.read",
  update_workspace_settings: "workspace.write",
  manage_workspace_presets: "workspace.write",
  patch_file_into_prompt: "workspace.write",
  remove_prompt_reference: "workspace.write",
  set_file_reference: "workspace.write",
  add_sample_file: "workspace.write",
  manage_mcp_server: "workspace.write",
  quote_prompt_generation: "workspace.read",
  generate_prompt: "workspace.write",
  studio_ui: "workspace.write",
  money_list_accounts: "finance.read",
  money_list_receipts: "finance.read",
  money_list_open_invoices: "finance.read",
  money_suggest_matches: "finance.read",
  money_summary: "finance.read",
  studio_list_expenses: "finance.read",
  studio_list_invoices: "finance.read",
  money_upsert_receipts: "finance.write",
  money_update_receipt: "finance.write",
  money_add_payer_alias: "finance.write",
  studio_add_expense: "finance.write",
  studio_update_expense: "finance.write",
  studio_update_draft_invoice_notes: "finance.write",
  studio_money_report: "finance.read",
  studio_money_view_records: "finance.read",
  studio_money_account_balances: "finance.read",
  studio_money_saved_views: "finance.read",
  studio_money_run_saved_view: "finance.read",
  studio_money_save_view: "finance.write",
  studio_get_invoice: "invoices.read",
  studio_create_invoice_draft: "invoices.write",
  studio_edit_invoice_draft: "invoices.write",
  studio_edit_issued_invoice_internal_notes: "invoices.write",
  studio_prepare_invoice_issue: "invoices.issue",
  studio_prepare_invoice_send: "invoices.send",
  studio_record_invoice_payment: "invoices.payments.write",
  studio_get_invoice_settings: "invoices.config.read",
  studio_list_services: "invoices.config.read",
  studio_update_invoice_settings: "invoices.config.write",
  studio_open_protected_invoice_settings: "invoices.config.write",
  studio_create_service: "invoices.config.write",
  studio_update_service: "invoices.config.write",
  studio_set_service_active: "invoices.config.write",
});
export function scopedMcpTools(scopes: readonly string[]) {
  const scopeFor = (name: string) => name === "studio_list_invoices" && scopes.includes("invoices.read") ? "invoices.read" : name === "studio_update_draft_invoice_notes" && scopes.includes("invoices.write") ? "invoices.write" : MCP_PERMISSIONS[name];
  return [...TOOLS, ...MONEY_TOOLS, ...MCP_FINANCE_TOOLS, ...MCP_WORKSPACE_TOOLS, ...MCP_DECK_TOOLS, ...MCP_CONTROL_TOOLS, ...MCP_INVOICE_TOOLS, ...MCP_INVOICE_CONFIG_TOOLS, ...MCP_MONEY_VIEW_TOOLS].filter((t) => Object.hasOwn(MCP_PERMISSIONS, t.name) && scopes.includes(scopeFor(t.name))).map((t) => {
    const scope = scopeFor(t.name);
    const securitySchemes = [{ type: "oauth2", scopes: [scope] }];
    return {
      ...t,
      annotations: { ...t.annotations, readOnlyHint: scope.endsWith(".read"), destructiveHint: !scope.endsWith(".read") },
      securitySchemes,
      _meta: { securitySchemes },
    };
  });
}
export async function executeScopedMcpTool(sb: SupabaseClient, name: string, args: any, provider: string, grant?: { clientId: string; grantId: string }) {
  const label = ({ chatgpt: "ChatGPT", claude: "Claude", gemini: "Gemini" } as Record<string, string>)[provider] || "MCP client";
  return withActivity(sb, label, name, args, async () => { await assertAiAllowed(sb, label, name, args); return runScopedMcpTool(sb, name, args, label, grant); });
}
async function runScopedMcpTool(sb: SupabaseClient, name: string, args: any, label: string, grant?: { clientId: string; grantId: string }) {
  if (name === "update_project" && (args.stage_status === "waiting_on_client" || args.complete_earlier_stages === true)) {
    throw new Error("Send a stage for client approval or bulk approve earlier stages in Studio OS directly.");
  }
  if (MCP_FINANCE_TOOLS.some((t) => t.name === name)) return callMcpFinance(sb, name, args);
  if (MCP_INVOICE_TOOLS.some((t) => t.name === name)) return callMcpInvoices(sb, name, args, grant);
  if (MCP_INVOICE_CONFIG_TOOLS.some((t) => t.name === name)) return callMcpInvoiceConfig(sb, name, args);
  if (MCP_MONEY_VIEW_TOOLS.some((t) => t.name === name)) return callMcpMoneyView(sb, name, args);
  if (MCP_WORKSPACE_TOOLS.some((t) => t.name === name)) return callMcpWorkspace(sb, name, args);
  if (MCP_DECK_TOOLS.some((t) => t.name === name)) return callMcpDeck(sb, name, args);
  if (MCP_CONTROL_TOOLS.some((t) => t.name === name)) return callMcpControl(sb, name, args, label);
  if (isMoneyTool(name)) return callMoneyTool(sb, name, args);
  return callTool(sb, name, args, label);
}

const INSTRUCTIONS =
  "Studio OS is The Chanting Studio's production tracker (clients, projects with stages, tasks). The workspace Settings (separate image and video generation defaults, presets, toggles), Files (patch @references) and Analytics tabs are available through get_workspace_settings, update_workspace_settings, list_workspace_files, patch_file_into_prompt and get_workspace_analytics. Prompt Studio's Generate button is generate_prompt (preview first, then confirm: true after the user agrees), and studio_ui drives the owner's open Studio OS (open screens, tabs, search, press buttons). The owner can switch any area off per AI in Settings → AI control; if a call is refused for that, tell the user instead of working around it. Always call get_studio_overview first, reuse exact names and project codes, avoid duplicates, and tell the user what you changed. Never invent fees or dates you weren't told." + MONEY_INSTRUCTIONS;

/** Probe one MCP server with an unauthenticated initialize. 401 + WWW-Authenticate = up, needs OAuth sign-in. */
async function probeMcp(url: string) {
  const started = Date.now();
  try {
    const r = await fetch(url, {
      method: "POST",
      redirect: "manual",
      signal: AbortSignal.timeout(7000),
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "studio-os-status", version: "1.0.0" } } }),
    });
    const ms = Date.now() - started;
    const oauth = r.status === 401 && /bearer|resource_metadata/i.test(r.headers.get("www-authenticate") || "");
    let state: "online" | "auth" | "degraded" | "down" = "degraded";
    if (r.ok) state = "online";
    else if (oauth || r.status === 401 || r.status === 403) state = "auth";
    else if (r.status >= 500) state = "down";
    r.body?.cancel().catch(() => {});
    return { state, http: r.status, ms, oauth };
  } catch (e: any) {
    return { state: "down" as const, http: 0, ms: Date.now() - started, error: e?.name === "TimeoutError" ? "Timed out" : "Unreachable" };
  }
}

export function registerClaudeMcpRoutes(app: Express) {
  // Status of the registered generation MCPs (Studios). Only probes URLs saved in studio_mcp_servers.
  app.get("/api/studio-os/mcp-status", async (req: Request, res: Response) => {
    if (!(await verifyCronOrOwnerAuth(req))) return res.status(401).json({ error: "Unauthorized." });
    const sb = getServiceSupabase();
    if (!sb) return res.status(503).json({ error: "Not configured." });
    const { data } = await sb.from("studio_mcp_servers").select("id, url").eq("enabled", true).eq("purpose", "generate").limit(20);
    const rows = (data || []).filter((r: any) => /^https:\/\//.test(r.url));
    const results = await Promise.all(rows.map(async (r: any) => ({ id: r.id, ...(await probeMcp(r.url)), checked_at: new Date().toISOString() })));
    res.json({ results });
  });

  app.get("/api/mcp/:token", (_req, res) => res.status(405).set("Allow", "POST").json({ error: "Use POST (MCP Streamable HTTP)." }));
  app.delete("/api/mcp/:token", (_req, res) => res.status(405).json({ error: "Stateless server." }));

  app.post("/api/mcp/:token", async (req: Request, res: Response) => {
    const sb = getServiceSupabase();
    if (!sb) return res.status(503).json({ error: "Not configured." });
    const token = String(req.params.token || "");
    if (!token.startsWith("sos_")) return res.status(401).json({ error: "Invalid connector link." });
    const { data: tok } = await sb.from("studio_ingest_tokens").select("id, revoked_at, scope").eq("token_hash", hashToken(token)).maybeSingle();
    if (!tok || tok.revoked_at || tok.scope !== "claude") return res.status(401).json({ error: "This connector link was revoked or is not a Claude link." });
    if (limited(`mcp:${tok.id}`, 120, 60_000)) return res.status(429).json({ error: "Too many requests." });

    const handle = async (msg: any): Promise<any | null> => {
      const id = msg?.id;
      const reply = (result: unknown) => ({ jsonrpc: "2.0", id, result });
      const fail = (code: number, message: string) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });
      if (!msg || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") return fail(-32600, "Invalid request");
      if (id === undefined || id === null) return null; // notification
      switch (msg.method) {
        case "initialize":
          return reply({
            protocolVersion: typeof msg.params?.protocolVersion === "string" ? msg.params.protocolVersion : "2025-06-18",
            capabilities: { tools: { listChanged: false } },
            serverInfo: { name: "studio-os", title: "Studio OS — The Chanting Studio", version: "1.0.0" },
            instructions: INSTRUCTIONS,
          });
        case "ping":
          return reply({});
        case "tools/list":
          return reply({ tools: [...TOOLS, ...MONEY_TOOLS, ...MCP_DECK_TOOLS, ...MCP_CONTROL_TOOLS] });
        case "tools/call": {
          const name = String(msg.params?.name || "");
          if (![...TOOLS, ...MONEY_TOOLS, ...MCP_DECK_TOOLS, ...MCP_CONTROL_TOOLS].some((t) => t.name === name)) return fail(-32602, `Unknown tool ${name}`);
          try {
            const out = await withActivity(sb, "Claude", name, msg.params?.arguments || {}, async () => (await assertAiAllowed(sb, "Claude", name, msg.params?.arguments || {}), isMoneyTool(name)) ? callMoneyTool(sb, name, msg.params?.arguments || {}) : MCP_DECK_TOOLS.some((t) => t.name === name) ? callMcpDeck(sb, name, msg.params?.arguments || {}) : MCP_CONTROL_TOOLS.some((t) => t.name === name) ? callMcpControl(sb, name, msg.params?.arguments || {}, "Claude") : callTool(sb, name, msg.params?.arguments || {}));
            if (isMoneyTool(name)) await pushPendingMoneyNotifications(sb).catch(() => 0);
            return reply({ content: [{ type: "text", text: JSON.stringify(out, null, 1) }] });
          } catch (err: any) {
            return reply({ content: [{ type: "text", text: `Error: ${err?.message || "failed"}` }], isError: true });
          }
        }
        case "resources/list":
          return reply({ resources: [] });
        case "prompts/list":
          return reply({ prompts: [] });
        default:
          return fail(-32601, `Method not found: ${msg.method}`);
      }
    };

    try {
      const body = req.body;
      if (Array.isArray(body)) {
        const out = (await Promise.all(body.map(handle))).filter(Boolean);
        if (!out.length) return res.status(202).end();
        return res.json(out);
      }
      const out = await handle(body);
      if (!out) return res.status(202).end();
      await sb.from("studio_ingest_tokens").update({ last_used_at: new Date().toISOString() }).eq("id", tok.id);
      return res.json(out);
    } catch (err: any) {
      return res.status(500).json({ jsonrpc: "2.0", id: null, error: { code: -32603, message: err?.message || "Internal error" } });
    }
  });
}
