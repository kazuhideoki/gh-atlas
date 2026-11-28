import assert from "node:assert/strict";
import { test } from "node:test";
import { leadingIssueEmoji } from "../lib/issue-title.mjs";

test("the first title emoji retains its full grapheme", () => {
  for (const emoji of ["🎙️", "👩🏽‍💻", "🇯🇵", "1️⃣"]) {
    assert.equal(leadingIssueEmoji(` ${emoji} 🚀 準備`), emoji);
  }
});

test("titles starting with text have no emoji watermark", () => {
  for (const title of ["", "  ", "準備 🚀", "1. 準備", "#準備", "⚙︎ 設定"]) {
    assert.equal(leadingIssueEmoji(title), "");
  }
});
