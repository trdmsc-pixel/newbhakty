import type { SettingsData } from "./types";

export type PrintedTemplateKey = "notes" | "terms" | "declaration";
export type PrintedTemplateOverrides = Partial<Record<PrintedTemplateKey, boolean>>;
type DraftText = Partial<Record<PrintedTemplateKey, string | null>> & {
  taxMode?: string | null;
  printedTemplateOverrides?: PrintedTemplateOverrides;
};

const present = (value: string | null | undefined) => value?.trim() ? value : "";
const inherit = (value: string | null | undefined, template: string | null | undefined, fallback: boolean) =>
  present(value) || (fallback ? present(template) : "");

/** A template is a draft default; issued invoices use their saved text. */
export function resolvePrintedTemplates(draft: DraftText, settings: Partial<SettingsData>, isDraft: boolean) {
  const fallback = (key: PrintedTemplateKey) => isDraft && !draft.printedTemplateOverrides?.[key];
  return {
    notes: inherit(draft.notes, settings.notesTemplate, fallback("notes")),
    terms: inherit(draft.terms, settings.termsTemplate, fallback("terms")),
    declaration: draft.taxMode === "EXPORT_LUT"
      ? inherit(draft.declaration, settings.exportDeclaration, fallback("declaration"))
      : "",
  };
}
