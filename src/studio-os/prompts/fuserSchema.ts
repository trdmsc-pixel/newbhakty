/** Fuser catalog is live node metadata, not a flat model enum. Keep the model's own socket IDs. */
export type FuserValue = string | number | boolean | string[];
export type FuserSocket = { id: string; kind: "text"|"number"|"boolean"|"enum"|"image"|"video"|"media"; description?: string; required?: boolean; multiple?: boolean; max?: number; min?: number; values?: string[]; defaultValue?: FuserValue };
export type FuserSchema = { type: string; category: "image"|"video"; purpose?: string; output: string; inputs: FuserSocket[] };
export const FUSER_SCHEMA_PREFIX = "fuser-schema:";
export const isFuserNodeId = (id: string) => /^[A-Z][A-Za-z0-9_]*Node$/.test(id) && !/^(Text|Image|Video|Audio|Mesh|Utility|Recipe|Group|Note|Number|Boolean|Chat|Prompt|List|Join|Split|Concat|Output|Input|Primitive|Sticky|Comment)Node$/.test(id);
export const fuserMediaKind = (s: FuserSocket) => s.kind === "image" || s.kind === "video" ? s.kind : s.kind === "media" && /audio|voice|sound|music/i.test(s.id+" "+s.description) ? "audio" : null;
export const fuserMediaSockets = (schema?: FuserSchema) => (schema?.inputs || []).filter(s => fuserMediaKind(s));
export const fuserControls = (schema?: FuserSchema) => (schema?.inputs || []).filter(i => !fuserMediaKind(i) && !/^(prompt|text_prompt|scene_description|detection_prompt|negative_prompt|duration|aspect_ratio|aspectRatio|resolution|image_size|enable_safety_checker|nsfw_filter|seed|loras)$/.test(i.id));
export const fuserSocketLabel = (s: FuserSocket) => s.id.replace(/_/g," ").replace(/([a-z])([A-Z])/g,"$1 $2").replace(/^./,c=>c.toUpperCase()) + (s.required ? " *" : "") + (s.multiple && s.max != null ? " · up to "+s.max : "");
export function decodeFuserSchema(roles?: string[]): FuserSchema | undefined {
  try { const row=roles?.find(r=>r.startsWith(FUSER_SCHEMA_PREFIX)); return row ? JSON.parse(row.slice(FUSER_SCHEMA_PREFIX.length)) : undefined; } catch { return undefined; }
}
export function fuserOutputSupported(s: Pick<FuserSchema,"type"|"category"|"output">) { return s.category === "video" || (s.category === "image" && !["FalFlorence2CaptionNode","FalMoondreamNextNode"].includes(s.type)); }
export const fuserStartSocket = (s:FuserSocket) => s.kind === "image" && (/^(start_image|startImage|first_frame|firstFrame)$/.test(s.id) || s.id==="image" && /first frame|start frame|first-frame|start image/i.test(s.description || ""));
export const fuserEndSocket = (s:FuserSocket) => s.kind === "image" && /^(endImage|end_image|last_frame|lastFrame|end_frame)$/.test(s.id);
