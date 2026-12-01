import {
  GitMergeIcon,
  GitPullRequestDraftIcon,
  GitPullRequestClosedIcon,
  GitPullRequestIcon,
} from "@primer/octicons-react";
const states = {
  open: "Open",
  draft: "Draft",
  merged: "Merged",
  closed: "Closed",
};
const ciText = {
  SUCCESS: "成功",
  FAILURE: "失敗",
  ERROR: "失敗",
  PENDING: "実行中",
  EXPECTED: "待機中",
  NONE: "チェックなし",
};
const reviewText = {
  APPROVED: "承認済み",
  CHANGES_REQUESTED: "変更要求",
  REVIEW_REQUIRED: "レビュー待ち",
};
const mergeText = {
  CLEAN: "マージ可能",
  HAS_HOOKS: "マージ可能",
  BLOCKED: "条件未達",
  BEHIND: "ブランチ更新待ち",
  DIRTY: "コンフリクト",
  UNSTABLE: "チェック要確認",
  UNKNOWN: "確認中",
  DRAFT: "Draft",
};
function Badge({ children, kind = "neutral" }) {
  return <span className={`pr-badge ${kind}`}>{children}</span>;
}
function CreationSource({ pr }) {
  const sources =
    pr.automationSources || (pr.creationSource ? [pr.creationSource] : []);
  const labels = {
    dependabot: [
      "Dependabot",
      "success",
      "PR作成者またはコミット作者がDependabotです。",
    ],
    "github-actions": [
      "GitHub Actions",
      "neutral",
      "PR作成者またはコミット作者がGitHub Actionsです。",
    ],
  };
  return (
    <span className="pr-origin-badges">
      {sources
        .filter((source) => labels[source])
        .map((source) => {
          const [label, kind, title] = labels[source];
          return (
            <span key={source} className={`pr-badge ${kind}`} title={title}>
              {label}
            </span>
          );
        })}
      {pr.automationKnown !== true ? (
        <span
          className="muted"
          title="コミット作者をすべて取得できていません。表示は確認できた範囲です。"
        >
          {sources.length ? "一部未取得" : "未取得"}
        </span>
      ) : (
        !sources.length && (
          <span
            className="muted"
            title="PR作成者と全コミット作者に、Dependabot・GitHub Actionsのアカウントは見つかりません。"
          >
            該当なし
          </span>
        )
      )}
    </span>
  );
}
function StateBadge({ pr }) {
  const Icon =
    {
      merged: GitMergeIcon,
      draft: GitPullRequestDraftIcon,
      closed: GitPullRequestClosedIcon,
    }[pr.status] || GitPullRequestIcon;
  return (
    <span className={`pr-state ${pr.status}`}>
      <Icon size={16} />
      {states[pr.status] || "不明"}
    </span>
  );
}
function Ci({ pr }) {
  return (
    <Badge
      kind={
        pr.ci === "SUCCESS"
          ? "success"
          : ["FAILURE", "ERROR"].includes(pr.ci)
            ? "danger"
            : ["PENDING", "EXPECTED"].includes(pr.ci)
              ? "pending"
              : "neutral"
      }
    >
      {ciText[pr.ci] || "未取得"}
    </Badge>
  );
}
function Review({ pr }) {
  return (
    <Badge
      kind={
        pr.reviewDecision === "APPROVED"
          ? "success"
          : pr.reviewDecision === "CHANGES_REQUESTED"
            ? "danger"
            : "neutral"
      }
    >
      {reviewText[pr.reviewDecision] ||
        (pr.mergeable ? "必須レビューなし" : "未取得")}
    </Badge>
  );
}
function MergeState({ pr }) {
  return ["merged", "closed"].includes(pr.status)
    ? states[pr.status]
    : pr.status === "draft"
      ? "Draft"
      : pr.mergeable === "CONFLICTING"
        ? "コンフリクト"
        : mergeText[pr.mergeState] || "未取得";
}
function Updated({ value }) {
  return value && Number.isFinite(Date.parse(value)) ? (
    <time
      dateTime={value}
      title={
        new Date(value).toLocaleString("ja-JP", { timeZone: "Asia/Tokyo" }) +
        " JST"
      }
    >
      {new Date(value).toLocaleString("ja-JP", {
        timeZone: "Asia/Tokyo",
        month: "numeric",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })}
    </time>
  ) : (
    "未取得"
  );
}
function GitHubLink({ url, children }) {
  return url?.startsWith("https://github.com/") ? (
    <a href={url} target="_blank" rel="noreferrer">
      {children}
    </a>
  ) : (
    <span>{children}</span>
  );
}
export {
  Updated,
  StateBadge,
  CreationSource,
  Ci,
  MergeState,
  GitHubLink,
  Review,
  states,
  ciText,
  reviewText,
};

export function related(pr) {
  return [
    ...new Set([
      ...(pr.primary?.status === "linked" ? [pr.primary.id] : []),
      ...(pr.closes || []),
    ]),
  ];
}
