import { repoFetch, repoMutation } from "./atlas-api.js";
import {
  readRepositoryCache,
  writeRepositoryCache,
} from "./repository-cache.js";
import { openGitHub } from "./open-github.js";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  CheckIcon,
  GearIcon,
  TerminalIcon,
  GitPullRequestIcon,
  GitPullRequestDraftIcon,
  GitPullRequestClosedIcon,
  GitMergeIcon,
  KebabHorizontalIcon,
  SyncIcon,
  SearchIcon,
  LinkExternalIcon,
} from "@primer/octicons-react";
import ViewSwitch from "./ViewSwitch.jsx";
import Markdown from "./Markdown.jsx";
import PullRequestStateChange from "./PullRequestStateChange.jsx";
import { prActionShortcut } from "../lib/pr-shortcuts.mjs";
import {
  mergeBlockReason,
  mergeMethods,
  historicalPrDetail,
} from "../lib/pull-requests.mjs";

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
async function load(path) {
  const response = await repoFetch(path);
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "取得できませんでした。");
  return result;
}
function related(pr) {
  return [
    ...new Set([
      ...(pr.primary?.status === "linked" ? [pr.primary.id] : []),
      ...(pr.closes || []),
    ]),
  ];
}

export default function PullRequests({
  repo,
  repoSelect,
  repoManage,
  active,
  state,
  mode,
  onModeChange,
  onMerged,
  onSuccess,
}) {
  const snapshot = state.snapshot;
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("active");
  const [selected, setSelected] = useState(null);
  const [summary, setSummary] = useState(() =>
    readRepositoryCache(repo, "prs"),
  );
  const [detail, setDetail] = useState(null);
  const [loading, setLoading] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [error, setError] = useState("");
  const [detailError, setDetailError] = useState("");
  const [confirmation, setConfirmation] = useState(null);
  const [method, setMethod] = useState("merge");
  const [methodEditing, setMethodEditing] = useState(false);
  const [merging, setMerging] = useState(false);
  const [draftBusy, setDraftBusy] = useState(false);
  const [closeBusy, setCloseBusy] = useState(false);
  const [mergeError, setMergeError] = useState("");
  const [uncertain, setUncertain] = useState(false);
  const [warning, setWarning] = useState("");
  const [restoredRepo, setRestoredRepo] = useState(null);
  const table = useRef(null),
    search = useRef(null),
    panel = useRef(null),
    menuTrigger = useRef(null),
    menuPanel = useRef(null),
    dialog = useRef(null),
    mergeButton = useRef(null),
    draftButton = useRef(null),
    closeButton = useRef(null),
    mergeForm = useRef(null);
  const pending = useRef(false),
    detailSequence = useRef(0),
    submitting = useRef(false);
  const visible = useRef(active);
  visible.current = active;
  const lastRepo = useRef(snapshot?.repo);
  lastRepo.current = snapshot?.repo;
  useLayoutEffect(() => {
    if (!snapshot?.repo) return;
    try {
      const saved = JSON.parse(
        localStorage.getItem(`task-map-prs:${snapshot.repo}`) || "null",
      );
      if (saved) {
        setQuery(typeof saved.query === "string" ? saved.query : "");
        setStatus(
          ["active", "open", "draft", "merged", "closed", "all"].includes(
            saved.status,
          )
            ? saved.status
            : "active",
        );
        setSelected(
          Number.isSafeInteger(saved.selected) ? saved.selected : null,
        );
        requestAnimationFrame(() => {
          if (table.current) table.current.scrollTop = saved.scroll || 0;
        });
      }
    } catch {
      /* Defaults keep the list usable when storage is unavailable. */
    }
    setRestoredRepo(snapshot.repo);
  }, [snapshot?.repo]);
  useEffect(() => {
    if (summary) writeRepositoryCache(repo, "prs", summary);
  }, [repo, summary]);
  const persist = useCallback(() => {
    if (!snapshot?.repo || restoredRepo !== snapshot.repo) return;
    try {
      localStorage.setItem(
        `task-map-prs:${snapshot.repo}`,
        JSON.stringify({
          query,
          status,
          selected,
          scroll: table.current?.scrollTop || 0,
        }),
      );
    } catch {
      /* Session operation remains available. */
    }
  }, [query, status, selected, snapshot?.repo, restoredRepo]);
  useEffect(persist, [persist]);
  const refresh = useCallback(async () => {
    if (pending.current) return;
    const repo = snapshot?.repo;
    if (!repo) return;
    pending.current = true;
    setLoading(true);
    setError("");
    try {
      const result = await load("/api/pulls");
      if (lastRepo.current === repo) setSummary(result);
    } catch (e) {
      setError(e.message);
    } finally {
      pending.current = false;
      setLoading(false);
    }
  }, [snapshot?.repo]);
  useEffect(() => {
    if (!active) return;
    refresh();
    const resume = () => {
      if (visible.current && document.visibilityState === "visible") refresh();
    };
    const timer = setInterval(resume, 30000);
    window.addEventListener("focus", resume);
    window.addEventListener("online", resume);
    document.addEventListener("visibilitychange", resume);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", resume);
      window.removeEventListener("online", resume);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [active, refresh]);
  async function readDetail(number) {
    const sequence = ++detailSequence.current;
    setDetailLoading(true);
    setDetailError("");
    try {
      const result = await load(`/api/pulls/${number}`);
      if (sequence === detailSequence.current) {
        setDetail(result);
        return result;
      }
    } catch (e) {
      if (sequence === detailSequence.current) setDetailError(e.message);
    } finally {
      if (sequence === detailSequence.current) setDetailLoading(false);
    }
    return null;
  }
  useEffect(() => {
    if (active && selected) {
      readDetail(selected);
    }
    return () => {
      detailSequence.current++;
    };
  }, [active, selected, summary?.checkedAt]);
  const prs = useMemo(() => {
    const all = new Map((snapshot?.prs || []).map((p) => [p.number, p]));
    if (summary) {
      // The live Open list is authoritative; retain history from the existing snapshot.
      for (const [n, pr] of all)
        if (["open", "draft"].includes(pr.status)) all.delete(n);
      for (const pr of summary.prs)
        all.set(pr.number, {
          ...(snapshot?.prs || []).find((p) => p.number === pr.number),
          ...pr,
        });
    }
    const history = historicalPrDetail(detail, summary);
    if (history)
      all.set(history.number, { ...all.get(history.number), ...history });
    return [...all.values()]
      .filter(
        (pr) =>
          (status === "all" ||
            (status === "active"
              ? ["open", "draft"].includes(pr.status)
              : pr.status === status)) &&
          (!query.trim() ||
            `${pr.number} ${pr.title} ${pr.author || ""} ${related(pr).join(" ")}`
              .toLowerCase()
              .includes(query.trim().replace(/^#/, "").toLowerCase())),
      )
      .sort(
        (a, b) =>
          (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0) ||
          b.number - a.number,
      );
  }, [snapshot, summary, detail, status, query]);
  const chosen =
    selected &&
    (detail?.pr?.number === selected
      ? {
          ...(snapshot?.prs || []).find((p) => p.number === selected),
          ...detail.pr,
        }
      : prs.find((p) => p.number === selected));
  const permissions =
    detail?.pr?.number === selected ? detail.permissions : null;
  const blockReason = mergeBlockReason(chosen, permissions);
  function select(number) {
    setSelected(number);
    requestAnimationFrame(() => table.current?.focus({ preventScroll: true }));
  }
  useEffect(() => {
    if (!active) return;
    function keyboard(e) {
      if (
        e.defaultPrevented ||
        e.isComposing ||
        e.keyCode === 229 ||
        e.repeat ||
        document.querySelector(".header-menu-panel:popover-open") ||
        e.target.closest(
          "dialog, input, textarea, select, [contenteditable]:not([contenteditable='false'])",
        ) ||
        e.metaKey ||
        e.altKey
      )
        return;
      if (e.ctrlKey && !["n", "p"].includes(e.key.toLowerCase())) return;
      const action = prActionShortcut(e);
      if (action) {
        const button = {
          draft: draftButton.current,
          merge: mergeButton.current,
          close: closeButton.current,
        }[action];
        if (button && !button.disabled) {
          e.preventDefault();
          button.click();
        }
        return;
      }
      if (
        ["ArrowDown", "ArrowUp"].includes(e.key) ||
        (e.ctrlKey && ["n", "p"].includes(e.key.toLowerCase()))
      ) {
        if (!table.current?.contains(e.target) && e.target !== document.body)
          return;
        e.preventDefault();
        const index = prs.findIndex((p) => p.number === selected),
          step = e.key === "ArrowUp" || e.key.toLowerCase() === "p" ? -1 : 1;
        const next =
          prs[
            index < 0
              ? step > 0
                ? 0
                : prs.length - 1
              : Math.max(0, Math.min(prs.length - 1, index + step))
          ];
        if (next) {
          select(next.number);
          requestAnimationFrame(() =>
            document
              .getElementById(`pr-row-${next.number}`)
              ?.scrollIntoView({ block: "nearest" }),
          );
        }
      } else if (!e.ctrlKey && e.key === "/") {
        e.preventDefault();
        search.current?.focus();
      } else if (!e.ctrlKey && e.key === "Escape") {
        e.preventDefault();
        setSelected(null);
        table.current?.focus();
      } else if (
        !e.ctrlKey &&
        e.key === "Enter" &&
        e.target === table.current &&
        selected
      ) {
        e.preventDefault();
        panel.current?.focus();
      } else if (!e.ctrlKey && e.key.toLowerCase() === "o" && chosen?.url) {
        e.preventDefault();
        openGitHub(chosen.url);
      }
    }
    window.addEventListener("keydown", keyboard);
    return () => window.removeEventListener("keydown", keyboard);
  }, [active, prs, selected, chosen]);
  async function prepareMerge() {
    if (draftBusy || closeBusy || merging || detailLoading) return;
    const current = await readDetail(selected);
    if (!current) return;
    const reason = mergeBlockReason(current.pr, current.permissions);
    if (reason) {
      setDetailError(reason);
      return;
    }
    setMethod(
      current.permissions.methods.includes("merge")
        ? "merge"
        : current.permissions.methods[0],
    );
    setMethodEditing(false);
    setMergeError("");
    setUncertain(false);
    setConfirmation(current);
  }
  useEffect(() => {
    if (confirmation && dialog.current && !dialog.current.open)
      dialog.current.showModal();
  }, [confirmation]);
  function closeMerge() {
    if (!submitting.current) {
      dialog.current?.close();
      setConfirmation(null);
      mergeButton.current?.focus();
    }
  }
  async function submitMerge(e) {
    e.preventDefault();
    if (submitting.current || uncertain || !confirmation) return;
    submitting.current = true;
    setMerging(true);
    setMergeError("");
    try {
      const { pr } = confirmation;
      const result = await repoMutation(
        `/api/pulls/${pr.number}/merge`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Task-Map": "merge",
          },
          body: JSON.stringify({
            method,
            headSha: pr.headSha,
            baseSha: pr.baseSha,
          }),
        },
        "マージできませんでした。",
      );
      setDetail(result);
      setWarning(result.warning || "");
      onMerged(result);
      onSuccess(result.warning ? "" : `PR #${pr.number} をマージしました。`);
      dialog.current?.close();
      setConfirmation(null);
      refresh();
      requestAnimationFrame(() => table.current?.focus());
    } catch (e) {
      setMergeError(e.message);
      setUncertain(e.uncertain === true);
    } finally {
      submitting.current = false;
      setMerging(false);
    }
  }
  const prStatusOptions = [
    ["active", "Open＋Draft"],
    ["open", "Open"],
    ["draft", "Draft"],
    ["merged", "Merged"],
    ["closed", "Closed"],
    ["all", "すべて"],
  ];
  const prStatusLabel =
    prStatusOptions.find(([value]) => value === status)?.[1] || "Open＋Draft";
  const prMenuIndicator = loading
    ? "busy"
    : error || state.error
      ? "error"
      : status !== "active"
        ? "filtered"
        : null;
  function positionMenu() {
    const button = menuTrigger.current;
    const popover = menuPanel.current;
    if (!button || !popover) return;
    const rect = button.getBoundingClientRect();
    const right = Math.max(8, window.innerWidth - rect.right);
    popover.style.top = `${Math.round(rect.bottom + 6)}px`;
    popover.style.right = `${Math.round(right)}px`;
  }
  return (
    <div className="pr-workspace" hidden={!active}>
      <header className="app-header pr-header">
        <div className="header-primary">
          <h1 className="atlas-title">
            gh-atlas<span className="sr-only"> / PR一覧</span>
          </h1>
          {repoSelect}
          <ViewSwitch mode={mode} onChange={onModeChange} />
        </div>
        <div className="header-secondary">
          <div className="pr-search">
            <div className="header-search-input">
              <SearchIcon size={15} aria-hidden="true" />
              <input
                ref={search}
                id="pr-search-field"
                type="search"
                placeholder="PR番号・タイトル・作成者で検索"
                aria-label="PRを検索"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              <kbd aria-hidden="true">/</kbd>
            </div>
          </div>
          <button
            ref={menuTrigger}
            type="button"
            className="header-menu-trigger"
            popoverTarget="pr-status-panel"
            aria-keyshortcuts="Meta+K"
            onClick={positionMenu}
            aria-label={`その他のメニュー（表示：${prStatusLabel}）`}
            title="表示状態・更新・リポジトリ管理・キー操作"
          >
            <KebabHorizontalIcon size={16} aria-hidden="true" />
            {prMenuIndicator && (
              <span
                className={`menu-indicator ${prMenuIndicator}`}
                aria-hidden="true"
              />
            )}
          </button>
        </div>
        <div
          className="header-menu-panel pr-menu-panel"
          id="pr-status-panel"
          popover="auto"
          ref={menuPanel}
          role="dialog"
          aria-label="その他のメニュー"
          onBeforeToggle={(event) => {
            if (event.newState === "open") positionMenu();
          }}
        >
          <h2>表示状態</h2>
          <div className="status-options" role="group" aria-label="PR状態">
            {prStatusOptions.map(([value, label]) => (
              <button
                type="button"
                key={value}
                aria-pressed={status === value}
                onClick={() => {
                  setStatus(value);
                  menuPanel.current?.hidePopover();
                  menuTrigger.current?.focus();
                }}
              >
                <CheckIcon size={16} aria-hidden="true" />
                {label}
              </button>
            ))}
          </div>
          <div className="status-refresh">
            <button
              type="button"
              className="status-action"
              disabled={loading}
              onClick={refresh}
            >
              <SyncIcon size={16} aria-hidden="true" />
              {loading ? "取得中…" : "更新"}
            </button>
            <p className="muted">
              {snapshot?.demo ? "合成データ · " : ""}
              {summary ? (
                <>
                  状態確認 <Updated value={summary.checkedAt} /> JST
                </>
              ) : (
                "状態を取得しています"
              )}
            </p>
          </div>
          {repoManage && (
            <button
              type="button"
              className="status-action"
              disabled={repoManage.disabled}
              aria-expanded={repoManage.open}
              onClick={() => {
                menuPanel.current?.hidePopover();
                repoManage.toggle();
              }}
            >
              <GearIcon size={16} aria-hidden="true" />
              <span className="menu-action-label">リポジトリ管理</span>
              <span className="menu-action-meta">
                {repoManage.writable ? "編集可" : "読み取り専用"}
              </span>
            </button>
          )}
          {repoManage && (
            <button
              type="button"
              className="status-action"
              onClick={() => {
                menuPanel.current.hidePopover();
                menuTrigger.current.focus();
                repoManage.openRegistration();
              }}
            >
              <TerminalIcon size={16} aria-hidden="true" />
              <span className="menu-action-label">
                Skill・Hook の登録・解除
              </span>
            </button>
          )}
          <details className="other-statuses pr-menu-shortcuts">
            <summary>キー操作</summary>
            <p className="muted">
              ↑↓ / Ctrl+N・P: PRを選択 / / : 検索 / Enter: 詳細へ / O: GitHub /
              D: Draft／Open確認 / M: マージ確認 / C: Close確認 / ⌘Enter /
              Ctrl+Enter: 確定 / Esc: 閉じる / V: 表示切り替え / ⌘K:
              その他のメニュー / メニュー内の ↑↓・Ctrl+N・P: 項目移動 / ⌘⇧K:
              リポジトリ選択
            </p>
          </details>
        </div>
      </header>
      <div className="pr-filter-bar">
        <span>
          {prs.length}件{status !== "active" ? `（${prStatusLabel}）` : ""}
        </span>
        <span className="muted pr-key-hint">
          ↑↓ 選択 · Enter 詳細 · O GitHub · V 切替
        </span>
        <span className="muted pr-checked">
          {snapshot?.demo ? "合成データ · " : ""}
          {summary ? (
            <>
              状態確認 <Updated value={summary.checkedAt} /> JST
            </>
          ) : (
            "状態を取得しています"
          )}
        </span>
      </div>
      {error && (
        <div className="pr-error" role="alert">
          {error}{" "}
          {summary
            ? "前回の結果を表示しています。"
            : "保存済みの情報を表示しています。"}
          <button onClick={refresh} disabled={loading}>
            再取得
          </button>
        </div>
      )}
      {state.error && (
        <div className="pr-error" role="alert">
          {state.error}
        </div>
      )}
      {summary?.warning && (
        <div className="pr-permission-warning" role="status">
          {summary.warning}
        </div>
      )}
      {warning && (
        <div className="pr-error" role="alert">
          {warning}
          <button onClick={() => setWarning("")}>閉じる</button>
        </div>
      )}
      <div className={`pr-body${chosen ? " with-detail" : ""}`}>
        <div
          className="pr-list"
          role="region"
          aria-label="PR一覧。上下矢印で選択"
          tabIndex={0}
          ref={table}
          onScroll={persist}
        >
          <table>
            <thead>
              <tr>
                <th scope="col">PR</th>
                <th scope="col">作成者</th>
                <th
                  scope="col"
                  title="PR作成者と全コミット作者から自動処理の関与を表示します。修正内容の承認や検証結果を示すものではありません。"
                >
                  作成・修正経路
                </th>
                <th scope="col">CI</th>
                <th scope="col">マージ条件</th>
                <th scope="col">更新</th>
              </tr>
            </thead>
            <tbody>
              {prs.map((pr) => (
                <tr
                  key={pr.number}
                  id={`pr-row-${pr.number}`}
                  className={selected === pr.number ? "selected" : ""}
                  aria-selected={selected === pr.number}
                  onClick={() => select(pr.number)}
                >
                  <td className="pr-title-cell">
                    <button
                      className="pr-select"
                      tabIndex={
                        selected === pr.number || (!selected && pr === prs[0])
                          ? 0
                          : -1
                      }
                      onClick={(e) => {
                        e.stopPropagation();
                        select(pr.number);
                      }}
                    >
                      <span className="pr-row-meta">
                        <StateBadge pr={pr} />
                        <span>#{pr.number}</span>
                      </span>
                      <strong>{pr.title}</strong>
                    </button>
                    <span className="pr-related">
                      {related(pr).map((id) => (
                        <span key={id}>Issue #{id.split("#").pop()} </span>
                      ))}
                      {!related(pr).length &&
                        (pr.primary?.status === "none" && pr.closesKnown
                          ? "関連Issueなし"
                          : "関連Issue未確認")}
                    </span>
                  </td>
                  <td data-label="作成者" className="pr-author-cell">
                    {pr.author || "未取得"}
                  </td>
                  <td data-label="作成・修正経路">
                    <CreationSource pr={pr} />
                  </td>
                  <td data-label="CI">
                    <Ci pr={pr} />
                  </td>
                  <td data-label="マージ条件">
                    <MergeState pr={pr} />
                  </td>
                  <td data-label="更新" className="pr-date">
                    <Updated value={pr.updatedAt} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!prs.length && (
            <div className="pr-empty" role="status">
              {!summary && (!snapshot || loading) && !error
                ? "PRを取得しています…"
                : "表示条件に一致するPRはありません。"}
              {query && (
                <button onClick={() => setQuery("")}>検索を解除</button>
              )}
            </div>
          )}
        </div>
        {chosen && (
          <aside
            className="pr-detail"
            tabIndex={-1}
            ref={panel}
            aria-label={`PR #${chosen.number} 詳細`}
          >
            <div className="pr-detail-heading">
              <StateBadge pr={chosen} />
              <button
                aria-label="PR詳細を閉じる"
                onClick={() => {
                  setSelected(null);
                  table.current?.focus();
                }}
              >
                閉じる <kbd>Esc</kbd>
              </button>
            </div>
            <h2>
              <GitHubLink url={chosen.url}>
                #{chosen.number} {chosen.title} <LinkExternalIcon size={16} />
              </GitHubLink>
            </h2>
            <p className="muted">
              {chosen.author} · <Updated value={chosen.updatedAt} />
            </p>
            <p className="pr-origin-detail">
              作成・修正経路 <CreationSource pr={chosen} />
            </p>
            <p className="pr-branches">
              {chosen.headRef || "未取得"} → {chosen.baseRef || "未取得"}
            </p>
            <div className="pr-detail-status">
              <span>
                CI <Ci pr={chosen} />
              </span>
              <span>
                レビュー <Review pr={chosen} />
              </span>
              <span>
                未解決スレッド{" "}
                {chosen.unresolved == null
                  ? "未取得"
                  : `${chosen.unresolved}${chosen.threadsKnown ? "" : "+"}件`}
              </span>
              <span>
                GitHubの条件: <MergeState pr={chosen} />
              </span>
            </div>
            {detailLoading && <p role="status">最新のPR情報を確認中…</p>}
            {detailError && (
              <p className="pr-error" role="alert">
                {detailError}
              </p>
            )}
            <div className="pr-detail-links">
              <GitHubLink url={`${chosen.url}/files`}>
                差分 {chosen.changedFiles ?? "—"}ファイル
              </GitHubLink>
              <GitHubLink url={`${chosen.url}/checks`}>チェック</GitHubLink>
              <GitHubLink url={`${chosen.url}#pullrequestreview`}>
                レビュー
              </GitHubLink>
            </div>
            <p className="muted">
              変更行{" "}
              <span className="pr-additions">+{chosen.additions ?? "—"}</span> /{" "}
              <span className="pr-deletions">−{chosen.deletions ?? "—"}</span>
            </p>
            <div className="pr-merge-actions">
              <PullRequestStateChange
                key={chosen.number}
                pr={chosen}
                permissions={permissions}
                triggerRef={draftButton}
                disabled={detailLoading || merging || closeBusy}
                onBusyChange={setDraftBusy}
                onRefresh={() => {
                  readDetail(selected);
                  refresh();
                }}
                onChanged={(result) => {
                  setDetail(result);
                  setWarning(result.warning || "");
                  setSummary((previous) =>
                    previous
                      ? {
                          ...previous,
                          checkedAt: result.checkedAt,
                          prs: previous.prs.map((pr) =>
                            pr.number === result.pr.number
                              ? { ...pr, ...result.pr }
                              : pr,
                          ),
                        }
                      : previous,
                  );
                  onMerged(result);
                  onSuccess(
                    result.warning
                      ? ""
                      : `PR #${result.pr.number} を${states[result.pr.status]}に切り替えました。`,
                  );
                  refresh();
                }}
              />
              <button
                className="primary pr-merge-button"
                ref={mergeButton}
                disabled={
                  Boolean(blockReason) ||
                  detailLoading ||
                  draftBusy ||
                  closeBusy ||
                  merging
                }
                aria-keyshortcuts="M"
                onClick={prepareMerge}
              >
                <GitMergeIcon size={16} />
                マージを確認 <kbd>M</kbd>
              </button>
              <PullRequestStateChange
                key={`close-${chosen.number}`}
                action="close"
                pr={chosen}
                permissions={permissions}
                triggerRef={closeButton}
                disabled={detailLoading || draftBusy || merging}
                onBusyChange={setCloseBusy}
                onRefresh={() => {
                  readDetail(selected);
                  refresh();
                }}
                onChanged={(result) => {
                  setDetail(result);
                  setWarning(result.warning || "");
                  onMerged(result);
                  onSuccess(
                    result.warning
                      ? ""
                      : `PR #${result.pr.number} を${states[result.pr.status]}にしました。`,
                  );
                  refresh();
                  requestAnimationFrame(() => table.current?.focus());
                }}
              />
              <button
                disabled={detailLoading || draftBusy || closeBusy || merging}
                onClick={() => readDetail(selected)}
              >
                最新情報を取得
              </button>
            </div>
            {blockReason && <p className="muted">{blockReason}</p>}
            {!blockReason && (
              <p className="muted">
                GitHubの条件を満たしています。内容を確認してマージを判断してください。
              </p>
            )}
            <h3>関連Issue</h3>
            <div className="pr-detail-links">
              {related(chosen).map((id) => {
                const [repo, number] = id.split("#");
                return (
                  <GitHubLink
                    key={id}
                    url={`https://github.com/${repo}/issues/${number}`}
                  >
                    #{number}
                  </GitHubLink>
                );
              })}
              {!related(chosen).length && (
                <span className="muted">
                  {chosen.primary?.status === "none" && chosen.closesKnown
                    ? "関連Issueなし"
                    : "関連Issue未確認"}
                </span>
              )}
            </div>
            <h3>PR本文</h3>
            <Markdown baseUrl={chosen.url + "/"}>
              {chosen.body === undefined
                ? "本文は未取得です。"
                : chosen.body || "本文はありません。"}
            </Markdown>
            <h3>最近のレビュー</h3>
            {chosen.reviews?.length ? (
              chosen.reviews.map((review, index) => (
                <article className="pr-review" key={index}>
                  <GitHubLink url={review.url}>
                    {review.author?.login || "不明"} ·{" "}
                    {{
                      APPROVED: "承認",
                      CHANGES_REQUESTED: "変更要求",
                      COMMENTED: "コメント",
                      DISMISSED: "取り消し",
                    }[review.state] || review.state}
                  </GitHubLink>
                  <Markdown baseUrl={chosen.url + "/"}>
                    {review.body || "本文なし"}
                  </Markdown>
                </article>
              ))
            ) : (
              <p className="muted">
                {chosen.reviews
                  ? "レビューはありません。"
                  : "取得中、または未取得です。"}
              </p>
            )}
            {chosen.moreReviews && (
              <GitHubLink url={chosen.url}>
                過去のレビューをGitHubで見る
              </GitHubLink>
            )}
          </aside>
        )}
      </div>
      {confirmation && (
        <dialog
          className="keyboard-dialog pr-merge-dialog"
          ref={dialog}
          aria-labelledby="pr-merge-title"
          onKeyDown={(e) => {
            if (
              prActionShortcut(e, {
                inDialog: true,
                editing: Boolean(
                  e.target.closest(
                    "input, textarea, select, [contenteditable]:not([contenteditable='false'])",
                  ),
                ),
              }) !== "confirm"
            )
              return;
            e.preventDefault();
            e.stopPropagation();
            if (!submitting.current && !uncertain)
              mergeForm.current?.requestSubmit();
          }}
          onCancel={(e) => {
            e.preventDefault();
            closeMerge();
          }}
        >
          <div className="dialog-heading">
            <h2 id="pr-merge-title">PRのマージを確認</h2>
            <button disabled={merging} onClick={closeMerge}>
              閉じる <kbd>Esc</kbd>
            </button>
          </div>
          <form ref={mergeForm} onSubmit={submitMerge}>
            <h3>
              #{confirmation.pr.number} {confirmation.pr.title}
            </h3>
            <p>
              {confirmation.pr.headRef} →{" "}
              <strong>{confirmation.pr.baseRef}</strong>
            </p>
            <p className="muted">
              確認したコミット{" "}
              <code>{confirmation.pr.headSha.slice(0, 12)}</code>
            </p>
            <p>
              CI: {ciText[confirmation.pr.ci] || "未確認"} ·{" "}
              {reviewText[confirmation.pr.reviewDecision] || "必須レビューなし"}{" "}
              · 未解決スレッド {confirmation.pr.unresolved}件
            </p>
            {confirmation.pr.unresolved > 0 && (
              <p className="pr-error">
                未解決の指摘があります。内容を確認して判断してください。
              </p>
            )}
            <div className="pr-merge-method-summary">
              <span>
                マージ方法: <strong>{mergeMethods[method]}</strong>
              </span>
              {confirmation.permissions.methods.length > 1 && (
                <button
                  type="button"
                  className="text-button"
                  aria-expanded={methodEditing}
                  aria-controls="pr-merge-method-options"
                  disabled={merging || uncertain}
                  onClick={() => setMethodEditing((editing) => !editing)}
                >
                  {methodEditing ? "選択欄を閉じる" : "変更"}
                </button>
              )}
            </div>
            {methodEditing && (
              <div
                id="pr-merge-method-options"
                className="pr-merge-method-options"
              >
                <label htmlFor="pr-merge-method">マージ方法を変更</label>
                <select
                  autoFocus
                  id="pr-merge-method"
                  value={method}
                  disabled={merging || uncertain}
                  onChange={(e) => setMethod(e.target.value)}
                >
                  {confirmation.permissions.methods.map((m) => (
                    <option key={m} value={m}>
                      {mergeMethods[m]}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <p className="muted">
              コミットとGitHubの条件を再確認してマージします。
            </p>
            {mergeError && (
              <p className="pr-error" role="alert">
                {mergeError}{" "}
                <GitHubLink url={confirmation.pr.url}>GitHubで確認</GitHubLink>
              </p>
            )}
            {uncertain && (
              <button
                type="button"
                onClick={async () => {
                  closeMerge();
                  await readDetail(selected);
                  await refresh();
                }}
              >
                閉じて最新情報を再取得
              </button>
            )}
            <button
              type="submit"
              className="primary"
              disabled={merging || uncertain}
              aria-keyshortcuts="Meta+Enter Control+Enter"
            >
              {merging ? "マージ中…" : "確認したPRをマージ"}{" "}
              <kbd>⌘↵ / Ctrl↵</kbd>
            </button>
          </form>
        </dialog>
      )}
    </div>
  );
}
