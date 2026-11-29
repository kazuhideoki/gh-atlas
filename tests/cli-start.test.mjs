import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../gh-atlas", import.meta.url));

test("start rejects invalid issue numbers and extra arguments", () => {
  for (const args of [
    [],
    ["abc"],
    ["0"],
    ["1.5"],
    ["1e2"],
    ["1 2"],
    ["9007199254740992"],
    ["12", "extra"],
  ]) {
    const result = spawnSync(process.execPath, [cli, "start", ...args], {
      encoding: "utf8",
      env: { ...process.env, PATH: "" },
    });
    assert.equal(result.status, 1, JSON.stringify(args));
    assert.match(result.stderr, /positive integer/);
  }
});

test("hook ignores unrelated prompts", () => {
  const result = spawnSync(process.execPath, [cli, "hook"], {
    input: JSON.stringify({
      hook_event_name: "UserPromptSubmit",
      prompt: "Unrelated prompt",
    }),
    encoding: "utf8",
    env: { ...process.env, PATH: "" },
  });
  assert.equal(result.status, 0);
  assert.deepEqual(JSON.parse(result.stdout), {});
});
