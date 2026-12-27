import assert from "node:assert/strict";
import { test } from "node:test";
import { keep, signInStorage } from "../src/lib/roomyStorage";

function small(limit: number) {
  const m = new Map<string, string>();
  return { m, get length() { return m.size; }, key: (i: number) => [...m.keys()][i] ?? null, getItem: (k: string) => m.get(k) ?? null, removeItem: (k: string) => void m.delete(k),
    setItem(k: string, v: string) { let n = k.length + v.length; for (const [a, b] of m) if (a !== k) n += a.length + b.length; if (n > limit) throw new Error("The quota has been exceeded."); m.set(k, v); } };
}
test("a sign-in makes room by clearing copies, never drafts", () => {
  const s = small(1000);
  s.setItem("sos-ws-draft:v1:u:p", "my words"); s.setItem("sos-ws-prompt-snapshot-v2:u", "x".repeat(900));
  signInStorage(s).setItem("sb-x-auth-token", "t".repeat(200));
  assert.equal(s.getItem("sb-x-auth-token")?.length, 200);
  assert.equal(s.getItem("sos-ws-draft:v1:u:p"), "my words"); assert.equal(s.getItem("sos-ws-prompt-snapshot-v2:u"), null);
});
test("nothing is cleared while there is room", () => {
  const s = small(1000); s.setItem("sos-ws-prompt-snapshot-v2:u", "x".repeat(100));
  assert.equal(keep("a", "b", s), true); assert.ok(s.getItem("sos-ws-prompt-snapshot-v2:u"));
});
test("with no room at all the sign-in lasts for the page, and signing out ends it", () => {
  const s = small(100); s.setItem("sos-ws-draft:v1:u:p", "d".repeat(70)); const a = signInStorage(s);
  a.setItem("token", "t".repeat(50)); assert.equal(a.getItem("token")?.length, 50); a.removeItem("token"); assert.equal(a.getItem("token"), null);
  assert.doesNotThrow(() => signInStorage(null).setItem("token", "x"));
});
