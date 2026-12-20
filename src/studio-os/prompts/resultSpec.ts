export type ResultSpec = { aspect?: string; duration?: string | number; resolution?: string };
export type ResultSpecSource = ResultSpec & { aspect_ratio?: string; duration_seconds?: number };

export function resolveResultSpec(...sources: Array<ResultSpecSource | null | undefined>): ResultSpec {
  const nonempty = (v?: string) => typeof v === "string" && v.trim() && !/^(auto|unknown|any)$/i.test(v.trim()) ? v.trim() : undefined;
  const duration = (v?: string | number) => typeof v === "number" ? (Number.isFinite(v) && v > 0 ? v : undefined) : nonempty(v);
  const out: ResultSpec = {};
  for (const s of sources) {
    if (!s) continue;
    out.aspect ??= nonempty(s.aspect) ?? nonempty(s.aspect_ratio);
    out.duration ??= duration(s.duration) ?? duration(s.duration_seconds);
    out.resolution ??= nonempty(s.resolution);
  }
  return out;
}

export function formatResultSpec(s: ResultSpec): string {
  const seconds = s.duration && String(s.duration).replace(/^(\d+(?:\.\d+)?)\s*(?:s|seconds?)?$/i, "$1 SECONDS");
  return [s.aspect?.toUpperCase(), seconds && seconds.toUpperCase(), s.resolution?.toUpperCase()].filter(Boolean).join(" · ");
}

const gcd = (x: number, y: number): number => y ? gcd(y, x % y) : x;
export function measuredResultSpec(width: number, height: number, duration: number | undefined, video: boolean): ResultSpec {
  const valid = Number.isInteger(width) && Number.isInteger(height) && width > 0 && height > 0;
  const seconds = typeof duration === "number" && Number.isFinite(duration) && duration > 0
    ? (Math.abs(duration - Math.round(duration)) < 0.15 ? Math.round(duration) || duration : Number(duration.toFixed(1))) : undefined;
  if (!valid) return { duration: seconds };
  const common = [[1,1],[16,9],[9,16],[21,9],[9,21],[4,5],[5,4],[4,3],[3,4],[2,3],[3,2],[2,1],[1,2],[239,100]];
  const ratio = width / height;
  const closest = [...common].sort((a, b) => Math.abs(a[0] / a[1] - ratio) - Math.abs(b[0] / b[1] - ratio))[0];
  const g = gcd(width, height);
  const aspect = Math.abs(closest[0] / closest[1] - ratio) / ratio < 0.025
    ? closest.join(":") : (g >= 8 ? [width / g, height / g].join(":") : undefined);
  const short = Math.min(width, height), long = Math.max(width, height);
  const tier = [[1024,"1K"],[1536,"1.5K"],[2048,"2K"],[3072,"3K"],[4096,"4K"]] as const;
  const resolution = video ? short + "P" : tier.find(([px]) => Math.abs(px - long) / px < 0.045)?.[1] || width + "×" + height;
  return { aspect, duration: seconds, resolution };
}

export function normalizedModelLabel(label: string): string | undefined {
  return /^gpt[\s._-]*image[\s._-]*2[\s._-]+6$/i.test(label.trim()) ? "GPT Image 2.6" : undefined;
}
