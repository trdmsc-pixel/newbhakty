/**
 * Duplicate-aware uploads: before a file goes up, look for one with the same name in
 * the media library and ask what to do — use the library copy, replace it, or keep both.
 */
import { askChoice } from "../components/ConfirmDialog";

export interface LibAsset {
  id: string;
  name: string;
  url: string;
  type: "image" | "video";
}
export type DupDecision = { kind: "use"; asset: LibAsset } | { kind: "upload"; name: string; replace?: LibAsset } | null;

const norm = (n: string) => String(n || "").trim().toLowerCase();
const base = (n: string) => norm(n).replace(/\.[a-z0-9]{2,5}$/, "");

export function findDuplicate(name: string, kind: "image" | "video", assets: LibAsset[]): LibAsset | undefined {
  return (
    assets.find((a) => a.type === kind && norm(a.name) === norm(name)) ||
    // A video may come back as .mp4 after optimising (e.g. .mov → .mp4): same base name, same kind.
    assets.find((a) => a.type === kind && base(a.name) === base(name))
  );
}

function nextVersionName(name: string, assets: LibAsset[]) {
  const m = name.match(/^(.*?)(\.[^.]+)?$/)!;
  const stem = m[1].replace(/\s+v\d+$/i, "");
  const ext = m[2] || "";
  for (let v = 2; v < 100; v++) {
    const n = `${stem} v${v}${ext}`;
    if (!assets.some((a) => norm(a.name) === norm(n))) return n;
  }
  return `${stem} ${Date.now()}${ext}`;
}

/** Returns what to do. `null` = cancelled. No duplicate → upload under the same name. */
export async function resolveDuplicate(name: string, kind: "image" | "video", assets: LibAsset[]): Promise<DupDecision> {
  const dup = findDuplicate(name, kind, assets);
  if (!dup) return { kind: "upload", name };
  const v2 = nextVersionName(name, assets);
  const choice = await askChoice({
    title: `“${dup.name}” is already in your media library`,
    message: "Uploading it again would store a second copy. What would you like to do?",
    choices: [
      { id: "use", label: "Use the one in the library", hint: "Instant — nothing is uploaded", tone: "primary" },
      { id: "replace", label: "Replace the library file", hint: "Upload this one and remove the old copy if nothing else uses it" },
      { id: "both", label: `Keep both — save as “${v2}”`, hint: "Upload as a new version" },
    ],
  });
  if (choice === "use") return { kind: "use", asset: dup };
  if (choice === "replace") return { kind: "upload", name: dup.name, replace: dup };
  if (choice === "both") return { kind: "upload", name: v2 };
  return null;
}

export const renameFile = (f: File, name: string) => (f.name === name ? f : new File([f], name, { type: f.type, lastModified: f.lastModified }));
