import test from "node:test";
import assert from "node:assert/strict";
import { allowedAfter } from "./store.js";
const t = (name: string, reads: boolean) => ({ name, title: name, about: "", reads, schema: {} });
test("a new connector is open to AIs for looking, not for changing", () => assert.deepEqual(allowedAfter({ tools: [], ai_tools: [] }, [t("find", true), t("send", false)]), ["find"]));
test("what the owner switched off stays off, what they switched on stays on", () => assert.deepEqual(allowedAfter({ tools: [t("find", true), t("send", false)], ai_tools: ["send"] }, [t("find", true), t("send", false), t("list", true)]), ["send", "list"]));
test("a tag says which service is meant, a plain name works too", async () => {
  const { meant } = await import("./ask.js"), mine = [{ name: "Notion" }, { name: "Canva" }, { name: "fal" }], names = (q: string) => meant(q, mine).map((c) => c.name);
  assert.deepEqual(names("@Notion find the brief, not in Canva"), ["Notion"]);
  assert.deepEqual(names("what is in canva and Notion?"), ["Notion", "Canva"]);
  assert.deepEqual(names("did we fall behind?"), []);
});
