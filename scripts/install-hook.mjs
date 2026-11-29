import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  closeSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export function registrationTarget(agent, scope) {
  const files = {
    codex: [
      join(process.env.CODEX_HOME || join(homedir(), ".codex"), "hooks.json"),
      ".codex/hooks.json",
    ],
    "claude-code": [
      join(
        process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"),
        "settings.json",
      ),
      ".claude/settings.json",
    ],
    antigravity: [
      join(homedir(), ".gemini/config/hooks.json"),
      ".agents/hooks.json",
    ],
  };
  if (!Object.hasOwn(files, agent) || !["user", "project"].includes(scope))
    throw Error(
      "--agent codex|claude-code|antigravity と --scope user|project を指定してください。",
    );
  if (scope === "user") return files[agent][0];
  return join(
    execFileSync("git", ["rev-parse", "--show-toplevel"], {
      encoding: "utf8",
    }).trim(),
    files[agent][1],
  );
}

function object(value) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw Error("既存の Hook 設定の形式を確認してください。");
  return value;
}
function eventList(group, event) {
  if (!Object.hasOwn(group, event)) group[event] = [];
  if (!Array.isArray(group[event]))
    throw Error(event + " は配列で指定してください。");
  return group[event];
}
function mergeHook(config, agent) {
  object(config);
  const ant = agent === "antigravity";
  const hook = {
    type: "command",
    command: ant ? "gh atlas hook --antigravity" : "gh atlas hook",
    timeout: 120,
  };
  const matches = (h) => h?.type === hook.type && h.command === hook.command;
  if (ant) {
    if (
      Object.values(config).some(
        (group) =>
          Array.isArray(group?.PreInvocation) &&
          group.PreInvocation.some(matches),
      )
    )
      return false;
    if (!Object.hasOwn(config, "gh-atlas")) config["gh-atlas"] = {};
    eventList(object(config["gh-atlas"]), "PreInvocation").push(hook);
  } else {
    if (!Object.hasOwn(config, "hooks")) config.hooks = {};
    const entries = eventList(object(config.hooks), "UserPromptSubmit");
    if (
      entries.some(
        (group) =>
          !group?.matcher &&
          Array.isArray(group?.hooks) &&
          group.hooks.some(matches),
      )
    )
      return false;
    entries.push({ hooks: [hook] });
  }
  return true;
}

export function installHook(path, agent) {
  mkdirSync(dirname(path), { recursive: true });
  const existing = lstatSync(path, { throwIfNoEntry: false });
  if (existing?.isSymbolicLink()) path = realpathSync(path);
  const lock = path + ".gh-atlas.lock";
  closeSync(openSync(lock, "wx", 0o600));
  const temp = path + "." + randomUUID();
  try {
    const stat = lstatSync(path, { throwIfNoEntry: false });
    const config = stat ? JSON.parse(readFileSync(path, "utf8")) : {};
    if (!mergeHook(config, agent)) return false;
    writeFileSync(temp, JSON.stringify(config, null, 2) + "\n", {
      flag: "wx",
      mode: stat?.mode ?? 0o600,
    });
    renameSync(temp, path);
    return true;
  } finally {
    rmSync(temp, { force: true });
    rmSync(lock);
  }
}
