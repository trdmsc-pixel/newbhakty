import test from "node:test";
import assert from "node:assert/strict";
import { ACTIONS, mailQuery, wrapWithFiles } from "../server/phase6/mailMore.ts";
import { buildMime } from "../server/phase6/mail.ts";
import { splitEmails } from "../src/studio-os/components/mailCompose.ts";

const labels = [{ id: "L1", name: "Clients" }];

test("folders and searches become the right Gmail search", () => {
  assert.equal(mailQuery("all", "", labels), "in:inbox");
  assert.equal(mailQuery("spam", "bank", labels), "in:spam bank");
  assert.equal(mailQuery("important", "river", labels), "river", "a search from an inbox folder looks everywhere");
  assert.equal(mailQuery("label:Clients", "", labels), 'label:"Clients"');
  assert.equal(mailQuery("label:Nobody", "", labels), null);
});

test("every move has a way back", () => {
  for (const [a, b] of [["archive", "inbox"], ["star", "unstar"], ["important", "unimportant"], ["read", "unread"]]) {
    assert.deepEqual(ACTIONS[a][0].filter((x) => !ACTIONS[b][1].includes(x)), []);
    assert.deepEqual(ACTIONS[a][1].filter((x) => !ACTIONS[b][0].includes(x)), []);
  }
});

test("a file name cannot add a header", () => {
  const out = wrapWithFiles("Content-Type: text/plain", ["hello"], [{ filename: 'a"\r\nBcc: x@y.test', mimeType: "text/plain\r\nX: 1", data: Buffer.from("hi") }]).join("\r\n");
  assert.doesNotMatch(out, /^Bcc:/m);
  assert.doesNotMatch(out, /^X: 1/m);
  assert.match(out, /aGk=/);
});

test("an email with a file and a hidden copy is complete", () => {
  const raw = buildMime({ from: "a@x.test", to: ["b@x.test"], cc: [], bcc: ["c@x.test"], subject: "Notes", text: "Hello", html: "<p>Hello</p>", files: [{ filename: "note.txt", mimeType: "text/plain", data: Buffer.from("hi") }] } as any);
  const text = /^From:/m.test(raw) ? raw : Buffer.from(raw, "base64url").toString();
  assert.match(text, /^Bcc: .*c@x\.test/m);
  assert.match(text, /multipart\/mixed/);
  assert.match(text, /filename="note\.txt"/);
});

test("typed addresses are read with names, commas and line breaks", () => {
  assert.deepEqual(splitEmails('Meera <m@x.test>, d@x.test\nm@x.test'), ["m@x.test", "d@x.test"]);
});
