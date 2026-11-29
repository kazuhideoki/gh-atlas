import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, delimiter } from "node:path";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../gh-atlas", import.meta.url));

test("uninstall removes the matching Skill and Hook and preserves other settings and skills", (t) => {
  const root = mkdtempSync(join(tmpdir(), "atlas-uninstall-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const gemini = join(root, ".gemini", "config");
  const atlasSkill = join(gemini, "skills", "gh-atlas-issues");
  const hookConfig = join(gemini, "hooks.json");
  const otherPaths = ["another-source", "another-scope"].map((name) =>
    join(root, name, "gh-atlas-issues"),
  );
  for (const dir of [atlasSkill, ...otherPaths]) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "SKILL.md"), "skill");
  }
  const localNote = join(atlasSkill, "notes.md");
  writeFileSync(localNote, "local notes");
  const otherHook = { type: "command", command: "other-hook" };
  writeFileSync(
    hookConfig,
    JSON.stringify({
      "gh-atlas": {
        PreInvocation: [
          otherHook,
          { type: "command", command: "gh atlas hook --antigravity" },
        ],
      },
    }),
  );
  const entry = {
    skillName: "gh-atlas-issues",
    sourceURL: "https://github.com/kazuhideoki/gh-atlas",
    scope: "user",
    path: atlasSkill,
  };
  writeFileSync(
    join(root, "gh"),
    `#!/usr/bin/env node
const expected = ["skill", "list", "--agent", "antigravity2.0", "--scope", "user", "--json", "skillName,sourceURL,path,scope"];
if (JSON.stringify(process.argv.slice(2)) !== JSON.stringify(expected)) process.exit(1);
const entries = ${JSON.stringify([
      entry,
      {
        ...entry,
        sourceURL: "https://github.com/other/repo",
        path: otherPaths[0],
      },
      { ...entry, scope: "project", path: otherPaths[1] },
    ])};
console.log(JSON.stringify(entries));
`,
    { mode: 0o700 },
  );
  const run = (...command) =>
    spawnSync(
      process.execPath,
      [cli, ...command, "--agent", "antigravity", "--scope", "user"],
      {
        encoding: "utf8",
        env: {
          ...process.env,
          HOME: root,
          PATH: root + delimiter + process.env.PATH,
        },
      },
    );

  const skillOnly = run("skill", "uninstall");
  assert.equal(skillOnly.status, 0, skillOnly.stderr);
  assert.equal(existsSync(join(atlasSkill, "SKILL.md")), false);
  assert.equal(readFileSync(localNote, "utf8"), "local notes");
  assert.match(readFileSync(hookConfig, "utf8"), /gh atlas hook --antigravity/);

  writeFileSync(join(atlasSkill, "SKILL.md"), "skill");
  const both = run("uninstall");
  assert.equal(both.status, 0, both.stderr);
  assert.equal(existsSync(join(atlasSkill, "SKILL.md")), false);
  assert.deepEqual(JSON.parse(readFileSync(hookConfig, "utf8")), {
    "gh-atlas": { PreInvocation: [otherHook] },
  });
  for (const dir of otherPaths)
    assert.equal(existsSync(join(dir, "SKILL.md")), true);

  const repeated = run("uninstall");
  assert.equal(repeated.status, 0, repeated.stderr);
  assert.match(repeated.stdout, /解除対象の Skill はありません/);
});
