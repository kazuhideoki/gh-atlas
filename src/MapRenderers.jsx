import { leadingIssueEmoji } from "../lib/issue-title.mjs";
import { issueFilter } from "../lib/issue-status.mjs";
import { prerequisiteText } from "../lib/dependency-view.mjs";
import { Handle, Position, BaseEdge } from "@xyflow/react";
import {
  ChevronDownIcon,
  ChevronRightIcon,
  QuestionIcon,
} from "@primer/octicons-react";
import {
  IssueStateIcon,
  CandidateBadge,
  IssueStatus,
  Link,
  PRStatus,
  prStates,
} from "./IssuePresentation.jsx";
import { dependencyPath } from "../lib/dependency-routing.mjs";
function IssueNode({ id, data, selected }) {
  const {
    issue: i,
    kids,
    expanded,
    prs,
    boundary,
    internal,
    candidate,
    candidateCount,
    activeDescendantCount,
    prerequisite,
    dependencySummary,
    onToggle,
    onSelect,
  } = data;
  const primaryPR =
    prs.find((pr) => ["open", "draft"].includes(pr.status)) || prs[0];
  const emoji = leadingIssueEmoji(i.title);
  return (
    <div
      data-issue-id={id}
      className={`issue-node ${i.state === "open" ? `work-status-${issueFilter(i)}` : ""} ${i.state === "closed" ? "is-closed" : ""} ${data.relationMuted ? "relation-muted" : ""} ${expanded ? "region" : ""} ${candidate ? "is-candidate" : ""} ${selected ? "selected" : ""} ${boundary ? "boundary" : ""} ${prerequisite ? `is-prerequisite prerequisite-${prerequisite.state}` : ""}`}
    >
      {emoji && (
        <span className="issue-emoji-watermark" aria-hidden="true">
          {emoji}
        </span>
      )}
      {prerequisite && (
        <span className={`prerequisite-card-label ${prerequisite.state}`}>
          {prerequisite.aggregated ? "子Issueの" : ""}
          {prerequisiteText[prerequisite.state]}
        </span>
      )}
      <Handle
        id="target-left"
        type="target"
        position={Position.Left}
        isConnectable={false}
      />
      <Handle
        id="target-right"
        type="target"
        position={Position.Right}
        isConnectable={false}
      />
      <Handle
        id="source-left"
        type="source"
        position={Position.Left}
        isConnectable={false}
      />
      <Handle
        id="source-right"
        type="source"
        position={Position.Right}
        isConnectable={false}
      />
      <Handle
        id="target-top"
        type="target"
        position={Position.Top}
        isConnectable={false}
      />
      <Handle
        id="target-bottom"
        type="target"
        position={Position.Bottom}
        isConnectable={false}
      />
      <Handle
        id="source-top"
        type="source"
        position={Position.Top}
        isConnectable={false}
      />
      <Handle
        id="source-bottom"
        type="source"
        position={Position.Bottom}
        isConnectable={false}
      />
      <Handle
        id="dependency-in"
        type="target"
        position={Position.Left}
        className={`dependency-port ${data.canEditDependencies ? "editable" : ""}`}
        style={{ top: 40 }}
        isConnectable={data.canEditDependencies}
        data-direction="後続（前提を受け取る）"
        title={`後続 #${i.number}：このIssueが待つ前提へドラッグ`}
      />
      <Handle
        id="dependency-out"
        type="source"
        position={Position.Right}
        className={`dependency-port ${data.canEditDependencies ? "editable" : ""}`}
        style={{ top: 40 }}
        isConnectable={data.canEditDependencies}
        data-direction="前提 → 後続へドラッグ"
        title={`前提 #${i.number}：この成果を待つ後続へドラッグ`}
      />
      <div className="node-top">
        {kids > 0 ? (
          <button
            className="icon"
            onClick={() => onToggle(id, !expanded)}
            aria-label={`${i.title}を${expanded ? "折り畳む" : "展開"}`}
            aria-expanded={!!expanded}
          >
            {expanded ? <ChevronDownIcon /> : <ChevronRightIcon />}
          </button>
        ) : null}
        <IssueStateIcon issue={i} />
        <span className="node-title" title={i.title}>
          #{i.number} {i.title}
        </span>
      </div>
      <div className="node-meta">
        {candidate && <CandidateBadge />}
        <IssueStatus issue={i} />
        {boundary && <span>範囲外</span>}
        {kids > 0 && <span>子 {kids}件</span>}
      </div>
      {dependencySummary && (
        <div className="dependency-summary">
          {dependencySummary.aggregated && <span>子Issueの関係</span>}
          {dependencySummary.pending > 0 && (
            <span className="pending-prerequisite">
              前提待ち {dependencySummary.pending}件
            </span>
          )}
          {dependencySummary.unknown > 0 && (
            <span className="unknown-prerequisite">
              前提要確認 {dependencySummary.unknown}件
            </span>
          )}
          {dependencySummary.downstream > 0 && (
            <span>後続 {dependencySummary.downstream}件</span>
          )}
        </div>
      )}
      <div className="node-bottom">
        {activeDescendantCount > 0 && (
          <span
            className="descendant-progress-badge"
            title="取得済みの子孫Issueのうち、Openで着手済みの件数です。検索・折り畳みで隠れたIssueも含みます。親自身の作業状態とは別です。"
          >
            子Issueが着手済み {activeDescendantCount}件
          </span>
        )}
        {candidateCount > 0 && <CandidateBadge count={candidateCount} />}
        {primaryPR && (
          <>
            <Link item={primaryPR}>
              <PRStatus pr={primaryPR} number />
            </Link>
            {prs.length > 1 && (
              <button
                className="text-button pr-more"
                title={prs
                  .filter((pr) => pr !== primaryPR)
                  .map(
                    (pr) =>
                      `PR #${pr.number} ${prStates[pr.status]?.label || "状態不明"}`,
                  )
                  .join("\n")}
                aria-label={`#${i.number}の残り${prs.length - 1}件のPRと状態を表示`}
                onClick={() => onSelect({ type: "issue", id })}
              >
                +{prs.length - 1}
              </button>
            )}
          </>
        )}
        {(!i.dependenciesKnown || !i.parentKnown) && (
          <span className="unknown-note">
            <QuestionIcon size={12} /> 関係取得不明
          </span>
        )}
        {internal.length > 0 && (
          <span>子Issue間の前提 {internal.length}件</span>
        )}
        <button
          className="text-button"
          aria-label={`#${i.number}の詳細`}
          onClick={() => onSelect({ type: "issue", id })}
        >
          詳細
        </button>
      </div>
    </div>
  );
}
function CollectionNode({ id, data }) {
  return (
    <div className="collection-node">
      <div>
        <button
          className="icon"
          aria-expanded={data.expanded}
          aria-label={`${data.title}を${data.expanded ? "折り畳む" : "展開"}`}
          onClick={() => data.onToggle(id, !data.expanded)}
        >
          {data.expanded ? <ChevronDownIcon /> : <ChevronRightIcon />}
        </button>
        <strong>{data.title}</strong>
        <span>{data.count}件</span>
      </div>
      <div
        className="collection-summary"
        title="表示上の区分・親Issueではありません"
      >
        {data.candidateCount > 0 ? (
          <CandidateBadge count={data.candidateCount} />
        ) : (
          <small>表示上の区分・親Issueではありません</small>
        )}
      </div>
    </div>
  );
}
function RoutedEdge(props) {
  const { path, sx, sy, labelX, labelY } = dependencyPath(props);
  return (
    <g>
      <title>{props.data.reasonTooltip}</title>
      <path
        d={path}
        fill="none"
        stroke="#fbfcfe"
        strokeWidth={Math.min(6, (props.data.exitSpacing ?? Infinity) * 0.8)}
        strokeOpacity={props.style.opacity}
        pointerEvents="none"
      />
      <BaseEdge
        {...props}
        path={path}
        labelX={labelX}
        labelY={labelY}
        interactionWidth={18}
      />
      <circle
        cx={sx}
        cy={sy}
        r={2}
        fill={props.style.stroke}
        opacity={props.style.opacity}
        pointerEvents="none"
      />
    </g>
  );
}
const edgeTypes = { routed: RoutedEdge };
const nodeTypes = { issue: IssueNode, collection: CollectionNode };
export { nodeTypes, edgeTypes };
