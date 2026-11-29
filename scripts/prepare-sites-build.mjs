#!/usr/bin/env node
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  cpSync,
  readdirSync,
  readFileSync,
} from "node:fs";
import { build } from "esbuild";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(root, "dist");
const client = path.join(dist, "client");
const index = path.join(client, "index.html");
const worker = path.join(root, "worker", "index.js");
const hosting = path.join(root, ".openai", "hosting.json");

for (const file of [index, worker, hosting]) {
  if (!existsSync(file)) throw new Error("Missing Sites build input: " + file);
}

mkdirSync(path.join(dist, "server"), { recursive: true });
mkdirSync(path.join(dist, ".openai"), { recursive: true });
const types = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
};
const assets = readdirSync(client, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile())
  .map(({ name, parentPath }) => {
    const file = path.join(parentPath, name);
    const type = types[path.extname(file)];
    if (!type) throw Error("Unknown Sites asset content type: " + file);
    return [
      "/" + path.relative(client, file).split(path.sep).join("/"),
      {
        type,
        body: readFileSync(file, "utf8"),
      },
    ];
  });

// A worker-only archive makes every request pass through the header policy.
await build({
  stdin: {
    contents: `import { createWorker } from "./worker/index.js"; export default createWorker(new Map(${JSON.stringify(assets)}));`,
    resolveDir: root,
  },
  outfile: path.join(dist, "server", "index.js"),
  bundle: true,
  loader: { ".sql": "text" },
  format: "esm",
  platform: "neutral",
  conditions: ["workerd", "worker", "import", "default"],
  target: "es2022",
});
copyFileSync(hosting, path.join(dist, ".openai", "hosting.json"));
cpSync(path.join(root, "drizzle"), path.join(dist, ".openai", "drizzle"), {
  recursive: true,
});

console.log(
  "Prepared Sites build: dist/server/index.js and dist/.openai/hosting.json",
);
