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
  const pages = pdf.split("\f").filter(p => p.trim());
  assert.ok(pages.length > 2);
  assert.doesNotMatch(pages[0], /Saved notes test|Terms and Conditions/);
  assert.match(pages[1], /Saved notes test|Terms and Conditions/);
  assert.match(pdf, /Saved notes test/);
  assert.match(pdf, /Terms and Conditions/);
  assert.match(pdf, /Term 130/);
  assert.match(pdf, /Last terms line reached/);
  assert.match(pdf, /Saved LUT TEST ARN/);
  assert.doesNotMatch(await getPdfText("NONE", true), /Export Declaration|Saved LUT TEST ARN/);
  assert.doesNotMatch(await getPdfText("EXPORT_LUT", false), /Export Declaration|Saved LUT TEST ARN|Saved notes test/);
});

test("short printed notes and terms always start after the invoice summary, with no blank page if empty", async () => {
  delete Font.getRegisteredFonts().Inter;
  Font.register({ family: "Inter", fonts: [["Regular", 400], ["SemiBold", 600], ["Bold", 700]].map(([file, weight]) => ({
    src: fileURLToPath(new URL(`../public/fonts/Inter-${file}.ttf`, import.meta.url)), fontWeight: Number(weight),
  })) });
  const vat = { logoUrl: fileURLToPath(new URL("../public/branding/tcs-invoice-logo.png", import.meta.url)), signatureUrl: fileURLToPath(new URL("../public/branding/chaitravarna-signature.png", import.meta.url)), bankName: "Example bank", bankAccountNumber: "0000000000", bankIfsc: "TEST0000000" };
  const line = { id: "line", invoiceId: "draft", position: 1, name: "Synthetic service", quantity: 1, rate: 100000, discountPct: 0, gstRate: 18, amount: 100000 };
  const totals = computeTotals({ lines: [line], taxMode: "IGST", gstRate: 18, amountPaid: 0 });
  async function getPages(notes: string, terms: string) {
    const doc = buildDoc({ notes, terms, currency: "INR", taxMode: "IGST", lines: [line], status: "GENERATED", customerSnapshot: { companyName: "Example client", displayName: "Example contact" } }, totals);
    const bytes = await renderToBuffer(<InvoicePdfDocument invoice={doc} settings={vat as SettingsData} />);
    const pages = execFileSync("pdftotext", ["-", "-"], { input: bytes, encoding: "utf8" }).split("\f").filter(s => s.trim());
    return pages;
  }
  const two = await getPages("A short printed note.", "A short term.");
  assert.equal(two.length, 2);
  assert.match(two[0], /Synthetic service/);
  assert.doesNotMatch(two[0], /A short printed note|A short term/);
  assert.match(two[1], /A short printed note/);
  assert.match(two[1], /A short term/);
  assert.equal((await getPages("", "")).length, 1);
  assert.equal((await getPages("", "Terms only")).length, 2);
});
