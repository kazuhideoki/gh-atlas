const repository = "kazuhideoki/gh-atlas";
const skill = "gh-atlas-issues";

function targetArgs(agent, scope) {
  // Antigravity App and CLI both discover ~/.gemini/config/skills.
  return [
    "--agent",
    agent === "antigravity" ? "antigravity2.0" : agent,
    "--scope",
    scope,
  ];
}

export function skillInstallArgs(agent, scope) {
  return ["skill", "install", repository, skill, ...targetArgs(agent, scope)];
}

export function skillListArgs(agent, scope) {
  return [
    "skill",
    "list",
    ...targetArgs(agent, scope),
    "--json",
    "skillName,sourceURL,path,scope",
  ];
}

export function isAtlasSkill(entry, scope) {
  return (
    entry.skillName === skill &&
    entry.scope === scope &&
    entry.sourceURL?.toLowerCase() === `https://github.com/${repository}`
  );
}
