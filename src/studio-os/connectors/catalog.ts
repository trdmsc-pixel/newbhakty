/** Services that answer at their own public address and let a person sign in. Each address was asked on 28 December 2026 and answered as a connector. */
export type Cat = "studio" | "media" | "post" | "work" | "meet" | "money" | "reach" | "site" | "find" | "auto";
export const CATS: { id: Cat; label: string }[] = [
  { id: "studio", label: "Google" }, { id: "media", label: "Media generation" }, { id: "post", label: "Footage and design" }, { id: "work", label: "Notes and tasks" }, { id: "meet", label: "Meetings and forms" },
  { id: "money", label: "Money" }, { id: "reach", label: "Marketing" }, { id: "site", label: "Website" }, { id: "find", label: "Research" }, { id: "auto", label: "Automation" },
];
export interface Shelf { slug: string; name: string; url: string; cat: Cat; about: string; site: string; /** Good for a film studio. */ pick?: boolean; /** Has no sign-in page for apps like ours, so it needs a key. */ key?: string }
const s = (cat: Cat, slug: string, name: string, url: string, about: string, site: string, more: Partial<Shelf> = {}): Shelf => ({ cat, slug, name, url, about, site, ...more });
export const SHELF: Shelf[] = [
  s("media", "higgsfield", "Higgsfield", "https://mcp.higgsfield.ai/mcp", "Video and image models for Prompt Studio", "https://higgsfield.ai", { pick: true }),
  s("media", "runway", "Runway", "https://mcp.runwayml.com/mcp", "Gen video, image and edit models", "https://runwayml.com", { pick: true }),
  s("media", "elevenlabs", "ElevenLabs", "https://api.elevenlabs.io/v1/mcp", "Voices, sound effects and music", "https://elevenlabs.io", { pick: true }),
  s("media", "fal", "fal", "https://mcp.fal.ai/mcp", "Many open video and image models in one place", "https://fal.ai"),
  s("media", "replicate", "Replicate", "https://mcp.replicate.com/mcp", "Run thousands of community models", "https://replicate.com"),

  s("post", "canva", "Canva", "https://mcp.canva.com/mcp", "Find, make and export decks, posters and thumbnails", "https://canva.com", { pick: true }),
  s("post", "descript", "Descript", "https://api.descript.com/v2/mcp", "Transcripts, rough cuts and captions", "https://descript.com", { pick: true }),
  s("post", "vimeo", "Vimeo", "https://mcp.vimeo.com/mcp", "Your films, their links and their numbers", "https://vimeo.com", { pick: true }),
  s("post", "dropbox", "Dropbox", "https://mcp.dropbox.com/mcp", "Find and read files clients share there", "https://dropbox.com", { pick: true }),
  s("post", "cloudinary", "Cloudinary", "https://asset-management.mcp.cloudinary.com/mcp", "Media library with resizing and delivery", "https://cloudinary.com"),
  s("post", "miro", "Miro", "https://mcp.miro.com", "Storyboards and planning boards", "https://miro.com"),
  s("post", "gamma", "Gamma", "https://mcp.gamma.app/mcp", "Pitch decks and treatments from text", "https://gamma.app"),
  s("post", "huggingface", "Hugging Face", "https://huggingface.co/mcp", "Models, papers and demo spaces", "https://huggingface.co"),

  s("work", "notion", "Notion", "https://mcp.notion.com/mcp", "Search and write pages, briefs and databases", "https://notion.com", { pick: true }),
  s("work", "airtable", "Airtable", "https://mcp.airtable.com/mcp", "Shot lists and trackers kept in tables", "https://airtable.com", { pick: true }),
  s("work", "todoist", "Todoist", "https://ai.todoist.net/mcp", "Personal to-do lists", "https://todoist.com"),
  s("work", "clickup", "ClickUp", "https://mcp.clickup.com/mcp", "Tasks and docs of a client's team", "https://clickup.com"),
  s("work", "monday", "monday.com", "https://mcp.monday.com/mcp", "Boards of a client's team", "https://monday.com"),
  s("work", "linear", "Linear", "https://mcp.linear.app/mcp", "Issues and product work", "https://linear.app"),
  s("work", "atlassian", "Jira and Confluence", "https://mcp.atlassian.com/v1/mcp", "Tickets and pages at larger clients", "https://atlassian.com"),

  s("meet", "calendly", "Calendly", "https://mcp.calendly.com", "Booking links and who booked", "https://calendly.com", { pick: true }),
  s("meet", "calcom", "Cal.com", "https://mcp.cal.com/mcp", "Open booking pages", "https://cal.com"),
  s("meet", "fireflies", "Fireflies", "https://api.fireflies.ai/mcp", "Recorded calls, transcripts and action points", "https://fireflies.ai", { pick: true }),
  s("meet", "granola", "Granola", "https://mcp.granola.ai/mcp", "Meeting notes", "https://granola.ai"),
  s("meet", "typeform", "Typeform", "https://api.typeform.com/mcp", "Client brief forms and their answers", "https://typeform.com"),
  s("meet", "tally", "Tally", "https://api.tally.so/mcp", "Simple free forms", "https://tally.so"),
  s("meet", "jotform", "Jotform", "https://mcp.jotform.com", "Forms, release forms and signatures", "https://jotform.com"),

  s("money", "razorpay", "Razorpay", "https://mcp.razorpay.com/mcp", "Payments, links and settlements in India", "https://razorpay.com", { pick: true }),
  s("money", "stripe", "Stripe", "https://mcp.stripe.com", "Cards and invoices from abroad", "https://stripe.com", { pick: true }),
  s("money", "paypal", "PayPal", "https://mcp.paypal.com/mcp", "Payments and invoices", "https://paypal.com"),
  s("money", "wise", "Wise", "https://mcp.wise.com/mcp", "Balances and transfers across currencies", "https://wise.com"),
  s("money", "xero", "Xero", "https://mcp.xero.com/mcp", "Accounts and tax reports", "https://xero.com"),

  s("reach", "metricool", "Metricool", "https://ai.metricool.com/mcp", "Plan posts and read numbers across networks", "https://metricool.com", { pick: true }),
  s("reach", "buffer", "Buffer", "https://mcp.buffer.com/mcp", "Schedule posts", "https://buffer.com"),
  s("reach", "mailchimp", "Mailchimp", "https://mcp.mailchimp.com/mcp", "Newsletters and audiences", "https://mailchimp.com"),
  s("reach", "ahrefs", "Ahrefs", "https://api.ahrefs.com/mcp/mcp", "Search ranking and links to the website", "https://ahrefs.com"),
  s("reach", "semrush", "Semrush", "https://mcp.semrush.com/v1/mcp", "Keywords and competitors", "https://semrush.com"),
  s("reach", "similarweb", "Similarweb", "https://mcp.similarweb.com", "Traffic of other websites", "https://similarweb.com"),
  s("reach", "supermetrics", "Supermetrics", "https://mcp.supermetrics.com/mcp", "Ad numbers from many places", "https://supermetrics.com"),

  s("site", "github", "GitHub", "https://api.githubcopilot.com/mcp/", "Code, issues and releases", "https://github.com", { key: "GitHub needs an access token. Make one in GitHub, Settings, Developer settings, then paste it here" }),
  s("site", "cloudflare", "Cloudflare", "https://observability.mcp.cloudflare.com/mcp", "Logs and health of what runs there", "https://cloudflare.com"),
  s("site", "sentry", "Sentry", "https://mcp.sentry.dev/mcp", "Errors people run into", "https://sentry.io"),
  s("site", "webflow", "Webflow", "https://mcp.webflow.com/mcp", "Pages and content of Webflow sites", "https://webflow.com"),
  s("site", "wix", "Wix", "https://mcp.wix.com/mcp", "Pages and content of Wix sites", "https://wix.com"),
  s("site", "resend", "Resend", "https://mcp.resend.com/mcp", "Automatic emails and whether they arrived", "https://resend.com"),
  s("site", "posthog", "PostHog", "https://mcp.posthog.com/mcp", "What visitors do on a site", "https://posthog.com"),

  s("find", "exa", "Exa", "https://mcp.exa.ai/mcp", "Web search for references and facts", "https://exa.ai", { pick: true }),
  s("find", "tavily", "Tavily", "https://mcp.tavily.com/mcp", "Web search and page reading", "https://tavily.com"),
  s("find", "mapbox", "Mapbox", "https://mcp.mapbox.com/mcp", "Places, routes and location scouting", "https://mapbox.com"),
  s("find", "context7", "Context7", "https://mcp.context7.com/mcp", "Current documentation for code", "https://context7.com"),
  s("find", "deepwiki", "DeepWiki", "https://mcp.deepwiki.com/mcp", "Explains public code projects", "https://deepwiki.com"),

  s("auto", "zapier", "Zapier", "https://mcp.zapier.com/api/v1/connect", "Reaches thousands of apps, Slack and HubSpot too", "https://zapier.com", { pick: true }),
  s("auto", "make", "Make", "https://mcp.make.com", "Runs your own scenarios", "https://make.com"),
];
export const hostOf = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return url; } };
/** The shelf entry an address belongs to, also when the path differs a little. */
export const onShelf = (url: string) => SHELF.find((x) => x.url.replace(/\/$/, "") === url.replace(/\/$/, "")) || SHELF.find((x) => hostOf(x.url) === hostOf(url));
