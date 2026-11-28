import {repoFetch} from "./atlas-api.js";
import IssueClose from "./IssueClose.jsx";
import IssueTitle from "./IssueTitle.jsx";
import { leadingIssueEmoji } from "../lib/issue-title.mjs";
import { useSnackbar } from "./Snackbar.jsx";
import DependencyReason from "./DependencyReason.jsx";
import { dependencyTooltip } from "../lib/dependency-notes.mjs";
import { validateDependency } from "../lib/dependency-edit.mjs";
import { useLayoutSync } from "./useLayoutSync.js";
import { createSnapshotPoller } from "../lib/snapshot-poll.mjs";
import RefreshStatus from "./RefreshStatus.jsx";
import MapToolbar from "./MapToolbar.jsx";
import MapSettings from "./MapSettings.jsx";
import IssueStarted from "./IssueStarted.jsx";
import DetailToggle from "./DetailToggle.jsx";
import PullRequests from "./PullRequests.jsx";
import {
  dependencyArrow,
  DependencyConnection,
  DependencyGuide,
} from "./DependencyConnection.jsx";
import React, {
  useState,
  useEffect,
  useMemo,
  useCallback,
  useRef,
} from "react";
import {
  ReactFlow,
  ReactFlowProvider,
  BaseEdge,
  Background,
  Controls,
  MiniMap,
  Handle,
  Position,
  MarkerType,
  useReactFlow,
} from "@xyflow/react";
import {
  ChevronDownIcon,
  ChevronRightIcon,
  LinkExternalIcon,
  IssueOpenedIcon,
  IssueClosedIcon,
  SkipIcon,
  GitPullRequestIcon,
  GitPullRequestClosedIcon,
  GitPullRequestDraftIcon,
  GitMergeIcon,
  QuestionIcon,
  CopyIcon,
  RepoIcon,
} from "@primer/octicons-react";
import "@xyflow/react/dist/style.css";
import { project, resolveScope, statusText } from "../lib/graph.mjs";
import {
  dependencyView,
  prerequisiteState,
  prerequisiteText,
  splitDependencies,
} from "../lib/dependency-view.mjs";
import {
  dependencyRoutes,
  dependencyPath,
  dependencyBounds,
} from "../lib/dependency-routing.mjs";
import { direction, navigate } from "../lib/keyboard.mjs";
import { KeyboardDialog } from "./Keyboard.jsx";
const depths = [0, 1, 2, 3, 99];
const defaults = {
  depth: 1,
  collapsed: {},
  positions: {},
  query: "",
  status: "open",
  showClosedStandalone: false,
  kind: "all",
  scope: "",
};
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
function openGitHub(url) {
  if (!url?.startsWith("https://github.com/")) return;
  const link = document.createElement("a");
  link.href = url;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  document.body.appendChild(link);
  link.click();
  link.remove();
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
function IssueStatus({ issue }) {
  const open = issue.state === "open";
  const closed = issue.state === "closed";
  const detail = closed
    ? issue.status === "completed"
      ? "Completed"
      : issue.status === "not_planned"
        ? "Not planned"
        : "終了理由不明"
    : issue.status === "unknown"
      ? "作業状態不明"
      : issue.status === "open"
        ? null
        : statusText[issue.status];
  return (
    <>
      <span className={`issue-state ${issue.state} ${issue.status}`}>
        <IssueStateIcon issue={issue} />
        {open ? "Open" : closed ? "Closed" : "状態不明"}
      </span>
      {detail && <span className="issue-status-detail">{detail}</span>}
    </>
  );
}
function DependencyList({
  pairs,
  issues,
  contextId,
  onJump,
  onRemove,
  onSaveReason,
  busy,
}) {
  return pairs.map((pair) => {
    const state = prerequisiteState(pair, issues),
      dependent = issues.get(pair.source),
      prerequisite = issues.get(pair.target);
    return (
      <div
        className="relation dependency-relation"
        key={`${pair.source}->${pair.target}`}
      >
        <div className="dependency-description">
          <div className="relation-sentence">
            <Link item={dependent}>#{dependent.number}</Link>
            <span>の完了には、</span>
            <Link item={prerequisite}>#{prerequisite.number}</Link>
            <span>の成果が必要</span>
          </div>
          {pair.target !== contextId && (
            <div className="relation-task">
              <span>前提：</span>
              <Link item={prerequisite}>{prerequisite.title}</Link>
            </div>
          )}
          {pair.source !== contextId && (
            <div className="relation-task">
              <span>後続：</span>
              <Link item={dependent}>{dependent.title}</Link>
            </div>
          )}
        </div>
        <DependencyReason
          pair={pair}
          issues={issues}
          onSave={onSaveReason}
          busy={busy}
        />
        {onJump && (
          <span className="relation-jumps">
            <button onClick={() => onJump(pair.target)}>前提へ移動</button>
            <button onClick={() => onJump(pair.source)}>後続へ移動</button>
          </span>
        )}
        {onRemove && !dependent.boundary && !prerequisite.boundary && (
          <button disabled={busy} onClick={() => onRemove(pair)}>
            依存を解除
          </button>
        )}
        <span className={`prerequisite-status ${state}`}>
          {prerequisiteText[state]}
        </span>
      </div>
    );
  });
}
function DependencySection({
  title,
  pairs,
  issues,
  empty,
  contextId,
  onJump,
  onSaveReason,
  busy,
}) {
  return (
    <section className="dependency-section">
      <h3>
        {title} <span>{pairs.length}件</span>
      </h3>
      {pairs.length ? (
        <DependencyList
          pairs={pairs}
          onSaveReason={onSaveReason}
          busy={busy}
          issues={issues}
          contextId={contextId}
          onJump={onJump}
        />
      ) : (
        <p className="muted">{empty}</p>
      )}
    </section>
  );
}
function CandidateBadge({ count }) {
  return (
    <span
      className="candidate-badge"
      title="作業状態ラベルなし・未解消の依存なし・関係取得済み・対応するOpen／Draft PRなし。完了条件や先行できる範囲はIssue本文で確認できます。"
    >
      {count === undefined ? "着手候補" : `着手候補 ${count}件`}
    </span>
  );
}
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
      className={`issue-node ${i.state === "open" ? `work-status-${i.status}` : ""} ${i.state === "closed" ? "is-closed" : ""} ${data.relationMuted ? "relation-muted" : ""} ${expanded ? "region" : ""} ${candidate ? "is-candidate" : ""} ${selected ? "selected" : ""} ${boundary ? "boundary" : ""} ${prerequisite ? `is-prerequisite prerequisite-${prerequisite.state}` : ""}`}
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
function MapApp() {
  const [mode, setMode] = useState(() =>
    new URLSearchParams(location.search).get("view") === "prs"
      ? "prs"
      : "issues",
  );
  const [state, setState] = useState({
      snapshot: null,
      working: true,
      error: "",
    }),
    [view, setView] = useState(defaults),
    [loaded, setLoaded] = useState(false),
    [selection, setSelection] = useState(null),
    [hoveredRelation, setHoveredRelation] = useState(null),
    [notice, setNotice] = useState(""),
    [sidebar, setSidebar] = useState(true);
  const [refreshSending, setRefreshSending] = useState(false);
  const refreshPending = useRef(false);
  const [refreshError, setRefreshError] = useState(null);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!state.hosted) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [state.hosted]);
  const refreshWait = state.hosted
    ? Math.max(0, Math.ceil(((state.refreshAvailableAt || 0) - now) / 1000))
    : 0;
  const refreshDisabled =
    state.working || state.closing || refreshSending || refreshWait > 0;
  const selectChanged = useCallback((changes, type) => {
    const picked = changes.find(
      (c) => c.type === "select" && c.selected && !c.id.startsWith("__"),
    );
    setSelection((current) => {
      if (picked)
        return current?.type === type && current.id === picked.id
          ? current
          : { type, id: picked.id };
      return current?.type === type &&
        changes.some(
          (c) => c.type === "select" && !c.selected && c.id === current.id,
        )
        ? null
        : current;
    });
  }, []);
  const [dependencyBusy, setDependencyBusy] = useState(false);
  const [issueActionSending, setIssueActionSending] = useState(false);
  const issueActionsDisabled =
    dependencyBusy || state.closing || issueActionSending;
  const [dependencyStatus, setDependencyStatus] = useState(null);
  const dependencyDrag = useRef(null);
  const dependencyConnected = useRef(false);
  const dependencyPending = useRef(false);
  const canvasRef = useRef(null);
  const inspectorRef = useRef(null);
  const copyPromptRef = useRef(null);
  const closeIssueRef = useRef(null);
  const issueTitleRef = useRef(null);
  const issueStartedRef = useRef(null);
  const pendingJump = useRef(null);
  const [detailExpanded, setDetailExpanded] = useState(false);
  const { show: showSuccess, snackbar } = useSnackbar();
  const [actionWarning, setActionWarning] = useState(null);
  const [copyError, setCopyError] = useState(null);
  function reportActionResult(operation, result, message) {
    setActionWarning((current) =>
      result.warning
        ? { operation, message: result.warning }
        : current?.operation === operation
          ? null
          : current,
    );
    if (!result.warning) showSuccess(message);
  }
  const [keyboardDialog, setKeyboardDialog] = useState(null);
  const [activeId, setActiveId] = useState(null);
  const flow = useReactFlow();
  const lastFilter = useRef(null);
  const pollSnapshot = useRef(() => {});
  const snapshotRevision = useRef(0);
  function applyActionSnapshot(snapshot) {
    if (snapshot) {
      snapshotRevision.current++;
      setState((state) => ({ ...state, snapshot }));
    }
    pollSnapshot.current();
  }
  useEffect(() => {
    let alive = true;
    let waitForRefresh = false;
    async function poll({ resume = false } = {}) {
      try {
        const revision = snapshotRevision.current;
        const r = await repoFetch(
          waitForRefresh ? "/api/snapshot?wait=1" : "/api/snapshot",
        );
        if (!r.ok) throw Error();
        const s = await r.json();
        if (revision !== snapshotRevision.current) return 500;
        if (alive) {
          setState(s);
          setNow(Date.now());
          setRefreshError((error) =>
            s.working || Date.parse(s.snapshot?.fetchedAt) >= error?.at
              ? null
              : error,
          );
          setNotice((previous) =>
            previous.startsWith("サーバーに接続できません") ? "" : previous,
          );
        }
        if (
          alive &&
          s.hosted &&
          !s.working &&
          !s.closing &&
          !dependencyDrag.current &&
          !dependencyPending.current &&
          (resume
            ? (s.resumeRefreshAfterMs ?? s.autoRefreshAfterMs) === 0
            : s.autoRefreshAfterMs === 0) &&
          document.visibilityState === "visible"
        ) {
          // The shared server lease deduplicates requests from tabs/devices.
          await repoFetch(`/api/refresh?automatic=1${resume ? "&resume=1" : ""}`, {
            method: "POST",
            headers: { "X-Task-Map": "refresh" },
          });
          return 500;
        }
        waitForRefresh = s.waitForRefresh === true;
        return waitForRefresh ? 1 : s.pollAfterMs || 1500;
      } catch {
        if (alive)
          setNotice(
            "サーバーに接続できません。接続先とログイン状態を確認してください。",
          );
      }
      return 5000;
    }
    const poller = createSnapshotPoller(poll);
    pollSnapshot.current = poller.request;
    const resume = () => {
      if (document.visibilityState === "visible")
        poller.request({ resume: true });
    };
    window.addEventListener("focus", resume);
    window.addEventListener("online", resume);
    document.addEventListener("visibilitychange", resume);
    poller.request({ resume: true });
    return () => {
      alive = false;
      pollSnapshot.current = () => {};
      poller.stop();
      window.removeEventListener("focus", resume);
      window.removeEventListener("online", resume);
      document.removeEventListener("visibilitychange", resume);
    };
  }, []);
  const snapshot = state.snapshot;
  useEffect(() => {
    if (!snapshot?.repo) return;
    const requested = new URLSearchParams(location.search).get("view");
    try {
      const saved = localStorage.getItem(`task-map-mode:${snapshot.repo}`);
      setMode(
        ["issues", "prs"].includes(requested)
          ? requested
          : saved === "prs"
            ? "prs"
            : "issues",
      );
    } catch {
      /* The explicit URL still works without local storage. */
    }
  }, [snapshot?.repo]);
  function changeMode(next) {
    setMode(next);
    setKeyboardDialog(null);
    const url = new URL(location.href);
    url.searchParams.set("view", next);
    history.replaceState(null, "", url);
    try {
      if (snapshot?.repo)
        localStorage.setItem(`task-map-mode:${snapshot.repo}`, next);
    } catch {
      /* Session operation remains usable. */
    }
    requestAnimationFrame(() =>
      (next === "prs"
        ? document.querySelector(".pr-list")
        : canvasRef.current
      )?.focus({ preventScroll: true }),
    );
  }
  const layoutSync = useLayoutSync(
    snapshot?.repo,
    loaded,
    view,
    setView,
    showSuccess,
  );
  useEffect(() => {
    if (!snapshot) return;
    try {
      const saved = JSON.parse(
        localStorage.getItem(`task-map:${snapshot.repo}`) || "null",
      );
      setView(
        saved && typeof saved === "object"
          ? {
              ...defaults,
              ...saved,
              status: [
                "all",
                "open",
                "closed",
                "started",
                "completed",
                "not_planned",
                "unknown",
              ].includes(saved.status)
                ? saved.status
                : defaults.status,
              scope: resolveScope(snapshot, saved.scope),
              positions: saved.positions || {},
              collapsed: saved.collapsed || {},
              query: typeof saved.query === "string" ? saved.query : "",
              viewport:
                saved.viewport && Number.isFinite(saved.viewport.zoom)
                  ? saved.viewport
                  : undefined,
            }
          : defaults,
      );
    } catch {
      setNotice("表示設定を読み込めませんでした。初期表示を使用しています。");
    }
    setLoaded(true);
  }, [snapshot?.repo]);
  useEffect(() => {
    if (!loaded || !snapshot) return;
    setView((current) => {
      const scope = resolveScope(snapshot, current.scope);
      return scope === current.scope ? current : { ...current, scope };
    });
  }, [loaded, snapshot]);
  useEffect(() => {
    if (loaded && snapshot)
      try {
        localStorage.setItem(`task-map:${snapshot.repo}`, JSON.stringify(view));
      } catch {
        setNotice("表示設定を保存できません。");
      }
  }, [view, loaded, snapshot?.repo]);
  const set = (patch) => setView((v) => ({ ...v, ...patch }));
  useEffect(() => {
    function onKeyDown(event) {
      if (
        mode !== "issues" ||
        !loaded ||
        keyboardDialog ||
        event.target.closest("dialog") ||
        event.defaultPrevented ||
        event.isComposing ||
        !event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        !["ArrowDown", "ArrowUp"].includes(event.key) ||
        event.target.closest(
          "input, textarea, select, [contenteditable]:not([contenteditable='false'])",
        )
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      setView((v) => {
        const index = depths.indexOf(Number(v.depth));
        const next = Math.max(
          0,
          Math.min(
            depths.length - 1,
            index + (event.key === "ArrowDown" ? 1 : -1),
          ),
        );
        if (depths[next] === Number(v.depth)) return v;
        return { ...v, depth: depths[next], collapsed: {} };
      });
    }
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [loaded, keyboardDialog, mode]);
  const toggle = useCallback(
    (id, wasClosed) =>
      setView((v) => ({
        ...v,
        collapsed: { ...v.collapsed, [id]: !wasClosed },
      })),
    [],
  );
  const graph = useMemo(
    () => (snapshot ? project(snapshot, view) : null),
    [snapshot, view],
  );
  const dependencies = useMemo(
    () => dependencyView(graph, selection),
    [graph, selection],
  );
  useEffect(() => {
    if (!loaded || !graph) return;
    const missing = graph.nodes.filter(
      (n) => !n.parentId && !view.positions[n.id],
    );
    if (missing.length)
      setView((v) => ({
        ...v,
        positions: {
          ...v.positions,
          ...Object.fromEntries(missing.map((n) => [n.id, n.position])),
        },
      }));
  }, [graph, loaded, view.positions]);
  const focusedRelations = useMemo(() => {
    const focus =
      hoveredRelation || (selection?.type === "edge" ? selection : null);
    if (!focus) return null;
    const related = dependencies.edges.filter((e) =>
      focus.type === "edge"
        ? e.id === focus.id
        : e.source === focus.id || e.target === focus.id,
    );
    if (!related.length) return null;
    return {
      edges: new Set(related.map((e) => e.id)),
      nodes: new Set(related.flatMap((e) => [e.source, e.target])),
    };
  }, [dependencies, hoveredRelation, selection]);
  const nodes = useMemo(
    () =>
      graph?.nodes.map((n) => ({
        ...n,
        width: n.style.width,
        height: n.style.height,
        measured: { width: n.style.width, height: n.style.height },
        handles:
          n.type === "issue"
            ? ["source", "target"]
                .flatMap((type) =>
                  ["left", "right", "top", "bottom"].map((side) => ({
                    id: `${type}-${side}`,
                    type,
                    position: side,
                    x:
                      side === "left"
                        ? -2.5
                        : side === "right"
                          ? n.style.width - 2.5
                          : n.style.width / 2 - 2.5,
                    y:
                      side === "top"
                        ? -2.5
                        : side === "bottom"
                          ? n.style.height - 2.5
                          : n.style.height / 2 - 2.5,
                    width: 5,
                    height: 5,
                  })),
                )
                .concat([
                  {
                    id: "dependency-in",
                    type: "target",
                    position: "left",
                    x: -7,
                    y: 33,
                    width: 14,
                    height: 14,
                  },
                  {
                    id: "dependency-out",
                    type: "source",
                    position: "right",
                    x: n.style.width - 7,
                    y: 33,
                    width: 14,
                    height: 14,
                  },
                ])
            : undefined,
        draggable: !n.parentId,
        selected:
          (selection?.type === "issue" && selection.id === n.id) ||
          (n.type === "collection" && activeId === n.id),
        focusable: false,
        data: {
          ...n.data,
          canEditDependencies: Boolean(
            state.canEditDependencies &&
            !issueActionsDisabled &&
            !n.data.boundary &&
            n.data.issue?.repo === snapshot?.repo,
          ),
          relationMuted: focusedRelations && !focusedRelations.nodes.has(n.id),
          prerequisite: dependencies.prerequisites.get(n.id),
          dependencySummary: dependencies.summaries.get(n.id),
          onToggle: toggle,
          onSelect: setSelection,
        },
      })) || [],
    [
      graph,
      selection,
      toggle,
      activeId,
      dependencies,
      focusedRelations,
      state.canEditDependencies,
      issueActionsDisabled,
      snapshot?.repo,
    ],
  );
  const routes = useMemo(
    () =>
      graph ? dependencyRoutes(graph.nodes, dependencies.edges) : new Map(),
    [graph, dependencies],
  );
  const edges = useMemo(() => {
    if (!graph) return [];
    return dependencies.edges.map((e) => {
      const route = routes.get(e.id),
        individual = focusedRelations?.edges.has(e.id),
        dimmed = focusedRelations ? !individual : e.dimmed,
        highlighted = individual || (!focusedRelations && e.highlighted),
        direct =
          selection?.type !== "issue" ||
          e.pairs.some(
            (p) => p.source === selection.id || p.target === selection.id,
          ),
        completed = e.prerequisiteState === "completed",
        unknown = e.prerequisiteState === "unknown",
        pendingPrerequisite = e.pairs.some(
          (pair) =>
            dependencies.scope.has(pair.source) &&
            !dependencies.scope.has(pair.target) &&
            prerequisiteState(pair, graph.issues) === "pending",
        ),
        color = completed
          ? "#8c9aaa"
          : pendingPrerequisite
            ? "#c27012"
            : unknown
              ? "#987020"
              : e.highlighted
                ? "#64748b"
                : "#94a3b8";
      return {
        ...e,
        label: undefined,
        type: "routed",
        sourceHandle: `source-${route.sourceSide}`,
        targetHandle: `target-${route.targetSide}`,
        zIndex: individual ? 1001 : highlighted ? 1000 : 0,
        markerEnd: { type: MarkerType.ArrowClosed, color, ...dependencyArrow },
        selected: selection?.type === "edge" && selection.id === e.id,
        style: {
          stroke: color,
          strokeWidth: individual
            ? 3
            : Math.min(
                highlighted ? 2.2 : 1.5,
                (route.exitSpacing ?? Infinity) * 0.8,
              ),
          opacity: individual
            ? 1
            : highlighted
              ? completed
                ? 0.45
                : direct
                  ? 1
                  : 0.65
              : dimmed
                ? 0.16
                : completed
                  ? 0.22
                  : 0.35,
          strokeDasharray: completed ? "6 4" : unknown ? "3 4" : undefined,
        },
        labelStyle: {
          fontSize: 12,
          fill: "#526682",
          opacity: dimmed ? 0.4 : 1,
        },
        labelBgStyle: { fill: "#f7f9fc" },
        data: {
          ...e,
          ...route,
          reasonTooltip: dependencyTooltip(e.pairs, graph.issues),
        },
      };
    });
  }, [graph, dependencies, routes, selection, focusedRelations]);
  function fitScene() {
    if (!nodes.length) return;
    const map = new Map(nodes.map((n) => [n.id, n]));
    const boxes = nodes.map((n) => {
      let x = n.position.x,
        y = n.position.y,
        p = n.parentId;
      while (p && map.has(p)) {
        const parent = map.get(p);
        x += parent.position.x;
        y += parent.position.y;
        p = parent.parentId;
      }
      return { x, y, right: x + n.width, bottom: y + n.height };
    });
    flow.fitBounds(dependencyBounds(boxes, edges), {
      duration: 200,
      padding: 0.08,
      maxZoom: 1,
    });
  }
  useEffect(() => {
    if (!loaded || !graph) return;
    const filter = JSON.stringify([
      view.query,
      view.scope,
      view.kind,
      view.status,
      view.showClosedStandalone,
    ]);
    if (
      lastFilter.current !== null &&
      lastFilter.current !== filter &&
      !pendingJump.current
    ) {
      if (window.matchMedia("(max-width: 760px)").matches) {
        const target =
          nodes.find((n) => n.id === view.scope) ||
          nodes.find((n) => n.type === "issue");
        if (target)
          flow.fitView({
            nodes: [{ id: target.id }],
            minZoom: 0.8,
            maxZoom: 1,
            duration: 200,
          });
      } else fitScene();
    }
    lastFilter.current = filter;
  }, [graph, loaded]);
  const issue =
    selection?.type === "issue" ? graph?.issues.get(selection.id) : null;
  const sections = splitDependencies(
    snapshot?.dependencies || [],
    dependencies.scope,
  );
  const selectedPairs =
    selection?.type === "edge"
      ? graph.groups.find((e) => e.id === selection.id)?.pairs
      : [];
  const relatedPRs = issue
    ? snapshot.prs.filter((p) => p.closes?.includes(issue.id))
    : [];
  async function changeDependency(input) {
    if (dependencyPending.current) return;
    if (issueActionsDisabled) {
      setDependencyStatus({
        kind: "error",
        input,
        message:
          "別の保存処理中です。完了後に再試行してください。まだ依存関係は保存していません。",
      });
      return;
    }
    try {
      validateDependency(snapshot, input, { deferGraphCheck: true });
    } catch (e) {
      setDependencyStatus({ kind: "error", message: e.message });
      return;
    }
    const dependent = graph.issues.get(input.source),
      prerequisite = graph.issues.get(input.target);
    const pair = `#${prerequisite.number} → #${dependent.number}`;
    dependencyPending.current = true;
    setDependencyBusy(true);
    setDependencyStatus({
      kind: "saving",
      message: `${pair}：前提を確認して${snapshot.demo ? "デモ" : "GitHub"}に${input.action === "note" ? "依存理由を保存" : input.action === "add" ? "保存" : "解除を反映"}しています…`,
    });
    try {
      const response = await repoFetch("/api/dependencies", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Task-Map": "dependency",
        },
        body: JSON.stringify(input),
        signal: AbortSignal.timeout(30000),
      });
      const result = await response.json();
      if (result.snapshot) applyActionSnapshot(result.snapshot);
      if (!response.ok)
        throw Error(result.error || "依存関係を保存できませんでした。");
      setDependencyStatus(
        result.warning ? { kind: "error", message: result.warning } : null,
      );
      if (!result.warning)
        showSuccess(
          `${pair}：${snapshot.demo ? "デモに" : "GitHubに"}${input.action === "note" ? "依存理由を保存" : input.action === "add" ? "保存" : "解除を反映"}しました。`,
        );
      return true;
    } catch (e) {
      setDependencyStatus({
        kind: "error",
        input,
        message: e.message || "保存を確認できませんでした。更新してください。",
      });
      return false;
    } finally {
      dependencyPending.current = false;
      setDependencyBusy(false);
    }
  }
  function connectDependency(connection) {
    dependencyConnected.current = true;
    void changeDependency({
      action: "add",
      source: connection.target,
      target: connection.source,
    });
  }
  function startDependencyDrag(_, start) {
    dependencyDrag.current = start;
    dependencyConnected.current = false;
    const issue = graph.issues.get(start.nodeId);
    setDependencyStatus({
      kind: "dragging",
      message: `#${issue?.number} ${start.handleType === "source" ? "を前提にする後続" : "の前提となる課題"}のカードにドロップしてください。`,
    });
  }
  function endDependencyDrag(event) {
    const start = dependencyDrag.current;
    dependencyDrag.current = null;
    if (!start || dependencyConnected.current) return;
    const point = event.changedTouches?.[0] || event;
    const element = document.elementFromPoint(point.clientX, point.clientY);
    const targetId = element?.closest("[data-issue-id]")?.dataset.issueId;
    if (targetId) {
      connectDependency(
        start.handleType === "source"
          ? { source: start.nodeId, target: targetId }
          : { source: targetId, target: start.nodeId },
      );
    } else {
      setDependencyStatus({
        kind: "error",
        message:
          "接続先のカードが選ばれなかったため保存していません。青い点から相手のカードへドラッグしてください。",
      });
    }
  }
  function removeDependency(pair) {
    const dependent = graph.issues.get(pair.source),
      prerequisite = graph.issues.get(pair.target);
    if (
      window.confirm(
        `#${dependent.number} の前提から #${prerequisite.number} を解除しますか？`,
      )
    )
      void changeDependency({ ...pair, action: "remove" });
  }
  function focusMap() {
    canvasRef.current?.focus({ preventScroll: true });
  }
  function selectNode(id, focus = true) {
    if (!id) return;
    setActiveId(id);
    const node = nodes.find((n) => n.id === id);
    setSelection(node?.type === "issue" ? { type: "issue", id } : null);
    if (focus) focusMap();
    if (!node) return;
    let x = node.position.x,
      y = node.position.y,
      parent = node.parentId;
    while (parent) {
      const p = nodes.find((n) => n.id === parent);
      if (!p) break;
      x += p.position.x;
      y += p.position.y;
      parent = p.parentId;
    }
    const viewport = flow.getViewport(),
      box = canvasRef.current.getBoundingClientRect();
    const sx = x * viewport.zoom + viewport.x,
      sy = y * viewport.zoom + viewport.y;
    const width = node.width * viewport.zoom,
      height = Math.min(node.height, 132) * viewport.zoom;
    const dx =
      sx < 16
        ? 16 - sx
        : sx + width > box.width - 16
          ? box.width - 16 - sx - width
          : 0;
    const dy =
      sy < 16
        ? 16 - sy
        : sy + height > box.height - 16
          ? box.height - 16 - sy - height
          : 0;
    if (dx || dy)
      flow.setViewport({ ...viewport, x: viewport.x + dx, y: viewport.y + dy });
  }
  function jump(id) {
    const collapsed = { ...view.collapsed };
    let parent = graph.issues.get(id)?.parent;
    const seen = new Set();
    while (parent && !seen.has(parent)) {
      seen.add(parent);
      collapsed[parent] = false;
      parent = graph.issues.get(parent)?.parent;
    }
    for (const bin of graph.bins)
      if (bin.ids.includes(id)) collapsed[bin.id] = false;
    const target = graph.issues.get(id);
    if (target?.boundary) collapsed.__boundary = false;
    else if (!target?.parent && !graph.children.has(id)) {
      collapsed.__unparented = false;
    }
    const resetFilters =
      !graph.matched.has(id) && !nodes.some((n) => n.id === id);
    pendingJump.current = id;
    set({
      ...(resetFilters
        ? { scope: "", query: "", kind: "all", status: "all" }
        : {}),
      collapsed,
    });
    setKeyboardDialog(null);
  }
  useEffect(() => {
    if (
      pendingJump.current &&
      nodes.some((n) => n.id === pendingJump.current)
    ) {
      const id = pendingJump.current;
      const frame = requestAnimationFrame(() => {
        pendingJump.current = null;
        selectNode(id);
        requestAnimationFrame(() =>
          flow.fitView({
            nodes: [{ id }],
            minZoom: 0.8,
            maxZoom: 1,
            duration: 200,
          }),
        );
      });
      return () => cancelAnimationFrame(frame);
    }
  }, [nodes]);
  useEffect(() => {
    if (
      !activeId ||
      pendingJump.current ||
      nodes.some((n) => n.id === activeId)
    )
      return;
    let id = graph?.issues.get(activeId)?.parent;
    const seen = new Set();
    while (id && !nodes.some((n) => n.id === id) && !seen.has(id)) {
      seen.add(id);
      id = graph?.issues.get(id)?.parent;
    }
    const next = nodes.find((n) => n.id === id) || nodes[0];
    if (next) selectNode(next.id, false);
    else {
      setActiveId(null);
      setSelection(null);
    }
  }, [nodes, activeId, graph]);
  function closeKeyboard() {
    setKeyboardDialog(null);
    requestAnimationFrame(focusMap);
  }
  useEffect(() => {
    // 再読み込み直後は body にフォーカスがあり、app 内にはイベントが届かない。
    window.addEventListener("keydown", keyboard);
    return () => window.removeEventListener("keydown", keyboard);
  });
  function keyboard(event) {
    if (
      event.defaultPrevented ||
      event.isComposing ||
      event.keyCode === 229 ||
      event.nativeEvent?.isComposing ||
      keyboardDialog ||
      event.target.closest("dialog")
    )
      return;
    const editing = event.target.closest(
      "input, textarea, select, [contenteditable]:not([contenteditable='false'])",
    );
    if (editing) return;
    if (
      !event.metaKey &&
      !event.ctrlKey &&
      !event.altKey &&
      event.key.toLowerCase() === "v" &&
      !event.repeat &&
      !document.querySelector("dialog[open]")
    ) {
      event.preventDefault();
      changeMode(mode === "issues" ? "prs" : "issues");
      return;
    }
    if (mode === "prs") return;
    if (
      !event.metaKey &&
      !event.ctrlKey &&
      !event.altKey &&
      !event.shiftKey &&
      !event.repeat
    ) {
      const key = event.key.toLowerCase();
      if (key === "o" && issue?.url?.startsWith("https://github.com/")) {
        event.preventDefault();
        openGitHub(issue.url);
        return;
      }
      const trigger = {
        e: issueTitleRef.current,
        s: issueStartedRef.current,
      }[key];
      if (trigger && !trigger.disabled) {
        event.preventDefault();
        trigger.click();
        return;
      }
    }
    if (event.metaKey && !event.ctrlKey && !event.altKey && !event.repeat) {
      if (
        !event.shiftKey &&
        event.key.toLowerCase() === "c" &&
        !window.getSelection()?.toString() &&
        copyPromptRef.current
      ) {
        event.preventDefault();
        copyPromptRef.current.click();
      } else if (
        !event.shiftKey &&
        (event.key === "Backspace" || event.key === "Delete") &&
        closeIssueRef.current &&
        !closeIssueRef.current.disabled
      ) {
        event.preventDefault();
        closeIssueRef.current.click();
      }
      return;
    }
    if (event.metaKey || event.altKey) return;
    const onMap = event.target === canvasRef.current;
    const key = direction(event);
    if (onMap && key) {
      event.preventDefault();
      event.stopPropagation();
      const next = navigate(nodes, activeId, key);
      if (next.toggle) toggle(next.toggle, next.expanded);
      else selectNode(next.id);
      return;
    }
    if (event.ctrlKey) return;
    if (event.key === "Escape") {
      event.preventDefault();
      setSelection(null);
      setDetailExpanded(false);
      focusMap();
      return;
    }
    if (event.key === "/" || event.key === "?") {
      event.preventDefault();
      setKeyboardDialog(event.key === "/" ? "jump" : "help");
      return;
    }
    if (!onMap) return;
    if (event.key.toLowerCase() === "f") {
      event.preventDefault();
      if (event.shiftKey && activeId)
        flow.fitView({ nodes: [{ id: activeId }], maxZoom: 1, duration: 200 });
      else fitScene();
    } else if (event.key === "Enter" && issue) {
      event.preventDefault();
      inspectorRef.current?.focus();
    }
  }
  async function refresh() {
    if (refreshPending.current || refreshDisabled) return;
    refreshPending.current = true;
    setRefreshSending(true);
    setRefreshError(null);
    try {
      const r = await repoFetch("/api/refresh", {
        method: "POST",
        headers: { "X-Task-Map": "refresh" },
      });
      if (r.status === 409) {
        // 自動更新や別タブとの競合は現在の状態・待ち時間で案内する。
        pollSnapshot.current();
        return;
      }
      if (!r.ok) {
        const result = await r.json();
        throw Error(result.error || "更新を開始できませんでした。");
      }
      setState((s) => ({ ...s, working: true }));
      pollSnapshot.current();
      setNotice("");
    } catch (e) {
      setRefreshError({
        message: e.message || "更新を開始できませんでした。",
        at: Date.now(),
      });
    } finally {
      refreshPending.current = false;
      setRefreshSending(false);
    }
  }

  function all() {
    set({ scope: "", query: "", kind: "all", status: "all" });
  }
  return (
    <div className={`app${mode === "prs" ? " pr-mode" : ""}`}>
      {snackbar}
      <PullRequests
        active={mode === "prs"}
        mode={mode}
        onModeChange={changeMode}
        state={state}
        onSuccess={(message) => {
          if (message) showSuccess(message);
        }}
        onMerged={(result) => {
          applyActionSnapshot(result.snapshot);
          if (result.warning)
            setActionWarning({ operation: "merge", message: result.warning });
        }}
      />
      {keyboardDialog && (
        <KeyboardDialog
          mode={keyboardDialog}
          issues={snapshot?.issues || []}
          prs={snapshot?.prs || []}
          onJump={jump}
          onClose={closeKeyboard}
          onFilter={(query) => {
            set({ query });
            closeKeyboard();
          }}
          actions={[
            { label: "課題へ移動 /", run: () => setKeyboardDialog("jump") },
            {
              label: "更新",
              run: () => {
                closeKeyboard();
                if (!state.working) refresh();
              },
            },
            {
              label: "絞り込み解除",
              run: () => {
                all();
                closeKeyboard();
              },
            },
            {
              label: "サイドバー切替",
              run: () => {
                setSidebar(!sidebar);
                closeKeyboard();
              },
            },
          ]}
        />
      )}
      <div className="map-chrome">
        <MapToolbar
          mode={mode}
          onModeChange={changeMode}
          view={view}
          set={set}
          snapshot={snapshot}
          graph={graph}
          working={state.working || refreshSending}
          refreshDisabled={refreshDisabled}
          refresh={refresh}
          search={() => setKeyboardDialog("jump")}
          help={() => setKeyboardDialog("help")}
          sidebarOpen={sidebar}
          sidebar={() => setSidebar(!sidebar)}
        />
        <RefreshStatus
          title={
            view.scope
              ? `#${graph?.issues.get(view.scope)?.number}`
              : "開発マップ"
          }
          state={state}
          sending={refreshSending}
          error={refreshError?.message}
          wait={refreshWait}
          refresh={refresh}
          disabled={refreshDisabled}
        />
      </div>
      <div className="workspace">
        {sidebar && (
          <MapSettings
            view={view}
            set={set}
            snapshot={snapshot}
            graph={graph}
          />
        )}
        <main className={selection ? "has-detail" : undefined}>
          {actionWarning && (
            <div className="action-warning" role="alert">
              <span>{actionWarning.message}</span>
              <button
                type="button"
                aria-label="操作結果の警告を閉じる"
                onClick={() => setActionWarning(null)}
              >
                閉じる
              </button>
            </div>
          )}
          {layoutSync.message && (
            <div role="status" className="layout-sync-status">
              {layoutSync.message}
              {/未保存|できません/.test(layoutSync.message) && (
                <button className="text-button" onClick={layoutSync.retry}>
                  再試行
                </button>
              )}
            </div>
          )}
          {dependencyStatus && (
            <div
              className={`dependency-status ${dependencyStatus.kind}`}
              role={dependencyStatus.kind === "error" ? "alert" : "status"}
              aria-live="polite"
            >
              <span>{dependencyStatus.message}</span>
              {dependencyStatus.kind === "error" && dependencyStatus.input && (
                <button
                  disabled={issueActionsDisabled}
                  onClick={() => changeDependency(dependencyStatus.input)}
                >
                  再試行
                </button>
              )}
              {!["saving", "dragging"].includes(dependencyStatus.kind) && (
                <button
                  aria-label="依存関係の通知を閉じる"
                  onClick={() => setDependencyStatus(null)}
                >
                  閉じる
                </button>
              )}
            </div>
          )}
          {notice && (
            <div className="warning" role="alert">
              {notice}
            </div>
          )}
          <div
            className="canvas"
            ref={canvasRef}
            tabIndex={0}
            role="region"
            aria-label="課題マップ。矢印またはControl F B N Pで移動"
          >
            {snapshot && loaded ? (
              <ReactFlow
                nodes={nodes}
                edges={edges}
                nodeTypes={nodeTypes}
                edgeTypes={edgeTypes}
                panOnScroll
                panOnScrollSpeed={1}
                zoomOnScroll={false}
                zoomActivationKeyCode="Meta"
                minZoom={0.05}
                maxZoom={1.5}
                nodesConnectable={Boolean(state.canEditDependencies)}
                onConnect={connectDependency}
                onConnectStart={startDependencyDrag}
                onConnectEnd={endDependencyDrag}
                connectionLineComponent={DependencyConnection}
                connectOnClick={false}
                isValidConnection={(c) =>
                  c.sourceHandle === "dependency-out" &&
                  c.targetHandle === "dependency-in" &&
                  c.source !== c.target
                }
                nodesDraggable
                selectNodesOnDrag={false}
                nodeDragThreshold={8}
                elementsSelectable
                onNodeDragStart={(_, n) => {
                  setHoveredRelation(null);
                  if (!n.parentId) layoutSync.dragStart();
                }}
                onNodeDragStop={(_, n) => {
                  if (!n.parentId)
                    layoutSync.save({
                      ...view.positions,
                      [n.id]: n.position,
                    });
                }}
                onNodeDrag={(_, n) => {
                  if (!n.parentId)
                    setView((v) => ({
                      ...v,
                      positions: { ...v.positions, [n.id]: n.position },
                    }));
                }}
                deleteKeyCode={null}
                onEdgeMouseEnter={(_, e) =>
                  setHoveredRelation({ type: "edge", id: e.id })
                }
                onEdgeMouseLeave={() => setHoveredRelation(null)}
                onNodeMouseEnter={(_, n) =>
                  setHoveredRelation({ type: "issue", id: n.id })
                }
                onNodeMouseLeave={() => setHoveredRelation(null)}
                onEdgeClick={(_, e) => setSelection({ type: "edge", id: e.id })}
                onNodeClick={(event, n) => {
                  if (
                    event.metaKey &&
                    !event.ctrlKey &&
                    !event.altKey &&
                    !event.shiftKey &&
                    !event.target.closest(
                      "button, a, input, select, textarea, .react-flow__handle",
                    ) &&
                    n.type === "issue"
                  ) {
                    const url = graph?.issues.get(n.id)?.url;
                    if (url?.startsWith("https://github.com/")) {
                      event.preventDefault();
                      openGitHub(url);
                      return;
                    }
                  }
                  selectNode(n.id);
                }}
                onPaneClick={() => {
                  setDetailExpanded(false);
                  setHoveredRelation(null);
                  setSelection(null);
                  setActiveId(null);
                  focusMap();
                }}
                onEdgesChange={(changes) => selectChanged(changes, "edge")}
                onNodesChange={(changes) => selectChanged(changes, "issue")}
                onMoveEnd={(_, viewport) => set({ viewport })}
                onInit={(instance) => {
                  if (view.viewport) instance.setViewport(view.viewport);
                  else if (window.matchMedia("(max-width: 760px)").matches) {
                    const target =
                      nodes.find(
                        (n) => n.type === "issue" && !n.data.expanded,
                      ) || nodes[0];
                    if (target)
                      requestAnimationFrame(() =>
                        instance.fitView({
                          nodes: [{ id: target.id }],
                          minZoom: 0.8,
                          maxZoom: 1,
                        }),
                      );
                  } else fitScene();
                }}
                defaultViewport={view.viewport || { x: 20, y: 20, zoom: 0.8 }}
              >
                <DependencyGuide />
                <Background gap={24} size={1} color="#e4e9f0" />
                <Controls showInteractive={false} onFitView={fitScene} />
                <MiniMap
                  style={
                    sidebar
                      ? {
                          position: "fixed",
                          left: 18,
                          bottom: 70,
                          width: 220,
                          height: 150,
                          margin: 0,
                        }
                      : undefined
                  }
                  pannable
                  zoomable
                  nodeColor={(n) =>
                    n.data.boundary
                      ? "#bae6fd"
                      : n.data.expanded
                        ? "#dce9fa"
                        : "#ccd5e1"
                  }
                />
              </ReactFlow>
            ) : (
              <div className="empty">
                <RepoIcon size={32} />
                <h2>
                  {state.working
                    ? "GitHubから課題を読み込んでいます"
                    : "取得結果がありません"}
                </h2>
                <p>{state.progress || "更新ボタンから取得できます。"}</p>
              </div>
            )}
            {snapshot && graph?.matched.size === 0 && (
              <div className="empty-overlay">
                条件に一致するIssueがありません。
              </div>
            )}
          </div>
          <section
            className={`inspector ${selection ? "has-selection" : ""} ${detailExpanded ? "expanded" : ""}`}
            ref={inspectorRef}
            tabIndex={-1}
            aria-label="選択した課題・依存の詳細"
          >
            <DetailToggle
              expanded={detailExpanded}
              onChange={setDetailExpanded}
            />
            <div className="inspector-heading">
              <h2>
                {issue ? (
                  <Link item={issue} shortcuts="O">
                    #{issue.number} {issue.title}
                    {"\u00a0"}
                    <LinkExternalIcon size={16} />
                    {issue.url?.startsWith("https://github.com/") && (
                      <kbd className="issue-link-shortcut" aria-hidden="true">
                        O
                      </kbd>
                    )}
                  </Link>
                ) : selection?.type === "edge" ? (
                  "選択中の依存関係"
                ) : (
                  "課題のまとまりをひらく"
                )}
              </h2>
            </div>
            {!selection ? (
              <p className="muted">
                課題を選ぶと、完了に必要な前提と後続を確認できます。線を選ぶと元のIssue同士の関係を表示します。
                {state.canEditDependencies &&
                  "依存の追加は、前提カード右端と後続カード左端の丸をどちらからでもドラッグして接続できます。親カードへの接続は親Issue自身が対象です。"}
              </p>
            ) : (
              <>
                <div className="detail-meta">
                  {issue && (
                    <>
                      <IssueStatus issue={issue} />
                      
                      {!issue.dependenciesKnown && <span>依存取得不明</span>}
                    </>
                  )}
                </div>
                {issue && (
                  <div className="inspector-actions">
                    {issue.state === "open" && !issue.boundary && (
                      <button
                        ref={copyPromptRef}
                        className="primary"
                        aria-keyshortcuts="Meta+C"
                        onClick={async () => {
                          setCopyError(null);
                          try {
                            await navigator.clipboard.writeText(
                              `gh-atlas: ${issue.repo}#${issue.number} の対応をしたい\n${issue.title}\n${issue.url}\n`,
                            );
                            showSuccess("着手文面をコピーしました");
                          } catch {
                            setCopyError({
                              issueId: issue.id,
                              message: `コピーできませんでした。もう一度コピーするか、Codexの指示の先頭に Issue ${issue.number} を追加してください。`,
                            });
                          }
                        }}
                      >
                        <CopyIcon />
                        着手文面をコピー <kbd>⌘C</kbd>
                      </button>
                    )}

                    {!issue.boundary && state.canChangeTitle && (
                      <IssueTitle
                        key={`title:${issue.id}`}
                        triggerRef={issueTitleRef}
                        issue={issue}
                        disabled={issueActionsDisabled}
                        onBusyChange={setIssueActionSending}
                        onDismiss={focusMap}
                        onRenamed={(result) => {
                          applyActionSnapshot(result.snapshot);
                          reportActionResult(
                            "title",
                            result,
                            "Issueのタイトルを変更しました。",
                          );
                        }}
                      />
                    )}
                    {issue.state === "open" &&
                      !issue.boundary &&
                      state.canChangeStarted && (
                        <IssueStarted
                          key={`started:${issue.id}`}
                          triggerRef={issueStartedRef}
                          issue={issue}
                          disabled={issueActionsDisabled}
                          onBusyChange={setIssueActionSending}
                          onChanged={(result) => {
                            applyActionSnapshot(result.snapshot);
                            reportActionResult(
                              "started",
                              result,
                              "着手状態を変更しました。",
                            );
                          }}
                        />
                      )}
                    {issue.state === "open" &&
                      !issue.boundary &&
                      state.canClose && (
                        <IssueClose
                          key={`close:${issue.id}`}
                          triggerRef={closeIssueRef}
                          issue={issue}
                          disabled={issueActionsDisabled}
                          onBusyChange={setIssueActionSending}
                          onClosed={(result) => {
                            applyActionSnapshot(result.snapshot);
                            reportActionResult(
                              "close",
                              result,
                              `#${issue.number} を完了としてCloseしました。`,
                            );
                          }}
                        />
                      )}
                  </div>
                )}
                {issue && copyError?.issueId === issue.id && (
                  <p className="copy-error" role="alert">
                    {copyError.message}
                  </p>
                )}
                <div className="relations">
                  {selection?.type === "edge" && (
                    <DependencyList
                      onJump={jump}
                      onSaveReason={
                        state.canEditDependencies ? changeDependency : undefined
                      }
                      pairs={selectedPairs || []}
                      onRemove={
                        state.canEditDependencies ? removeDependency : undefined
                      }
                      busy={issueActionsDisabled}
                      issues={graph.issues}
                    />
                  )}
                  {selection?.type === "edge" && !selectedPairs?.length && (
                    <p className="muted">
                      この線は現在の表示にありません。課題または線を選び直してください。
                    </p>
                  )}
                  {relatedPRs.map((p) => (
                    <div className="relation" key={p.id}>
                      <Link item={p}>
                        <GitPullRequestIcon /> PR #{p.number} {p.title}
                      </Link>
                      <PRStatus pr={p} />
                      <small>
                        {!p.closesKnown
                          ? "終了対象の取得が不完全"
                          : p.closes.includes(issue.id)
                            ? "GitHubの終了対象"
                            : "主対象（終了リンクとは別）"}
                      </small>
                    </div>
                  ))}
                  {issue && (
                    <details className="dependency-footer" key={issue.id}>
                      <summary>
                        <span>
                          前提{" "}
                          {issue.dependenciesKnown
                            ? `${sections.prerequisites.length}件`
                            : "取得不明"}
                        </span>
                        <span>後続 {sections.downstream.length}件</span>
                        {dependencies.scope.size > 1 && (
                          <span>子Issue間 {sections.internal.length}件</span>
                        )}
                        <small>取得した範囲</small>
                      </summary>
                      <DependencySection
                        onSaveReason={
                          state.canEditDependencies
                            ? changeDependency
                            : undefined
                        }
                        busy={issueActionsDisabled}
                        onJump={jump}
                        title={
                          dependencies.scope.size > 1
                            ? "この領域で必要な前提"
                            : "完了に必要な前提"
                        }
                        pairs={sections.prerequisites}
                        issues={graph.issues}
                        contextId={issue.id}
                        empty={
                          issue.dependenciesKnown
                            ? "取得した範囲に前提はありません。"
                            : "前提を確認できていません。"
                        }
                      />
                      <DependencySection
                        onSaveReason={
                          state.canEditDependencies
                            ? changeDependency
                            : undefined
                        }
                        busy={issueActionsDisabled}
                        onJump={jump}
                        title="この成果を待つ後続"
                        pairs={sections.downstream}
                        issues={graph.issues}
                        contextId={issue.id}
                        empty="取得した範囲に後続はありません。"
                      />
                      {sections.internal.length > 0 && (
                        <DependencySection
                          onSaveReason={
                            state.canEditDependencies
                              ? changeDependency
                              : undefined
                          }
                          busy={issueActionsDisabled}
                          onJump={jump}
                          title="領域内の子Issue間の前提"
                          pairs={sections.internal}
                          issues={graph.issues}
                          contextId={issue.id}
                        />
                      )}
                    </details>
                  )}
                </div>
              </>
            )}
          </section>
          <footer>
            <span>
              {snapshot?.demo
                ? "合成データ"
                : snapshot?.scopeMode === "open-and-closed-children"
                  ? "取得範囲：Open＋親がOpenのClosed・関連する補助情報／PR"
                  : "取得範囲：全Issue・PR（Closedを含む）"}{" "}
              · 関係取得不明 {snapshot?.problems.length || 0}件
            </span>
            <span>
              {state.working
                ? state.progress
                : snapshot
                  ? `${snapshot.relationsPending ? "一覧反映済み・依存関係は未確認 " : "最終更新 "}${new Date(snapshot.listUpdatedAt || snapshot.fetchedAt).toLocaleString("ja-JP", { timeZone: "Asia/Tokyo" })} JST`
                  : ""}
            </span>
            <details>
              <summary>取得情報</summary>
              <div className="fetch-details">
                {snapshot?.problems.map((p, n) => (
                  <p key={n}>
                    {p.id} · {p.relation}: {p.message}
                  </p>
                ))}
                {snapshot?.problems.length === 0 && (
                  <p>
                    取得エラーなし。範囲外のノードはその先の関係を未取得です。
                  </p>
                )}
              </div>
            </details>
          </footer>
        </main>
      </div>
    </div>
  );
}
export function App() {
  return (
    <ReactFlowProvider>
      <MapApp />
    </ReactFlowProvider>
  );
}
