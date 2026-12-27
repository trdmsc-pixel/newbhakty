// Runs the UI actions ChatGPT / Claude / Gemini send through the connector's studio_ui tool, on the owner's
// open Studio OS, and writes back what happened. One open window claims each command; visible windows go first.
import { aimConnectors } from "../connectors/Connectors";
import { aimSettings } from "./SettingsIndex";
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
const aiPoint = (client: string, el: HTMLElement, click = false, label?: string, mode?: string) => window.dispatchEvent(new CustomEvent("sos:ai-point", { detail: { client, el, click, label, mode } }));
/** Where to look: a prompt card or the editor when asked, else the open editor first, then the whole app. */
const scopes = (within?: string): Element[] => {
  const all = root();
  const w = String(within || "").trim();
  const ed = [...document.querySelectorAll("[data-ai-editor]")].filter((e) => (e as HTMLElement).getClientRects().length);
  if (/^editor$/i.test(w)) { if (!ed.length) throw new Error("The prompt editor isn't open. Click \"Edit\" within the prompt first."); return ed; }
  if (w) {
    const card = document.querySelector(`[data-ai-target~="prompt:${w.toUpperCase().replace(/"/g, "")}"]`);
    if (!card) throw new Error(`Prompt ${w} isn't on screen. Use open_prompt first.`);
    return [card];
  }
  return [...ed, all];
};
const fieldName = (e: Element) => [e.getAttribute("aria-label"), e.getAttribute("placeholder"), e.getAttribute("name"), (e as HTMLElement).id && document.querySelector(`label[for="${(e as HTMLElement).id}"]`)?.textContent, e.closest("label")?.textContent]
  .filter(Boolean).join(" ").toLowerCase();
const setNative = (el: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement, value: string, ev: "input" | "change") => {
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(el, value);
  el.dispatchEvent(new Event(ev, { bubbles: true }));
  if (ev === "input") el.dispatchEvent(new Event("change", { bubbles: true }));
};
async function pointAndPress(client: string, el: HTMLElement, label?: string, mode = "click") {
  el.scrollIntoView({ block: "center", behavior: "smooth" }); await wait(260);
  aiPoint(client, el, false, label, mode); await wait(750);
  aiPoint(client, el, true, label, mode); await wait(180);
  flash(el, client);
}
const flash = (el: HTMLElement, client: string) => {
  el.style.setProperty("--ai-ring", (AI_SOURCES[client] || AI_SOURCES.mcp).ring);
  el.setAttribute("data-ai-state", "done");
  setTimeout(() => el.getAttribute("data-ai-state") === "done" && el.removeAttribute("data-ai-state"), 1600);
};
/** While a fix is waiting for the owner, an AI may not change prompt text through the screen either. */
async function noOpenFix() {
  const { data, error } = await supabase.from("studio_ai_fix_requests").select("id").in("status", ["queued", "called", "reading", "question", "proposed", "redirected", "failed"]).limit(1);
  if (error || data?.length) throw new Error("A prompt fix is waiting for the owner. Prompt text can only change through propose_prompt_fix and their approval.");
}
const route = (id: string) => window.dispatchEvent(new CustomEvent("sos:route", { detail: id }));
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function run(c: Cmd): Promise<string> {
  const a = c.args || {};
  switch (c.action) {
    case "open_screen": route(a.screen); return `Opened ${a.screen.replace(/_/g, " ")}.`;
    case "workspace_tab":
      if (a.tab === "settings") { aimSettings("workspace"); route("settings"); return "Opened Settings, Workspace."; }
      route("workspace"); await wait(250);
      try { localStorage.setItem("sos-ws-section", a.tab); } catch { /* */ }
      window.dispatchEvent(new CustomEvent("sos:ws-section", { detail: a.tab }));
      return `Switched the workspace to ${({ studio: "Prompt Studio", files: "Files", analytics: "Analytics", settings: "Settings" } as any)[a.tab] || a.tab}.`;
    case "settings_section":
      if (a.section === "mcp") { aimSettings("connectors"); aimConnectors("media"); route("settings"); return "Opened Settings, Connectors."; }
      try { localStorage.setItem("sos-ws-settings-sec", a.section); } catch { /* */ }
      aimSettings("workspace"); route("settings");
      await wait(150); window.dispatchEvent(new CustomEvent("sos:ws-settings-sec", { detail: a.section }));
      return `Opened workspace Settings → ${a.section}.`;
    case "open_project": window.dispatchEvent(new CustomEvent("sos:open-project-code", { detail: a.code })); return `Opened project ${String(a.code).toUpperCase()}.`;
    case "open_prompt": {
      openAiTarget({ target_type: "prompt", target_key: String(a.code).toUpperCase() }); await wait(900);
      const card = document.querySelector(`[data-ai-target~="prompt:${String(a.code).toUpperCase().replace(/"/g, "")}"]`) as HTMLElement | null;
      if (card) aiPoint(c.client, card, true, `Opening ${String(a.code).toUpperCase()}`, "open");
    }
      return `Opened prompt ${String(a.code).toUpperCase()}.`;
    case "search": {
      const box = [...root().querySelectorAll("input")].find((i) => visible(i) && /search/i.test(fieldName(i))) as HTMLElement | undefined;
      if (box) { aiPoint(c.client, box, true, `Searching “${String(a.text || "").slice(0, 30)}”`, "type"); await wait(700); }
      window.dispatchEvent(new CustomEvent("sos:search", { detail: String(a.text || "") }));
    }
      return `Searched for "${a.text}".`;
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
      aiPoint(c.client, el, false, a.to === "bottom" ? "Scrolling down" : "Scrolling up", "scroll"); await wait(500);
      el.scrollTo({ top: a.to === "bottom" ? el.scrollHeight : 0, behavior: "smooth" });
      window.scrollTo({ top: a.to === "bottom" ? document.body.scrollHeight : 0, behavior: "smooth" });
      return `Scrolled to the ${a.to || "top"}.`;
    }
    case "click": {
      const want = String(a.text || "").trim().toLowerCase();
      if (!want) throw new Error("Say which button to press.");
      for (const scope of scopes(a.within)) {
        const els = [...scope.querySelectorAll("button, a[href], [role=button], [role=tab], [role=switch], [role=menuitem], [role=radio], summary")].filter(visible).filter((e) => !(e as HTMLButtonElement).disabled);
        const exact = els.filter((e) => nameOf(e).toLowerCase() === want);
        const loose = exact.length ? exact : els.filter((e) => nameOf(e).toLowerCase().startsWith(want) || nameOf(e).toLowerCase().includes(want));
        if (!loose.length) { if (scope !== root()) continue; throw new Error(`No button called "${a.text}" on the screen that's open. Visible: ${[...new Set(els.map(nameOf).filter(Boolean))].slice(0, 40).join(" · ")}`); }
        if (loose.length > 1 && !exact.length) throw new Error(`"${a.text}" matches ${loose.length} buttons: ${loose.slice(0, 8).map(nameOf).join(" · ")}. Use the full name, or pass within (a prompt code or "editor").`);
        const el = (exact[0] || loose[0]) as HTMLElement;
        const label = nameOf(el);
        if (UNSAFE_CLICK.test(label) || UNSAFE_CLICK.test(want)) throw new Error(`"${label}" is a button AI can't press. Ask the owner to do it.`);
        if (/use this version/i.test(label)) await noOpenFix();
        await pointAndPress(c.client, el, `Pressing “${label.slice(0, 40)}”`);
        el.click();
        return `Pressed "${label}".`;
      }
      throw new Error(`No button called "${a.text}".`);
    }
    case "select": {
      const f = String(a.field || "").trim().toLowerCase(), v = String(a.value || "").trim().toLowerCase();
      for (const scope of scopes(a.within)) {
        // Themed dropdowns keep a hidden native twin: match it, and point at its visible trigger.
        const sel = [...scope.querySelectorAll("select")].filter((e) => visible(e) || (e.classList.contains("sos-tselect-native") && visible(e.nextElementSibling as Element))).find((e) => fieldName(e).includes(f)) as HTMLSelectElement | undefined;
        if (!sel) continue;
        const face = sel.classList.contains("sos-tselect-native") ? (sel.nextElementSibling as HTMLElement) : sel;
        if (sel.disabled) throw new Error(`"${a.field}" can't be changed for this model.`);
        const opts = [...sel.options];
        const opt = opts.find((o) => o.value.toLowerCase() === v || o.text.trim().toLowerCase() === v) || opts.find((o) => o.text.toLowerCase().includes(v) || o.value.toLowerCase().includes(v));
        if (!opt) throw new Error(`"${a.field}" has no option "${a.value}". Options: ${opts.map((o) => o.text.trim()).slice(0, 40).join(" · ")}`);
        await pointAndPress(c.client, face, `Picking ${opt.text.trim().slice(0, 36)}`, "select");
        setNative(sel, opt.value, "change");
        return `Set ${a.field} to ${opt.text.trim()}.`;
      }
      throw new Error(`No dropdown called "${a.field}" on screen. Open the prompt first (open_prompt); its engine, model, aspect, duration and resolution are on the card.`);
    }
    case "type": {
      const f = String(a.field || "").trim().toLowerCase();
      for (const scope of scopes(a.within)) {
        const el = [...scope.querySelectorAll("input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=file]), textarea")].filter(visible).find((e) => fieldName(e).includes(f)) as HTMLInputElement | undefined;
        if (!el) continue;
        if (el.closest("[data-ai-editor]") && (el.tagName === "TEXTAREA" || /prompt|negative/.test(fieldName(el)))) await noOpenFix();
        await pointAndPress(c.client, el, `Typing in ${String(a.field).slice(0, 30)}`, "type");
        el.focus();
        setNative(el, String(a.text || ""), "input");
        return `Typed into ${a.field}.`;
      }
      throw new Error(`No text field called "${a.field}" on screen.`);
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
