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
function hookCommand(agent) {
  return agent === "antigravity"
    ? "gh atlas hook --antigravity"
    : "gh atlas hook";
}
function matchesHook(hook, agent) {
  return hook?.type === "command" && hook.command === hookCommand(agent);
}
function mergeHook(config, agent) {
  object(config);
  const ant = agent === "antigravity";
  const hook = {
    type: "command",
    command: hookCommand(agent),
    timeout: 120,
  };
  const matches = (h) => matchesHook(h, agent);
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

function removeHook(config, agent) {
  object(config);
  if (agent === "antigravity") {
    let changed = false;
    for (const [name, group] of Object.entries(config)) {
      if (!Array.isArray(group?.PreInvocation)) continue;
      const remaining = group.PreInvocation.filter(
        (hook) => !matchesHook(hook, agent),
      );
      if (remaining.length === group.PreInvocation.length) continue;
      changed = true;
      if (remaining.length || name !== "gh-atlas")
        group.PreInvocation = remaining;
      else {
        delete group.PreInvocation;
        if (!Object.keys(group).length) delete config[name];
      }
    }
    return changed;
  }

  if (!Object.hasOwn(config, "hooks")) return false;
  const hooks = object(config.hooks);
  if (!Object.hasOwn(hooks, "UserPromptSubmit")) return false;
  const entries = eventList(hooks, "UserPromptSubmit");
  let changed = false;
  const remaining = entries.filter((group) => {
    if (group?.matcher || !Array.isArray(group?.hooks)) return true;
    const commands = group.hooks.filter((hook) => !matchesHook(hook, agent));
    if (commands.length === group.hooks.length) return true;
    changed = true;
    group.hooks = commands;
    return commands.length > 0 || Object.keys(group).length > 1;
  });
  if (changed) {
    if (remaining.length) hooks.UserPromptSubmit = remaining;
    else delete hooks.UserPromptSubmit;
    if (!Object.keys(hooks).length) delete config.hooks;
  }
  return changed;
}

function updateHook(path, update) {
  const existing = lstatSync(path, { throwIfNoEntry: false });
  if (existing?.isSymbolicLink()) path = realpathSync(path);
  const lock = path + ".gh-atlas.lock";
  closeSync(openSync(lock, "wx", 0o600));
  const temp = path + "." + randomUUID();
  try {
    const stat = lstatSync(path, { throwIfNoEntry: false });
    const config = stat ? JSON.parse(readFileSync(path, "utf8")) : {};
    if (!update(config)) return false;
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

export function installHook(path, agent) {
  mkdirSync(dirname(path), { recursive: true });
  return updateHook(path, (config) => mergeHook(config, agent));
}

export function uninstallHook(path, agent) {
  if (!lstatSync(path, { throwIfNoEntry: false })) return false;
  return updateHook(path, (config) => removeHook(config, agent));
}
