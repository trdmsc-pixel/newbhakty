export type SettingValue = string | null;
export type SettingChange = { key: string; before: SettingValue; value: SettingValue };
export type SettingPatch = Record<string, { before: SettingValue; value: SettingValue }>;
export type PublishVersion = { id: string; at: string; changes: SettingChange[] };
export type DraftState = { patch: SettingPatch; past: SettingPatch[]; future: SettingPatch[]; versions: PublishVersion[] };

export const emptyDraft = (): DraftState => ({ patch: {}, past: [], future: [], versions: [] });
export const rawValue = (settings: Record<string, string>, key: string): SettingValue => Object.hasOwn(settings, key) ? settings[key] : null;
export const patchEntries = (patch: SettingPatch): SettingChange[] => Object.entries(patch).map(([key, change]) => ({ key, ...change })).sort((a,b) => a.key.localeCompare(b.key));

export function overlaySettings(defaults: Record<string, string>, live: Record<string,string> | null, draft: SettingPatch) {
  const merged = { ...defaults, ...live };
  for (const { key, value } of patchEntries(draft)) {
    if (value === null) delete merged[key];
    else merged[key] = value;
  }
  return merged;
}

export function editPatch(draft: DraftState, key: string, value: SettingValue, live: Record<string,string>): DraftState {
  const before = draft.patch[key]?.before ?? rawValue(live, key);
  const original = Object.hasOwn(draft.patch, key) ? draft.patch[key].before : before;
  if (Object.hasOwn(draft.patch, key) && draft.patch[key].value === value || !Object.hasOwn(draft.patch, key) && original === value) return draft;
  const patch = { ...draft.patch };
  if (original === value) delete patch[key];
  else patch[key] = { before: original, value };
  return replacePatch(draft, patch);
}

export function replacePatch(draft: DraftState, patch: SettingPatch): DraftState {
  return { ...draft, patch, past: [...draft.past.slice(-14), draft.patch], future: [] };
}

export function undoDraft(draft: DraftState): DraftState {
  if (!draft.past.length) return draft;
  return { ...draft, patch: draft.past[draft.past.length - 1], past: draft.past.slice(0, -1), future: [draft.patch, ...draft.future].slice(0, 15) };
}

export function redoDraft(draft: DraftState): DraftState {
  if (!draft.future.length) return draft;
  return { ...draft, patch: draft.future[0], past: [...draft.past.slice(-14), draft.patch], future: draft.future.slice(1) };
}

export function invertVersion(version: PublishVersion): SettingPatch {
  return Object.fromEntries(version.changes.map(({ key, before, value }) => [key, { before: value, value: before }]));
}

export function draftConflicts(patch: SettingPatch, live: Record<string,string>): string[] {
  return patchEntries(patch).filter(({key, before}) => rawValue(live, key) !== before).map(({key}) => key);
}

const validValue = (v: unknown): v is SettingValue => v === null || typeof v === "string" && v.length <= 100_000;
const validKey = (k: string) => /^[a-z][a-z0-9_]{0,127}$/i.test(k) && !["constructor", "prototype", "__proto__"].includes(k);
const parsePatch = (value: unknown): SettingPatch => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).slice(0,700).filter(([key, change]) =>
    validKey(key) && change && validValue(change.before) && validValue(change.value)));
};

export function parseSavedDraft(saved: string | null): DraftState {
  try {
    if (!saved || saved.length > 2_000_000) return emptyDraft();
    const parsed = JSON.parse(saved);
    const versions: PublishVersion[] = Array.isArray(parsed.versions) ? parsed.versions.slice(0,8).filter((v: PublishVersion) =>
      v && typeof v.at === "string" && typeof v.id === "string" && Array.isArray(v.changes) && v.changes.length <= 700 &&
      v.changes.every(c => c && typeof c.key === "string" && validKey(c.key) && validValue(c.before) && validValue(c.value))) : [];
    return { ...emptyDraft(), patch: parsePatch(parsed.patch), versions };
  } catch { return emptyDraft(); }
}

export function serializeDraft(draft: DraftState) {
  return JSON.stringify({ patch: draft.patch, versions: draft.versions });
}
