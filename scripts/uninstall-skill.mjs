import { execFileSync } from "node:child_process";
import { lstatSync, rmdirSync, rmSync } from "node:fs";
import { basename, isAbsolute, join } from "node:path";
import { isAtlasSkill, skillListArgs } from "../lib/skill-install.mjs";

export function uninstallSkill(agent, scope) {
  const installations = JSON.parse(
    execFileSync("gh", skillListArgs(agent, scope), { encoding: "utf8" }),
  );
  const removed = [];
  for (const entry of installations) {
    if (!isAtlasSkill(entry, scope)) continue;
    const path = entry.path;
    if (!isAbsolute(path) || basename(path) !== entry.skillName)
      throw Error("Skill の登録先を確認してください。");
    if (!lstatSync(path, { throwIfNoEntry: false })?.isDirectory()) continue;
    const file = join(path, "SKILL.md");
    if (!lstatSync(file, { throwIfNoEntry: false })?.isFile()) continue;
    rmSync(file, { force: true });
    // gh-atlas ships only SKILL.md. Keep any files added locally.
    try {
      rmdirSync(path);
    } catch (error) {
      if (!["ENOTEMPTY", "EEXIST", "ENOENT"].includes(error.code)) throw error;
    }
    removed.push(path);
  }
  return removed;
}
