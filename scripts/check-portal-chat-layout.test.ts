import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import Yoga from "yoga-layout";
import { chatQuotePreview } from "../src/review/portalChat";

test("reply previews collapse long quoted paragraphs without altering the original", () => {
  const message = "First line\n\nSecond line   " + "an unbroken draft. ".repeat(80);
  const short = chatQuotePreview(message);
  assert.match(short, /^First line Second line /);
  assert.ok(short.length <= 100);
  assert.ok(short.endsWith("…"));
  assert.ok(message.includes("\n\n"));
  assert.equal(chatQuotePreview("  छोटा  जवाब \n "), "छोटा जवाब");
  assert.equal(chatQuotePreview(null), "");
});

test("reply preview never splits a UTF-16 surrogate and caps unbroken URLs", () => {
  const short = chatQuotePreview("🎬".repeat(120));
  assert.equal(Array.from(short).length, 100);
  assert.equal(short, "🎬".repeat(99) + "…");
  assert.equal(chatQuotePreview("https://example.invalid/" + "x".repeat(8000)).length, 100);
});

test("mobile and desktop rows fit chat bubbles and reply controls with an oversized token", () => {
  const css = readFileSync(new URL("../src/studio-os/studio-os.css", import.meta.url), "utf8");
  assert.match(css, /\.sos-chat-bubble\s*\{[^}]*overflow-wrap:\s*anywhere/);
  assert.match(css, /\.sos-chat-line--actions\s*>\s*\.sos-chat-bubble\s*\{[^}]*min\(86%,\s*calc\(100% - 2\.375rem\),\s*38rem\)/);
  assert.match(css, /\.sos-chat-quote\s*\{[^}]*white-space:\s*nowrap;[^}]*text-overflow:\s*ellipsis/);
  for (const width of [190, 248, 280, 320, 362, 704, 980]) {
    const row = Yoga.Node.create();
    const bubble = Yoga.Node.create();
    const reply = Yoga.Node.create();
    try {
      row.setWidth(width);
      row.setFlexDirection(Yoga.FLEX_DIRECTION_ROW);
      row.setJustifyContent(Yoga.JUSTIFY_FLEX_END);
      row.setGap(Yoga.GUTTER_COLUMN, 6);
      bubble.setWidth(16_000); // an unbroken URL with extreme intrinsic width
      bubble.setMinWidth(0);
      bubble.setMaxWidth(Math.min(width * (width >= 640 ? 0.76 : 0.86), width - 38, 608));
      bubble.setFlexShrink(1);
      reply.setWidth(32);
      reply.setFlexShrink(0);
      row.insertChild(bubble, 0);
      row.insertChild(reply, 1);
      row.calculateLayout(undefined, undefined, Yoga.DIRECTION_LTR);
      assert.ok(bubble.getComputedLeft() >= 0, `Bubble overflows left at ${width}px`);
      assert.ok(reply.getComputedLeft() + reply.getComputedWidth() <= width, `Reply overflows at ${width}px`);
    } finally { row.freeRecursive(); }
  }
});
