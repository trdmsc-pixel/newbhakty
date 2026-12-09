import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { registerPhase3Routes } from "../../server/phase3/routes.ts";

const contents = path => readFileSync(new URL("../../" + path, import.meta.url), "utf8");
test("WhatsApp is no longer registered or offered in Studio OS", () => {
  for (const p of ["server/phase9/whatsapp.ts", "src/studio-os/screens/WhatsAppScreen.tsx", "src/studio-os/components/WhatsAppConnect.tsx",
    "src/studio-os/components/ProjectWhatsApp.tsx", "src/studio-os/components/WhatsAppImportModal.tsx", "src/studio-os/whatsappParser.ts"]) {
    assert.equal(existsSync(new URL("../../" + p, import.meta.url)), false, p);
  }
  assert.doesNotMatch(contents("server.ts"), /registerWhatsAppRoutes/);
  assert.doesNotMatch(contents("src/studio-os/StudioOSApp.tsx"), /WhatsAppScreen|WhatsAppImportModal|id: "whatsapp"/);
  assert.doesNotMatch(contents("src/studio-os/screens/InvoicesScreen.tsx"), /wa\.me/);
  assert.match(contents("src/studio-os/screens/InvoicesScreen.tsx"), /mailto:.*invoiceShareText/);
});
test("generic capture and inbox still register, but old WhatsApp source is refused", () => {
  const post = new Map();
  registerPhase3Routes({post:(route,handler)=>post.set(route,handler), get(){}, delete(){}, all(){}});
  for (const route of ["/api/ingest", "/api/ingest/website", "/api/studio-os/inbox/import", "/api/studio-os/gmail/sync-now"]) assert.ok(post.has(route),route);
  const phase3 = contents("server/phase3/routes.ts");
  assert.match(phase3, /source: z\.literal\("manual"\)\.default\("manual"\)/);
  assert.match(phase3, /source: z\.enum\(\["manual", "claude_task", "portal"\]\)/);
});
test("public WhatsApp contacts and ordinary portal messaging still exist", () => {
  assert.match(contents("src/home/useHome.ts"), /https:\/\/wa\.me\//);
  assert.match(contents("src/home/parts/LeadForm.tsx"), /whatsappLink\(/);
  assert.match(contents("server.ts"), /registerPortalNotifyRoutes\(app\)/);
  assert.match(contents("server/phase9/claudeMcp.ts"), /from\("studio_portal_messages"\)/);
  assert.match(contents("src/studio-os/screens/ProjectDetailScreen.tsx"), /Messages/);
  assert.match(contents("src/studio-os/screens/InboxScreen.tsx"), /whatsapp: "WhatsApp"/, "Historical inbox items keep source labels");
});
