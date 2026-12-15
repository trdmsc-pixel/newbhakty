// Runs the UI actions ChatGPT / Claude / Gemini send through the connector's studio_ui tool, on the owner's
// open Studio OS, and writes back what happened. One open window claims each command; visible windows go first.
import { useEffect } from "react";
import { supabase } from "../../lib/supabase";
import { AI_SOURCES } from "./PromptRevisions";
import { openAiTarget } from "./AiPresence";
import { UNSAFE_CLICK } from "../aiControl";

interface Cmd { id: string; client: string; action: string; args: any; status: string; result: string | null; created_at: string }

const root = () => (document.querySelector(".studio-os-root") as HTMLElement) || document.body;
// AI control switches (and anything marked data-ai-noclick) are never pressable by an AI.
const visible = (el: Element) => (el as HTMLElement).getClientRects().length > 0 && !(el as HTMLElement).closest("[aria-hidden='true'], .sos-ai-layer, [data-ai-noclick]");
const nameOf = (el: Element) => ((el.getAttribute("aria-label") || (el as HTMLElement).innerText || el.getAttribute("title") || "").replace(/\s+/g, " ").trim());
const aiPoint = (client: string, el: HTMLElement, click = false) => window.dispatchEvent(new CustomEvent("sos:ai-point", { detail: { client, el, click } }));
const flash = (el: HTMLElement, client: string) => {
  el.style.setProperty("--ai-ring", (AI_SOURCES[client] || AI_SOURCES.mcp).ring);
  el.setAttribute("data-ai-state", "done");
  setTimeout(() => el.getAttribute("data-ai-state") === "done" && el.removeAttribute("data-ai-state"), 1600);
};
const route = (id: string) => window.dispatchEvent(new CustomEvent("sos:route", { detail: id }));
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function run(c: Cmd): Promise<string> {
  const a = c.args || {};
  switch (c.action) {
    case "open_screen": route(a.screen); return `Opened ${a.screen.replace(/_/g, " ")}.`;
    case "workspace_tab":
      route("workspace"); await wait(250);
      try { localStorage.setItem("sos-ws-section", a.tab); } catch { /* */ }
      window.dispatchEvent(new CustomEvent("sos:ws-section", { detail: a.tab }));
      return `Switched the workspace to ${({ studio: "Prompt Studio", files: "Files", analytics: "Analytics", settings: "Settings" } as any)[a.tab] || a.tab}.`;
    case "settings_section":
      route("workspace"); await wait(250);
      try { localStorage.setItem("sos-ws-settings-sec", a.section); localStorage.setItem("sos-ws-section", "settings"); } catch { /* */ }
      window.dispatchEvent(new CustomEvent("sos:ws-section", { detail: "settings" }));
      await wait(150); window.dispatchEvent(new CustomEvent("sos:ws-settings-sec", { detail: a.section }));
      return `Opened workspace Settings → ${a.section}.`;
    case "open_project": window.dispatchEvent(new CustomEvent("sos:open-project-code", { detail: a.code })); return `Opened project ${String(a.code).toUpperCase()}.`;
    case "open_prompt": openAiTarget({ target_type: "prompt", target_key: String(a.code).toUpperCase() }); return `Opened prompt ${String(a.code).toUpperCase()}.`;
    case "search": window.dispatchEvent(new CustomEvent("sos:search", { detail: String(a.text || "") })); return `Searched for "${a.text}".`;
    case "new_task": window.dispatchEvent(new Event("sos:quick-add")); return "Opened New task.";
    case "open_copilot": {
      const b = root().querySelector('button[aria-label="Open Studio Copilot (Ctrl+J)"]') as HTMLElement | null;
      if (!b) throw new Error("Studio Copilot isn't available on this screen.");
      aiPoint(c.client, b as HTMLElement); await wait(700); aiPoint(c.client, b as HTMLElement, true); await wait(180);
      b.click(); return "Opened Studio Copilot.";
    }
    case "open_notifications": {
      const b = root().querySelector('[data-ai-ui="bell"]') as HTMLElement | null;
      if (!b) throw new Error("Notifications aren't available on this screen.");
      aiPoint(c.client, b as HTMLElement); await wait(700); aiPoint(c.client, b as HTMLElement, true); await wait(180);
      b.click(); return "Opened notifications.";
    }
    case "scroll": {
      const el = (root().querySelector("main") as HTMLElement) || document.scrollingElement as HTMLElement;
      el.scrollTo({ top: a.to === "bottom" ? el.scrollHeight : 0, behavior: "smooth" });
      window.scrollTo({ top: a.to === "bottom" ? document.body.scrollHeight : 0, behavior: "smooth" });
      return `Scrolled to the ${a.to || "top"}.`;
    }
    case "click": {
      const want = String(a.text || "").trim().toLowerCase();
      if (!want) throw new Error("Say which button to press.");
      const els = [...root().querySelectorAll("button, a[href], [role=button], [role=tab], [role=switch], [role=menuitem], summary")].filter(visible).filter((e) => !(e as HTMLButtonElement).disabled);
      const exact = els.filter((e) => nameOf(e).toLowerCase() === want);
      const loose = exact.length ? exact : els.filter((e) => nameOf(e).toLowerCase().startsWith(want) || nameOf(e).toLowerCase().includes(want));
      if (!loose.length) throw new Error(`No button called "${a.text}" on the screen that's open. Visible: ${[...new Set(els.map(nameOf).filter(Boolean))].slice(0, 30).join(" · ")}`);
      if (loose.length > 1 && !exact.length) throw new Error(`"${a.text}" matches ${loose.length} buttons: ${loose.slice(0, 8).map(nameOf).join(" · ")}. Use the full name.`);
      const el = loose[0] as HTMLElement;
      const label = nameOf(el);
      if (UNSAFE_CLICK.test(label) || UNSAFE_CLICK.test(want)) throw new Error(`"${label}" is a button AI can't press. Ask the owner to do it.`);
      el.scrollIntoView({ block: "center", behavior: "smooth" }); await wait(250);
      aiPoint(c.client, el); await wait(750);
      aiPoint(c.client, el, true); await wait(180);
      flash(el, c.client); el.click();
      return `Pressed "${label}".`;
    }
  }
  throw new Error(`Unknown action ${c.action}.`);
}

/** Mounted once in the shell for the owner (inside the AI layer). */
export function useAiRemote() {
  useEffect(() => {
    const me = Math.random().toString(36).slice(2, 10);
    const take = async (c: Cmd) => {
      if (c.status !== "pending" || c.result || Date.now() - new Date(c.created_at).getTime() > 15000) return;
      if (document.visibilityState !== "visible") await wait(1200); // let a window you're looking at take it
      const { data } = await supabase.from("studio_ai_commands").update({ result: `claimed:${me}` }).eq("id", c.id).eq("status", "pending").is("result", null).select("id");
      if (!data?.length) return;
      try {
        const result = await run(c);
        await supabase.from("studio_ai_commands").update({ status: "done", result, done_at: new Date().toISOString() }).eq("id", c.id);
      } catch (e: any) {
        await supabase.from("studio_ai_commands").update({ status: "failed", result: String(e?.message || e).slice(0, 600), done_at: new Date().toISOString() }).eq("id", c.id);
      }
    };
    const ch = supabase.channel(`sos-ai-remote-${me}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "studio_ai_commands" }, (m: any) => { take(m.new as Cmd); })
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, []);
}

// Lets the screenshot QA (and a console) try an action without a live connector call. Client-side only.
if (typeof window !== "undefined") (window as any).__sosAiRemote = (action: string, args: any) => run({ id: "local", client: "claude", action, args, status: "pending", result: null, created_at: new Date().toISOString() });
