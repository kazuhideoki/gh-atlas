import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync, execFileSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../gh-atlas", import.meta.url));
for (const [agent, userFile, projectFile] of [
  ["codex", "codex-home/hooks.json", ".codex/hooks.json"],
  ["claude-code", "claude-home/settings.json", ".claude/settings.json"],
  ["antigravity", ".gemini/config/hooks.json", ".agents/hooks.json"],
]) {
  for (const scope of ["user", "project"]) {
    test(`${agent} ${scope}: register once and preserve existing configuration`, (t) => {
      const dir = mkdtempSync(join(tmpdir(), "atlas-install-"));
      t.after(() => rmSync(dir, { recursive: true, force: true }));
      const repo = join(dir, "repo"),
        cwd = join(repo, "nested");
      mkdirSync(cwd, { recursive: true });
      execFileSync("git", ["init", "-q", repo]);
      const path =
        scope === "user" ? join(dir, userFile) : join(repo, projectFile);
      const run = (action = "install") =>
        spawnSync(
          process.execPath,
          [cli, "hook", action, "--agent", agent, "--scope", scope],
          {
            cwd,
            encoding: "utf8",
            env: {
              ...process.env,
              HOME: dir,
              CODEX_HOME: join(dir, "codex-home"),
              CLAUDE_CONFIG_DIR: join(dir, "claude-home"),
            },
          },
        );
      mkdirSync(dirname(path), { recursive: true });
      const prior =
        agent === "antigravity"
          ? { custom: { PreInvocation: [] } }
          : { hooks: { SessionStart: [] }, other: true };
      writeFileSync(path, JSON.stringify(prior));
      assert.equal(run().status, 0);
      const saved = readFileSync(path, "utf8");
      const config = JSON.parse(saved);
      if (agent === "antigravity") {
        assert.equal(
          config["gh-atlas"].PreInvocation[0].command,
          "gh atlas hook --antigravity",
        );
        delete config["gh-atlas"];
      } else {
        assert.equal(
          config.hooks.UserPromptSubmit[0].hooks[0].command,
          "gh atlas hook",
        );
        delete config.hooks.UserPromptSubmit;
      }
      assert.deepEqual(config, prior);
      assert.equal(run().status, 0);
      assert.equal(readFileSync(path, "utf8"), saved);
      assert.equal(run("uninstall").status, 0);
      assert.deepEqual(JSON.parse(readFileSync(path, "utf8")), prior);
      const uninstalled = readFileSync(path, "utf8");
      assert.equal(run("uninstall").status, 0);
      assert.equal(readFileSync(path, "utf8"), uninstalled);
      writeFileSync(path, "{broken");
      assert.equal(run().status, 1);
      assert.equal(run("uninstall").status, 1);
      assert.equal(readFileSync(path, "utf8"), "{broken");
    });
  }
}
