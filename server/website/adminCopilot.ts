import { registerAdminSeo } from "./adminSeo.js";
/**
 * Admin Copilot (AI mode): Gemini reads the website's editable settings and proposes
 * changes as tool calls. The browser validates them against the schema, shows an
 * approval plan, and applies them to the admin draft (live after Publish).
 *   POST /api/admin/copilot/chat   — admin key or owner session required
 */
import type { Express, Request, Response } from "express";
import { z } from "zod";
import { extractBearerToken, getEnv, verifyOwnerJwt } from "../studioOsRoutes.js";
import { geminiGenerate } from "../../lib/ai/geminiClient.js";

async function isAdmin(req: Request): Promise<boolean> {
  const jwt = extractBearerToken(req);
  if (jwt && (await verifyOwnerJwt(jwt)).ok) return true;
  const key = String(req.headers["x-admin-key"] || "");
  const pass = getEnv("ADMIN_PASSWORD") || getEnv("VITE_ADMIN_PASSWORD") || "admin_bhakty_studio";
  return !!key && key === pass;
}

const S = (description: string) => ({ type: "STRING", description });

const DECLARATIONS = [
  {
    name: "set_settings",
    description: "Propose changing one or more website settings. Use exact keys from FIELDS. Values are strings: toggles 'true'/'false', selects one of the listed options, colours '#RRGGBB', numbers as digits. For 'items' / 'list' fields give the FULL new JSON array as a string (keep existing entries unless asked to remove them).",
    parameters: {
      type: "OBJECT",
      properties: {
        changes: { type: "ARRAY", items: { type: "OBJECT", properties: { key: S("Exact setting key, e.g. hp_hero_line1"), value: S("New value as a string") }, required: ["key", "value"] } },
      },
      required: ["changes"],
    },
  },
  {
    name: "update_work",
    description: "Propose changing a Selected Work project's flags by its title (published = visible on the site, featured, confidential = never shown).",
    parameters: { type: "OBJECT", properties: { title: S("Project title as listed in WORKS"), published: { type: "BOOLEAN" }, featured: { type: "BOOLEAN" }, confidential: { type: "BOOLEAN" } }, required: ["title"] },
  },
  {
    name: "update_logo",
    description: "Propose showing or hiding a brand logo in the logo loop by name.",
    parameters: { type: "OBJECT", properties: { name: S("Logo name as listed in LOGOS"), visible: { type: "BOOLEAN" } }, required: ["name", "visible"] },
  },
  {
    name: "add_faq",
    description: "Propose adding one FAQ (question and answer) to the homepage FAQ.",
    parameters: { type: "OBJECT", properties: { q: S("Question"), a: S("Answer, 1–3 sentences") }, required: ["q", "a"] },
  },
  { name: "publish", description: "Propose publishing all draft changes to the live website. Only when the user asks to publish / go live." },
];

const SYSTEM = `You are the website Copilot inside the admin of The Chanting Studio (thechantingstudio.in), an AI-native cinematic film studio in Delhi working worldwide.
You can see every editable homepage setting (FIELDS, with current values), the Selected Work projects (WORKS) and brand logos (LOGOS).
When the user asks for a change, call the matching tool(s) — several if needed. Tools only PROPOSE changes: the user reviews a plan and applies it to the draft, then publishes. Never claim something is done or live.
Copy: confident, cinematic, concise, premium. Headlines in the site's style (often uppercase, short). Keep brand facts accurate.
Honesty rules (strict): never invent testimonials, client names, statistics, awards or results; never show confidential client work; if asked for numbers or quotes, use only what the user gives.
Use exact keys from FIELDS. If a request is ambiguous, ask a short question instead of guessing. If asked a question about the site, answer from FIELDS.
Reply briefly: what you'd change and why, then the tool calls.`;

const bodySchema = z.object({
  messages: z.array(z.object({ role: z.enum(["user", "model"]), text: z.string().max(20000) })).min(1).max(30),
  context: z.object({
    fields: z.array(z.any()).max(2000),
    works: z.array(z.any()).max(300).default([]),
    logos: z.array(z.any()).max(300).default([]),
    tab: z.string().max(40).optional(),
  }),
});

export function registerAdminCopilotRoutes(app: Express) {
  registerAdminSeo(app);
  app.post("/api/admin/copilot/chat", async (req: Request, res: Response) => {
    if (!(await isAdmin(req))) return res.status(401).json({ error: "Admin sign-in required." });
    const parsed = bodySchema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ error: "Invalid request." });
    const { messages, context } = parsed.data;
    const contents = messages.slice(-20).map((m) => ({ role: m.role, parts: [{ text: m.text || "…" }] }));
    try {
      const { data } = await geminiGenerate(
        {
          systemInstruction: {
            parts: [{ text: `${SYSTEM}${context.tab ? `\nThe user is on the admin tab: ${context.tab}.` : ""}\n\nFIELDS (JSON):\n${JSON.stringify(context.fields)}\n\nWORKS:\n${JSON.stringify(context.works)}\n\nLOGOS:\n${JSON.stringify(context.logos)}` }],
          },
          contents,
          tools: [{ functionDeclarations: DECLARATIONS }],
          toolConfig: { functionCallingConfig: { mode: "AUTO" } },
          generationConfig: { temperature: 0.4, maxOutputTokens: 4096 },
        },
        { tier: "smart" }
      );
      const parts: any[] = data?.candidates?.[0]?.content?.parts || [];
      let text = parts.filter((p) => typeof p.text === "string").map((p) => p.text).join("").trim();
      const actions = parts.filter((p) => p.functionCall && DECLARATIONS.some((d) => d.name === p.functionCall.name)).map((p) => ({ tool: p.functionCall.name, args: p.functionCall.args || {} }));
      if (!text && actions.length) text = "Here's what I'd change — review the plan and apply.";
      if (!text) text = "I couldn't produce an answer — try rephrasing.";
      res.json({ text, actions });
    } catch (err: any) {
      res.status(err?.status === 429 ? 429 : 502).json({ error: err?.message || "Gemini is unavailable right now." });
    }
  });
}
