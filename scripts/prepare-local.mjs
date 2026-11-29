import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { execFileSync } from "node:child_process";

export function prepareLocal(dir) {
  const run = (args) =>
    execFileSync("npm", args, { cwd: dir, stdio: "inherit" });
  const matches = (path, value) =>
    existsSync(path) && readFileSync(path, "utf8") === value;
  const hash = createHash("sha256").update(process.version);
  function include(path) {
    hash
      .update(path)
      .update("\0")
      .update(readFileSync(join(dir, path)))
      .update("\0");
  }
  for (const file of ["package-lock.json", "package.json", ".npmrc"])
    include(file);
  const dependencies = hash.copy().digest("hex");
  const stamp = join(dir, "node_modules/.atlas-dependencies");
  if (!matches(stamp, dependencies)) {
    run(["ci", "--include=dev", "--ignore-scripts"]);
    writeFileSync(stamp, dependencies);
  }
  for (const folder of ["src", "lib"]) {
    const files = readdirSync(join(dir, folder), {
      recursive: true,
      withFileTypes: true,
    })
      .filter((file) => file.isFile())
      .map((file) => relative(dir, join(file.parentPath, file.name)))
      .sort();
    for (const file of files) include(file);
  }
  include("worker/content-policy.js");
  include("index.html");
  include("vite.config.mjs");
  const source = hash.digest("hex");
  const built = join(dir, "dist/client/.atlas-build");
  if (
    !matches(built, source) ||
    !existsSync(join(dir, "dist/client/index.html"))
  ) {
    run(["exec", "--offline", "--", "vite", "build"]);
    writeFileSync(built, source);
  }
}
