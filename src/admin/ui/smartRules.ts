import { HOME_SCHEMA as BASE, type HField, type HSection } from "../../home/schema";

type Get = (key: string) => string;
const on = (g: Get, k: string) => g(k) === "true";
const is = (g: Get, k: string, ...v: string[]) => v.includes(g(k));

/** A setting is shown only while it changes something on the website. */
export const SHOWN_WHEN: Record<string, (g: Get) => boolean> = {
  hp_accent_mode: () => true,
  hp_spectrum: (g) => is(g, "hp_accent_mode", "spectral"),
  hp_color_accent: (g) => is(g, "hp_accent_mode", "solid"),
  hp_btn_glow_strength: (g) => on(g, "hp_btn_glow"),
  hp_bg_blur: (g) => is(g, "hp_bg_style", "aura", "aura-grid"),
  hp_bg_animate: (g) => is(g, "hp_bg_style", "aura", "aura-grid"),
  hp_bg_intensity: (g) => is(g, "hp_bg_style", "aura", "aura-grid"),
  hp_bg_pattern: (g) => is(g, "hp_bg_style", "grid", "dots", "lines", "aura-grid"),
  hp_logo_arrangement: (g) => !is(g, "hp_logo_mode", "image"),
  hp_logo_text_color: (g) => !is(g, "hp_logo_mode", "image"),
  hp_logo_text: (g) => !is(g, "hp_logo_mode", "image"),
  navbar_logo_url: (g) => is(g, "hp_logo_mode", "image"),
  footer_logo_url: (g) => is(g, "hp_logo_mode", "image"),
  hp_logo_render: (g) => is(g, "hp_logo_mode", "image"),
  hp_hero_height: (g) => is(g, "hp_hero_layout", "fullbleed", "fullbleed_center"),
  hp_below_gap: (g) => is(g, "hp_hero_layout", "framed", "cinema"),
  hp_hero_ratio_desktop: (g) => is(g, "hp_hero_layout", "framed"),
  hp_hero_ratio_mobile: (g) => is(g, "hp_hero_layout", "framed"),
  hp_hero_hairline: (g) => is(g, "hp_hero_layout", "framed", "cinema"),
  hp_hero_b_line1: (g) => !is(g, "hp_hero_ab", "off"),
  hp_hero_b_line2: (g) => !is(g, "hp_hero_ab", "off"),
  hp_legacy_brands: (g) => !is(g, "hp_proof_brands_mode", "logos"),
  hp_proof_logo_height: (g) => is(g, "hp_proof_brands_mode", "logos"),
  hp_proof_logo_mono: (g) => is(g, "hp_proof_brands_mode", "logos"),
  hp_work_autoplay: (g) => is(g, "hp_work_layout", "carousel", "showcase"),
  hp_reel_cue_length: (g) => !is(g, "hp_reel_titles", "burned"),
  hp_reel_cues: (g) => !is(g, "hp_reel_titles", "burned"),
  hp_consent_text: (g) => !is(g, "hp_consent_mode", "off"),
  hp_consent_accept: (g) => !is(g, "hp_consent_mode", "off"),
  hp_consent_decline: (g) => !is(g, "hp_consent_mode", "off"),
  hp_gads_lead_label: (g) => !!g("hp_gads_id"),
  hp_form_err_phone: (g) => on(g, "hp_form_req_phone") || !!g("hp_form_err_phone"),
  hp_form_err_company: (g) => on(g, "hp_form_req_company"),
};

export type SmartCard = { title: string; /** The switch in the card's header. */ on?: string; keys: string[]; /** Starts folded. */ fold?: boolean };
const p = (list: string) => list.split(" ").map((k) => (/^(navbar_|footer_logo_url|contact_email|whatsapp_number|lead_sla)/.test(k) ? k : `hp_${k}`));
const card = (title: string, keys: string, more: Partial<SmartCard> = {}): SmartCard => ({ title, keys: p(keys), ...more });

/** Related settings share one card. Order here is the order on screen. */
export const CARDS: SmartCard[] = [
  // Top of the page
  card("Headline", "hero_eyebrow hero_line1 hero_line2 statement"),
  card("Buttons", "cta_primary_label cta_primary_target cta_secondary_label cta_secondary_target", { fold: true }),
  card("Small labels", "hero_reel_label hero_location", { fold: true }),
  card("Try a second headline", "hero_ab hero_b_line1 hero_b_line2", { fold: true }),
  card("Layout", "hero_layout hero_text_pos hero_cta_pos hero_height hero_ratio_desktop hero_ratio_mobile below_gap"),
  card("Sizes", "hero_title_size hero_eyebrow_size statement_size statement_align", { fold: true }),
  card("Over the picture", "hero_overlay hero_bottom_fade hero_dots hero_hairline", { fold: true }),
  // Look
  card("Main colours", "color_surface color_text color_muted color_card color_elevated color_surface_low color_outline"),
  card("Accent", "accent_mode spectrum color_accent"),
  card("Fonts", "font_display font_body font_ui display_scale ui_tracking"),
  card("Different font for one place", "font_hero font_headings font_statement font_nav font_buttons font_cards font_form font_faq font_footer", { fold: true }),
  card("Adobe Fonts", "adobe_kit font_ui_fallback", { fold: true }),
  card("Page background", "bg_style bg_color_1 bg_color_2 bg_color_3 bg_intensity bg_blur bg_pattern bg_animate grain"),
  card("Button glow", "btn_glow_strength", { on: "hp_btn_glow" }),
  // Header
  card("Logo", "logo_mode logo_arrangement logo_text logo_text_color navbar_logo_url footer_logo_url logo_height logo_height_mobile logo_render"),
  card("Header", "header_layout header_mode header_fade"),
  card("Header button", "nav_cta_label nav_cta_target nav_menu_label"),
  card("Client portal link", "nav_portal_label nav_portal_url", { on: "hp_nav_portal_show" }),
  // Sections
  card("Left card", "tri_left_caption"), card("Middle card", "tri_center_line1 tri_center_line2 tri_center_caption"), card("Right card", "tri_right_caption"),
  card("Brand side", "lane_brand_title lane_brand_text lane_brand_cta lane_brand_filter"),
  card("Epic side", "lane_epic_title lane_epic_text lane_epic_cta lane_epic_filter"),
  card("Client portal line", "process_portal_text process_portal_cta", { fold: true }),
  card("The studio", "about_eyebrow about_title about_text"), card("Founder", "founder_name founder_role founder_bio founded_year"), card("Facts", "about_location company_line", { fold: true }),
  // Work, brands
  card("Gallery", "work_layout work_autoplay work_limit work_hover_play"), card("Headings", "work_eyebrow work_title work_count_label work_empty", { fold: true }),
  card("Filters", "work_filters work_hide_empty_filters", { fold: true }), card("When a film opens", "work_role work_cta", { fold: true }),
  card("Clients row", "proof_label proof_locations proof_clients"), card("Brands row", "legacy_label proof_brands_mode legacy_brands proof_logo_height proof_logo_mono", { on: "hp_legacy_show" }),
  card("Movement and size", "proof_style proof_size proof_speed", { fold: true }),
  // Lead form: one card per question
  card("Project type", "form_q_type form_types form_err_type"),
  card("Budget", "form_q_budget form_budgets form_currency", { on: "hp_form_show_budget", fold: true }),
  card("Timeline", "form_q_timeline form_timelines", { on: "hp_form_show_timeline", fold: true }),
  card("Name", "form_l_name form_err_name", { fold: true }), card("Email", "form_l_email form_err_email", { fold: true }),
  card("Phone", "form_l_phone form_default_cc form_req_phone form_err_phone", { on: "hp_form_show_phone", fold: true }),
  card("Company", "form_l_company form_req_company form_err_company", { on: "hp_form_show_company", fold: true }),
  card("Project brief", "form_l_brief form_p_brief form_err_brief", { fold: true }),
  card("Reference link", "form_l_ref form_err_ref", { on: "hp_form_show_ref", fold: true }),
  card("How they heard about you", "form_l_hear form_hear", { on: "hp_form_show_hear", fold: true }),
  card("Form layout", "form_two_step form_show_aside form_eyebrow", { fold: true }),
  // Footer
  card("Closing headline and button", "footer_line footer_cta footer_cta_target", { on: "hp_footer_show_cta" }), card("Big logo", "footer_logo_align footer_logo_size", { on: "hp_footer_logo_show" }),
  card("Contact column", "footer_col_contact_title footer_contact_show_email footer_contact_show_whatsapp footer_contact_whatsapp_label", { on: "hp_footer_col_contact_show" }),
  card("Explore column", "footer_col_explore_title footer_explore", { on: "hp_footer_col_explore_show", fold: true }),
  card("Follow column", "footer_col_follow_title footer_follow", { on: "hp_footer_col_follow_show", fold: true }),
  card("Studio column", "footer_col_studio_title footer_studio", { on: "hp_footer_col_studio_show", fold: true }),
  card("Sticky bar on phones", "mobilebar_label mobilebar_whatsapp", { on: "hp_mobilebar_show" }),
  card("Auto-reply", "autoreply_subject autoreply_body", { on: "hp_autoreply_enabled" }),
  // Reel, ads, tracking
  card("Title cards", "reel_titles reel_cue_length reel_cues", { fold: true }),
  card("Brand landing page", "v_brand_line1 v_brand_line2 v_brand_statement v_brand_media v_brand_type v_brand_filter v_brand_title v_brand_desc", { fold: true }),
  card("Epic landing page", "v_epic_line1 v_epic_line2 v_epic_statement v_epic_media v_epic_type v_epic_filter v_epic_title v_epic_desc", { fold: true }),
  card("Cookie banner", "consent_mode consent_text consent_accept consent_decline"), card("Tracking codes", "ga4_id gads_id gads_lead_label clarity_id"),
];
export const cardOf = (key: string) => CARDS.findIndex((c) => c.on === key || c.keys.includes(key));

/** In the admin, a question's label, options and error sit with that question. The saved settings do not change. */
const QUESTION = /^hp_form_(?:l_|p_|hear$|default_cc$)/;
const TEXT = new Set(["hp_nav_portal_show", "hp_mobilebar_show", "hp_mobilebar_whatsapp", "hp_ticker_speed", "hp_ticker_size", "hp_reel_titles", "hp_reel_cue_length", "hp_hero_ab"]);
const MEDIA = new Set(["hp_founder_style", "hp_founder_fade"]);
export const HOME_SCHEMA: HSection[] = (() => {
  const all = BASE.flatMap((s) => s.fields);
  const moved = all.filter((f) => QUESTION.test(f.key));
  const plain = (f: HField): HField => (/^hp_form_[lq]_/.test(f.key) ? { ...f, label: "What the form asks" } : /^hp_form_err_/.test(f.key) ? { ...f, label: "Message when it is missing or wrong" } : f);
  const group = (f: HField): HField => (TEXT.has(f.key) ? { ...f, group: "text" } : MEDIA.has(f.key) ? { ...f, group: "media" } : f);
  return BASE.map((s) => {
    if (s.id === "form") return { ...s, title: "Questions", summary: "Turn a question on or off, then set its words and choices.", fields: [...s.fields, ...BASE.find((x) => x.id === "form_questions")!.fields, ...moved].map(plain).map(group) };
    if (s.id === "form_questions") return { ...s, fields: [] };
    return { ...s, fields: s.fields.filter((f) => !moved.includes(f)).map(group) };
  });
})();

/** What a typed code should look like. Empty is always fine. */
export function check(key: string, v: string): string {
  const x = v.trim();
  if (!x) return "";
  if (key === "hp_ga4_id") return /^G-[A-Z0-9]{6,}$/i.test(x) ? "" : "This code starts with G- (for example G-AB12CD34EF).";
  if (key === "hp_gads_id") return /^AW-\d{6,}$/i.test(x) ? "" : "This code starts with AW- and then numbers.";
  if (key === "contact_email") return /^\S+@\S+\.\S{2,}$/.test(x) ? "" : "This does not look like an email address.";
  if (key === "whatsapp_number") return /^\+?[\d\s-]{10,}$/.test(x) ? "" : "Add the full number with country code, for example +91.";
  return "";
}

/** How easy the text is to read on its background, 1 to 21. */
export function contrast(a: string, b: string): number {
  const lum = (hex: string) => {
    const m = /^#([0-9a-f]{6})$/i.exec(hex.trim());
    if (!m) return null;
    const [r, g, bl] = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const x = lum(a), y = lum(b);
  return x === null || y === null ? 21 : (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
