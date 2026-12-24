import { services } from "./services";

/** Tools for an AI working in the visitor's own browser (WebMCP). They read and point; nothing is ever sent for the visitor. */
export function offerAiTools(openBrief: (type: string) => void): () => void {
  const mc = (navigator as any).modelContext;
  if (typeof mc?.registerTool !== "function") return () => {};
  const text = (t: string) => ({ content: [{ type: "text", text: t }] });
  const stop = new AbortController();
  const add = (tool: object) => { try { Promise.resolve(mc.registerTool(tool, { signal: stop.signal })).catch(() => {}); } catch { /* not offered here */ } };
  add({
    name: "list_services",
    description: "List the video production services The Chanting Studio offers, what each is for, what to send in a brief, and its page.",
    inputSchema: { type: "object", properties: {} },
    annotations: { readOnlyHint: true },
    execute: async () => text(JSON.stringify(services.map((s) => ({ service: s.label, about: s.statement, brief: s.brief, url: location.origin + s.path })))),
  });
  add({
    name: "open_brief_form",
    description: "Show the project brief form with a service chosen. The visitor fills it in and sends it.",
    inputSchema: { type: "object", properties: { service: { type: "string", enum: services.map((s) => s.label) } }, required: ["service"] },
    execute: async ({ service }: { service: string }) => {
      const s = services.find((x) => x.label === service);
      if (!s) return text("Unknown service. Use list_services for the names.");
      openBrief(s.type);
      return text(`The brief form is open for ${s.label}. The visitor needs to complete and send it.`);
    },
  });
  return () => stop.abort();
}
