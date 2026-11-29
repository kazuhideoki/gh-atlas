import { execFileSync } from "node:child_process";
import {
  readFileSync,
  writeFileSync,
  mkdirSync,
  mkdtempSync,
  cpSync,
  rmSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
const root = resolve(import.meta.dirname, ".."),
  dist = join(root, "dist");
const config = JSON.parse(
  readFileSync(join(dist, ".openai/hosting.json"), "utf8"),
);
const project_id = process.env.SITES_PROJECT_ID || config.project_id;
if (!project_id)
  throw Error("Set SITES_PROJECT_ID to the owner-private Site project ID");
const stage = mkdtempSync(join(tmpdir(), "gh-atlas-"));
try {
  mkdirSync(join(stage, "dist"));
  for (const sub of ["client", "server"])
    cpSync(join(dist, sub), join(stage, "dist", sub), { recursive: true });
  cpSync(join(dist, ".openai"), join(stage, ".openai"), { recursive: true });
  writeFileSync(
    join(stage, ".openai/hosting.json"),
    JSON.stringify({ ...config, project_id }),
  );
  execFileSync("tar", [
    "-czf",
    join(dist, "gh-atlas.tar.gz"),
    "-C",
    stage,
    ".openai",
    "dist",
  ]);
} finally {
  rmSync(stage, { recursive: true, force: true });
}
