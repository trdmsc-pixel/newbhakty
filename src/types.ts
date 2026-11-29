export interface VideoBlock {
  id: string;
  title: string;
  category: string;
  videoUrl: string;
  highResVideoUrl: string;
  description: string;
  creator: string;
  duration: string;
  ratio: "landscape" | "portrait" | "video-post";
  aspectRatioClass: string;
  tags: string[];
  type?: "video" | "image";
  imageUrl?: string;
  subtext?: string;
  page?: string;
  tab_id?: string;
  // Homepage v2 fields (portfolio_works columns added 2026-12-06)
  slug?: string;
  client?: string;
  year?: string;
  workCategory?: string; // filter value: brand | trailers | epics | music | documentary …
  summary?: string;
  role?: string;
  previewUrl?: string; // short muted hover preview
  published?: boolean; // only published, non-confidential works render on the homepage
  confidential?: boolean;
  featured?: boolean;
  aspect?: string; // e.g. "16:9", "2.39:1", "9:16"
}

export interface PortfolioTab {
  id: string;
  tab_title: string;
  tab_type: "video" | "image";
  page: string;
  display_order: number;
}

export interface PricingTier {
  id: string;
  name: string;
  tagline: string;
  price: string;
  period: string;
  popular: boolean;
  deliverables: string[];
  turnaround: string;
  revisionRound: string;
  glowTheme: "saffron" | "violet" | "emerald";
  buttonLabel?: string;
  buttonColor?: string;
  buttonTextColor?: string;
  discountEnabled?: boolean;
  discountText?: string;
  originalPrice?: string;
  offerText?: string;
  offerTextColor?: string;
  offerBgColor?: string;
  offerAnimation?: "shimmer" | "pulse" | "none";
  page?: string;
  is_slider_enabled?: boolean;
  slider_milestones?: Array<{ label: string; discount: number }>;
}

export interface BookingSubmission {
  name: string;
  company: string;
  email: string;
  brief: string;
  budget: string;
  selectedTier: string;
}
