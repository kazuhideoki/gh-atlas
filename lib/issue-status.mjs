export const filterLabels = {
  backlog: "Backlog",
  todo: "Todo",
  started: "In progress",
  review: "In review",
  completed: "Done",
  not_planned: "Not planned",
  duplicate: "Duplicate",
  unknown: "作業状態・終了理由不明",
};

export const openStatusCategories = {
  Backlog: "backlog",
  Todo: "planned",
  "In progress": "started",
  "In review": "started",
};

export function issueStatusFields(raw) {
  const state = raw.state.toLowerCase();
  const stateReason = (raw.stateReason || raw.state_reason || "").toLowerCase();
  const githubStatusKnown = Object.hasOwn(raw, "status");
  const githubStatus =
    raw.status == null
      ? null
      : {
          name: raw.status.name,
          category: raw.status.category?.key ?? raw.status.category,
        };
  const category = githubStatus?.category;
  let status = "unknown";
  if (state === "closed") {
    if (
      ["completed", "not_planned", "duplicate"].includes(stateReason) &&
      (!githubStatus || category === stateReason)
    )
      status = stateReason;
  } else if (state === "open") {
    if (category === "started") status = "started";
    else if (
      githubStatusKnown &&
      (raw.status === null || ["backlog", "planned"].includes(category))
    )
      status = "open";
  }
  return {
    state,
    stateReason,
    githubStatus,
    githubStatusKnown,
    status,
  };
}

export function issueFilter(issue) {
  if (issue.status === "open")
    return issue.githubStatus?.category === "planned" ? "todo" : "backlog";
  if (
    issue.status === "started" &&
    issue.githubStatus?.category === "started" &&
    issue.githubStatus.name === "In review"
  )
    return "review";
  return issue.status;
}

export function statusBasis(issue) {
  if (issue.state === "closed") {
    const reason = issue.stateReason || "不明";
    if (issue.githubStatus && issue.githubStatus.category !== reason)
      return `終了理由（${reason}）と GitHub ステータスが一致しません`;
    return `終了理由（${reason}）`;
  }
  if (issue.githubStatus?.category === "started")
    return "GitHub ステータスで進行中";
  if (issue.status === "unknown") return "GitHub ステータスを判定できません";
  return issue.githubStatus
    ? "GitHub ステータスで未着手"
    : "未着手（ステータス未設定）";
}
