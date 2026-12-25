export const ADMIN_SECTIONS = [
  { name: "Publish", pages: [["publish","publish","Publish","Review changes before they go live"]] },
  { name: "Content", pages: [
    ["pages","pages","Pages","Edit the homepage layout, copy and media"],
    ["portfolio","work","Work","Curate films and portfolio categories"],
    ["brand_logos","brands","Brands","Manage logos and the proof strip"],
    ["testimonials","testimonials","Testimonials","Manage quotes and video endorsements"],
    ["faq","faq","FAQ","Edit questions and answers"],
    ["footer","menu","Menu & footer","Edit site navigation and footer"],
  ] },
  { name: "Growth", pages: [
    ["form","lead-form","Lead form","Edit and test the inquiry form"],
    ["submissions","leads","Leads","Review incoming project inquiries"],
    ["ads","seo","SEO & campaigns","Audit pages and manage campaign settings"],
    ["analytics","analytics","Analytics","Measure the visitor-to-lead funnel"],
  ] },
  { name: "System", pages: [
    ["assets","media","Media","Browse, upload and manage site assets"],
    ["system","system","Appearance","Preview display preferences for this device"],
    ["ai","ai","AI control","Let Claude, ChatGPT or another AI run the website"],
  ] },
] as const;
export type AdminRoute = (typeof ADMIN_SECTIONS)[number]["pages"][number];
export const ADMIN_ROUTES: AdminRoute[] = ADMIN_SECTIONS.flatMap<AdminRoute>((section) => section.pages as readonly AdminRoute[]);
export type AdminTab = (typeof ADMIN_SECTIONS)[number]["pages"][number][0];
const ALIASES: Record<string, AdminTab> = { design: "pages", content: "pages", media: "assets", text: "pages", video: "pages", gallery: "portfolio", brands: "brand_logos", faq: "faq", form: "form", seo: "ads", footer: "footer", inquiries: "submissions" };

export function resolveAdminTab(input: string): AdminTab {
  const direct = ADMIN_ROUTES.find(([id]) => id === input);
  if (direct) return direct[0];
  if (Object.prototype.hasOwnProperty.call(ALIASES, input)) return ALIASES[input];
  return ADMIN_ROUTES.find(([, slug]) => slug === input)?.[0] ?? "pages";
}

export function readAdminLocation(pathname: string, search = ""): { tab: AdminTab; workId: string; pageField: string } {
  const slug = pathname.replace(/\/+$/, "").split("/")[2] ?? "";
  const tab = ADMIN_ROUTES.find(([, route]) => route === slug)?.[0] ?? resolveAdminTab(slug);
  const params = new URLSearchParams(search);
  return { tab, workId: tab === "portfolio" ? (params.get("work") ?? "").slice(0, 160) : "", pageField: (params.get("field") ?? "").slice(0, 160) };
}

export function adminHref(tab: AdminTab, option?: { workId?: string; pageField?: string }): string {
  const slug = ADMIN_ROUTES.find(([id]) => id === tab)?.[1] ?? "pages";
  const params = new URLSearchParams();
  if (tab === "portfolio" && option?.workId) params.set("work", option.workId);
  if (option?.pageField) params.set("field", option.pageField);
  return "/admin/" + slug + (params.size ? "?" + params.toString() : "");
}

export function sectionTone(tab: AdminTab) {
  switch (tab) {
    case "assets": return "media";
    case "system": case "publish": return "design";
    case "ads": return "seo";
    case "submissions": case "form": case "analytics": return "leads";
    default: return "content";
  }
}
