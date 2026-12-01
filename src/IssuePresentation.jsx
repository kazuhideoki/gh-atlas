import {
  GitPullRequestIcon,
  GitPullRequestClosedIcon,
  GitMergeIcon,
  GitPullRequestDraftIcon,
  QuestionIcon,
  IssueOpenedIcon,
  IssueClosedIcon,
  CopyIcon,
  SkipIcon,
} from "@primer/octicons-react";
import { issueFilter, filterLabels } from "../lib/issue-status.mjs";
function Link({ item, children, shortcuts }) {
  return item.url?.startsWith("https://github.com/") ? (
    <a
      draggable={false}
      href={item.url}
      target="_blank"
      rel="noopener noreferrer"
      title={item.title}
      aria-keyshortcuts={shortcuts}
    >
      {children || `#${item.number} ${item.title}`}
    </a>
  ) : (
    <span>{children || item.title}</span>
  );
}
const prStates = {
  open: { label: "Open", Icon: GitPullRequestIcon },
  closed: { label: "Closed", Icon: GitPullRequestClosedIcon },
  merged: { label: "Merged", Icon: GitMergeIcon },
  draft: { label: "Draft", Icon: GitPullRequestDraftIcon },
};
function PRStatus({ pr, number = false }) {
  const { label, Icon } = prStates[pr.status] || {
    label: "状態不明",
    Icon: QuestionIcon,
  };
  return (
    <span
      className={`pr-status ${prStates[pr.status] ? pr.status : "unknown"}`}
    >
      <Icon size={14} />
      {number && <span>PR #{pr.number}</span>}
      <span>{label}</span>
    </span>
  );
}
function IssueStateIcon({ issue }) {
  const Icon =
    issue.state === "open"
      ? IssueOpenedIcon
      : issue.state === "closed"
        ? issue.status === "completed"
          ? IssueClosedIcon
          : issue.status === "duplicate"
            ? CopyIcon
            : issue.status === "not_planned"
              ? SkipIcon
              : QuestionIcon
        : QuestionIcon;
  return (
    <Icon
      size={16}
      className={`issue-state-icon ${issue.state} ${issue.status}`}
    />
  );
}
function IssueStatus({ issue, showDetail = true }) {
  const open = issue.state === "open";
  const closed = issue.state === "closed";
  const filter = issueFilter(issue);
  const detail =
    filter === "backlog"
      ? null
      : issue.githubStatus?.category === "started" && issue.status === "started"
        ? issue.githubStatus.name
        : filterLabels[filter];
  return (
    <>
      <span className={`issue-state ${issue.state} ${issue.status}`}>
        <IssueStateIcon issue={issue} />
        {open ? "Open" : closed ? "Closed" : "状態不明"}
      </span>
      {showDetail && detail && (
        <span className={`issue-status-detail ${filter}`}>{detail}</span>
      )}
    </>
  );
}
function CandidateBadge({ count }) {
  return (
    <span
      className="candidate-badge"
      title="未着手の Open Issue・未解消の依存なし・関係取得済み・対応するOpen／Draft PRなし。完了条件や先行できる範囲はIssue本文で確認できます。"
    >
      {count === undefined ? "着手候補" : `着手候補 ${count}件`}
    </span>
  );
}
export {
  Link,
  IssueStateIcon,
  CandidateBadge,
  IssueStatus,
  PRStatus,
  prStates,
};
