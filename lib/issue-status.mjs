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

export function issueStatusFields(raw) {
  const state = raw.state.toLowerCase();
  const stateReason = (raw.stateReason || raw.state_reason || "").toLowerCase();
  const labels = (raw.labels?.nodes || raw.labels || []).map((label) =>
    typeof label === "string" ? label : label.name,
  );
  const labelsKnown = raw.labels != null && !raw.labels.pageInfo?.hasNextPage;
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
      labelsKnown &&
      (!githubStatus || ["backlog", "planned"].includes(category))
    ) {
      const atlas = labels.filter((label) => label.startsWith("atlas:"));
      if (!atlas.length) status = "open";
      else if (atlas.length === 1 && atlas[0] === "atlas:started")
        status = "started";
    }
  }
  return {
    state,
    stateReason,
    labels,
    labelsKnown,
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
  if (issue.status === "started") return "atlas:started ラベルで進行中";
  if (issue.status === "unknown")
    return issue.labelsKnown === false
      ? "ラベルの取得が不完全"
      : "ステータスまたはラベルを判定できません";
  return "未着手（atlas:started ラベルなし）";
}

export function startedSwitch(issue) {
  const checked = issue.labels?.includes("atlas:started") === true;
  const githubStarted = !checked && issue.githubStatus?.category === "started";
  return {
    checked,
    githubStarted,
    disabled: githubStarted || (!checked && issue.labelsKnown === false),
  };
}
