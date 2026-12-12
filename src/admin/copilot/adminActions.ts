/**
 * Admin Copilot actions — the same proposals for both modes (AI and Commands).
 * Every action is validated against the website schema, described for the
 * approval card, applied to the admin's DRAFT (live only after Publish), and undoable.
 */
import { HOME_SCHEMA, type HField } from "../../home/schema";
import { prepareRecord, safeWebsiteUrl, unsafeText, type Records } from "./adminRecords";

export type AdminTool = "set_settings" | "update_work" | "update_logo" | "add_faq" | "publish" | "edit_record";
export interface AdminAction {
  id: string;
  tool: AdminTool;
  args: any;
  title: string;
  lines: string[];
}

export const ALL_FIELDS: (HField & { section: string })[] = HOME_SCHEMA.flatMap((s) => s.fields.map((f) => ({ ...f, section: s.title })));
export const FIELD = new Map(ALL_FIELDS.map((f) => [f.key, f]));
// Legacy site keys the admin also edits.
const EXTRA_KEYS = new Set(["navbar_logo_url", "footer_logo_url", "logo_img_url"]);

const short = (v: string, n = 70) => {
  const t = String(v ?? "").replace(/\s+/g, " ");
  return t.length > n ? `${t.slice(0, n)}…` : t;
};

/** Checks one setting change; returns the clean value or an error. */
export function checkSetting(key: string, raw: unknown): { ok: true; value: string } | { ok: false; error: string } {
  const f = FIELD.get(key);
  if (!f && !EXTRA_KEYS.has(key)) return { ok: false, error: `Unknown setting “${key}”` };
  let v = typeof raw === "string" ? raw : JSON.stringify(raw ?? "");
  if (typeof v !== "string" || v.length > 15000 || unsafeText(v) || /password|secret|private[_ -]?key|script|pixel|api[_ -]?key/i.test(key)) return {ok:false,error:"This setting must be edited manually."};
  if ((!f || f.type==="media" || /(?:_url|_href|_link|_target)$/i.test(key)) && !safeWebsiteUrl(v)) return {ok:false,error:"Use an HTTPS link or a site path."};
  if (!f) return { ok: true, value: v };
  switch (f.type) {
    case "toggle": {
      const b = /^(true|on|yes|show|enable|1)$/i.test(v) ? "true" : /^(false|off|no|hide|disable|0)$/i.test(v) ? "false" : null;
      return b ? { ok: true, value: b } : { ok: false, error: `${f.label}: use on/off` };
    }
    case "select": {
      const opt = f.options?.find((o) => o.value.toLowerCase() === v.toLowerCase() || o.label.toLowerCase() === v.toLowerCase()) || f.options?.find((o) => o.label.toLowerCase().includes(v.toLowerCase()));
      return opt ? { ok: true, value: opt.value } : { ok: false, error: `${f.label}: choose ${f.options?.map((o) => o.value).join(" / ")}` };
    }
    case "color":
      if (/^#?[0-9a-f]{3}([0-9a-f]{3})?$/i.test(v)) return { ok: true, value: v.startsWith("#") ? v : `#${v}` };
      return { ok: false, error: `${f.label}: use a hex colour like #0B0B0D` };
    case "number": {
      const n = Number(String(v).replace(/[^\d.-]/g, ""));
      if (!Number.isFinite(n)) return { ok: false, error: `${f.label}: needs a number` };
      const c = Math.min(f.max ?? Infinity, Math.max(f.min ?? -Infinity, n));
      return { ok: true, value: String(c) };
    }
    case "list":
    case "items":
      try {
        const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
        if (!Array.isArray(parsed)||parsed.length>150) throw new Error();
        if (f.type==="items" && (!f.item || parsed.some(item=>!item||typeof item!=="object"||Array.isArray(item)||Object.entries(item).some(([k,value])=>{
          const spec=f.item!.find(i=>i.key===k);
          return !spec||!(typeof value==="string"||typeof value==="boolean")||(typeof value==="string"&&(unsafeText(value)||((spec.type==="media"||/url|link|target|href/i.test(k))&&!safeWebsiteUrl(value))));
        })))) return {ok:false,error:"Invalid list fields or links."};
        if (f.type==="list" && parsed.some(item=>typeof item!=="string"||unsafeText(item))) return {ok:false,error:"Use a list of plain text."};
        return { ok: true, value: JSON.stringify(parsed) };
      } catch {
        if (f.type === "list") return { ok: true, value: JSON.stringify(String(v).split(/\s*[,\n]\s*/).filter(Boolean)) };
        return { ok: false, error: `${f.label}: needs a list` };
      }
    default:
      return { ok: true, value: v };
  }
}

export interface AdminData {
  settings: Record<string, string>;
  records?: Partial<Records>;
  works: { id: string; title: string; published?: boolean; featured?: boolean; confidential?: boolean }[];
  logos: { id: string; name: string; is_visible?: boolean }[];
}

const current = (d: AdminData, key: string) => d.settings[key] ?? FIELD.get(key)?.def ?? "";

/** Validates raw proposals (from the parser or Gemini) into approvable actions. */
export function prepare(raw: { tool: string; args: any }[], d: AdminData): { actions: AdminAction[]; errors: string[] } {
  const actions: AdminAction[] = [];
  const errors: string[] = [];
  const id = () => (crypto as any).randomUUID?.() || Math.random().toString(36).slice(2);
  for (const r of raw) {
    const a = r.args || {};
    if (r.tool === "set_settings") {
      const changes: { key: string; value: string }[] = [];
      const lines: string[] = [];
      for (const c of a.changes || []) {
        const chk = checkSetting(String(c.key || ""), c.value);
        if ("error" in chk) {
          errors.push(chk.error);
          continue;
        }
        const f = FIELD.get(c.key);
        if (current(d, c.key) === chk.value) {
          errors.push(`${f ? f.label : c.key} is already “${short(chk.value, 40)}”`);
          continue;
        }
        changes.push({ key: c.key, value: chk.value });
        lines.push(`${f ? `${f.section} › ${f.label}` : c.key}: “${short(current(d, c.key), 40)}” → “${short(chk.value)}”`);
      }
      // One plan line per setting, so each can be ticked on or off.
      changes.forEach((c, i) => {
        const f = FIELD.get(c.key);
        actions.push({ id: id(), tool: "set_settings", args: { changes: [c] }, title: f ? `${f.section} › ${f.label}` : c.key, lines: [lines[i].replace(/^[^:]+:\s*/, "")] });
      });
    } else if (r.tool === "edit_record") {
      const p=prepareRecord(d.records||{},a);
      if(!p){errors.push("No safe, unambiguous change for this record.");continue;}
      actions.push({id:id(),tool:"edit_record",args:p.edit,title:p.title,lines:p.lines});
    } else if (r.tool === "update_work") {
      const target=String(a.title||"").trim().toLowerCase();
      const candidates=target?d.works.filter(x=>x.title.toLowerCase()===target):[];
      const w=candidates.length===1?candidates[0]:undefined;
      if (!w) {
        errors.push(`No project called “${a.title}” in Selected Work`);
        continue;
      }
      const patch: any = {};
      for (const k of ["published", "featured", "confidential"]) if (typeof a[k] === "boolean" && (w as any)[k] !== a[k]) patch[k] = a[k];
      if (w.confidential===true || patch.confidential===false) {errors.push("Confidentiality clearance must be handled manually.");continue;}
      if(patch.confidential===true)patch.published=false;
      if (!Object.keys(patch).length) continue;
      actions.push({ id: id(), tool: "update_work", args: { id: w.id, title: w.title, ...patch }, title: `Selected Work › ${w.title}`, lines: Object.entries(patch).map(([k, v]) => `${k} → ${v ? "yes" : "no"}`) });
    } else if (r.tool === "update_logo") {
      const target=String(a.name||"").trim().toLowerCase();
      const candidates=target?d.logos.filter(x=>x.name.toLowerCase()===target):[];
      const l=candidates.length===1?candidates[0]:undefined;
      if (!l) {
        errors.push(`No brand logo called “${a.name}”`);
        continue;
      }
      if (typeof a.visible !== "boolean" || (l.is_visible !== false) === a.visible) continue;
      actions.push({ id: id(), tool: "update_logo", args: { id: l.id, name: l.name, visible: a.visible }, title: `Brands › ${l.name}`, lines: [a.visible ? "show in the logo loop" : "hide from the logo loop"] });
    } else if (r.tool === "add_faq") {
      if (typeof a.q!=="string"||typeof a.a!=="string"||!a.q.trim()||!a.a.trim()||a.q.length>220||a.a.length>900||unsafeText(a.q)||unsafeText(a.a)) {
        errors.push("A FAQ needs a question and an answer");
        continue;
      }
      actions.push({ id: id(), tool: "add_faq", args: { q: String(a.q).trim(), a: String(a.a).trim() }, title: "Add a FAQ", lines: [`Q: ${short(a.q, 90)}`, `A: ${short(a.a, 120)}`] });
    } else if (r.tool === "publish") {
      actions.push({ id: id(), tool: "publish", args: {}, title: "Publish all changes", lines: ["Push every draft edit to the live website"] });
    } else errors.push(`Unknown action ${r.tool}`);
  }
  return { actions, errors };
}

/** Compact, model-friendly description of every editable field (for AI mode). */
export function schemaForAI(settings: Record<string, string>) {
  return ALL_FIELDS.filter(f=>!/secret|password|private[_ -]?key|script|pixel|api[_ -]?key/i.test(f.key)).map(f=>{
    const raw=settings[f.key]??f.def;
    const limit=f.type==="items"||f.type==="list"?3500:600;
    return {key:f.key,label:`${f.section} › ${f.label}`,section:f.section,type:f.type,
      ...(f.options?{options:f.options.map(o=>o.value)}:{}),value:raw.slice(0,limit),truncated:raw.length>limit};
  });
}
