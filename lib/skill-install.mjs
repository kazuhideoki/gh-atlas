export function skillInstallArgs(agent, scope) {
  // Antigravity App and CLI both discover ~/.gemini/config/skills.
  const host = agent === "antigravity" ? "antigravity2.0" : agent;
  return [
    "skill",
    "install",
    "kazuhideoki/gh-atlas",
    "gh-atlas-issues",
    "--agent",
    host,
    "--scope",
    scope,
  ];
}
