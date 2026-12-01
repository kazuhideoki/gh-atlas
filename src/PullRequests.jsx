import { useRepositoryApi } from "./RepositoryApi.js";
import {
  useState,
  useRef,
  useLayoutEffect,
  useEffect,
  useCallback,
  useMemo,
} from "react";
import {
  readRepositoryCache,
  writeRepositoryCache,
} from "./repository-cache.js";
import { historicalPrDetail, mergeBlockReason } from "../lib/pull-requests.mjs";
import { prActionShortcut } from "../lib/pr-shortcuts.mjs";
import { openGitHub } from "./open-github.js";
import { createPortal } from "react-dom";
import HeaderSearch from "./HeaderSearch.jsx";
import {
  SearchIcon,
  KebabHorizontalIcon,
  CheckIcon,
  SyncIcon,
} from "@primer/octicons-react";
import {
  related,
  Updated,
  StateBadge,
  CreationSource,
  Ci,
  MergeState,
} from "./PullRequestIndicators.jsx";
import RepositoryMenuActions from "./RepositoryMenuActions.jsx";
import { PullRequestDetail } from "./PullRequestDetail.jsx";
import { MergeDialog } from "./MergeDialog.jsx";

async function load(repoFetch, path) {
  const response = await repoFetch(path);
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "取得できませんでした。");
  return result;
}

export default function PullRequests({
  repo,
  headerSlot,
  repoManage,
  active,
  state,
  onMerged,
  onSuccess,
}) {
  const { repoFetch, repoMutation } = useRepositoryApi();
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
    searchInput = useRef(null),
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
      const result = await load(repoFetch, "/api/pulls");
      if (lastRepo.current === repo) setSummary(result);
    } catch (e) {
      setError(e.message);
    } finally {
      pending.current = false;
      setLoading(false);
    }
  }, [repoFetch, snapshot?.repo]);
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
      const result = await load(repoFetch, `/api/pulls/${number}`);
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
        search.current?.open();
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
      {active &&
        headerSlot &&
        createPortal(
          <>
            <div className="header-secondary">
              <HeaderSearch
                ref={search}
                inputRef={searchInput}
                label="PRを検索"
                hasQuery={Boolean(query.trim())}
              >
                <div className="header-search-input">
                  <SearchIcon size={15} aria-hidden="true" />
                  <input
                    ref={searchInput}
                    id="pr-search-field"
                    type="search"
                    placeholder="PR番号・タイトル・作成者で検索"
                    aria-label="PRを検索"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                  />
                  <kbd aria-hidden="true">/</kbd>
                </div>
              </HeaderSearch>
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
                  {summary ? (
                    <>
                      状態確認 <Updated value={summary.checkedAt} /> JST
                    </>
                  ) : (
                    "状態を取得しています"
                  )}
                </p>
              </div>
              <RepositoryMenuActions
                repoManage={repoManage}
                panel={menuPanel}
                trigger={menuTrigger}
              />
              <details className="other-statuses pr-menu-shortcuts">
                <summary>キー操作</summary>
                <p className="muted">
                  ↑↓ / Ctrl+N・P: PRを選択 / / : 検索 / Enter: 詳細へ / O:
                  GitHub / D: Draft／Open確認 / M: マージ確認 / C: Close確認 /
                  ⌘Enter / Ctrl+Enter: 確定 / Esc: 閉じる / V: 表示切り替え /
                  ⌘K: その他のメニュー / メニュー内の ↑↓・Ctrl+N・P: 項目移動 /
                  ⌘⇧K: リポジトリ選択
                </p>
              </details>
            </div>
          </>,
          headerSlot,
        )}
      <div className="pr-filter-bar">
        <span>
          {prs.length}件{status !== "active" ? `（${prStatusLabel}）` : ""}
        </span>
        <span className="muted pr-key-hint">
          ↑↓ 選択 · Enter 詳細 · O GitHub · V 切替
        </span>
        <span className="muted pr-checked">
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
          <PullRequestDetail
            panel={panel}
            chosen={chosen}
            setSelected={setSelected}
            table={table}
            detailLoading={detailLoading}
            detailError={detailError}
            permissions={permissions}
            draftButton={draftButton}
            merging={merging}
            closeBusy={closeBusy}
            setDraftBusy={setDraftBusy}
            readDetail={readDetail}
            selected={selected}
            refresh={refresh}
            setDetail={setDetail}
            setWarning={setWarning}
            setSummary={setSummary}
            onMerged={onMerged}
            onSuccess={onSuccess}
            mergeButton={mergeButton}
            blockReason={blockReason}
            draftBusy={draftBusy}
            prepareMerge={prepareMerge}
            closeButton={closeButton}
            setCloseBusy={setCloseBusy}
          />
        )}
      </div>
      {confirmation && (
        <MergeDialog
          dialog={dialog}
          submitting={submitting}
          uncertain={uncertain}
          mergeForm={mergeForm}
          closeMerge={closeMerge}
          merging={merging}
          submitMerge={submitMerge}
          confirmation={confirmation}
          method={method}
          methodEditing={methodEditing}
          setMethodEditing={setMethodEditing}
          setMethod={setMethod}
          mergeError={mergeError}
          readDetail={readDetail}
          selected={selected}
          refresh={refresh}
        />
      )}
    </div>
  );
}
