export type ActivityDismissals = { day: string; ids: string[] };
export const activityDismissalKey = (viewerId: string) => `tcs_studio_today_dismissed_v1:${viewerId}`;
const MAX_DISMISSALS = 4096;

export function activityLocalDay(date = new Date()) {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
}

export function readActivityDismissals(raw: string | null, day: string): ActivityDismissals {
  const empty = { day, ids: [] };
  if (!raw) return empty;
  try {
    const parsed = JSON.parse(raw);
    if (parsed?.day !== day || !Array.isArray(parsed.ids)) return empty;
    return { day, ids: [...new Set<string>(parsed.ids.filter((id: unknown): id is string => typeof id === "string" && !!id && id.length <= 512))].slice(-MAX_DISMISSALS) };
  } catch {
    return empty;
  }
}

export function setActivityDismissed(state: ActivityDismissals, id: string, hidden: boolean): ActivityDismissals {
  const ids = hidden ? [...new Set([...state.ids, id])].slice(-MAX_DISMISSALS) : state.ids.filter((item) => item !== id);
  return { ...state, ids };
}

export function splitTodayActivity<T extends { id: string }>(items: readonly T[], ids: readonly string[]) {
  const hidden = new Set(ids);
  return {
    visible: items.filter((item) => !hidden.has(item.id)),
    dismissed: items.filter((item) => hidden.has(item.id)),
  };
}
