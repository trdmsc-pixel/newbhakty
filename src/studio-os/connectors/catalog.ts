/** Only what a film studio can use; any other service goes in by its address. Services that answer at their own public address and let a person sign in. Each address was asked on 28 December 2026 and answered as a connector. */
export type Cat = "studio" | "media" | "post" | "work" | "meet" | "money" | "reach" | "site" | "find" | "auto";
export const CATS: { id: Cat; label: string }[] = [
  { id: "studio", label: "Google" }, { id: "media", label: "Media generation" }, { id: "post", label: "Footage and design" }, { id: "work", label: "Notes and tasks" }, { id: "meet", label: "Meetings and forms" },
  { id: "money", label: "Money" }, { id: "reach", label: "Marketing" }, { id: "site", label: "Email delivery" }, { id: "find", label: "Research" }, { id: "auto", label: "Automation" },
];
export interface Shelf { slug: string; name: string; url: string; cat: Cat; about: string; site: string; /** Good for a film studio. */ pick?: boolean; /** Has no sign-in page for apps like ours, so it needs a key. */ key?: string; /** Only accepts an app the owner registered there: the steps, and where. */ app?: { at: string; steps: string[] } }
const s = (cat: Cat, slug: string, name: string, url: string, about: string, site: string, more: Partial<Shelf> = {}): Shelf => ({ cat, slug, name, url, about, site, ...more });
export const SHELF: Shelf[] = [
  s("media", "higgsfield", "Higgsfield", "https://mcp.higgsfield.ai/mcp", "Video and image models for Prompt Studio", "https://higgsfield.ai", { pick: true }),
  s("media", "runway", "Runway", "https://mcp.runwayml.com/mcp", "Gen video, image and edit models", "https://runwayml.com", { pick: true }),
  s("media", "elevenlabs", "ElevenLabs", "https://api.elevenlabs.io/v1/mcp", "Voices, sound effects and music", "https://elevenlabs.io", { pick: true }),
  s("media", "fal", "fal", "https://mcp.fal.ai/mcp", "Many open video and image models in one place", "https://fal.ai"),
  s("media", "replicate", "Replicate", "https://mcp.replicate.com/mcp", "Run thousands of community models", "https://replicate.com"),

  s("post", "canva", "Canva", "https://mcp.canva.com/mcp", "Find, make and export decks, posters and thumbnails", "https://canva.com", { pick: true, app: { at: "https://www.canva.com/developers/apps", steps: ["Open the Canva Developer Portal and create an app", "Turn on Canva MCP in that app", "Add the return address below to its redirect URLs", "Copy its client ID and client secret from Credentials into the boxes here"] } }),
  s("post", "descript", "Descript", "https://api.descript.com/v2/mcp", "Transcripts, rough cuts and captions", "https://descript.com", { pick: true }),
  s("post", "vimeo", "Vimeo", "https://mcp.vimeo.com/mcp", "Your films, their links and their numbers", "https://vimeo.com", { pick: true }),
  s("post", "dropbox", "Dropbox", "https://mcp.dropbox.com/mcp", "AIs find and read what clients share there. To bring files in, use Drive", "https://dropbox.com", { pick: true }),
  s("post", "miro", "Miro", "https://mcp.miro.com", "Storyboards and planning boards", "https://miro.com"),
  s("post", "gamma", "Gamma", "https://mcp.gamma.app/mcp", "Pitch decks and treatments written from a brief", "https://gamma.app"),

  s("work", "notion", "Notion", "https://mcp.notion.com/mcp", "Search and write pages, briefs and databases", "https://notion.com", { pick: true }),
  s("work", "airtable", "Airtable", "https://mcp.airtable.com/mcp", "Shot lists and trackers kept in tables", "https://airtable.com", { pick: true }),

  s("meet", "calendly", "Calendly", "https://mcp.calendly.com", "Booking links and who booked", "https://calendly.com", { pick: true }),
  s("meet", "fireflies", "Fireflies", "https://api.fireflies.ai/mcp", "Recorded calls, transcripts and action points", "https://fireflies.ai", { pick: true }),
  s("meet", "typeform", "Typeform", "https://api.typeform.com/mcp", "Client brief forms and their answers", "https://typeform.com"),

  s("money", "razorpay", "Razorpay", "https://mcp.razorpay.com/mcp", "Payments, links and settlements in India", "https://razorpay.com", { pick: true }),
  s("money", "stripe", "Stripe", "https://mcp.stripe.com", "Cards and invoices from abroad", "https://stripe.com", { pick: true }),
  s("money", "paypal", "PayPal", "https://mcp.paypal.com/mcp", "Payments and invoices", "https://paypal.com"),
  s("money", "wise", "Wise", "https://mcp.wise.com/mcp", "Balances and transfers across currencies", "https://wise.com"),

  s("reach", "metricool", "Metricool", "https://ai.metricool.com/mcp", "Plan posts and read numbers across networks", "https://metricool.com", { pick: true }),
  s("reach", "ahrefs", "Ahrefs", "https://api.ahrefs.com/mcp/mcp", "Search ranking and links to the website", "https://ahrefs.com"),

  s("site", "resend", "Resend", "https://mcp.resend.com/mcp", "Automatic emails and whether they arrived", "https://resend.com"),

  s("find", "exa", "Exa", "https://mcp.exa.ai/mcp", "Web search for references and facts", "https://exa.ai", { pick: true }),
  s("find", "mapbox", "Mapbox", "https://mcp.mapbox.com/mcp", "Places, routes and location scouting", "https://mapbox.com"),

  s("auto", "zapier", "Zapier", "https://mcp.zapier.com/api/v1/connect", "Reaches thousands of apps, Slack and HubSpot too", "https://zapier.com", { pick: true }),
];
export const hostOf = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return url; } };
/** The shelf entry an address belongs to, also when the path differs a little. */
export const onShelf = (url: string) => SHELF.find((x) => x.url.replace(/\/$/, "") === url.replace(/\/$/, "")) || SHELF.find((x) => hostOf(x.url) === hostOf(url));
