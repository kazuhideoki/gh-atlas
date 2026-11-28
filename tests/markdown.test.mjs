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
