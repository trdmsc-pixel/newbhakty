/** Wakes Claude by firing the owner's Claude Code routine (API trigger). One call per press: a repeat would start a second session. */
export const CLAUDE_FIRE_URL = /^https:\/\/api\.anthropic\.com\/v1\/claude_code\/routines\/trig_[A-Za-z0-9]{6,80}\/fire$/;
export const CLAUDE_FIRE_TOKEN = /^sk-ant-[A-Za-z0-9_-]{20,400}$/;
export type WakeResult = { ok: true } | { ok: false; error: string };

export async function wakeClaude(url: string, token: string, text: string, doFetch: typeof fetch = fetch): Promise<WakeResult> {
  if (!CLAUDE_FIRE_URL.test(url) || !CLAUDE_FIRE_TOKEN.test(token)) return { ok: false, error: "Claude's Fire URL or token is not valid. Paste them again in Settings." };
  try {
    const r = await doFetch(url, {
      method: "POST", redirect: "manual", signal: AbortSignal.timeout(10_000),
      headers: { authorization: `Bearer ${token}`, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({ text }),
    });
    r.body?.cancel().catch(() => {});
    if (r.ok) return { ok: true };
    return { ok: false, error: claudeError(r.status) };
  } catch (e: any) {
    return { ok: false, error: e?.name === "TimeoutError" ? "Claude did not answer in 10 seconds. It may still arrive; wait a moment before calling again." : "Could not reach Claude. Try again." };
  }
}
export function claudeError(status: number) {
  if (status === 401) return "Claude did not accept the token. Make a new one and paste it in Settings.";
  if (status === 429) return "Claude's limit is used up for now. Try again later or choose another AI.";
  if (status === 400) return "Claude's routine is paused. Turn it on at claude.ai/code/routines.";
  if (status === 403) return "This Claude account may not start routines from outside.";
  if (status === 404) return "Claude's routine was not found. Check the Fire URL in Settings.";
  return `Claude had a problem (${status}). Try again in a minute.`;
}
