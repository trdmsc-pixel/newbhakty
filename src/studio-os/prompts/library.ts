/**
 * Prompt Library — source of truth for the Studio OS "Prompts" panel.
 * Prompts are written in Claude chat and pushed here (one entry per prompt). To generate,
 * ask Claude to run a prompt by id through the Higgsfield or PixVerse MCP; result links are
 * then saved back into `results`. No API keys live in the site.
 */
export type PromptKind = "image" | "video";
export type PromptTool = "higgsfield" | "pixverse" | "any";
export type PromptStatus = "draft" | "ready" | "generated";

export interface PromptResult { url: string; kind: PromptKind; note?: string; at: string }
export interface StudioPrompt {
  id: string;                 // short, stable, e.g. "TCS-014-01"
  projectCode?: string;       // Studio OS project code, e.g. "TCS-014"
  title: string;
  kind: PromptKind;
  tool: PromptTool;
  prompt: string;
  negative?: string;
  settings?: { model?: string; aspect?: string; duration?: string; resolution?: string; reference?: string };
  tags?: string[];
  status: PromptStatus;
  results?: PromptResult[];
  createdAt: string;          // YYYY-MM-DD
}

export const PROMPTS: StudioPrompt[] = [];
