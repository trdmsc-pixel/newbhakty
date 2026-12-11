import assert from "node:assert/strict";
import { test } from "node:test";
import { studioInvoiceToken } from "./invoiceDownload";

const portal = "https://www.thechantingstudio.in";
const token = "a".repeat(32);
const imported = "b".repeat(36);

test("identifies current and imported Studio OS share links on approved origins", () => {
  assert.equal(studioInvoiceToken(`${portal}/i/${token}`, portal), token);
  assert.equal(studioInvoiceToken(`/i/${token}`, portal), token);
  assert.equal(studioInvoiceToken(`https://thechantingstudio.in/i/${imported}/`, portal), imported);
});
test("keeps third-party or malformed links out of the Studio OS download action", () => {
  for (const url of [
    "https://example.com/invoice.pdf",
    `https://example.com/i/${token}`,
    `https://www.thechantingstudio.in.example.com/i/${token}`,
    `${portal}/i/${token}/extra`,
    `${portal}/i/not-an-invoice`,
  ]) assert.equal(studioInvoiceToken(url, portal), null, url);
});
