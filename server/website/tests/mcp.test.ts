import test from "node:test";
import assert from "node:assert/strict";
import { HOME_SCHEMA } from "../../../src/home/schema.js";
import { callWebsiteTool, KINDS, recordFields, settingValue, WEBSITE_TOOLS } from "../mcpTools.js";
import { auditHtml } from "../siteAudit.js";
import { leadDbStatus, leadStatus } from "../../../src/admin/tabs/growthMetrics.js";

const field = (type: string) => HOME_SCHEMA.flatMap((s) => s.fields).find((f) => f.type === type)!;

/** A tiny in-memory stand-in for the database client. */
function fake(tables: Record<string, any[]>) {
  const from = (name: string) => {
    const rows = (tables[name] ||= []);
    let op = "read", body: any, count = false, tests: ((r: any) => boolean)[] = [], one = false, cap = Infinity;
    const q: any = {
      select: (_: string, o?: any) => ((count = Boolean(o?.head)), q), insert: (b: any) => ((op = "insert"), (body = b), q), update: (b: any) => ((op = "update"), (body = b), q), delete: () => ((op = "delete"), q),
      eq: (c: string, v: any) => (tests.push((r) => r[c] === v), q), in: (c: string, v: any[]) => (tests.push((r) => v.includes(r[c])), q), like: (c: string, v: string) => (tests.push((r) => String(r[c]).startsWith(v.replace("%", ""))), q),
      gte: () => q, order: () => q, range: () => q, limit: (n: number) => ((cap = n), q), maybeSingle: () => ((one = true), q), single: () => ((one = true), q),
      then: (ok: any, no: any) => Promise.resolve().then(() => {
        let hit = rows.filter((r) => tests.every((t) => t(r)));
        if (op === "insert") rows.push(...(hit = [structuredClone(body)].flat()));
        if (op === "update") hit.forEach((r) => Object.assign(r, structuredClone(body)));
        if (op === "delete") tables[name] = rows.filter((r) => !hit.includes(r));
        hit = structuredClone(hit.slice(0, cap));
        return { data: one ? hit[0] ?? null : hit, error: null, count: count ? hit.length : null };
      }).then(ok, no),
    };
    return q;
  };
  const rpc = async (_: string, { p_changes }: any) => {
    const s = (tables.site_settings ||= []), at = (k: string) => s.find((r) => r.key === k);
    const conflicts = p_changes.filter((c: any) => (at(c.key)?.value ?? null) !== c.before).map((c: any) => c.key);
    if (conflicts.length) return { data: { status: "conflict", conflicts }, error: null };
    for (const c of p_changes) { tables.site_settings = tables.site_settings.filter((r) => r.key !== c.key); if (c.value !== null) tables.site_settings.push({ key: c.key, value: c.value }); }
    return { data: { status: "applied" }, error: null };
  };
  return { from, rpc } as any;
}

test("every setting takes its own standard value", () => {
  for (const s of HOME_SCHEMA) for (const f of s.fields) if (!f.slot?.mode) assert.doesNotThrow(() => settingValue(f, f.def || (f.type === "number" ? String(f.min ?? 0) : f.def)), f.key);
});

test("wrong values are refused", () => {
  assert.throws(() => settingValue(field("toggle"), "maybe"));
  assert.throws(() => settingValue(field("number"), "tall"));
  assert.throws(() => settingValue(field("media"), "javascript:alert(1)"));
  assert.throws(() => settingValue(field("items"), [{ url: "javascript:alert(1)" }]));
  assert.throws(() => recordFields(KINDS.films, { secret: 1 }));
  assert.throws(() => recordFields(KINDS.menu, { target_url: "javascript:alert(1)" }));
  assert.throws(() => recordFields(KINDS.leads, { email: "a@b.c" }));
});

test("a settings change is saved, listed and undone", async () => {
  const t: Record<string, any[]> = { site_settings: [{ key: "hp_hero_line1", value: "OLD" }] }, db = fake(t);
  const r: any = await callWebsiteTool(db, "website_update_settings", { changes: [{ key: "hp_hero_line1", value: "NEW" }, { key: "hp_grain", value: false }] }, "Claude");
  assert.equal(r.changed, 2);
  const h: any = await callWebsiteTool(db, "website_history", {}, "Claude");
  assert.equal(h.changes[0].by, "Claude");
  await callWebsiteTool(db, "website_undo", { change_id: r.change_id }, "Claude");
  assert.deepEqual(t.site_settings, [{ key: "hp_hero_line1", value: "OLD" }]);
  await assert.rejects(() => callWebsiteTool(db, "website_undo", { change_id: r.change_id }, "Claude") as Promise<unknown>, /already/);
});

test("a new picture in an image-or-video box is the one shown", async () => {
  const t: Record<string, any[]> = { site_settings: [{ key: "hp_hero_media", value: "video" }] };
  await callWebsiteTool(fake(t), "website_update_settings", { changes: [{ key: "hp_hero_poster", value: "https://x.test/a.jpg" }] }, "A");
  assert.equal(t.site_settings.find((r) => r.key === "hp_hero_media").value, "image");
});

test("records: add, edit, remove and undo", async () => {
  const t: Record<string, any[]> = {}, db = fake(t);
  const made: any = await callWebsiteTool(db, "website_save_record", { kind: "films", fields: { title: "Film", published: true } }, "GPT");
  assert.equal(t.portfolio_works[0].page, "ai");
  const edit: any = await callWebsiteTool(db, "website_save_record", { kind: "films", id: made.record.id, fields: { summary: "Two" } }, "GPT");
  await callWebsiteTool(db, "website_save_record", { kind: "films", id: made.record.id, fields: { title: "Renamed" } }, "GPT");
  await callWebsiteTool(db, "website_undo", { change_id: edit.change_id }, "GPT");
  assert.equal(t.portfolio_works[0].title, "Renamed", "a later edit is kept");
  assert.equal(t.portfolio_works[0].summary, null);
  const gone: any = await callWebsiteTool(db, "website_remove_record", { kind: "films", id: made.record.id }, "GPT");
  assert.equal(t.portfolio_works.length, 0);
  await callWebsiteTool(db, "website_undo", { change_id: gone.change_id }, "GPT");
  assert.equal(t.portfolio_works[0].title, "Renamed");
});

test("the change log cannot be read or removed as research", async () => {
  const db = fake({ site_settings: [] });
  await callWebsiteTool(db, "website_update_settings", { changes: [{ key: "hp_hero_line1", value: "X" }] }, "A");
  assert.equal(((await callWebsiteTool(db, "website_list_records", { kind: "research" }, "A")) as any).count, 0);
  await assert.rejects(() => callWebsiteTool(db, "website_save_record", { kind: "research", fields: { area: "Performance", subject: "change:me" } }, "A") as Promise<unknown>);
});

test("tools, audit and lead statuses", () => {
  assert.equal(new Set(WEBSITE_TOOLS.map((t) => t.name)).size, WEBSITE_TOOLS.length);
  const a = auditHtml("/", "<title>Hi</title><h1>One</h1><h1>Two</h1><img src=x>");
  assert.ok(a.problems.includes("2 main headings; one is best") && a.problems.includes("1 image without alt text"));
  for (const s of ["New", "Replied", "Archived"]) assert.equal(leadStatus(leadDbStatus(s)), s);
  assert.equal(leadDbStatus("Replied"), "in_progress");
});
