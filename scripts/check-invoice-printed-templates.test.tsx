import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";
import React from "react";
import { Font, renderToBuffer } from "@react-pdf/renderer";
import { InvoicePdfDocument } from "../src/invoicing/InvoicePdf";
import { buildDoc, computeTotals } from "../src/invoicing/engine";
import type { SettingsData } from "../src/invoicing/types";
import { resolvePrintedTemplates } from "../src/invoicing/printedTemplates";

const settings = { notesTemplate: "Saved notes test.", termsTemplate: "Saved terms test.", exportDeclaration: "Saved LUT TEST ARN." };

test("drafts inherit missing template text without overwriting edits or intentional clears", () => {
  assert.deepEqual(resolvePrintedTemplates({ taxMode: "EXPORT_LUT", terms: "   " }, settings, true), {
    notes: settings.notesTemplate, terms: settings.termsTemplate, declaration: settings.exportDeclaration,
  });
  assert.deepEqual(resolvePrintedTemplates({ notes: "My advance note", taxMode: "NONE", terms: "", printedTemplateOverrides: { terms: true } }, settings, true), {
    notes: "My advance note", terms: "", declaration: "",
  });
});

test("issued invoices keep document text rather than live settings", () => {
  assert.deepEqual(resolvePrintedTemplates({ notes: "Original terms of sale", taxMode: "EXPORT_LUT" }, settings, false), {
    notes: "Original terms of sale", terms: "", declaration: "",
  });
});

test("preview/PDF includes saved terms over multiple pages and only prints explicit LUT", async () => {
  delete Font.getRegisteredFonts().Inter;
  Font.register({ family: "Inter", fonts: [["Regular", 400], ["SemiBold", 600], ["Bold", 700]].map(([file, weight]) => ({
    src: fileURLToPath(new URL(`../public/fonts/Inter-${file}.ttf`, import.meta.url)), fontWeight: Number(weight),
  })) });
  const paragraphs = Array.from({ length: 130 }, (_, i) => `Term ${i + 1}: Conditions for this synthetic invoice fixture.`);
  const vat = { ...settings, termsTemplate: paragraphs.join("\n\n") + "\nLast terms line reached.", logoUrl: fileURLToPath(new URL("../public/branding/tcs-invoice-logo.png", import.meta.url)), signatureUrl: fileURLToPath(new URL("../public/branding/chaitravarna-signature.png", import.meta.url)) };
  async function getPdfText(taxMode: "EXPORT_LUT" | "NONE", isDraft: boolean) {
    const printed = resolvePrintedTemplates({ taxMode }, vat, isDraft);
    const line = { id: "line", invoiceId: "draft", position: 1, name: "Synthetic service", quantity: 1, rate: 100000, discountPct: 0, gstRate: 0, amount: 100000 };
    const totals = computeTotals({ lines: [line], taxMode, gstRate: 0, amountPaid: 50000 });
    const doc = buildDoc({ ...printed, currency: "INR", taxMode, placeOfSupply: "Outside India - France", lines: [line], status: isDraft ? "DRAFT" : "GENERATED", customerSnapshot: { companyName: "Studio Client", displayName: "Client Contact" } }, totals);
    const bytes = await renderToBuffer(<InvoicePdfDocument invoice={doc} settings={vat as SettingsData} />);
    return execFileSync("pdftotext", ["-", "-"], { input: bytes, encoding: "utf8" });
  }
  const pdf = await getPdfText("EXPORT_LUT", true);
  assert.match(pdf, /Saved notes test/);
  assert.match(pdf, /Terms and Conditions/);
  assert.match(pdf, /Term 130/);
  assert.match(pdf, /Last terms line reached/);
  assert.match(pdf, /Saved LUT TEST ARN/);
  assert.doesNotMatch(await getPdfText("NONE", true), /Export Declaration|Saved LUT TEST ARN/);
  assert.doesNotMatch(await getPdfText("EXPORT_LUT", false), /Export Declaration|Saved LUT TEST ARN|Saved notes test/);
});
