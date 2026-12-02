import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { createRequire } from "node:module";

const bundle = await build({
  stdin: {
    contents: `import React from 'react';
      import {renderToStaticMarkup} from 'react-dom/server';
      import Markdown from './src/Markdown.jsx';
      export const render = (text) => renderToStaticMarkup(React.createElement(Markdown, {baseUrl:'https://github.com/a/b/pull/1/'}, text));`,
    resolveDir: new URL("../", import.meta.url).pathname,
  },
  bundle: true,
  write: false,
  platform: "node",
  format: "cjs",
  external: ["node:*"],
});
const bundledModule = { exports: {} };
new Function("require", "module", "exports", bundle.outputFiles[0].text)(
  createRequire(import.meta.url),
  bundledModule,
  bundledModule.exports,
);
const { render } = bundledModule.exports;

test("PR Markdown preserves headings, nested lists, emphasis and code", () => {
  const html = render(
    "## 概要\n\n**変更**と`code`\n\n- 親\n  - 子\n\n> 引用\n\n```sh\n<example>\n```\n\n[参照](https://example.com)",
  );
  for (const fragment of [
    "<h2>概要</h2>",
    "<strong>変更</strong>",
    "<code>code</code>",
    "<ul><li>",
    "<blockquote>",
    "<pre><code>&lt;example&gt;",
  ])
    assert.ok(html.includes(fragment), fragment);
  assert.match(html, /href="https:\/\/example.com\/"/);
});

test("PR Markdown never executes HTML or unsafe URL protocols", () => {
  const html = render(
    "<script>alert(1)</script>\n\n[危険](javascript:alert)\n\n[参照][id]\n\n[id]: data:text/html,hello\n\n<!-- hidden -->\n\n![画像](https://example.com/tracker.png)",
  );
  assert.ok(!html.includes("<script>"));
  assert.ok(!html.includes("href="));
  assert.ok(!html.includes("<img"));
  assert.ok(!html.includes("hidden"));
});

test("PR Markdown uses the first definition for a repeated reference label", () => {
  const html = render(
    '[仕様書][spec]\n\n[spec]: https://example.com/current "Current"\n[SPEC]: https://example.com/old "Old"',
  );
  assert.match(html, /href="https:\/\/example\.com\/current" title="Current"/);
});

test("GFM tables, task lists, strikethrough and literal URLs render safely", () => {
  const html = render(
    "| 進捗 | 参照 |\n| --- | ---: |\n| ~~旧~~ | https://example.com |\n\n- [x] 完了\n- [ ] <img src=x> [危険](javascript:alert)",
  );
  for (const fragment of [
    "<thead>",
    "<th>進捗</th>",
    "<tbody>",
    "<del>旧</del>",
    'href="https://example.com/"',
    "text-align:right",
  ])
    assert.ok(html.includes(fragment), fragment);
  const boxes = html.match(/<input[^>]*>/g);
  assert.equal(boxes.length, 2);
  assert.ok(boxes.every((box) => box.includes("disabled")));
  assert.ok(boxes[0].includes("checked"));
  assert.ok(!boxes[1].includes("checked"));
  assert.doesNotMatch(html, /<img|href="javascript:/);
});

test("GFM footnotes keep matching labels in the reference and definition", () => {
  const html = render("Result[^note].\n\n[^note]: qualification");
  assert.match(html, /<sup>\[note\]<\/sup>/);
  assert.match(
    html,
    /<aside><strong>\[note\]<\/strong><p>qualification<\/p><\/aside>/,
  );
});
