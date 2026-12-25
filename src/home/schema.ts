import { pageFields } from "./pageSeo.js";
/**
 * Homepage v2 — content schema.
 *
 * Every piece of text, colour, toggle, list, video and link on the homepage is
 * declared here once: its site_settings key, its default, and how the admin
 * edits it. The homepage reads values through `useHome()`; the admin's
 * "Homepage" tab renders its editor straight from this file. To add something
 * editable, add a field here — nothing else needs to change.
 *
 * Storage: public.site_settings (key → string). Lists and repeatable items are
 * stored as JSON strings. A key that has never been saved falls back to `def`;
 * a key saved as "" stays empty (so any default can be switched off).
 *
 * Markers:
 *   todo: true   → shown in the admin with a "Needs Shyam" badge (TODO_SHYAM).
 *   review: true → draft copy written for Shyam to review (TODO_SHYAM_REVIEW).
 */

export type FieldType = "text" | "textarea" | "toggle" | "color" | "media" | "select" | "number" | "list" | "items";

export interface ItemField {
  key: string;
  label: string;
  type: "text" | "textarea" | "select" | "media" | "toggle";
  options?: { value: string; label: string }[];
  placeholder?: string;
  media?: "image" | "video";
  slot?: { video: string; image: string };
  /** Shown only while another field of the row has one of these values. */
  showIf?: { key: string; is: string[] };
}

export interface HField {
  key: string;
  label: string;
  type: FieldType;
  def: string;
  help?: string;
  options?: { value: string; label: string }[];
  item?: ItemField[];
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  todo?: boolean;
  review?: boolean;
  /** Media fields: what kind of file is expected. */
  media?: "image" | "video";
  /** Admin tab override (otherwise derived from section + field type). */
  group?: AdminGroup;
  /**
   * One media box for one place on the page: an Image / Video switch and only that file. `mode` holds the choice
   * (the field's own key unless given); `clear` lists older keys that would otherwise win over a new file.
   */
  slot?: { mode?: string; video: string; image: string; clear?: string[] };
  /** Edited inside that media box instead of on its own. */
  slotOf?: string;
  /** Shown in the admin only while it still holds a value. */
  older?: boolean;
}

export type AdminGroup = "design" | "text" | "media" | "gallery" | "brands" | "testimonials" | "form" | "faq" | "footer" | "ads";

/** Admin sidebar item for each group (ids are AdminApp tab ids). */
export const ADMIN_GROUPS: { id: AdminGroup; tab: string; label: string; hint: string }[] = [
  { id: "design", tab: "design", label: "Design", hint: "Layouts, header, hero, colours, type, background, logo" },
  { id: "text", tab: "content", label: "Text", hint: "Every headline, line and list" },
  { id: "media", tab: "media", label: "Videos & images", hint: "Hero loops, reel, posters, section videos" },
  { id: "gallery", tab: "portfolio", label: "Selected Work", hint: "Gallery layout, filters, extra sections and projects" },
  { id: "brands", tab: "brand_logos", label: "Brands", hint: "Client names, brand loop and logos" },
  { id: "testimonials", tab: "testimonials", label: "Testimonials", hint: "Quotes and their heading" },
  { id: "form", tab: "form", label: "Lead form", hint: "Fields, options, messages and auto-reply" },
  { id: "faq", tab: "faq", label: "FAQ", hint: "Questions and answers" },
  { id: "footer", tab: "footer", label: "Menu & footer", hint: "Header menu, contact details, footer and legal" },
  { id: "ads", tab: "ads", label: "Ads & SEO", hint: "Ad landings, titles, consent and tags" },
];

const SECTION_GROUP: Record<string, AdminGroup> = {
  form: "form",
  faq: "faq",
  footer: "footer",
  work: "gallery",
  extras: "gallery",
  proof: "brands",
  testimonials: "testimonials",
  variants: "ads",
  seo: "ads",
  tracking: "ads",
};

/** Rarely changed fine-tuning, folded under "More options" in each panel. */
export const ADVANCED_KEYS = new Set<string>([
  "hp_display_scale", "hp_radius_frame", "hp_radius_card", "hp_page_width", "hp_ui_tracking", "hp_font_ui_fallback", "hp_font_display", "hp_font_body",
  "hp_btn_glow_strength", "hp_bg_blur", "hp_bg_pattern", "hp_bg_color_3", "hp_spectrum", "hp_color_elevated", "hp_color_card", "hp_color_surface_low", "hp_color_outline",
  "hp_header_fade", "hp_logo_render", "hp_logo_height_mobile", "hp_nav_menu_label", "hp_logo_text_color",
  "hp_hero_overlay", "hp_hero_bottom_fade", "hp_hero_height", "hp_hero_ratio_desktop", "hp_hero_ratio_mobile", "hp_hero_dots", "hp_hero_hairline", "hp_statement_align",
  "hp_proof_speed", "hp_ticker_speed", "hp_ticker_size", "hp_proof_logo_mono",
  "hp_work_limit", "hp_work_autoplay", "hp_work_hide_empty_filters", "hp_work_count_label", "hp_work_hover_play",
  "hp_reel_cue_length", "hp_reel_duration", "hp_reel_titles",
  "hp_form_err_type", "hp_form_err_name", "hp_form_err_email", "hp_form_err_phone", "hp_form_err_company", "hp_form_err_brief", "hp_form_err_ref",
  "hp_form_back", "hp_form_sending", "hp_form_default_cc", "hp_form_currency", "hp_form_error", "hp_form_privacy",
  "hp_autoreply_subject", "hp_autoreply_body", "hp_whatsapp_text",
  "hp_consent_text", "hp_consent_accept", "hp_consent_decline", "hp_thankyou_title",
  "hp_footer_contact_whatsapp_label", "hp_footer_cta_target",
]);

/** Which admin tab a field belongs to. */
export function groupOf(sectionId: string, f: HField): AdminGroup {
  if (f.group) return f.group;
  if (SECTION_GROUP[sectionId]) return SECTION_GROUP[sectionId];
  if (sectionId.startsWith("form")) return "form";
  if (sectionId.startsWith("footer")) return "footer";
  if (f.type === "media") return "media";
  if (["text", "textarea", "list", "items"].includes(f.type)) return ["theme", "colours", "shape", "background"].includes(sectionId) ? "design" : "text";
  return "design";
}

export interface HSection {
  id: string;
  title: string;
  summary: string;
  fields: HField[];
}

const J = (v: unknown) => JSON.stringify(v);
const LINK: ItemField[] = [
  { key: "label", label: "Label", type: "text" },
  { key: "url", label: "Link (#section, /page or https://…)", type: "text" },
];

/** Section ids that can be re-ordered / switched on and off on the page. */
export const PAGE_SECTIONS = [
  { id: "proof", label: "Proof strip (client names)" },
  { id: "triptych", label: "Three-panel row" },
  { id: "ticker", label: "Services ticker" },
  { id: "work", label: "Selected work" },
  { id: "services", label: "What we make" },
  { id: "lanes", label: "Two-lane split" },
  { id: "process", label: "Process" },
  { id: "numbers", label: "Numbers band" },
  { id: "testimonials", label: "Testimonials" },
  { id: "about", label: "About / founder" },
  { id: "contact", label: "Lead form" },
  { id: "faq", label: "FAQ" },
] as const;

export const GALLERY_LAYOUTS = [
  { value: "bento", label: "Bento grid" },
  { value: "editorial", label: "Cinematic editorial (gradient)" },
  { value: "showcase", label: "Showcase / featured player" },
  { value: "masonry", label: "Masonry" },
  { value: "fullbleed", label: "Full-bleed stack" },
  { value: "filmstrip", label: "Filmstrip" },
  { value: "stream", label: "Stream / vertical feed" },
  { value: "carousel", label: "Auto-sliding carousel" },
  { value: "rail", label: "Horizontal rail (original)" },
];

export const PROJECT_TYPES = [
  "Brand film / TVC",
  "AI commercial",
  "Trailer / pitch film",
  "Music video",
  "Documentary / series",
  "Epic / devotional",
  "Agency white-label",
  "Other",
];

const ON = "true";
const OFF = "false";

const align = [
  { value: "center", label: "Centre" },
  { value: "left", label: "Left" },
];

export const HOME_SCHEMA: HSection[] = [
  // ───────────────────────────────────────────── 00 LAYOUT & THEME
  {
    id: "theme",
    title: "Sections",
    summary: "Order the homepage sections and switch any of them on or off",
    fields: [
      {
        key: "hp_section_order",
        label: "Section order",
        type: "list",
        def: J(PAGE_SECTIONS.map((s) => s.id)),
        help: "Move a section up or down, or switch it off.",
      },
      ...PAGE_SECTIONS.map<HField>((s) => ({
        key: `hp_show_${s.id}`,
        label: `Show: ${s.label}`,
        type: "toggle",
        def: ON,
        help:
          s.id === "numbers"
            ? "Also stays hidden until every number is filled in."
            : s.id === "testimonials"
              ? "Also stays hidden until at least one testimonial is marked Approved."
              : undefined,
      })),
    ],
  },
  {
    id: "colours",
    title: "Colours & type",
    summary: "Colour tokens, fonts and type scale",
    fields: [
      { key: "hp_color_surface", label: "Background", type: "color", def: "#0B0B0D" },
      { key: "hp_color_surface_low", label: "Quiet surface", type: "color", def: "#141417" },
      { key: "hp_color_card", label: "Card", type: "color", def: "#19191D" },
      { key: "hp_color_elevated", label: "Raised surface", type: "color", def: "#222228" },
      { key: "hp_color_text", label: "Text", type: "color", def: "#FFFFFF" },
      { key: "hp_color_muted", label: "Muted text", type: "color", def: "#A1A1AA", help: "Keep this light enough for WCAG AA on the background (A1A1AA passes)." },
      { key: "hp_color_outline", label: "Thin lines", type: "color", def: "#2A2A32" },
      { key: "hp_color_accent", label: "Accent colour", type: "color", def: "#E5482B" },
      {
        key: "hp_accent_mode",
        label: "Accent style",
        type: "select",
        def: "spectral",
        options: [
          { value: "spectral", label: "Spectral gradient (logo ring)" },
          { value: "solid", label: "Solid accent colour" },
        ],
      },
      {
        key: "hp_spectrum",
        label: "Rainbow colours",
        type: "text",
        def: "#1F6BFF, #C8177E, #F0262F, #FFA62B",
        help: "Comma-separated colours. Default = the logo's arcs: blue → magenta → red → amber.",
      },
      { key: "hp_font_display", label: "Headline font", type: "text", def: "Space Grotesk", group: "design" },
      { key: "hp_font_body", label: "Text font", type: "text", def: "Google Sans", group: "design" },
      {
        key: "hp_font_ui",
        label: "Menu and button font",
        type: "text",
        def: "Google Sans",
        group: "design",
        help: "Google Sans is built in (self-hosted). Any Google Fonts name works too; Neue Haas Grotesk Display loads once an Adobe Fonts project ID is set below.",
      },
      { key: "hp_font_hero", label: "Font — Hero headline", type: "text", def: "", group: "design", help: "Any Google Fonts name, exactly as on fonts.google.com (e.g. Playfair Display). Empty = the main font." },
      { key: "hp_font_headings", label: "Font — Section headings", type: "text", def: "", group: "design", help: "Any Google Fonts name, exactly as on fonts.google.com (e.g. Playfair Display). Empty = the main font." },
      { key: "hp_font_statement", label: "Font — Statement / intro paragraphs", type: "text", def: "", group: "design", help: "Any Google Fonts name, exactly as on fonts.google.com (e.g. Playfair Display). Empty = the main font." },
      { key: "hp_font_nav", label: "Font — Header menu", type: "text", def: "", group: "design", help: "Any Google Fonts name, exactly as on fonts.google.com (e.g. Playfair Display). Empty = the main font." },
      { key: "hp_font_buttons", label: "Font — Buttons & chips", type: "text", def: "", group: "design", help: "Any Google Fonts name, exactly as on fonts.google.com (e.g. Playfair Display). Empty = the main font." },
      { key: "hp_font_cards", label: "Font — Project & service card titles", type: "text", def: "", group: "design", help: "Any Google Fonts name, exactly as on fonts.google.com (e.g. Playfair Display). Empty = the main font." },
      { key: "hp_font_form", label: "Font — Lead form", type: "text", def: "", group: "design", help: "Any Google Fonts name, exactly as on fonts.google.com (e.g. Playfair Display). Empty = the main font." },
      { key: "hp_font_faq", label: "Font — FAQ", type: "text", def: "", group: "design", help: "Any Google Fonts name, exactly as on fonts.google.com (e.g. Playfair Display). Empty = the main font." },
      { key: "hp_font_footer", label: "Font — Footer", type: "text", def: "", group: "design", help: "Any Google Fonts name, exactly as on fonts.google.com (e.g. Playfair Display). Empty = the main font." },
      { key: "hp_adobe_kit", label: "Adobe Fonts project ID (for Neue Haas Grotesk Display)", type: "text", def: "", todo: true, group: "design", help: "fonts.adobe.com → Web Projects → the 7-character ID (e.g. abc1defg). Add thechantingstudio.in to the project's domains." },
      { key: "hp_font_ui_fallback", label: "Fallback for that font (Google Fonts name)", type: "text", def: "Inter Tight", group: "design" },
      { key: "hp_ui_tracking", label: "Letter spacing in small caps", type: "number", def: "8", min: 0, max: 20, step: 1, unit: "/100 em" },
      { key: "hp_display_scale", label: "Headline size everywhere", type: "number", def: "100", min: 70, max: 130, step: 5, unit: "%" },
    ],
  },
  {
    id: "shape",
    title: "Shape & motion",
    summary: "Corner radii, page width, reveal animations and grain",
    fields: [
      { key: "hp_radius_frame", label: "Picture corners", type: "number", def: "16", min: 0, max: 40, step: 1, unit: "px" },
      { key: "hp_radius_card", label: "Card corners", type: "number", def: "12", min: 0, max: 32, step: 1, unit: "px" },
      { key: "hp_page_width", label: "Page width", type: "number", def: "1680", min: 1100, max: 2200, step: 20, unit: "px" },
      { key: "hp_motion", label: "Animate while scrolling", type: "toggle", def: ON, help: "Always off for visitors who ask their device for reduced motion." },
    ],
  },
  {
    id: "background",
    title: "Background & buttons",
    summary: "Page background (aura, grid, dots, lines) and the glass glow on buttons",
    fields: [
      { key: "hp_btn_glow", label: "Button glow", type: "toggle", def: ON },
      { key: "hp_btn_glow_strength", label: "Glow strength", type: "number", def: "60", min: 10, max: 100, step: 5, unit: "%" },
      {
        key: "hp_bg_style",
        label: "Page background",
        type: "select",
        def: "aura",
        options: [
          { value: "aura", label: "Aura — slow drifting colour glow" },
          { value: "grid", label: "Fine grid tiles" },
          { value: "dots", label: "Dot matrix" },
          { value: "lines", label: "Film-scan lines" },
          { value: "aura-grid", label: "Aura + grid" },
          { value: "none", label: "Plain" },
        ],
      },
      { key: "hp_bg_color_1", label: "Background tint 1", type: "color", def: "#1F6BFF" },
      { key: "hp_bg_color_2", label: "Background tint 2", type: "color", def: "#C8177E" },
      { key: "hp_bg_color_3", label: "Background tint 3", type: "color", def: "#FFA62B" },
      { key: "hp_bg_intensity", label: "Glow strength on the page", type: "number", def: "14", min: 0, max: 50, step: 1, unit: "%" },
      { key: "hp_bg_blur", label: "Glow softness", type: "number", def: "140", min: 40, max: 260, step: 10, unit: "px" },
      { key: "hp_bg_pattern", label: "Pattern strength", type: "number", def: "5", min: 0, max: 20, step: 1, unit: "%" },
      { key: "hp_bg_animate", label: "Let the glow move", type: "toggle", def: ON },
      { key: "hp_grain", label: "Film grain", type: "toggle", def: ON },
    ],
  },

  // ───────────────────────────────────────────── 01 HEADER
  {
    id: "header",
    title: "Header & logo",
    summary: "Logo, the START A PROJECT pill and the client-portal link. Menu links live in the Navigation tab.",
    fields: [
      {
        key: "hp_logo_mode",
        label: "Logo",
        type: "select",
        def: "svg",
        options: [
          { value: "svg", label: "Built-in vector logo — colour arcs + wordmark (sharp at any size)" },
          { value: "image", label: "Uploaded logo file (Brand & Contact → Navbar / Footer logo)" },
        ],
      },
      {
        key: "hp_logo_arrangement",
        label: "Arrangement",
        type: "select",
        def: "horizontal",
        options: [
          { value: "horizontal", label: "Arc mark + wordmark" },
          { value: "mark", label: "Arc mark only" },
          { value: "text", label: "Wordmark only" },
          { value: "stacked", label: "Stacked (mark above wordmark)" },
        ],
      },
      { key: "hp_logo_text_color", label: "Name colour", type: "color", def: "#FFFFFF" },
      { key: "navbar_logo_url", label: "Logo for the header", type: "media", media: "image", def: "", group: "design" },
      { key: "footer_logo_url", label: "Logo for the footer", type: "media", media: "image", def: "", group: "design", help: "Empty = the header logo." },
      { key: "hp_favicon", label: "Website icon (favicon)", type: "media", media: "image", def: "", group: "design", help: "The small icon in the browser tab and beside your name on Google. Use a square PNG, at least 192 × 192 px. Empty = the studio's logo mark. The website changes in about a minute; Google can take days or weeks." },
      { key: "hp_logo_render", label: "Logo edges", type: "select", def: "smooth", options: [{ value: "smooth", label: "Smooth (photographic logos)" }, { value: "crisp", label: "Crisp edges (pixel-sharp)" }] },
      { key: "hp_logo_height", label: "Size on computers", type: "number", def: "40", min: 16, max: 64, step: 1, unit: "px" },
      { key: "hp_logo_height_mobile", label: "Size on phones", type: "number", def: "32", min: 14, max: 48, step: 1, unit: "px" },
      { key: "hp_logo_text", label: "Studio name in the logo", type: "text", def: "THE CHANTING STUDIO" },
      {
        key: "hp_header_mode",
        label: "While scrolling",
        type: "select",
        def: "smart",
        options: [
          { value: "smart", label: "Smart — hides on scroll down, returns on scroll up" },
          { value: "sticky", label: "Sticky — always visible, turns glass on scroll" },
          { value: "static", label: "Not sticky — scrolls away with the page" },
          { value: "transparent", label: "Sticky and always transparent" },
        ],
      },
      {
        key: "hp_header_layout",
        label: "Arrangement",
        type: "select",
        def: "split",
        options: [
          { value: "split", label: "Logo left · menu + button right" },
          { value: "center", label: "Logo centred · menu left · button right" },
          { value: "minimal", label: "Logo left · button + menu icon (no inline links)" },
        ],
      },
      { key: "hp_header_fade", label: "Shade behind the header", type: "number", def: "60", min: 0, max: 100, step: 5, unit: "%" },
      { key: "hp_nav_cta_label", label: "Button text", type: "text", def: "START A PROJECT" },
      { key: "hp_nav_cta_target", label: "Button goes to", type: "text", def: "#contact" },
      { key: "hp_nav_portal_show", label: "Show CLIENT PORTAL link", type: "toggle", def: ON },
      { key: "hp_nav_portal_label", label: "Link text", type: "text", def: "CLIENT PORTAL" },
      { key: "hp_nav_portal_url", label: "Goes to", type: "text", def: "/portal" },
      { key: "hp_nav_menu_label", label: "Menu button on phones", type: "text", def: "MENU" },
    ],
  },

  // ───────────────────────────────────────────── 02 HERO
  {
    id: "hero",
    title: "Hero",
    summary: "The first thing visitors see",
    fields: [
      {
        key: "hp_hero_layout",
        label: "Layout",
        type: "select",
        def: "fullbleed",
        options: [
          { value: "fullbleed", label: "Full-bleed reel under the header · text + buttons on a bottom gradient" },
          { value: "fullbleed_center", label: "Full-bleed reel · giant centred headline" },
          { value: "framed", label: "Rounded cinema frame (original)" },
          { value: "cinema", label: "Letterbox 2.39 : 1 full width" },
        ],
      },
      {
        key: "hp_hero_text_pos",
        label: "Headline position",
        type: "select",
        def: "bottom-left",
        options: [
          { value: "bottom-left", label: "Bottom left" },
          { value: "bottom-center", label: "Bottom centre" },
          { value: "center", label: "Centre" },
        ],
      },
      {
        key: "hp_hero_cta_pos",
        label: "Text and buttons",
        type: "select",
        def: "inside",
        options: [
          { value: "inside", label: "Inside the hero, on the gradient" },
          { value: "below", label: "Below the hero" },
        ],
      },
      { key: "hp_hero_height", label: "Height of the picture", type: "number", def: "100", min: 60, max: 100, step: 5, unit: "vh" },
      { key: "hp_hero_bottom_fade", label: "Darker at the bottom", type: "number", def: "88", min: 0, max: 100, step: 2, unit: "%" },
      { key: "hp_hero_title_size", label: "Headline size", type: "number", def: "100", min: 50, max: 160, step: 5, unit: "%" },
      { key: "hp_hero_eyebrow_size", label: "Small line size", type: "number", def: "100", min: 70, max: 180, step: 5, unit: "%" },
      { key: "hp_statement_size", label: "Size of the text under it", type: "number", def: "100", min: 60, max: 160, step: 5, unit: "%" },
      { key: "hp_below_gap", label: "Space under the picture", type: "number", def: "40", min: 0, max: 160, step: 4, unit: "px" },
      { key: "hp_hero_eyebrow", label: "Small line above", type: "text", def: "AI-NATIVE CINEMATIC STUDIO — DELHI → WORLDWIDE" },
      { key: "hp_hero_line1", label: "Headline line 1", type: "text", def: "FILM-SCALE CRAFT." },
      { key: "hp_hero_line2", label: "Headline line 2", type: "text", def: "AI-SPEED DELIVERY." },
      {
        key: "hp_hero_ab",
        label: "Who sees the second headline",
        type: "select",
        def: "off",
        options: [
          { value: "off", label: "Off — always show headline A" },
          { value: "split", label: "50 / 50 split (sticky per visitor)" },
          { value: "b", label: "Always show headline B" },
        ],
        help: "The variant shown is sent with every lead and as a Pixel parameter, so you can compare.",
      },
      { key: "hp_hero_b_line1", label: "Second headline, line 1", type: "text", def: "WE MAKE FILMS" },
      { key: "hp_hero_b_line2", label: "Second headline, line 2", type: "text", def: "THAT SHOULDN'T BE POSSIBLE." },
      {
        key: "hp_hero_media", label: "Behind the headline", type: "media", def: "video",
        slot: { video: "hp_hero_video_mp4", image: "hp_hero_poster", clear: ["hp_hero_video_webm"] },
        help: "Only the one you pick is shown. Best: wide, 12–15 s, no text burned in, under 4 MB so it starts at once.",
      },
      {
        key: "hp_hero_media_phone", label: "On phones", type: "media", def: "",
        slot: { mode: "hp_hero_media", video: "hp_hero_video_mobile_mp4", image: "hp_hero_poster_mobile", clear: ["hp_hero_video_mobile_webm"] },
        help: "Tall, 1080×1920. Empty = phones use the one above.",
      },
      { key: "hp_hero_video_mp4", label: "Top video", type: "media", media: "video", slotOf: "hp_hero_media", def: "/api/media/1795973872218-hp01desk_hero_loop_16x9.mp4" },
      { key: "hp_hero_poster", label: "Top image", type: "media", media: "image", slotOf: "hp_hero_media", def: "/api/media/1795973872218-hp03desk_hero_poster.jpg" },
      { key: "hp_hero_video_mobile_mp4", label: "Top video on phones", type: "media", media: "video", slotOf: "hp_hero_media_phone", def: "/api/media/1795973872218-hp02mobl_hero_loop_9x16.mp4" },
      { key: "hp_hero_poster_mobile", label: "Top image on phones", type: "media", media: "image", slotOf: "hp_hero_media_phone", def: "/media/hero/hero-poster-mobile.jpg" },
      { key: "hp_hero_video_webm", label: "Top video (WebM copy)", type: "media", media: "video", def: "", older: true },
      { key: "hp_hero_video_mobile_webm", label: "Top video on phones (WebM copy)", type: "media", media: "video", def: "", older: true },
      { key: "hp_hero_overlay", label: "Darken the whole picture", type: "number", def: "42", min: 0, max: 85, step: 1, unit: "%" },
      {
        key: "hp_hero_ratio_desktop",
        label: "Frame shape — desktop",
        type: "select",
        def: "2.2",
        options: [
          { value: "2.39", label: "2.39 : 1 (anamorphic)" },
          { value: "2.2", label: "2.2 : 1" },
          { value: "1.78", label: "16 : 9" },
          { value: "screen", label: "Fill the screen height" },
        ],
      },
      {
        key: "hp_hero_ratio_mobile",
        label: "Frame shape — mobile",
        type: "select",
        def: "0.8",
        options: [
          { value: "0.8", label: "4 : 5" },
          { value: "0.5625", label: "9 : 16" },
          { value: "1", label: "1 : 1" },
        ],
      },
      { key: "hp_hero_dots", label: "Small dots in the corners", type: "toggle", def: ON },
      { key: "hp_hero_hairline", label: "Colour line under the frame", type: "toggle", def: ON },
      { key: "hp_hero_reel_label", label: "Reel button label", type: "text", def: "WATCH THE FULL REEL" },
      { key: "hp_hero_location", label: "Bottom-right label", type: "text", def: "DELHI → WORLDWIDE" },
      {
        key: "hp_statement",
        label: "Text under the headline",
        type: "textarea",
        def: "We make brand films, AI commercials, trailers and India's epics with cinema-grade craft — for brands, agencies and storytellers from Delhi to New York.",
      },
      { key: "hp_statement_align", label: "Text under it lines up", type: "select", def: "left", options: align },
      { key: "hp_cta_primary_label", label: "Primary button", type: "text", def: "START A PROJECT" },
      { key: "hp_cta_primary_target", label: "Primary button link", type: "text", def: "#contact" },
      { key: "hp_cta_secondary_label", label: "Secondary button", type: "text", def: "SEE THE WORK" },
      { key: "hp_cta_secondary_target", label: "Secondary button link", type: "text", def: "#work" },
    ],
  },

  // ───────────────────────────────────────────── 03 PROOF
  {
    id: "proof",
    title: "Proof strip",
    summary: "Where your clients are, the client names, and the switchable legacy-brands row",
    fields: [
      { key: "hp_proof_label", label: "Lead-in", type: "text", def: "TRUSTED BY TEAMS IN" },
      {
        key: "hp_proof_locations",
        label: "Locations",
        type: "text",
        def: "NEW YORK · DELHI",
        todo: true,
        help: "Confirm every city before launch (the brief also mentioned Delaware).",
      },
      {
        key: "hp_proof_clients",
        label: "Client names (text only)",
        type: "list",
        def: J(["CompoSecure", "STR Media", "ISKCON New York", "Uplifting Cinema", "Global Image Factory"]),
      },
      { key: "hp_legacy_show", label: "Show the second row of brands", type: "toggle", def: ON },
      { key: "hp_legacy_label", label: "Second-row lead-in", type: "text", def: "BRANDS OUR WORK HAS APPEARED FOR" },
      {
        key: "hp_legacy_brands",
        label: "Legacy brand names (text only — no logos until rights are confirmed)",
        type: "list",
        def: J(["Versace", "Flipkart", "Casio", "Lenskart", "GNC", "Prestige", "United Colors of Benetton", "Borosil", "Fastrack", "Fossil"]),
      },
      { key: "hp_proof_speed", label: "Scroll speed (seconds per loop)", type: "number", def: "48", min: 10, max: 160, step: 2, unit: "s" },
      {
        key: "hp_proof_style",
        label: "Brand loop style",
        type: "select",
        def: "duo",
        options: [
          { value: "duo", label: "Duo — clients bright, brands soft; rows run opposite ways" },
          { value: "spotlight", label: "Spotlight — names light up as they pass the centre" },
          { value: "outline", label: "Soft — muted names that light up on hover" },
          { value: "solid", label: "Solid" },
        ],
      },
      {
        key: "hp_proof_brands_mode",
        label: "Second row shows",
        type: "select",
        def: "names",
        options: [
          { value: "names", label: "Brand names (text)" },
          { value: "logos", label: "Brand logos (from the Brand Logos tab)" },
        ],
        help: "Logos come from admin → Brand Logos; only rows switched Visible appear. Confirm logo rights before switching on.",
      },
      { key: "hp_proof_logo_height", label: "Brand logo height", type: "number", def: "30", min: 16, max: 64, step: 1, unit: "px" },
      { key: "hp_proof_logo_mono", label: "Show logos as clean white marks", type: "toggle", def: ON, help: "Off = original logo colours." },
      { key: "hp_proof_size", label: "Brand loop text size", type: "select", def: "lg", options: [{ value: "sm", label: "Small" }, { value: "lg", label: "Large (same as services ticker)" }, { value: "xl", label: "Extra large" }] },
    ],
  },

  // ───────────────────────────────────────────── 04 TRIPTYCH
  {
    id: "triptych",
    title: "Three-panel row",
    summary: "Video card · typographic card · video card",
    fields: [
      { key: "hp_tri_left_media", label: "Left card", type: "media", def: "", slot: { video: "hp_tri_left_video", image: "hp_tri_left_poster" } },
      { key: "hp_tri_left_video", label: "Left card video", type: "media", media: "video", slotOf: "hp_tri_left_media", def: "/api/media/1781188639970-pidyexbk5_seedance_2_0___tv_spot_ad___lip__create_an_ultra_luxury_cinematic_lipstick_commercial_for_a_deep_che_4k.webm", todo: true, help: "Brief: a CompoSecure commercial clip. Stand-in for now." },
      { key: "hp_tri_left_poster", label: "Left card poster", type: "media", media: "image", slotOf: "hp_tri_left_media", def: "" },
      { key: "hp_tri_left_caption", label: "Left card caption", type: "text", def: "AI COMMERCIAL" },
      { key: "hp_tri_center_line1", label: "Centre card line 1", type: "text", def: "WE MAKE FILMS" },
      { key: "hp_tri_center_line2", label: "Centre card line 2", type: "text", def: "THAT TURN HEADS" },
      { key: "hp_tri_center_caption", label: "Centre card caption", type: "text", def: "THE CHANTING STUDIO®" },
      { key: "hp_tri_right_media", label: "Right card", type: "media", def: "", slot: { video: "hp_tri_right_video", image: "hp_tri_right_poster" } },
      { key: "hp_tri_right_video", label: "Right card video", type: "media", media: "video", slotOf: "hp_tri_right_media", def: "/api/media/1781187552284-5vy90f1ov_seedance_20___gen_a___graphic_texture_open_source__ex_____white_tee__govinda_00_graphic__extreme_cl_4k__1_.webm", todo: true, help: "Brief: an epic clip (Kurukshetra / the Gita). Stand-in for now." },
      { key: "hp_tri_right_poster", label: "Right card poster", type: "media", media: "image", slotOf: "hp_tri_right_media", def: "" },
      { key: "hp_tri_right_caption", label: "Right card caption", type: "text", def: "EPIC CINEMA" },
    ],
  },

  // ───────────────────────────────────────────── 05 TICKER
  {
    id: "ticker",
    title: "Services ticker",
    summary: "The infinite marquee of services",
    fields: [
      {
        key: "hp_ticker_items",
        label: "Ticker items",
        type: "list",
        def: J(["BRAND FILMS", "AI COMMERCIALS", "TRAILERS", "MUSIC VIDEOS", "DOCUMENTARIES", "HYBRID VFX", "PITCH FILMS", "EPIC & DEVOTIONAL CINEMA"]),
      },
      { key: "hp_ticker_speed", label: "Speed (seconds per loop)", type: "number", def: "40", min: 10, max: 160, step: 2, unit: "s" },
      { key: "hp_ticker_size", label: "Text size", type: "select", def: "lg", options: [{ value: "sm", label: "Small" }, { value: "lg", label: "Large" }, { value: "xl", label: "Extra large" }] },
    ],
  },

  // ───────────────────────────────────────────── 06 WORK
  {
    id: "work",
    title: "Selected work",
    summary: "Headline, filter chips and lightbox labels. The projects themselves live in the Selected Work tab.",
    fields: [
      { key: "hp_work_layout", label: "Gallery layout", type: "select", def: "bento", options: GALLERY_LAYOUTS },
      { key: "hp_work_autoplay", label: "Move to the next film after", type: "number", def: "6", min: 0, max: 20, step: 1, unit: "s", help: "0 = no auto-advance." },
      { key: "hp_work_limit", label: "Films shown (0 = all)", type: "number", def: "0", min: 0, max: 40, step: 1 },
      { key: "hp_work_eyebrow", label: "Small line above", type: "text", def: "SELECTED WORK" },
      { key: "hp_work_title", label: "Headline", type: "text", def: "A CINEMATIC PRODUCTION STUDIO" },
      {
        key: "hp_work_filters",
        label: "Filter chips (value must match a project's Work category)",
        type: "items",
        def: J([
          { label: "ALL", value: "all" },
          { label: "BRAND & TECH", value: "brand" },
          { label: "AI COMMERCIALS", value: "commercial" },
          { label: "TRAILERS", value: "trailers" },
          { label: "EPICS", value: "epics" },
          { label: "MUSIC VIDEOS", value: "music" },
          { label: "DOCUMENTARY", value: "documentary" },
        ]),
        item: [
          { key: "label", label: "Chip label", type: "text" },
          { key: "value", label: "Category value", type: "text" },
        ],
      },
      { key: "hp_work_hide_empty_filters", label: "Hide filters with only a film or two", type: "toggle", def: ON },
      { key: "hp_work_role", label: "What the studio did", type: "text", def: "Direction · AI cinematography · Edit · Sound" },
      { key: "hp_work_cta", label: "Button text", type: "text", def: "WANT SOMETHING LIKE THIS? →" },
      { key: "hp_work_count_label", label: "Count label (after the number)", type: "text", def: "FILMS" },
      { key: "hp_work_hover_play", label: "Play when the mouse is over a film", type: "toggle", def: ON },
      { key: "hp_work_empty", label: "Text when no project is published yet", type: "text", def: "New work is being cut. Ask us for the private reel →" },
    ],
  },

  // ───────────────────────────────────────────── 07 SERVICES
  {
    id: "services",
    title: "What we make",
    summary: "The six service cards — numbered automatically",
    fields: [
      { key: "hp_services_eyebrow", label: "Small line above", type: "text", def: "SERVICES" },
      { key: "hp_services_title", label: "Headline", type: "text", def: "WHAT WE MAKE" },
      {
        key: "hp_services",
        label: "Service cards",
        type: "items",
        def: J([
          { title: "Brand Films & TVCs", outcome: "Launch films and campaign spots, built to cinema standards.", tags: "Hero film, TVC, 30 / 15 / 6s cutdowns", url: "/brand-films" },
          { title: "AI Commercials", outcome: "Product and fashion spots without the cost and wait of a full shoot.", tags: "Product, Fashion, Performance ads", url: "/ai-commercials" },
          { title: "Trailers & Pitch Films", outcome: "Book, film, OTT and investor trailers that get the room to say yes.", tags: "Book trailers, OTT pitch, Investor trailers", url: "/trailers" },
          { title: "Music Videos", outcome: "Narrative and performance videos cut to the beat, with a film-grade finish.", tags: "Performance, Narrative, Speed ramps" },
          { title: "Epic & Devotional Cinema", outcome: "Photoreal Indian epics — characters and worlds that hold from the first frame to the last episode.", tags: "Series, Shorts, Trailers", url: "/epic-cinema" },
          { title: "For Agencies & Production Houses", outcome: "An on-call AI unit for pitch films, previs, finished shots and white-label work.", tags: "Pitch films, Previs, White-label", url: "/for-agencies" },
        ]),
        item: [
          { key: "title", label: "Title", type: "text" },
          { key: "outcome", label: "One-line outcome", type: "textarea" },
          { key: "tags", label: "Deliverable tags (comma-separated)", type: "text" },
          { key: "url", label: "Page it opens", type: "text" },
        ],
      },
    ],
  },

  // ───────────────────────────────────────────── 08 LANES
  {
    id: "lanes",
    title: "Two-lane split",
    summary: "FOR BRANDS THAT MOVE MARKETS · FOR STORIES THAT MOVE PEOPLE",
    fields: [
      { key: "hp_lane_brand_title", label: "Brand half — headline", type: "text", def: "FOR BRANDS THAT MOVE MARKETS" },
      { key: "hp_lane_brand_text", label: "Brand half — text", type: "textarea", def: "Product films, explainers and launch spots for fintech, tech and consumer brands — delivered to marketing teams from New York to Delhi." },
      { key: "hp_lane_brand_media", label: "Brand half", type: "media", def: "", slot: { video: "hp_lane_brand_video", image: "hp_lane_brand_poster" } },
      { key: "hp_lane_brand_video", label: "Brand half — video", type: "media", media: "video", slotOf: "hp_lane_brand_media", def: "/api/media/1781187684691-d0gy5sgbg_seedance_20___shot_1__000_002____cold_open__fabric_texture_pusheffect_slow_macro_push_in___raking_s_4k.webm", todo: true, help: "Brief: metal-card macro footage." },
      { key: "hp_lane_brand_poster", label: "Brand half — poster", type: "media", media: "image", slotOf: "hp_lane_brand_media", def: "" },
      { key: "hp_lane_brand_cta", label: "Brand half — button", type: "text", def: "SEE BRAND & TECH WORK" },
      { key: "hp_lane_brand_filter", label: "Brand half — opens filter", type: "text", def: "brand" },
      { key: "hp_lane_epic_title", label: "Epic half — headline", type: "text", def: "FOR STORIES THAT MOVE PEOPLE" },
      { key: "hp_lane_epic_text", label: "Epic half — text", type: "textarea", def: "Krishna, the Gita at Kurukshetra, Dhruva, Govardhan — photoreal Indian epics for storytellers, foundations and platforms, made with a filmmaker's restraint." },
      { key: "hp_lane_epic_media", label: "Epic half", type: "media", def: "", slot: { video: "hp_lane_epic_video", image: "hp_lane_epic_poster" }, help: "Empty = a dark card." },
      { key: "hp_lane_epic_video", label: "Epic half — video", type: "media", media: "video", slotOf: "hp_lane_epic_media", def: "", todo: true },
      { key: "hp_lane_epic_poster", label: "Epic half — poster", type: "media", media: "image", slotOf: "hp_lane_epic_media", def: "" },
      { key: "hp_lane_epic_cta", label: "Epic half — button", type: "text", def: "SEE THE EPICS" },
      { key: "hp_lane_epic_filter", label: "Epic half — opens filter", type: "text", def: "epics" },
    ],
  },

  // ───────────────────────────────────────────── 09 PROCESS
  {
    id: "process",
    title: "Process",
    summary: "Four steps plus the client-portal line",
    fields: [
      { key: "hp_process_eyebrow", label: "Small line above", type: "text", def: "PROCESS" },
      { key: "hp_process_title", label: "Headline", type: "text", def: "FROM BRIEF TO MASTER" },
      {
        key: "hp_process_steps",
        label: "Steps",
        type: "items",
        def: J([
          { title: "BRIEF", text: "A call, the story, the deadline — and a locked scope." },
          { title: "LOOK", text: "Style frames and character sheets you approve before we generate." },
          { title: "MAKE", text: "AI, live action and VFX in one pipeline, with review rounds in our client portal." },
          { title: "DELIVER", text: "Graded, sound-designed masters plus every ad ratio — 16:9, 9:16, 1:1, 4:5." },
        ]),
        item: [
          { key: "title", label: "Step title", type: "text" },
          { key: "text", label: "Step text", type: "textarea" },
        ],
      },
      { key: "hp_process_portal_text", label: "Client-portal line", type: "textarea", def: "Every client gets a private portal: follow each stage live, comment on the exact frame, and approve online." },
      { key: "hp_process_portal_cta", label: "Client-portal link label", type: "text", def: "OPEN THE CLIENT PORTAL →" },
    ],
  },

  // ───────────────────────────────────────────── 10 NUMBERS
  {
    id: "numbers",
    title: "Numbers band",
    summary: "Hidden until every value is filled in — real numbers only",
    fields: [
      { key: "hp_numbers_eyebrow", label: "Small line above", type: "text", def: "IN NUMBERS" },
      {
        key: "hp_numbers",
        label: "Stats",
        type: "items",
        todo: true,
        def: J([
          { value: "", label: "Films delivered" },
          { value: "", label: "Countries served" },
          { value: "", label: "Episodes in production" },
          { value: "", label: "Years making films" },
        ]),
        item: [
          { key: "value", label: "Value (e.g. 16)", type: "text" },
          { key: "label", label: "Label", type: "text" },
        ],
      },
    ],
  },

  // ───────────────────────────────────────────── 11 TESTIMONIALS
  {
    id: "testimonials",
    title: "Testimonials",
    summary: "Headline only — quotes live in the Testimonials tab and appear once marked Approved",
    fields: [
      { key: "hp_testimonials_eyebrow", label: "Small line above", type: "text", def: "CLIENTS" },
      { key: "hp_testimonials_title", label: "Headline", type: "text", def: "IN THEIR WORDS" },
    ],
  },

  // ───────────────────────────────────────────── 12 ABOUT
  {
    id: "about",
    title: "About / founder",
    summary: "Short, human, director-led",
    fields: [
      { key: "hp_about_eyebrow", label: "Small line above", type: "text", def: "THE STUDIO" },
      { key: "hp_about_title", label: "Headline", type: "text", def: "DIRECTOR-LED. AI-NATIVE." },
      {
        key: "hp_about_text",
        label: "Studio paragraph",
        type: "textarea",
        review: true,
        def: "The Chanting Studio is a director-led film studio in Delhi. Every project is written, designed and cut by people who care about cinema — AI is our camera, not our director. It is how a small studio makes films at the scale of a big one.",
      },
      { key: "hp_founded_year", label: "Founded (year)", type: "text", def: "2025", help: "Leave empty to hide." },
      { key: "hp_founder_name", label: "Founder name", type: "text", def: "Shyam Sharma" },
      { key: "hp_founder_role", label: "Founder role", type: "text", def: "Founder & Director · AI filmmaker" },
      { key: "hp_founder_style", label: "Founder photo style", type: "select", def: "cutout", options: [{ value: "cutout", label: "Cut-out — transparent PNG sits on the page, soft fade at the bottom" }, { value: "framed", label: "Framed card" }] },
      { key: "hp_founder_fade", label: "Fade at the bottom", type: "number", def: "30", min: 0, max: 70, step: 2, unit: "%" },
      { key: "hp_founder_photo", label: "Founder photo", type: "media", media: "image", def: "", todo: true, help: "Portrait, at least 1200 px tall. Until set, a monogram card is shown." },
      { key: "hp_founder_bio", label: "Founder bio (2–3 sentences)", type: "textarea", def: "", todo: true, help: "Hidden until filled." },
      { key: "hp_about_location", label: "Location fact", type: "text", def: "DELHI → WORLDWIDE" },
      { key: "hp_company_line", label: "Company line", type: "text", def: "The Chanting Studio is a trading name of Chaitravarna Ventures Pvt. Ltd." },
    ],
  },

  // ───────────────────────────────────────────── 13 LEAD FORM
  {
    id: "form",
    title: "Fields",
    summary: "One or two steps, which fields are asked, which are required, and error messages",
    fields: [
      { key: "hp_form_eyebrow", label: "Small line above", type: "text", def: "START A PROJECT" },
      { key: "hp_form_two_step", label: "Two steps (chips first, details second)", type: "toggle", def: ON, help: "Off = one long form." },
      { key: "hp_form_show_budget", label: "Ask: budget", type: "toggle", def: ON },
      { key: "hp_form_show_timeline", label: "Ask: timeline", type: "toggle", def: ON },
      { key: "hp_form_show_phone", label: "Ask: WhatsApp / phone", type: "toggle", def: ON },
      { key: "hp_form_req_phone", label: "Phone is required", type: "toggle", def: OFF },
      { key: "hp_form_show_company", label: "Ask: company", type: "toggle", def: ON },
      { key: "hp_form_req_company", label: "Company is required", type: "toggle", def: OFF },
      { key: "hp_form_show_ref", label: "Ask: reference link", type: "toggle", def: ON },
      { key: "hp_form_show_hear", label: "Ask: how did you hear about us", type: "toggle", def: ON },
      { key: "hp_form_show_aside", label: "Show the contact panel beside the form", type: "toggle", def: ON },
      { key: "hp_form_err_type", label: "Error: no project type", type: "text", def: "Choose what we're making." },
      { key: "hp_form_err_name", label: "Error: name", type: "text", def: "Please add your name." },
      { key: "hp_form_err_email", label: "Error: email", type: "text", def: "Please add a valid email." },
      { key: "hp_form_err_phone", label: "Error: phone", type: "text", def: "Please add a reachable number." },
      { key: "hp_form_err_company", label: "Error: company", type: "text", def: "Please add your company or brand." },
      { key: "hp_form_err_brief", label: "Error: brief", type: "text", def: "A line or two about the project, please." },
      { key: "hp_form_err_ref", label: "Error: link", type: "text", def: "Links start with https://" },
    ],
  },
  {
    id: "form_routing",
    title:"Routing & reply target",
    summary:"Website enquiries go to Leads and Studio OS. The studio email receives notifications unless the server has a routing override.",
    fields:[
      {key:"hp_lead_sla",label:"Reply target in hours",type:"number",min:1,max:168,step:1,def:"24",help:"Used to calculate overdue leads in the Website Admin inbox."},
    ],
  },
  {
    id: "form_heading",
    title: "Heading & promise",
    summary: "Headline, intro, reply-time promise and step names",
    fields: [
      { key: "hp_form_title", label: "Headline", type: "text", def: "TELL US WHAT YOU'RE MAKING" },
      { key: "hp_form_intro", label: "Intro line", type: "textarea", def: "Two quick steps. We read every brief personally." },
      { key: "hp_reply_promise", label: "Reply-time promise", type: "text", def: "", todo: true, help: "e.g. “We reply within one working day.” Empty = no time promise anywhere (form, success panel, auto-reply email)." },
      { key: "hp_turnaround_note", label: "Turnaround note", type: "text", def: "", todo: true, help: "Optional line about typical turnaround. Empty = hidden." },
      { key: "hp_form_step1", label: "Step 1 label", type: "text", def: "THE PROJECT" },
      { key: "hp_form_step2", label: "Step 2 label", type: "text", def: "YOUR DETAILS" },
    ],
  },
  {
    id: "form_questions",
    title: "Questions & options",
    summary: "Project types, budget bands, currency and timelines",
    fields: [
      { key: "hp_form_q_type", label: "Question: project type", type: "text", def: "What are you making?" },
      { key: "hp_form_types", label: "Project types", type: "list", def: J(PROJECT_TYPES) },
      { key: "hp_form_q_budget", label: "Question: budget", type: "text", def: "Budget range" },
      {
        key: "hp_form_budgets",
        label: "Budget bands (INR and USD)",
        type: "items",
        todo: true,
        help: "TODO_SHYAM_CONFIRM — defaults copied from the Stitch file.",
        def: J([
          { inr: "₹3–10 lakh", usd: "$3.5k–12k" },
          { inr: "₹10–25 lakh", usd: "$12k–30k" },
          { inr: "₹25 lakh+", usd: "$30k+" },
          { inr: "Not sure yet", usd: "Not sure yet" },
        ]),
        item: [
          { key: "inr", label: "INR label", type: "text" },
          { key: "usd", label: "USD label", type: "text" },
        ],
      },
      {
        key: "hp_form_currency",
        label: "Default currency",
        type: "select",
        def: "auto",
        options: [
          { value: "auto", label: "Auto (INR for visitors in India, USD elsewhere)" },
          { value: "INR", label: "Always INR first" },
          { value: "USD", label: "Always USD first" },
        ],
      },
      { key: "hp_form_q_timeline", label: "Question: timeline", type: "text", def: "Timeline" },
      { key: "hp_form_timelines", label: "Timeline options", type: "list", def: J(["< 2 weeks", "2–4 weeks", "1–3 months", "Flexible"]) },
    ],
  },
  {
    id: "form_labels",
    title: "Labels & buttons",
    summary: "Field labels, placeholders and button text",
    fields: [
      { key: "hp_form_next", label: "Step 1 button", type: "text", def: "CONTINUE →" },
      { key: "hp_form_back", label: "Back link", type: "text", def: "← BACK" },
      { key: "hp_form_l_name", label: "Label: name", type: "text", def: "Full name" },
      { key: "hp_form_l_email", label: "Label: email", type: "text", def: "Work email" },
      { key: "hp_form_l_phone", label: "Label: phone", type: "text", def: "WhatsApp / phone" },
      { key: "hp_form_l_company", label: "Label: company", type: "text", def: "Company / brand" },
      { key: "hp_form_l_brief", label: "Label: brief", type: "text", def: "Project brief" },
      { key: "hp_form_p_brief", label: "Brief placeholder", type: "text", def: "The story, where it will run, any references or deadlines." },
      { key: "hp_form_l_ref", label: "Label: reference link", type: "text", def: "Reference link (optional)" },
      { key: "hp_form_l_hear", label: "Label: how did you hear about us", type: "text", def: "How did you hear about us?" },
      { key: "hp_form_hear", label: "“How did you hear” options", type: "list", def: J(["Instagram", "LinkedIn", "Google search", "YouTube", "A referral", "An ad", "Other"]) },
      { key: "hp_form_default_cc", label: "Default phone country code", type: "text", def: "+91" },
      { key: "hp_form_submit", label: "Submit button", type: "text", def: "SEND BRIEF" },
      { key: "hp_form_sending", label: "Submit button while sending", type: "text", def: "SENDING…" },
      { key: "hp_form_privacy", label: "Small print under the button", type: "text", def: "We use your details only to reply to this brief. See our privacy policy." },
      { key: "hp_form_error", label: "Error message", type: "text", def: "Something went wrong sending your brief. Please try again, or message us on WhatsApp." },
    ],
  },
  {
    id: "form_after",
    title: "After sending",
    summary: "The success panel shown once a brief is sent",
    fields: [
      { key: "hp_success_title", label: "Success — headline", type: "text", def: "BRIEF RECEIVED." },
      { key: "hp_success_text", label: "Success — next steps", type: "textarea", def: "A director reads every brief personally. Expect a reply with questions or a first take on the approach." },
      { key: "hp_success_whatsapp", label: "Success — WhatsApp button", type: "text", def: "CONTINUE ON WHATSAPP" },
      { key: "hp_success_reel", label: "Success — reel link", type: "text", def: "Watch the reel while you wait →" },
    ],
  },
  {
    id: "form_contact",
    title: "Contact panel",
    summary: "The email / WhatsApp / studio panel beside the form",
    fields: [
      { key: "hp_contact_l_email", label: "Side panel: email label", type: "text", def: "EMAIL" },
      { key: "hp_contact_l_whatsapp", label: "Side panel: WhatsApp label", type: "text", def: "WHATSAPP" },
      { key: "hp_contact_whatsapp_cta", label: "Side panel: WhatsApp link text", type: "text", def: "Message the studio ↗" },
      { key: "hp_contact_l_base", label: "Side panel: base label", type: "text", def: "STUDIO" },
      { key: "hp_contact_base", label: "Side panel: base", type: "text", def: "Delhi, India — working worldwide" },
      { key: "hp_whatsapp_text", label: "WhatsApp pre-filled message", type: "text", def: "Hi! I'd like to talk about a film project." },
    ],
  },
  {
    id: "form_reply",
    title: "Auto-reply email",
    summary: "The email the lead receives",
    fields: [
      {
        key: "hp_autoreply_enabled",
        label: "Send an auto-reply email to the lead",
        type: "toggle",
        def: ON,
        help: "Needs RESEND_API_KEY on the server. Uses REPLY_PROMISE when set.",
      },
      { key: "hp_autoreply_subject", label: "Auto-reply subject", type: "text", def: "Your brief reached The Chanting Studio" },
      {
        key: "hp_autoreply_body",
        label: "Auto-reply body",
        type: "textarea",
        def: "Hi {first_name},\n\nThank you — your brief for “{project_type}” is with us. A director reads every brief personally.{reply_promise}\n\nIf it helps to add references, just reply to this email or message us on WhatsApp.\n\n— The Chanting Studio\nthechantingstudio.in",
        help: "Placeholders: {first_name}, {project_type}, {reply_promise}.",
      },
    ],
  },

  // ───────────────────────────────────────────── 14 FAQ
  {
    id: "faq",
    title: "FAQ",
    summary: "Accordion questions — also published as FAQPage structured data for Google",
    fields: [
      { key: "hp_faq_eyebrow", label: "Small line above", type: "text", def: "FAQ" },
      { key: "hp_faq_title", label: "Headline", type: "text", def: "GOOD QUESTIONS" },
      {
        key: "hp_faq",
        label: "Questions",
        type: "items",
        review: true,
        def: J([
          {
            q: "Is it really AI?",
            a: "Yes — and it is directed. Every film starts with a script, a look and character sheets. We then generate, cut, grade and sound-design it like any production. When a project needs real people or products, we combine live-action plates with AI and VFX.",
          },
          {
            q: "Who owns the rights?",
            a: "On full payment you own the final film for the uses agreed in your contract. We confirm usage, territories and any third-party licences (music, voice, talent) in writing before we start.",
          },
          {
            q: "How long does it take?",
            a: "It depends on length, complexity and how quickly approvals come back. A short commercial moves faster than a trailer or a series episode. Every proposal comes with a dated schedule.",
          },
          {
            q: "Can you match our brand guidelines?",
            a: "Yes. Send your guidelines, fonts, colours and product files. We build style frames against them, and you approve the look before anything is generated in full.",
          },
          {
            q: "Do you work with agencies on white-label?",
            a: "Yes. We work under NDA as your agency's AI unit — pitch films, previs and finished shots — and stay invisible to your client if you need us to.",
          },
          {
            q: "Do you work internationally? In which currencies?",
            a: "Yes. We work with teams in India and abroad, fully remotely, through our client portal, and invoice in INR or USD.",
          },
        ]),
        item: [
          { key: "q", label: "Question", type: "text" },
          { key: "a", label: "Answer", type: "textarea" },
        ],
      },
    ],
  },

  // ───────────────────────────────────────────── 15 FOOTER
  {
    id: "footer",
    title: "Contact details",
    summary: "Studio email and WhatsApp number — used across the site and in emails",
    fields: [
      { key: "contact_email", label: "Studio email", type: "text", def: "studio@thechantingstudio.in", help: "Used in the form panel, footer and emails." },
      { key: "whatsapp_number", label: "WhatsApp number (with country code)", type: "text", def: "+91 9958194155", help: "Used by every WhatsApp button." },
    ],
  },
  {
    id: "footer_closing",
    title: "Closing & logo",
    summary: "Closing headline, button and the big footer logo",
    fields: [
      { key: "hp_footer_show_cta", label: "Show the closing headline + button", type: "toggle", def: ON },
      { key: "hp_footer_line", label: "Footer headline", type: "text", def: "LET'S MAKE SOMETHING THAT SHOULDN'T BE POSSIBLE." },
      { key: "hp_footer_cta", label: "Footer button", type: "text", def: "START A PROJECT" },
      { key: "hp_footer_cta_target", label: "Footer button link", type: "text", def: "#contact" },
      { key: "hp_footer_logo_show", label: "Show the big footer logo", type: "toggle", def: ON },
      { key: "hp_footer_logo_align", label: "Footer logo alignment", type: "select", def: "center", options: [{ value: "left", label: "Left" }, { value: "center", label: "Centre" }, { value: "right", label: "Right" }] },
      { key: "hp_footer_logo_size", label: "Footer logo width", type: "number", def: "78", min: 20, max: 100, step: 2, unit: "%" },
    ],
  },
  {
    id: "footer_columns",
    title: "Columns",
    summary: "Contact, Explore, Follow and Studio columns",
    fields: [
      { key: "hp_footer_col_contact_show", label: "Show Contact column", type: "toggle", def: ON },
      { key: "hp_footer_col_contact_title", label: "Contact column title", type: "text", def: "Contact" },
      { key: "hp_footer_contact_show_email", label: "Contact: show email", type: "toggle", def: ON },
      { key: "hp_footer_contact_show_whatsapp", label: "Contact: show WhatsApp", type: "toggle", def: ON },
      { key: "hp_footer_contact_whatsapp_label", label: "Contact: WhatsApp label", type: "text", def: "WhatsApp ↗" },
      { key: "hp_footer_col_explore_show", label: "Show Explore column", type: "toggle", def: ON },
      { key: "hp_footer_col_explore_title", label: "Explore column title", type: "text", def: "Explore" },
      { key: "hp_footer_explore", label: "Explore links", type: "items", item: LINK, def: J([
        { label: "Work", url: "#work" }, { label: "Services", url: "#services" }, { label: "Process", url: "#process" }, { label: "About", url: "#about" }, { label: "Start a project", url: "#contact" },
      ]) },
      { key: "hp_footer_col_follow_show", label: "Show Follow column", type: "toggle", def: ON },
      { key: "hp_footer_col_follow_title", label: "Follow column title", type: "text", def: "Follow" },
      { key: "hp_footer_follow", label: "Follow links", type: "items", item: LINK, todo: true, help: "Brief mentions @notshaam — confirm the studio's Instagram.", def: J([
        { label: "Instagram ↗", url: "https://instagram.com/thechantingstudio" }, { label: "LinkedIn ↗", url: "https://www.linkedin.com/company/thechantingstudio" }, { label: "YouTube ↗", url: "https://youtube.com/@thechantingstudio" }, { label: "Vimeo ↗", url: "https://vimeo.com/thechantingstudio" },
      ]) },
      { key: "hp_footer_col_studio_show", label: "Show Studio column", type: "toggle", def: ON },
      { key: "hp_footer_col_studio_title", label: "Studio column title", type: "text", def: "Studio" },
      { key: "hp_footer_studio", label: "Studio links", type: "items", item: LINK, def: J([
        { label: "About", url: "/about" }, { label: "Contact", url: "/contact" }, { label: "Client Portal", url: "/portal" },
      ]) },
    ],
  },
  {
    id: "footer_legal",
    title: "Legal & copyright",
    summary: "Privacy / Terms / Refunds links and the copyright line",
    fields: [
      { key: "hp_footer_legal", label: "Legal links (Privacy / Terms / Refunds)", type: "items", item: LINK, def: J([
        { label: "Privacy", url: "/privacy" }, { label: "Terms", url: "/terms" }, { label: "Refunds", url: "/refunds" },
      ]) },
      { key: "hp_footer_copyright", label: "Copyright line", type: "text", def: "© 2026 Chaitravarna Ventures Pvt. Ltd." },
    ],
  },

  // ───────────────────────────────────────────── 16 MOBILE BAR
  {
    id: "mobilebar",
    title: "Mobile sticky bar",
    summary: "Appears after the hero, hides while the form is on screen",
    fields: [
      { key: "hp_mobilebar_show", label: "Show the sticky bar on mobile", type: "toggle", def: ON },
      { key: "hp_mobilebar_label", label: "Button label", type: "text", def: "START A PROJECT" },
      { key: "hp_mobilebar_whatsapp", label: "Show WhatsApp icon", type: "toggle", def: ON },
    ],
  },

  // ───────────────────────────────────────────── EXTRA SECTIONS
  {
    id: "extras",
    title: "Extra sections",
    summary: "Add another gallery, video or showreel anywhere on the page",
    fields: [
      {
        key: "hp_extra_sections",
        label: "Extra sections",
        type: "items",
        def: J([]),
        help: "Each one appears after the section you pick. Gallery = projects from the Selected Work tab filtered by category.",
        item: [
          { key: "type", label: "Type", type: "select", options: [
            { value: "video", label: "Featured video (wide, plays muted, click for sound)" },
            { value: "reel", label: "Showreel block (play button, opens large)" },
            { value: "gallery", label: "Extra gallery (projects by category)" },
          ] },
          { key: "after", label: "Place after", type: "select", options: [{ value: "hero", label: "Hero" }, ...PAGE_SECTIONS.map((p) => ({ value: p.id, label: p.label }))] },
          { key: "eyebrow", label: "Small line above", type: "text" },
          { key: "title", label: "Headline", type: "text" },
          { key: "text", label: "Text", type: "textarea" },
          { key: "media", label: "Image or video", type: "media", slot: { video: "video", image: "poster" }, showIf: { key: "type", is: ["video", ""] } },
          { key: "video", label: "Showreel video", type: "media", media: "video", showIf: { key: "type", is: ["reel"] } },
          { key: "filter", label: "Work category to show (e.g. epics, brand, all)", type: "text", showIf: { key: "type", is: ["gallery"] } },
          { key: "layout", label: "Gallery layout", type: "select", options: GALLERY_LAYOUTS, showIf: { key: "type", is: ["gallery"] } },
          { key: "cta", label: "Button label (optional)", type: "text" },
          { key: "link", label: "Button link", type: "text" },
        ],
      },
    ],
  },

  // ───────────────────────────────────────────── 17 REEL
  {
    id: "reel",
    title: "Full reel & title cards",
    summary: "The 60–75 s reel in the lightbox, and the HTML title cards that play over it",
    fields: [
      { key: "hp_reel_label", label: "Lightbox label", type: "text", def: "SHOWREEL" },
      { key: "hp_reel_mp4", label: "Full reel", type: "media", media: "video", def: "", todo: true, help: "60–75 s with sound. Empty = the top video plays here." },
      { key: "hp_reel_webm", label: "Full reel (WebM copy)", type: "media", media: "video", def: "", older: true },
      { key: "hp_reel_poster", label: "Full reel — cover (also shown by Google)", type: "media", media: "image", def: "", older: true },
      { key: "hp_reel_duration", label: "Reel length (ISO, for Google)", type: "text", def: "PT1M10S" },
      {
        key: "hp_reel_titles",
        label: "Title cards",
        type: "select",
        def: "html",
        options: [
          { value: "html", label: "HTML title cards over the video (editable below)" },
          { value: "burned", label: "Titles are burned into the video — hide HTML cards" },
        ],
      },
      { key: "hp_reel_cue_length", label: "How long each title card stays", type: "number", def: "3.2", min: 1, max: 10, step: 0.2, unit: "s" },
      {
        key: "hp_reel_cues",
        label: "Title-card cue list",
        type: "items",
        def: J([
          { time: "0:00", text: "THE CHANTING STUDIO", style: "micro" },
          { time: "0:06", text: "BEFORE THERE WERE CAMERAS —", style: "statement" },
          { time: "0:09", text: "THERE WERE STORIES.", style: "display" },
          { time: "0:22", text: "WE FILM THE IMPOSSIBLE.", style: "display" },
          { time: "0:32", text: "FOR BRANDS THAT MOVE MARKETS.", style: "display" },
          { time: "0:44", text: "FOR STORIES THAT MOVE PEOPLE.", style: "display" },
          { time: "0:58", text: "DELHI → NEW YORK → WORLDWIDE", style: "micro" },
          { time: "1:04", text: "FILM-SCALE CRAFT. AI-SPEED DELIVERY.", style: "statement" },
          { time: "1:08", text: "thechantingstudio.in", style: "logo" },
        ]),
        item: [
          { key: "time", label: "Time (m:ss)", type: "text" },
          { key: "text", label: "Text", type: "text" },
          {
            key: "style",
            label: "Style",
            type: "select",
            options: [
              { value: "display", label: "Display (huge)" },
              { value: "statement", label: "Statement (light)" },
              { value: "micro", label: "Micro (mono caps)" },
              { value: "logo", label: "Logo + text" },
            ],
          },
        ],
      },
    ],
  },

  // ───────────────────────────────────────────── 18 AD LANDING VARIANTS
  {
    id: "variants",
    title: "Ad landing variants",
    summary: "/brand-films (or ?lane=brand) and /epic-cinema (or ?lane=epic): headline, reel, work order, form preset, SEO",
    fields: [
      {
        key: "hp_ad_focus",
        label: "Focused layout for ad visitors",
        type: "toggle",
        def: "true",
        help: "Visitors from a Google / Meta ad (gclid, gbraid, wbraid, fbclid or utm_medium=cpc/paid) and the two landing pages: menu links hidden (fewer exits), the brief form moved right after the work.",
      },
      {
        key: "hp_kw_headlines",
        label: "Search keyword → headline (Google Ads message match)",
        type: "items",
        help: "Add utm_term={keyword} (or kw=…) to your Google Ads final URL suffix. If the searched keyword contains any of the words (comma-separated), that headline is shown.",
        def: J([
          { match: "ai commercial, ai ad, ai advert, ai video ad, generative ad", line1: "AI COMMERCIALS.", line2: "FILM-GRADE. FAST." },
          { match: "brand film, brand video, corporate film, corporate video, product film, product video", line1: "BRAND FILMS.", line2: "MADE LIKE CINEMA." },
          { match: "ai video, ai film, ai production, generative video, ai studio", line1: "AI VIDEO PRODUCTION.", line2: "DIRECTED LIKE CINEMA." },
          { match: "trailer, book trailer, pitch film, teaser", line1: "TRAILERS THAT", line2: "GET THE YES." },
          { match: "music video", line1: "MUSIC VIDEOS.", line2: "CINEMA-GRADE." },
          { match: "explainer, animation, animated", line1: "EXPLAINER FILMS.", line2: "THAT ACTUALLY SELL." },
          { match: "mythology, mythological, devotional, epic, krishna, ramayana, mahabharata, spiritual", line1: "INDIA'S EPICS.", line2: "FILMED AT LAST." },
        ]),
        item: [
          { key: "match", label: "Keyword contains (comma-separated)", type: "text" },
          { key: "line1", label: "Headline line 1", type: "text" },
          { key: "line2", label: "Headline line 2", type: "text" },
        ],
      },
      { key: "hp_v_brand_line1", label: "Brand — headline line 1", type: "text", def: "BRAND FILMS." },
      { key: "hp_v_brand_line2", label: "Brand — headline line 2", type: "text", def: "AT AI SPEED." },
      { key: "hp_v_brand_statement", label: "Brand — statement", type: "textarea", def: "Product films, explainers and launch spots for fintech, tech and consumer brands — directed like cinema, delivered to teams from New York to Delhi." },
      { key: "hp_v_brand_media", label: "Brand — top of the page", type: "media", def: "", slot: { mode: "hp_hero_media", video: "hp_v_brand_video_mp4", image: "hp_v_brand_poster", clear: ["hp_v_brand_video_webm"] }, help: "Empty = the same as the homepage. Follows the homepage's Image / Video choice." },
      { key: "hp_v_brand_video_mp4", label: "Brand — top video", type: "media", media: "video", slotOf: "hp_v_brand_media", def: "/media/film/page-brand.mp4" },
      { key: "hp_v_brand_poster", label: "Brand — top image", type: "media", media: "image", slotOf: "hp_v_brand_media", def: "" },
      { key: "hp_v_brand_video_webm", label: "Brand — top video (WebM copy)", type: "media", media: "video", def: "", older: true },
      { key: "hp_v_brand_type", label: "Brand — pre-selected project type", type: "text", def: "AI commercial" },
      { key: "hp_v_brand_filter", label: "Brand — work filter shown first", type: "text", def: "brand" },
      { key: "hp_v_brand_title", label: "Brand — page title", type: "text", def: "Brand Films & AI Commercials — The Chanting Studio" },
      { key: "hp_v_brand_desc", label: "Brand — meta description", type: "textarea", def: "Brand films, AI commercials and product explainers with cinema-grade craft and AI-speed delivery. Delhi → Worldwide." },
      { key: "hp_v_epic_line1", label: "Epic — headline line 1", type: "text", def: "INDIA'S EPICS." },
      { key: "hp_v_epic_line2", label: "Epic — headline line 2", type: "text", def: "FILMED AT LAST." },
      { key: "hp_v_epic_statement", label: "Epic — statement", type: "textarea", def: "Photoreal epic and devotional cinema — trailers, series, shorts and music videos — for storytellers, foundations and platforms." },
      { key: "hp_v_epic_media", label: "Epic — top of the page", type: "media", def: "", slot: { mode: "hp_hero_media", video: "hp_v_epic_video_mp4", image: "hp_v_epic_poster", clear: ["hp_v_epic_video_webm"] }, help: "Empty = the same as the homepage. Follows the homepage's Image / Video choice." },
      { key: "hp_v_epic_video_mp4", label: "Epic — top video", type: "media", media: "video", slotOf: "hp_v_epic_media", def: "/media/film/page-epic.mp4" },
      { key: "hp_v_epic_poster", label: "Epic — top image", type: "media", media: "image", slotOf: "hp_v_epic_media", def: "" },
      { key: "hp_v_epic_video_webm", label: "Epic — top video (WebM copy)", type: "media", media: "video", def: "", older: true },
      { key: "hp_v_epic_type", label: "Epic — pre-selected project type", type: "text", def: "Epic / devotional" },
      { key: "hp_v_epic_filter", label: "Epic — work filter shown first", type: "text", def: "epics" },
      { key: "hp_v_epic_title", label: "Epic — page title", type: "text", def: "Epic & Devotional Cinema — The Chanting Studio" },
      { key: "hp_sv_commercials_video", label: "AI commercials page — top video", type: "media", media: "video", def: "/media/film/page-commercial.mp4" },
      { key: "hp_sv_products_video", label: "Product videos page — top video", type: "media", media: "video", def: "/media/film/page-product.mp4" },
      { key: "hp_sv_trailers_video", label: "Trailers page — top video", type: "media", media: "video", def: "/media/film/page-trailer.mp4" },
      { key: "hp_sv_agencies_video", label: "For agencies page — top video", type: "media", media: "video", def: "", help: "Empty = the same as the homepage." },
      { key: "hp_v_epic_desc", label: "Epic — meta description", type: "textarea", def: "Photoreal Indian epics — trailers, series, shorts and music videos — made by an AI-native cinematic studio in Delhi." },
    ],
  },

  // ───────────────────────────────────────────── 19 SEO
  {
    id: "seo",
    title: "SEO & sharing",
    summary: "Title, description and the thank-you page",
    fields: [
      { key: "hp_seo_title", label: "Page title", type: "text", def: "The Chanting Studio | AI Film Production Studio in India" },
      { key: "hp_seo_description", label: "Meta description", type: "textarea", def: "Brand films, AI commercials, trailers and India's epics. Directed by filmmakers, made with AI. A film studio in Delhi, working with brands worldwide." },
      ...pageFields,
      { key: "hp_thankyou_title", label: "/thank-you page title", type: "text", def: "Brief received — The Chanting Studio" },
    ],
  },

  // ───────────────────────────────────────────── 20 TRACKING
  {
    id: "tracking",
    title: "Tracking & consent",
    summary: "Cookie banner, GA4, Google Ads and Clarity. Meta Pixel stays as it is; the CAPI token is a server env var.",
    fields: [
      {
        key: "hp_consent_mode",
        label: "Consent",
        type: "select",
        def: "all",
        options: [
          { value: "all", label: "Ask everyone — no ad/analytics tags before consent (privacy-first)" },
          { value: "eu", label: "Ask EU/UK visitors only — others are tracked by default" },
          { value: "off", label: "No banner — tags load for everyone" },
        ],
      },
      { key: "hp_consent_text", label: "Banner text", type: "textarea", def: "We use cookies to measure our ads and improve this site. Essential cookies only, unless you agree." },
      { key: "hp_consent_accept", label: "Accept button", type: "text", def: "ACCEPT" },
      { key: "hp_consent_decline", label: "Decline button", type: "text", def: "ESSENTIAL ONLY" },
      { key: "hp_ga4_id", label: "GA4 measurement ID (G-…)", type: "text", def: "", todo: true },
      { key: "hp_gads_id", label: "Google Ads ID (AW-…)", type: "text", def: "", todo: true },
      { key: "hp_gads_lead_label", label: "Google Ads lead conversion label", type: "text", def: "", todo: true },
      { key: "hp_clarity_id", label: "Microsoft Clarity project ID", type: "text", def: "", todo: true },
    ],
  },
];

/** Flat key → default map. */
export const HOME_DEFAULTS: Record<string, string> = Object.fromEntries(
  HOME_SCHEMA.flatMap((s) => s.fields.map((f) => [f.key, f.def]))
);
