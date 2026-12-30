/** Turns the Postgres table structure (schema.json) into the same tables for MySQL (MariaDB). */
export type Column = { name: string; type: string; notNull?: boolean; default?: string; generated?: string; enum?: string[] };
export type Constraint = { name: string; kind: "p" | "u" | "f" | "c"; columns: string[]; def?: string; refTable?: string; refColumns?: string[]; onDelete?: string };
export type Index = { name: string; unique?: boolean; method: string; where?: string; keys: string[] };
export type Table = { columns: Column[]; constraints: Constraint[]; indexes: Index[] };
export type Schema = Record<string, Table>;

/** Logins live in Supabase's own area today; here they are an ordinary table. */
export const AUTH_USERS: Table = {
  columns: [
    { name: "id", type: "uuid", notNull: true }, { name: "email", type: "text" }, { name: "encrypted_password", type: "text" },
    { name: "email_confirmed_at", type: "timestamp with time zone" }, { name: "last_sign_in_at", type: "timestamp with time zone" },
    { name: "raw_app_meta_data", type: "jsonb" }, { name: "raw_user_meta_data", type: "jsonb" },
    { name: "created_at", type: "timestamp with time zone", default: "now()" }, { name: "updated_at", type: "timestamp with time zone", default: "now()" },
  ],
  constraints: [{ name: "auth_users_pkey", kind: "p", columns: ["id"] }],
  indexes: [{ name: "auth_users_email_key", unique: true, method: "btree", where: "(email IS NOT NULL)", keys: ["lower(email)"] }],
};

/** Long-lived sign-in keys (Gmail, Drive), always encrypted. */
const KEYS: Table = {
  columns: [{ name: "id", type: "uuid", notNull: true }, { name: "name", type: "text", notNull: true }, { name: "secret", type: "text", notNull: true }, { name: "updated_at", type: "timestamp with time zone", default: "now()" }],
  constraints: [{ name: "studio_keys_pkey", kind: "p", columns: ["id"] }],
  indexes: [{ name: "studio_keys_name_key", unique: true, method: "btree", keys: ["name"] }],
};
const TIME = "timestamp with time zone";
/** Who is signed in where. A renewed sign-in raises `turn`; an old one used again ends the session. */
const SESSIONS: Table = {
  columns: [{ name: "id", type: "uuid", notNull: true }, { name: "user_id", type: "uuid", notNull: true }, { name: "turn", type: "integer", notNull: true, default: "0" }, { name: "turned_at", type: TIME, notNull: true, default: "now()" }, { name: "created_at", type: TIME, notNull: true, default: "now()" }],
  constraints: [{ name: "auth_sessions_pkey", kind: "p", columns: ["id"] }],
  indexes: [{ name: "auth_sessions_user", method: "btree", keys: ["user_id"] }],
};
/** One-time sign-in links. Only a fingerprint of the link is kept. */
const LINKS: Table = {
  columns: [{ name: "id", type: "uuid", notNull: true }, { name: "fingerprint", type: "text", notNull: true }, { name: "user_id", type: "uuid", notNull: true }, { name: "kind", type: "text", notNull: true }, { name: "created_at", type: TIME, notNull: true, default: "now()" }, { name: "expires_at", type: TIME, notNull: true }],
  constraints: [{ name: "auth_links_pkey", kind: "p", columns: ["id"] }],
  indexes: [{ name: "auth_links_fingerprint_key", unique: true, method: "btree", keys: ["fingerprint"] }, { name: "auth_links_user", method: "btree", keys: ["user_id"] }],
};
/** When each timed job last ran. */
const JOBS: Table = {
  columns: [{ name: "id", type: "uuid", notNull: true }, { name: "name", type: "text", notNull: true }, { name: "slot", type: TIME, notNull: true }],
  constraints: [{ name: "studio_jobs_pkey", kind: "p", columns: ["id"] }],
  indexes: [{ name: "studio_jobs_name_key", unique: true, method: "btree", keys: ["name"] }],
};
/** Emails that go out later (kept as Gmail drafts; only the time stands here) and conversations put aside until later. */
const LATER: Table = {
  columns: [{ name: "id", type: "uuid", notNull: true }, { name: "kind", type: "text", notNull: true }, { name: "account", type: "text", notNull: true }, { name: "thread_id", type: "text", notNull: true }, { name: "draft_id", type: "text", notNull: false }, { name: "subject", type: "text", notNull: false }, { name: "project_id", type: "uuid", notNull: false }, { name: "due_at", type: TIME, notNull: true }, { name: "status", type: "text", notNull: true, default: "'waiting'::text" }, { name: "tries", type: "integer", notNull: true, default: "0" }, { name: "claimed_at", type: TIME, notNull: false }, { name: "note", type: "text", notNull: false }, { name: "created_at", type: TIME, notNull: true, default: "now()" }, { name: "updated_at", type: TIME, notNull: true, default: "now()" }],
  constraints: [{ name: "studio_mail_later_pkey", kind: "p", columns: ["id"] }],
  indexes: [{ name: "studio_mail_later_due", method: "btree", keys: ["status", "due_at"] }, { name: "studio_mail_later_thread", method: "btree", keys: ["account", "thread_id"] }],
};
/** Emails an AI was asked to write: what the owner said, what came back, how far it is. Seen by the owner and the called AI only. */
const AI_MAIL: Table = {
  columns: [{ name: "id", type: "uuid", notNull: true }, { name: "ai_key", type: "text", notNull: true }, { name: "provider", type: "text", notNull: true }, { name: "ai_name", type: "text", notNull: true }, { name: "account", type: "text", notNull: true }, { name: "thread_id", type: "text", notNull: false }, { name: "project_id", type: "uuid", notNull: false }, { name: "subject", type: "text", notNull: false }, { name: "status", type: "text", notNull: true }, { name: "round", type: "integer", notNull: true, default: "1" }, { name: "rounds", type: "jsonb", notNull: true, default: "'[]'::jsonb" }, { name: "call_attempts", type: "integer", notNull: true, default: "0" }, { name: "called_at", type: TIME, notNull: false }, { name: "arrived_at", type: TIME, notNull: false }, { name: "writing_at", type: TIME, notNull: false }, { name: "last_seen_at", type: TIME, notNull: false }, { name: "error", type: "text", notNull: false }, { name: "created_at", type: TIME, notNull: true, default: "now()" }, { name: "updated_at", type: TIME, notNull: true, default: "now()" }, { name: "closed_at", type: TIME, notNull: false }],
  constraints: [{ name: "studio_ai_mail_pkey", kind: "p", columns: ["id"] }],
  indexes: [{ name: "studio_ai_mail_ai", method: "btree", keys: ["ai_key", "status"] }, { name: "studio_ai_mail_created", method: "btree", keys: ["created_at"] }],
};
/** Studio Copilot: the owner's chats, and each message with the AI that was called for it and its answer. Seen by the owner and the called AI only. */
const COPILOT: Schema = {
  studio_copilot_chats: {
    columns: [{ name: "id", type: "uuid", notNull: true }, { name: "title", type: "text", notNull: false }, { name: "ai_key", type: "text", notNull: false }, { name: "archived_at", type: TIME, notNull: false }, { name: "created_at", type: TIME, notNull: true, default: "now()" }, { name: "updated_at", type: TIME, notNull: true, default: "now()" }],
    constraints: [{ name: "studio_copilot_chats_pkey", kind: "p", columns: ["id"] }],
    indexes: [{ name: "studio_copilot_chats_at", method: "btree", keys: ["updated_at"] }],
  },
  studio_copilot_turns: {
    columns: [...["id", "chat_id"].map((name) => ({ name, type: "uuid", notNull: true })), ...["ai_key", "provider", "ai_name", "status", "ask"].map((name) => ({ name, type: "text", notNull: true })), { name: "view", type: "jsonb", notNull: true, default: "'{}'::jsonb" },
      ...["files", "buttons", "actions", "done", "steps"].map((name) => ({ name, type: "jsonb", notNull: true, default: "'[]'::jsonb" })), { name: "plan", type: "jsonb", notNull: false }, ...["answer", "note", "error"].map((name) => ({ name, type: "text", notNull: false })),
      { name: "call_attempts", type: "integer", notNull: true, default: "0" }, { name: "held", type: "boolean", notNull: true, default: "false" }, ...["called_at", "arrived_at", "last_seen_at"].map((name) => ({ name, type: TIME, notNull: false })), { name: "created_at", type: TIME, notNull: true, default: "now()" }, { name: "updated_at", type: TIME, notNull: true, default: "now()" }],
    constraints: [{ name: "studio_copilot_turns_pkey", kind: "p", columns: ["id"] }],
    indexes: [{ name: "studio_copilot_turns_chat", method: "btree", keys: ["chat_id", "created_at"] }, { name: "studio_copilot_turns_ai", method: "btree", keys: ["ai_key", "status"] }],
  },
};
/** What was found in an email conversation: a meeting with its time and reminders, or something urgent. One row per conversation looked at; seen by the owner only. */
const MAIL_SMART: Table = {
  columns: [{ name: "id", type: "uuid", notNull: true }, { name: "account", type: "text", notNull: true }, { name: "thread_id", type: "text", notNull: true }, { name: "message_id", type: "text", notNull: false }, { name: "subject", type: "text", notNull: false }, { name: "who", type: "text", notNull: false }, { name: "who_email", type: "text", notNull: false }, { name: "project_id", type: "uuid", notNull: false }, { name: "hidden", type: "boolean", notNull: true, default: "false" }, { name: "summary", type: "text", notNull: false }, { name: "urgent", type: "boolean", notNull: true, default: "false" }, { name: "why", type: "text", notNull: false }, { name: "reply", type: "boolean", notNull: true, default: "false" }, { name: "state", type: "text", notNull: false }, { name: "title", type: "text", notNull: false }, { name: "starts_at", type: TIME, notNull: false }, { name: "ends_at", type: TIME, notNull: false }, { name: "all_day", type: "boolean", notNull: true, default: "false" }, { name: "zone", type: "text", notNull: false }, { name: "place", type: "text", notNull: false }, { name: "link", type: "text", notNull: false }, { name: "note", type: "text", notNull: false }, { name: "source", type: "text", notNull: false }, { name: "uid", type: "text", notNull: false }, { name: "seq", type: "integer", notNull: true, default: "0" }, { name: "repeats", type: "text", notNull: false }, { name: "remind", type: "integer", notNull: true, default: "60" }, { name: "told_first", type: "boolean", notNull: true, default: "false" }, { name: "told_soon", type: "boolean", notNull: true, default: "false" }, { name: "seen_at", type: TIME, notNull: false }, { name: "done_at", type: TIME, notNull: false }, { name: "message_at", type: TIME, notNull: false }, { name: "created_at", type: TIME, notNull: true, default: "now()" }, { name: "updated_at", type: TIME, notNull: true, default: "now()" }],
  constraints: [{ name: "studio_mail_smart_pkey", kind: "p", columns: ["id"] }],
  indexes: [{ name: "studio_mail_smart_thread", unique: true, method: "btree", keys: ["account", "thread_id"] }, { name: "studio_mail_smart_starts", method: "btree", keys: ["state", "starts_at"] }],
};
/** Conversations as Gmail last showed them (names, subject, first line, marks), so Google is asked only for what changed. */
const MAIL_CACHE: Table = {
  columns: [{ name: "id", type: "uuid", notNull: true }, { name: "account", type: "text", notNull: true }, { name: "thread_id", type: "text", notNull: true }, { name: "seen", type: "text", notNull: true }, { name: "body", type: "text", notNull: true }, { name: "saved_at", type: TIME, notNull: true }],
  constraints: [{ name: "studio_mail_cache_pkey", kind: "p", columns: ["id"] }],
  indexes: [{ name: "studio_mail_cache_thread", unique: true, method: "btree", keys: ["account", "thread_id"] }, { name: "studio_mail_cache_saved", method: "btree", keys: ["account", "saved_at"] }],
};
/** Edit Suite: the Macs that edit, what they were asked to do, what came out, and the Drive folders of each episode. Seen by the owner only. */
export const EDIT_SUITE: Schema = {
  studio_edit_macs: {
    columns: [{ name: "id", type: "uuid", notNull: true }, { name: "name", type: "text", notNull: false }, { name: "pair_hash", type: "text", notNull: false }, { name: "pair_until", type: TIME, notNull: false }, { name: "token_hash", type: "text", notNull: false }, { name: "last_seen", type: TIME, notNull: false }, { name: "free_bytes", type: "bigint", notNull: false }, { name: "power", type: "text", notNull: false }, { name: "ais", type: "jsonb", notNull: true, default: "'{}'::jsonb" }, { name: "helper_version", type: "text", notNull: false }, { name: "revoked_at", type: TIME, notNull: false }, { name: "created_at", type: TIME, notNull: true, default: "now()" }, { name: "updated_at", type: TIME, notNull: true, default: "now()" }],
    constraints: [{ name: "studio_edit_macs_pkey", kind: "p", columns: ["id"] }],
    indexes: [{ name: "studio_edit_macs_token_hash", method: "btree", keys: ["token_hash"] }, { name: "studio_edit_macs_pair_hash", method: "btree", keys: ["pair_hash"] }],
  },
  studio_edit_folders: {
    columns: [{ name: "id", type: "uuid", notNull: true }, { name: "project_id", type: "uuid", notNull: true }, { name: "episode", type: "integer", notNull: true, default: "0" }, { name: "account_id", type: "uuid", notNull: true }, { name: "folder_id", type: "text", notNull: true }, { name: "parts", type: "jsonb", notNull: true, default: "'{}'::jsonb" }, { name: "created_at", type: TIME, notNull: true, default: "now()" }, { name: "updated_at", type: TIME, notNull: true, default: "now()" }],
    constraints: [{ name: "studio_edit_folders_pkey", kind: "p", columns: ["id"] }],
    indexes: [{ name: "studio_edit_folders_project_id", method: "btree", keys: ["project_id", "episode"] }],
  },
  studio_edit_jobs: {
    columns: [{ name: "id", type: "uuid", notNull: true }, { name: "project_id", type: "uuid", notNull: true }, { name: "episode", type: "integer", notNull: true, default: "0" }, { name: "number", type: "integer", notNull: true }, { name: "base_id", type: "uuid", notNull: false }, { name: "title", type: "text", notNull: true }, { name: "slug", type: "text", notNull: true }, { name: "brief", type: "text", notNull: true }, { name: "options", type: "jsonb", notNull: true, default: "'{}'::jsonb" }, { name: "files", type: "jsonb", notNull: true, default: "'[]'::jsonb" }, { name: "notes", type: "jsonb", notNull: true, default: "'[]'::jsonb" }, { name: "source_bytes", type: "bigint", notNull: true, default: "0" }, { name: "account_id", type: "uuid", notNull: true }, { name: "folder_row", type: "uuid", notNull: true }, { name: "editor", type: "text", notNull: true }, { name: "status", type: "text", notNull: true, default: "'queued'::text" }, { name: "stage", type: "text", notNull: false }, { name: "done", type: "integer", notNull: false }, { name: "total", type: "integer", notNull: false }, { name: "message", type: "text", notNull: false }, { name: "steps", type: "jsonb", notNull: true, default: "'{}'::jsonb" }, { name: "plan", type: "jsonb", notNull: false }, { name: "plan_answer", type: "text", notNull: false }, { name: "plan_note", type: "text", notNull: false }, { name: "plan_round", type: "integer", notNull: true, default: "0" }, { name: "mac_id", type: "uuid", notNull: false }, { name: "lease", type: "text", notNull: false }, { name: "lease_until", type: TIME, notNull: false }, { name: "runs", type: "integer", notNull: true, default: "0" }, { name: "uploads", type: "jsonb", notNull: true, default: "'{}'::jsonb" }, { name: "waits_for", type: "text", notNull: false }, { name: "error", type: "text", notNull: false }, { name: "tell_start", type: "boolean", notNull: true, default: "false" }, { name: "started_at", type: TIME, notNull: false }, { name: "finished_at", type: TIME, notNull: false }, { name: "created_at", type: TIME, notNull: true, default: "now()" }, { name: "updated_at", type: TIME, notNull: true, default: "now()" }],
    constraints: [{ name: "studio_edit_jobs_pkey", kind: "p", columns: ["id"] }],
    indexes: [{ name: "studio_edit_jobs_status", method: "btree", keys: ["status", "created_at"] }, { name: "studio_edit_jobs_project_id", method: "btree", keys: ["project_id", "episode"] }],
  },
  studio_edit_events: {
    columns: [{ name: "id", type: "uuid", notNull: true }, { name: "job_id", type: "uuid", notNull: true }, { name: "stage", type: "text", notNull: true }, { name: "message", type: "text", notNull: false }, { name: "created_at", type: TIME, notNull: true, default: "now()" }],
    constraints: [{ name: "studio_edit_events_pkey", kind: "p", columns: ["id"] }],
    indexes: [{ name: "studio_edit_events_job_id", method: "btree", keys: ["job_id", "created_at"] }],
  },
  studio_edit_versions: {
    columns: [{ name: "id", type: "uuid", notNull: true }, { name: "job_id", type: "uuid", notNull: true }, { name: "project_id", type: "uuid", notNull: true }, { name: "episode", type: "integer", notNull: true, default: "0" }, { name: "number", type: "integer", notNull: true }, { name: "kind", type: "text", notNull: true }, { name: "name", type: "text", notNull: true }, { name: "language", type: "text", notNull: false }, { name: "shape", type: "text", notNull: false }, { name: "drive_file_id", type: "text", notNull: true }, { name: "preview_file_id", type: "text", notNull: false }, { name: "size", type: "bigint", notNull: false }, { name: "seconds", type: "numeric", notNull: false }, { name: "checks", type: "jsonb", notNull: true, default: "'{}'::jsonb" }, { name: "created_at", type: TIME, notNull: true, default: "now()" }, { name: "updated_at", type: TIME, notNull: true, default: "now()" }],
    constraints: [{ name: "studio_edit_versions_pkey", kind: "p", columns: ["id"] }],
    indexes: [{ name: "studio_edit_versions_job_id", method: "btree", keys: ["job_id"] }, { name: "studio_edit_versions_project_id", method: "btree", keys: ["project_id", "episode"] }],
  },
  studio_edit_notes: {
    columns: [{ name: "id", type: "uuid", notNull: true }, { name: "job_id", type: "uuid", notNull: true }, { name: "at_seconds", type: "numeric", notNull: true }, { name: "text", type: "text", notNull: true }, { name: "done", type: "boolean", notNull: true, default: "false" }, { name: "created_at", type: TIME, notNull: true, default: "now()" }, { name: "updated_at", type: TIME, notNull: true, default: "now()" }],
    constraints: [{ name: "studio_edit_notes_pkey", kind: "p", columns: ["id"] }],
    indexes: [{ name: "studio_edit_notes_job_id", method: "btree", keys: ["job_id"] }],
  },
  studio_edit_saves: {
    columns: [{ name: "id", type: "uuid", notNull: true }, { name: "project_id", type: "uuid", notNull: true }, { name: "episode", type: "integer", notNull: true, default: "0" }, { name: "part", type: "text", notNull: true }, { name: "source", type: "text", notNull: true }, { name: "account_id", type: "uuid", notNull: true }, { name: "url", type: "text", notNull: false }, { name: "name", type: "text", notNull: false }, { name: "group_name", type: "text", notNull: false }, { name: "state", type: "text", notNull: true, default: "'waiting'::text" }, { name: "drive_file_id", type: "text", notNull: false }, { name: "error", type: "text", notNull: false }, { name: "tries", type: "integer", notNull: true, default: "0" }, { name: "claimed_at", type: TIME, notNull: false }, { name: "created_at", type: TIME, notNull: true, default: "now()" }, { name: "updated_at", type: TIME, notNull: true, default: "now()" }],
    constraints: [{ name: "studio_edit_saves_pkey", kind: "p", columns: ["id"] }],
    indexes: [{ name: "studio_edit_saves_project_id", method: "btree", keys: ["project_id"] }],
  },
  studio_edit_auto: {
    columns: [{ name: "id", type: "uuid", notNull: true }, { name: "active", type: "boolean", notNull: true, default: "true" }, { name: "account_id", type: "uuid", notNull: false }, { name: "since", type: TIME, notNull: true, default: "now()" }, { name: "seen", type: TIME, notNull: true, default: "now()" }, { name: "told", type: TIME, notNull: false }, { name: "updated_at", type: TIME, notNull: true, default: "now()" }],
    constraints: [{ name: "studio_edit_auto_pkey", kind: "p", columns: ["id"] }],
    indexes: [],
  },
  studio_edit_nova: {
    columns: [{ name: "id", type: "uuid", notNull: true }, { name: "place", type: "text", notNull: true }, { name: "called_at", type: TIME, notNull: true, default: "now()" }, { name: "picked_at", type: TIME, notNull: false }, { name: "decided_at", type: TIME, notNull: false }, { name: "owed", type: "text", notNull: false }, { name: "event_id", type: "text", notNull: false }, { name: "tries", type: "integer", notNull: true, default: "0" }, { name: "next_at", type: TIME, notNull: false }, { name: "error", type: "text", notNull: false }, { name: "told", type: "boolean", notNull: true, default: "false" }, { name: "updated_at", type: TIME, notNull: true, default: "now()" }],
    constraints: [{ name: "studio_edit_nova_pkey", kind: "p", columns: ["id"] }],
    indexes: [],
  },
  studio_edit_usage: {
    columns: [{ name: "id", type: "uuid", notNull: true }, { name: "claude", type: "jsonb", notNull: false }, { name: "updated_at", type: TIME, notNull: true, default: "now()" }],
    constraints: [{ name: "studio_edit_usage_pkey", kind: "p", columns: ["id"] }],
    indexes: [],
  },
};
/** Google Calendar: the one connected account with the owner's own events for the next weeks, and which task, date or meeting stands behind each event we made. Seen by the owner only. */
export const CALENDAR: Schema = {
  studio_calendar: {
    columns: [{ name: "id", type: "uuid", notNull: true }, { name: "email", type: "text", notNull: true }, { name: "secret_id", type: "uuid", notNull: false }, { name: "calendar_id", type: "text", notNull: false }, { name: "zone", type: "text", notNull: false }, { name: "settings", type: "jsonb", notNull: true, default: "'{}'::jsonb" }, { name: "calendars", type: "jsonb", notNull: true, default: "'[]'::jsonb" }, { name: "events", type: "jsonb", notNull: true, default: "'[]'::jsonb" }, { name: "active", type: "boolean", notNull: true, default: "true" }, { name: "needs_reconnect", type: "boolean", notNull: true, default: "false" }, { name: "last_error", type: "text", notNull: false }, { name: "synced_at", type: TIME, notNull: false }, { name: "claimed_at", type: TIME, notNull: false }, { name: "created_at", type: TIME, notNull: true, default: "now()" }, { name: "updated_at", type: TIME, notNull: true, default: "now()" }],
    constraints: [{ name: "studio_calendar_pkey", kind: "p", columns: ["id"] }],
    indexes: [],
  },
  studio_calendar_links: {
    columns: [{ name: "id", type: "uuid", notNull: true }, { name: "kind", type: "text", notNull: true }, { name: "ref_id", type: "text", notNull: true }, { name: "event_id", type: "text", notNull: true }, { name: "hash", type: "text", notNull: false }, { name: "sent", type: "text", notNull: false }, { name: "slot_from", type: TIME, notNull: false }, { name: "slot_to", type: TIME, notNull: false }, { name: "state", type: "text", notNull: true, default: "'on'::text" }, { name: "created_at", type: TIME, notNull: true, default: "now()" }, { name: "updated_at", type: TIME, notNull: true, default: "now()" }],
    constraints: [{ name: "studio_calendar_links_pkey", kind: "p", columns: ["id"] }],
    indexes: [{ name: "studio_calendar_links_ref", unique: true, method: "btree", keys: ["kind", "ref_id"] }, { name: "studio_calendar_links_event", method: "btree", keys: ["event_id"] }],
  },
};
/** Outside services the owner connected by their MCP address. The sign-in is one sealed text that never leaves the server. */
export const CONNECTORS: Schema = {
  studio_connectors: {
    columns: [{ name: "id", type: "uuid", notNull: true }, { name: "slug", type: "text", notNull: false }, { name: "name", type: "text", notNull: true }, { name: "url", type: "text", notNull: true }, { name: "enabled", type: "boolean", notNull: true, default: "true" }, { name: "secret", type: "text", notNull: false }, { name: "signed_in", type: "boolean", notNull: true, default: "false" }, { name: "way", type: "text", notNull: false }, { name: "account", type: "text", notNull: false }, { name: "tools", type: "jsonb", notNull: true, default: "'[]'::jsonb" }, { name: "ai_tools", type: "jsonb", notNull: true, default: "'[]'::jsonb" }, { name: "last_error", type: "text", notNull: false }, { name: "connected_at", type: TIME, notNull: false }, { name: "created_at", type: TIME, notNull: true, default: "now()" }, { name: "updated_at", type: TIME, notNull: true, default: "now()" }],
    constraints: [{ name: "studio_connectors_pkey", kind: "p", columns: ["id"] }],
    indexes: [{ name: "studio_connectors_url", unique: true, method: "btree", keys: ["url"] }],
  },
};
/** Android device registrations and independent delivery receipts. No public REST table. */
const ANDROID_PUSH: Schema = {
  studio_android_devices: {
    columns: [{name:"id",type:"uuid",notNull:true},{name:"fid",type:"text",notNull:true},{name:"registration",type:"text",notNull:true},{name:"owner_email",type:"text",notNull:true},{name:"categories",type:"jsonb",notNull:true},{name:"starts_at",type:TIME,notNull:true},{name:"lease_until",type:TIME,notNull:true},{name:"updated_at",type:TIME,notNull:true}],
    constraints:[{name:"studio_android_devices_pkey",kind:"p",columns:["id"]}],indexes:[{name:"studio_android_devices_lease",method:"btree",keys:["lease_until"]}],
  },
  studio_android_deliveries: {
    columns:[{name:"id",type:"uuid",notNull:true},{name:"device_id",type:"uuid",notNull:true},{name:"event_id",type:"uuid",notNull:true},{name:"registration",type:"text",notNull:true},{name:"state",type:"text",notNull:true},{name:"attempts",type:"integer",notNull:true},{name:"lease_until",type:TIME,notNull:true},{name:"updated_at",type:TIME,notNull:true}],
    constraints:[{name:"studio_android_deliveries_pkey",kind:"p",columns:["id"]}],indexes:[{name:"studio_android_deliveries_time",method:"btree",keys:["updated_at"]}],
  },
};
/** Tables of our own that Supabase kept in private areas. The app can never ask for these directly. */
export const PRIVATE: Schema = { auth_users: AUTH_USERS, studio_keys: KEYS, auth_sessions: SESSIONS, auth_links: LINKS, studio_jobs: JOBS, studio_mail_later: LATER, studio_ai_mail: AI_MAIL, ...COPILOT, studio_mail_smart: MAIL_SMART, studio_mail_cache: MAIL_CACHE, ...EDIT_SUITE, ...CALENDAR, ...CONNECTORS, ...ANDROID_PUSH };
/** Live updates waiting for the other server processes, and who is online. Emptied after a few minutes. */
export const LIVE = [
  "CREATE TABLE studio_live (id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY, sender CHAR(36) CHARACTER SET ascii NOT NULL, at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), body LONGTEXT CHARACTER SET utf8mb4 NOT NULL, KEY studio_live_at (at)) ENGINE=InnoDB",
  "CREATE TABLE studio_live_people (channel VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL, ref CHAR(36) CHARACTER SET ascii NOT NULL, name VARCHAR(255) CHARACTER SET utf8mb4 NOT NULL, meta LONGTEXT CHARACTER SET utf8mb4 NOT NULL, sender CHAR(36) CHARACTER SET ascii NOT NULL, seen DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), PRIMARY KEY (ref), KEY studio_live_people_channel (channel)) ENGINE=InnoDB",
];

const TEXT = "CHARACTER SET utf8mb4 COLLATE utf8mb4_nopad_bin"; // like Postgres: capitals and trailing spaces count
export const q = (name: string) => "`" + name.replace(/`/g, "``") + "`";
const str = (s: string) => "'" + s.replace(/\\/g, "\\\\").replace(/'/g, "''") + "'";
const ON_DELETE: Record<string, string> = { a: "", r: " ON DELETE RESTRICT", c: " ON DELETE CASCADE", n: " ON DELETE SET NULL" };

export const isArray = (type: string) => type.endsWith("[]");
export const isJson = (type: string) => type === "jsonb" || type === "json";

export function columnType(c: Column, keyed: boolean): string {
  if (isArray(c.type) || isJson(c.type)) return "JSON";
  if (c.enum) return `VARCHAR(64) ${TEXT}`;
  const numeric = /^numeric\((\d+),(\d+)\)$/.exec(c.type);
  if (numeric) return `DECIMAL(${numeric[1]},${numeric[2]})`;
  switch (c.type) {
    case "uuid": return "CHAR(36) CHARACTER SET ascii COLLATE ascii_bin";
    case "text": return keyed ? `VARCHAR(255) ${TEXT}` : `LONGTEXT ${TEXT}`;
    case "boolean": return "TINYINT(1)";
    case "smallint": return "SMALLINT";
    case "integer": return "INT";
    case "bigint": return "BIGINT";
    case "numeric": return "DECIMAL(38,12)";
    case "date": return "DATE";
    case "time without time zone": return "TIME(6)";
    case "timestamp with time zone": case "timestamp without time zone": return "DATETIME(6)"; // always UTC
  }
  throw new Error(`No MySQL type for ${c.name} ${c.type}`);
}

/** Defaults that depend on who is asking (auth.uid()) are filled in by the server layer. */
export const serverSideDefault = (c: Column) => c.default === "auth.uid()";
export function columnDefault(c: Column): string {
  const d = c.default;
  if (d == null || serverSideDefault(c)) return "";
  if (/^(now\(\)|clock_timestamp\(\)|timezone\('utc'::text, now\(\)\))$/.test(d)) return " DEFAULT CURRENT_TIMESTAMP(6)";
  if (d === "CURRENT_DATE") return " DEFAULT (CURRENT_DATE)";
  if (d === "gen_random_uuid()") return " DEFAULT (UUID())";
  if (d === "true" || d === "false") return ` DEFAULT ${d === "true" ? 1 : 0}`;
  if (/^\(?-?\d+(\.\d+)?\)?(::numeric)?$/.test(d)) return ` DEFAULT ${d.replace(/[()]|::numeric/g, "")}`;
  const lit = /^'((?:[^']|'')*)'::([\w ]+?)(\[\])?$/.exec(d);
  if (!lit) throw new Error(`No MySQL default for ${c.name}: ${d}`);
  const value = lit[1].replace(/''/g, "'");
  if (lit[3]) {
    const items = value.slice(1, -1) ? value.slice(1, -1).split(",") : [];
    return ` DEFAULT ${str(JSON.stringify(/int$/.test(lit[2]) ? items.map(Number) : items))}`;
  }
  return ` DEFAULT ${str(value)}`;
}

/** The few expression forms used in checks, generated columns and index conditions. */
export function expression(pg: string, columns: Column[] = []): string {
  let s = pg
    .replace(/'((?:[^']|'')*)'::[a-z_]+( without time zone)?(\[\])?/g, (_m, v) => `'${v.replace(/\\/g, "\\\\")}'`)
    .replace(/\((\d+)\)::numeric/g, "$1").replace(/\)::(text|numeric)\b/g, ")").replace(/::(text|numeric)\b/g, "")
    .replace(/= ANY \(ARRAY\[([^\]]*)\]\)/g, "IN ($1)").replace(/<> ALL \(ARRAY\[([^\]]*)\]\)/g, "NOT IN ($1)")
    .replace(/TRIM\(BOTH FROM (\w+)\)/g, "TRIM($1)").replace(/\bbtrim\(/g, "TRIM(").replace(/\b(char_)?length\(/g, "CHAR_LENGTH(")
    .replace(/regexp_replace\((\w+), ('[^']*'), '', 'g'\)/g, "REGEXP_REPLACE($1, $2, '')")
    .replace(/ !~ /g, " NOT REGEXP ").replace(/ ~ /g, " REGEXP ")
    .replace(/jsonb_typeof\(\((\w+) -> '(\w+)'\)\) = '(\w+)'/g, (_m, c, k, t) => `JSON_TYPE(JSON_EXTRACT(${c}, '$.${k}')) = '${t.toUpperCase()}'`)
    .replace(/jsonb_typeof\((\w+)\) = '(\w+)'/g, (_m, c, t) => `JSON_TYPE(${c}) = '${t.toUpperCase()}'`)
    .replace(/jsonb_array_length\((\w+)\)/g, "JSON_LENGTH($1)")
    .replace(/\((\w+) ->> '(\w+)'\)/g, "JSON_UNQUOTE(JSON_EXTRACT($1, '$.$2')) COLLATE utf8mb4_nopad_bin");
  for (const c of columns) s = s.replace(new RegExp(`(?<![\\w'\`.$"])"?${c.name}"?(?![\\w'(])`, "g"), (m, at: number, all: string) => (all.slice(0, at).split("'").length % 2 ? q(c.name) : m));
  if (/::|\bANY\b|->|~/.test(s)) throw new Error(`No MySQL form for: ${pg}\n got: ${s}`);
  return s;
}

const short = (name: string) => (name.length <= 60 ? name : name.slice(0, 60));

export function createTable(name: string, t: Table, schema: Schema): string {
  // Text that is a primary key or a foreign key target must have a fixed limit in MySQL.
  const keyed = new Set<string>();
  for (const k of t.constraints) if (k.kind === "p" || k.kind === "f") k.columns.forEach((c) => keyed.add(c));
  for (const other of Object.values(schema)) for (const k of other.constraints) if (k.kind === "f" && k.refTable === name) k.refColumns!.forEach((c) => keyed.add(c));
  const byName = new Map(t.columns.map((c) => [c.name, c]));
  const long = (c: string) => { const col = byName.get(c); return col?.type === "text" && !keyed.has(c); };
  const lines = t.columns.map((c) => {
    const type = columnType(c, keyed.has(c.name));
    if (c.generated) return `  ${q(c.name)} ${type} GENERATED ALWAYS AS (${expression(c.generated, t.columns)}) STORED`;
    return `  ${q(c.name)} ${type}${c.notNull ? " NOT NULL" : " NULL"}${columnDefault(c)}`;
  });
  const unique = (id: string, keys: string[], where?: string) => {
    // Long text gets a hidden fingerprint column. "Unique only when …" gets a hidden column that is empty when the rule does not apply.
    const hidden = (suffix: string, type: string, sql: string) => {
      const col = short(`_${suffix}_${id}`);
      lines.push(`  ${q(col)} ${type} GENERATED ALWAYS AS (${sql}) STORED INVISIBLE`);
      return q(col);
    };
    const cols = keys.map((k, n) => {
      const plain = k.replace(/"/g, "");
      if (byName.has(plain) && !long(plain)) return q(plain);
      return hidden(`u${n}`, "CHAR(64) CHARACTER SET ascii COLLATE ascii_bin", `SHA2(${byName.has(plain) ? q(plain) : expression(k, t.columns)}, 256)`);
    });
    if (where) cols.push(hidden("w", "TINYINT(1)", `CASE WHEN ${expression(where, t.columns)} THEN 1 END`));
    lines.push(`  UNIQUE KEY ${q(short(id))} (${cols.join(", ")})`);
  };
  let checks = 0;
  for (const k of t.constraints) {
    const cols = k.columns.map(q).join(", ");
    if (k.kind === "p") lines.push(`  PRIMARY KEY (${cols})`);
    if (k.kind === "u") { if (k.columns.some(long)) unique(k.name, k.columns); else lines.push(`  UNIQUE KEY ${q(short(k.name))} (${cols})`); }
    if (k.kind === "c") lines.push(`  CONSTRAINT ${q(short(`c${++checks}_${name}`))} CHECK (${expression(k.def!.replace(/^CHECK /, ""), t.columns)})`);
  }
  for (const c of t.columns) if (c.enum) lines.push(`  CONSTRAINT ${q(short(`e_${name}_${c.name}`))} CHECK (${q(c.name)} IN (${c.enum.map(str).join(", ")}))`);
  for (const c of t.columns) if (isArray(c.type)) lines.push(`  CONSTRAINT ${q(short(`a_${name}_${c.name}`))} CHECK (JSON_TYPE(${q(c.name)}) = 'ARRAY')`);
  for (const i of t.indexes) {
    if (i.unique) { unique(i.name, i.keys, i.where); continue; }
    if (i.method !== "btree") continue; // only speeds up searching inside lists; not a rule
    const keys = i.keys.map((k) => { const m = /^"?(\w+)"?( DESC)?( NULLS (FIRST|LAST))?$/.exec(k); return m && byName.has(m[1]) ? q(m[1]) + (long(m[1]) ? "(120)" : "") : null; });
    if (keys.every(Boolean)) lines.push(`  KEY ${q(short(i.name))} (${keys.join(", ")})`);
  }
  return `CREATE TABLE ${q(name)} (\n${lines.join(",\n")}\n) ENGINE=InnoDB DEFAULT ${TEXT} ROW_FORMAT=DYNAMIC`;
}

export function foreignKeys(name: string, t: Table): string[] {
  return t.constraints.filter((k) => k.kind === "f").map((k) =>
    `ALTER TABLE ${q(name)} ADD CONSTRAINT ${q(short(k.name))} FOREIGN KEY (${k.columns.map(q).join(", ")}) REFERENCES ${q(k.refTable!)} (${k.refColumns!.map(q).join(", ")})${ON_DELETE[k.onDelete || "a"]}`);
}

/** For a table that came later: makes it only where it is missing, and never touches one that exists. */
export const createMissing = (name: string) => createTable(name, PRIVATE[name], PRIVATE).replace("CREATE TABLE ", "CREATE TABLE IF NOT EXISTS ");

export function createAll(schema: Schema): string[] {
  const all: Schema = { ...PRIVATE, ...schema };
  return [...Object.entries(all).map(([n, t]) => createTable(n, t, all)), ...Object.entries(all).flatMap(([n, t]) => foreignKeys(n, t)), ...LIVE];
}
