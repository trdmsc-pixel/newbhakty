/**
 * Explicit allowlist of compressed public previews already published to the GitHub
 * media branch. Never mirror an arbitrary Workspace or client asset on view.
 */
const published = new Set([
  "225ec461-5cf6-453f-8959-b621b2713e8f",
  "9503db5c-bb97-4afe-bfd7-aba609857cdb",
  "beda0db5-c186-41de-9834-1302c6fe1b5a",
  "a179373b-8b2f-46a8-bf18-798e9c795e73",
  "7ae45d2e-36cc-43c1-8cdd-af66cee29467",
  "d08dae9e-800d-4de0-89e8-6eb6fba9bd40",
  "7b24f21c-8fa5-408e-971c-05988b06d121",
  "f59fbb32-dbd8-43b6-a1ac-6f31d8220601",
]);
const previewHost = "https://raw.githubusercontent.com/trdmsc-pixel/newbhakty/media";

export function studioVideoPreview(original: string): { url: string; poster: string } | undefined {
  try {
    const url = new URL(original);
    if (url.origin !== "https://kiynfcgdtmfcfmkgsyxo.supabase.co") return;
    const match = /^\/storage\/v1\/object\/public\/videos\/studio-(?:refs|results)\/[a-f0-9-]{36}\/([a-f0-9-]{36})\.mp4$/i.exec(url.pathname);
    if (!match || !published.has(match[1])) return;
    const base = `${previewHost}/sos-preview-${match[1]}`;
    return { url: `${base}.mp4`, poster: `${base}.webp` };
  } catch {
    return undefined;
  }
}
