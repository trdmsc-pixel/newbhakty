export interface WorkCategoryOption { value: string; label: string; }
const DEFAULTS: WorkCategoryOption[] = [
  { value: "brand", label: "Brand & tech" },
  { value: "commercial", label: "AI commercials" },
  { value: "trailers", label: "Trailers" },
  { value: "epics", label: "Epics" },
  { value: "music", label: "Music videos" },
  { value: "documentary", label: "Documentary" },
  { value: "agency", label: "Agency" },
];

const categoryValues = (value?: string) => (value || "").split(",").map((s) => s.trim()).filter(Boolean);

export function workCategoryOptions(config?: string, current?: string): WorkCategoryOption[] {
  const list = new Map(DEFAULTS.map((v) => [v.value, v]));
  try {
    const decoded = JSON.parse(config || "[]");
    if (Array.isArray(decoded)) decoded.forEach((x) => {
      if (typeof x?.value !== "string") return;
      const value = x.value.toLowerCase().trim();
      if (value && value !== "all") list.set(value, { value, label: typeof x.label === "string" && x.label.trim() ? x.label.trim() : value });
    });
  } catch { /* Broken config must not block editing an existing film. */ }
  categoryValues(current).forEach((item) => {
    const value = item.toLowerCase();
    if (!list.has(value)) list.set(value, { value, label: item + " (existing)" });
  });
  return [...list.values()];
}

export function toggleWorkCategory(current: string | undefined, choice: string) {
  const values = categoryValues(current);
  return (values.some((v) => v.toLowerCase() === choice)
    ? values.filter((v) => v.toLowerCase() !== choice)
    : [...values, choice]).join(", ");
}

export function mergeWorkOrdering<T extends { id: string }>(all: T[], reordered: T[]): T[] {
  const ids = new Set(reordered.map((item) => item.id));
  let i = 0;
  return all.map((item) => ids.has(item.id) ? reordered[i++] || item : item);
}
